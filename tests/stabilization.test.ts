import { eventPosition as eventPositionForTest } from "../src/calendar";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import * as threads from "node:worker_threads";
const locks = (threads as unknown as { locks: LockManager }).locks;
import { ExclusiveSession, type SessionLease } from "../src/session";
import {
  ArchiveRepository,
  ArchiveError,
  backupText,
  parseBackup,
} from "../src/storage";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  initializeOperations,
  matchesArchive,
  bookingSnapshot,
  recordTransition,
} from "../src/operations";
import {
  initializeLayouts,
  selectServiceDate,
  deleteReservation,
  captureLayout,
  rememberServiceLayout,
} from "../src/layouts";
import {
  applyProposal,
  assignmentCapacity,
  moveTable,
  optimize,
  saveBooking,
  stamp,
  validateBookings,
} from "../src/engine";
import { changeBookingStatus, setPositionLock } from "../src/bookingActions";
import { saveBookingAndFocus } from "../src/bookingWorkflow";
import {
  applyInventoryDraft,
  removeInventoryTable,
  updateInventoryTable,
  nextTableId,
} from "../src/inventory";
import {
  addCivilDays,
  civilParts,
  localDate,
  serviceDateTime,
} from "../src/time";
import { arrangeLanes, calendarEvents } from "../src/calendar";
import { restaurantConfig } from "../src/restaurant.config";
import { validateArchive } from "../src/validation";
import type { AppState, Booking } from "../src/types";
const DATE = "2026-10-29",
  TIME = 1170;
const empty = () =>
  initializeLayouts(
    initializeOperations({ ...createDemo(DATE), bookings: [] }),
    DATE,
  );
const booking = (id: string, guests = 2, time = "19:30"): Booking => ({
  id,
  name: `Ospite ${id}`,
  guests,
  date: DATE,
  time,
  duration: 90,
  reset: 15,
  status: "pending",
  tables: [],
  zone: "any",
  notes: "",
});
function add(s: AppState, b: Booking, time = TIME) {
  s = saveBooking(s, b);
  const plan = optimize(s, DATE, time);
  return applyProposal(s, plan);
}
class MemoryStorage implements Storage {
  values = new Map<string, string>();
  writes = 0;
  fail = false;
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  setItem(key: string, value: string) {
    if (this.fail) throw Error("QuotaExceededError");
    this.writes++;
    this.values.set(key, value);
  }
}
const owner = () => ({
  active: true,
  generation: 1,
  assert() {
    if (!this.active) throw Error("Scheda bloccata");
  },
});
const repo = () => {
  const storage = new MemoryStorage(),
    lease = owner(),
    repository = new ArchiveRepository(storage, lease);
  return { storage, lease, repository };
};
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("A01 real Web Locks grant exactly one owner in a simultaneous race; focus does not revoke it", async () => {
  const name = `sala-test-${crypto.randomUUID()}`,
    manager = locks as unknown as LockManager;
  const tabs = Array.from(
    { length: 3 },
    () => new ExclusiveSession(manager, name),
  );
  try {
    const results = await Promise.all(tabs.map((tab) => tab.acquire()));
    assert.equal(results.filter(Boolean).length, 1);
    const active = tabs.find((tab) => tab.active)!,
      blocked = tabs.find((tab) => !tab.active)!;
    for (let i = 0; i < 10; i++) assert.equal(await blocked.acquire(), false);
    assert.equal(active.active, true);
    const held = await manager.query();
    assert.equal(held.held?.filter((lock) => lock.name === name).length, 1);
    const generation = active.generation;
    active.release();
    assert.ok(active.generation > generation);
    await tick();
    assert.equal(await blocked.acquire(), true);
  } finally {
    tabs.forEach((tab) => tab.release());
    await tick();
  }
});
test("A01 actual lock held by a crashed worker is released without a timeout or force-steal", async () => {
  const name = `sala-crash-${crypto.randomUUID()}`;
  const worker = new Worker(
    `const {locks,parentPort,workerData}=require('node:worker_threads');locks.request(workerData,{mode:'exclusive'},async()=>{parentPort.postMessage('owned');await new Promise(()=>{});});setInterval(()=>{},1000);`,
    { eval: true, workerData: name },
  );
  await new Promise<void>((resolve, reject) => {
    worker.once("message", () => resolve());
    worker.once("error", reject);
  });
  const next = new ExclusiveSession(locks as unknown as LockManager, name);
  try {
    assert.equal(await next.acquire(), false);
    await worker.terminate();
    assert.equal(await next.acquire(), true);
  } finally {
    await worker.terminate();
    next.release();
    await tick();
  }
});
test("A01 distinct archive names can each hold one independent exclusive session", async () => {
  const a = new ExclusiveSession(
      locks as unknown as LockManager,
      `a-${crypto.randomUUID()}`,
    ),
    b = new ExclusiveSession(
      locks as unknown as LockManager,
      `b-${crypto.randomUUID()}`,
    );
  try {
    assert.equal(await a.acquire(), true);
    assert.equal(await b.acquire(), true);
  } finally {
    a.release();
    b.release();
    await tick();
  }
});
test("A01 unavailable locking fails closed and no repository write is allowed", async () => {
  const tab = new ExclusiveSession(undefined, "missing");
  assert.equal(await tab.acquire(), false);
  assert.equal(tab.status, "unsupported");
  const storage = new MemoryStorage(),
    r = new ArchiveRepository(storage, tab);
  assert.throws(() => r.load(), ArchiveError);
  assert.equal(r.save(createDemo()), false);
  assert.equal(storage.writes, 0);
});
test("A01 a stale callback cannot write after release and reacquisition even through an old repository", () => {
  const { repository: r, lease, storage } = repo();
  const s = r.load();
  assert.equal(r.save(s), true);
  const raw = storage.getItem(r.key);
  lease.active = false;
  assert.equal(r.save({ ...s, revision: 99 }), false);
  lease.active = true;
  lease.generation++;
  assert.equal(r.save({ ...s, revision: 100 }), false);
  assert.throws(() => r.reset());
  assert.throws(() => r.restore(backupText(s)));
  r.saveView(DATE, 1380);
  assert.equal(storage.getItem(r.key), raw);
  assert.equal(storage.getItem(`${r.key}:view`), null);
});
test("A01 archive fencing refuses external changes and navigation preferences never rewrite bookings", () => {
  const { repository: r, storage } = repo(),
    s = r.load();
  assert.ok(r.save(s));
  const before = storage.getItem(r.key),
    writes = storage.writes;
  r.saveView(DATE, 1380);
  assert.equal(storage.getItem(r.key), before);
  assert.equal(storage.writes, writes + 1);
  storage.setItem(r.key, JSON.stringify({ ...s, revision: 777 }));
  assert.equal(r.save({ ...s, revision: 2 }), false);
  assert.equal(JSON.parse(storage.getItem(r.key)!).revision, 777);
});
test("A06 malformed storage is preserved and operational writes remain suspended until explicit recovery", () => {
  const { repository: r, storage } = repo();
  storage.setItem(r.key, "{broken");
  assert.throws(() => r.load(), ArchiveError);
  assert.equal(storage.getItem(r.key), "{broken");
  assert.equal(r.save(createDemo()), false);
  assert.equal(storage.getItem(r.key), "{broken");
  const recovered = r.reset();
  assert.equal(storage.getItem(`${r.key}:recovery`), "{broken");
  assert.ok(recovered.bookings.length);
  assert.doesNotThrow(() => r.load());
});
test("A06 invalid JSON shapes, missing references, future schemas and invalid actual times are rejected without writes", () => {
  const s = empty();
  for (const invalid of [
    { ...s, schema: 999 },
    { ...s, tables: null },
    {
      ...s,
      bookings: [{ ...booking("x"), status: "confirmed", tables: ["MISSING"] }],
    },
    {
      ...s,
      bookings: [
        { ...booking("x"), status: "completed", seatedAt: 200, endedAt: 100 },
      ],
    },
  ]) {
    const { repository: r, storage } = repo(),
      raw = JSON.stringify(invalid);
    storage.setItem(r.key, raw);
    const writes = storage.writes;
    assert.throws(() => r.load(), ArchiveError);
    assert.equal(storage.getItem(r.key), raw);
    assert.equal(storage.writes, writes);
  }
});
test("A06 complete backup restores operational data and keeps a recovery copy; client configuration stays authoritative", () => {
  const { repository: r, storage } = repo();
  let s = r.load();
  s.settings.duration = 120;
  s.bookings[0].notes = "Nota persistita";
  assert.ok(r.save(s));
  const backup = backupText(s),
    parsed = parseBackup(backup);
  assert.deepEqual(parsed.payload, s);
  const changed = {
    ...s,
    revision: s.revision + 1,
    bookings: s.bookings.slice(1),
  };
  assert.ok(r.save(changed));
  const restored = r.restore(backup);
  assert.deepEqual(restored, s);
  assert.deepEqual(JSON.parse(storage.getItem(`${r.key}:recovery`)!), changed);
  const altered = JSON.parse(backup);
  altered.payload.settings.name = "Nome estraneo";
  assert.equal(
    parseBackup(JSON.stringify(altered)).payload.settings.name,
    restaurantConfig.name,
  );
});
test("A06 foreign-client, partial or invalid backups cannot replace any archive", () => {
  const { repository: r, storage } = repo(),
    s = r.load();
  assert.ok(r.save(s));
  const before = storage.getItem(r.key);
  const foreign = JSON.parse(backupText(s));
  foreign.clientId = "another";
  assert.throws(() => r.restore(JSON.stringify(foreign)), /altro ristorante/);
  const missing = JSON.parse(backupText(s));
  missing.payload.tables = [];
  assert.throws(() => r.restore(JSON.stringify(missing)));
  assert.equal(storage.getItem(r.key), before);
});
test("A06 quota failure reports false, preserves old data and still allows a recoverable in-memory export", () => {
  const { repository: r, storage } = repo(),
    s = r.load();
  assert.ok(r.save(s));
  const raw = storage.getItem(r.key);
  storage.fail = true;
  assert.equal(r.save({ ...s, revision: 99 }), false);
  assert.match(r.error, /Quota/);
  assert.equal(storage.getItem(r.key), raw);
  assert.doesNotThrow(() => parseBackup(backupText({ ...s, revision: 99 })));
  assert.throws(() => r.restore(backupText(s)));
  assert.equal(storage.getItem(r.key), raw);
});
test("A06 migration is idempotent, does not write on load and retains all original timestamps", () => {
  const { repository: r, storage } = repo(),
    s = empty();
  delete s.serviceTimeline;
  delete s.layoutTime;
  storage.setItem(r.key, JSON.stringify(s));
  const writes = storage.writes,
    once = r.load();
  assert.equal(storage.writes, writes);
  assert.deepEqual(once.bookings, s.bookings);
  assert.deepEqual(once.history, s.history);
  assert.ok(r.save(once));
  assert.deepEqual(r.load(), once);
});
test("A02 a reserved table move is rejected atomically unless explicitly unlocked and authorized in its timeline", () => {
  let s = selectServiceDate(
    initializeLayouts(initializeOperations(createDemo(DATE))),
    DATE,
    1200,
  );
  const t = s.tables.find((t) => t.id === "T1")!,
    before = JSON.stringify(s);
  assert.throws(
    () => moveTable(s, t.id, t.x + 1, t.y, false, DATE, 1200, 1),
    /spostamento/,
  );
  assert.equal(JSON.stringify(s), before);
  s = setPositionLock(s, "T1", false);
  s = recordTransition(
    s,
    moveTable(s, "T1", t.x + 1, t.y, false, DATE, 1200, 1),
    stamp(DATE, 1200),
  );
  s = setPositionLock(s, "T1", true);
  s = selectServiceDate(s, DATE, 1215);
  assert.equal(validateBookings(s, -Infinity), null);
  assert.equal(s.tables.find((t) => t.id === "T1")!.x, t.x + 1);
  s = selectServiceDate(s, DATE, 1170);
  assert.equal(s.tables.find((t) => t.id === "T1")!.x, t.x);
});
test("A03 deleting the 23:00 booking while viewing 19:30 restores all relevant later frames", () => {
  let s = add(add(empty(), booking("24", 24)), booking("2", 2));
  s = saveBooking(s, booking("10", 10, "23:00"));
  const focused = saveBookingAndFocus(
    s,
    s.bookings.find((b) => b.id === "10")!,
    DATE,
    TIME,
  );
  s = applyProposal(focused.state, optimize(focused.state, DATE, 1380));
  const early = captureLayout(selectServiceDate(s, DATE, TIME));
  s = deleteReservation(selectServiceDate(s, DATE, TIME), "10", DATE, TIME);
  assert.deepEqual(
    captureLayout(selectServiceDate(s, DATE, TIME)).positions,
    early.positions,
  );
  const late = selectServiceDate(s, DATE, 1380);
  assert.equal(late.assemblies.length, 0);
  assert.deepEqual(
    captureLayout(late).positions,
    late.defaultLayout!.positions,
  );
  assert.equal(validateBookings(late, -Infinity), null);
  assert.deepEqual(
    selectServiceDate(JSON.parse(JSON.stringify(late)), DATE, 1380).tables,
    late.tables,
  );
});
test("A04 deleting or shrinking a table required by an older unclosed reservation is blocked from any viewed date", () => {
  let s = add(empty(), booking("old", 2));
  s = selectServiceDate(s, addCivilDays(DATE, 7), TIME);
  const id = s.bookings[0].tables[0],
    before = JSON.stringify(s);
  assert.throws(
    () => removeInventoryTable(s, id, addCivilDays(DATE, 7), TIME),
    /serve a/,
  );
  assert.throws(
    () =>
      updateInventoryTable(
        s,
        id,
        { seats: 1, width: 70, height: 70 },
        "any",
        addCivilDays(DATE, 7),
        TIME,
      ),
    /serve a/,
  );
  const draft = structuredClone(s);
  draft.tables = draft.tables.filter((t) => t.id !== id);
  assert.throws(() =>
    applyInventoryDraft(s, draft, s.revision, addCivilDays(DATE, 7), TIME),
  );
  assert.equal(JSON.stringify(s), before);
  assert.equal(selectServiceDate(s, DATE, TIME).bookings[0].tables[0], id);
});
test("A04 retirement retains furniture identity and rich historical frame dimensions", () => {
  let s = empty();
  s = rememberServiceLayout(s);
  const frame = structuredClone(s.serviceTimeline![DATE][0]);
  s = removeInventoryTable(s, "T12", DATE, TIME);
  assert.ok(s.retiredTables?.some((t) => t.id === "T12"));
  assert.notEqual(nextTableId(s), "T12");
  assert.ok(frame.inventory?.some((t) => t.id === "T12" && t.w === 70));
  assert.equal(frame.room?.w, s.room?.w);
});
test("A05 conclusion before seating is refused and a historical status edit never inherits a different service date", () => {
  let s = add(empty(), booking("x", 2, "21:00"));
  s = changeBookingStatus(s, "x", "seated", stamp(DATE, "21:00"));
  assert.throws(
    () => changeBookingStatus(s, "x", "completed", stamp(DATE, "19:30")),
    /conclusione/,
  );
  const b = { ...s.bookings[0], status: "completed" as const };
  const result = saveBookingAndFocus(
    s,
    b,
    addCivilDays(DATE, 7),
    TIME,
    stamp(DATE, "22:00"),
  );
  assert.equal(result.state.bookings[0].endedAt, stamp(DATE, "22:00"));
  assert.equal(result.date, DATE);
  assert.equal(result.time, 1260);
});
test("A05 an explicit correction of a concluded service retains seating, validates order and updates actual departure", () => {
  let s = add(empty(), booking("x"));
  s = changeBookingStatus(s, "x", "seated", stamp(DATE, "19:30"));
  s = changeBookingStatus(s, "x", "completed", stamp(DATE, "21:00"));
  const result = saveBookingAndFocus(
    s,
    { ...s.bookings[0], notes: "Correzione orario" },
    DATE,
    1380,
    stamp(DATE, "21:15"),
  );
  assert.equal(result.state.bookings[0].seatedAt, stamp(DATE, "19:30"));
  assert.equal(result.state.bookings[0].endedAt, stamp(DATE, "21:15"));
  assert.throws(
    () =>
      saveBookingAndFocus(s, s.bookings[0], DATE, TIME, stamp(DATE, "19:00")),
    /Istante/,
  );
});
test("A07 civil times stay at 19:30 on both DST transitions, independently of host timezone", () => {
  for (const date of ["2026-03-29", "2026-10-25"])
    assert.deepEqual(civilParts(stamp(date, "19:30")).time, "19:30");
  assert.equal(stamp("2026-03-30", 0), stamp("2026-03-29", 1440));
  assert.equal(stamp("2026-10-26", 0), stamp("2026-10-25", 1440));
  assert.equal(stamp("2026-03-30", 0) - stamp("2026-03-29", 0), 23 * 3600000);
  assert.equal(stamp("2026-10-26", 0) - stamp("2026-10-25", 0), 25 * 3600000);
  assert.equal(localDate(new Date("2026-10-29T23:30:00Z")), "2026-10-30");
  assert.equal(serviceDateTime("2026-12-31", 1470).date, "2027-01-01");
});
test("A07 nonexistent and repeated civil hours require an explicit choice rather than silent normalization", () => {
  assert.throws(() => stamp("2026-03-29", "02:30"), /non esiste/);
  assert.throws(() => stamp("2026-10-25", "02:30"), /ripetuta/);
  assert.equal(
    stamp("2026-10-25", "02:30", "later") -
      stamp("2026-10-25", "02:30", "earlier"),
    3600000,
  );
  assert.throws(() => stamp("2026-02-30", "19:30"), /Data/);
});
test("A08 empty-resource filters include unassigned requests and combined filters match the same resource", () => {
  const s = empty(),
    row = bookingSnapshot(s, booking("none"));
  const filter = {
    from: "",
    to: "",
    zone: "none",
    waiter: "none",
    query: "",
    status: "all",
  };
  assert.equal(matchesArchive(row, filter), true);
  const split = {
    ...row,
    resources: [
      { id: "T1", zoneId: "window", waiterId: "a" },
      { id: "T2", zoneId: "inner", waiterId: "b" },
    ] as any,
  };
  assert.equal(
    matchesArchive(split, { ...filter, zone: "window", waiter: "b" }),
    false,
  );
});
test("A09 first-run default is 19:30 while an intentional midnight selection remains zero after migration", () => {
  assert.equal(initializeLayouts(createDemo(DATE)).layoutTime, 1170);
  const s = empty();
  s.layoutTime = 0;
  const { repository: r, storage } = repo();
  storage.setItem(r.key, JSON.stringify(s));
  assert.equal(r.load().layoutTime, 0);
});
test("Weekly lanes are local to overlapping clusters; a later isolated event uses the complete column", () => {
  const events = calendarEvents(
    [
      booking("a", 2, "19:00"),
      booking("b", 2, "19:00"),
      booking("c", 2, "23:00"),
    ],
    DATE,
    1080,
    1500,
  );
  const layout = arrangeLanes(events);
  assert.equal(layout.events.find((e) => e.booking.id === "a")!.laneCount, 2);
  assert.equal(layout.events.find((e) => e.booking.id === "c")!.laneCount, 1);
});
test("Optimizer reports capacity and occupied-resource failures separately and records elapsed compute time", () => {
  let s = empty();
  s = saveBooking(s, booking("too-large", 90));
  let p = optimize(s, DATE, TIME);
  assert.match(p.diagnostics!["too-large"], /Capienza totale/);
  assert.ok(p.elapsedMs! >= 0);
  s = add(add(empty(), booking("24", 24)), booking("2", 2));
  s = saveBooking(s, booking("ten", 10));
  p = optimize(s, DATE, TIME);
  assert.match(p.diagnostics!.ten, /Risorse impegnate/);
  assert.equal(p.bookings.find((b) => b.id === "ten")!.status, "pending");
});
test("A06 backup validation rejects a composition with duplicate or missing components", () => {
  const s = empty();
  s.assemblies = [
    { id: "bad", label: "bad", capacity: 4, tableIds: ["T1", "T1"] },
  ];
  assert.throws(() => validateArchive(s), /Composizione/);
});
test("A01 a synchronous platform error fails closed with a retryable compatibility screen", async () => {
  const tab = new ExclusiveSession(
    {
      request() {
        throw Error("SecurityError");
      },
    } as unknown as LockManager,
    "denied",
  );
  assert.equal(await tab.acquire(), false);
  assert.equal(tab.status, "unsupported");
  assert.equal(tab.active, false);
});
test("A02 a past explicit movement does not authorize a new movement after relocking and changing time", () => {
  let s = selectServiceDate(
    initializeLayouts(initializeOperations(createDemo(DATE))),
    DATE,
    1200,
  );
  let t = s.tables.find((t) => t.id === "T1")!;
  s = setPositionLock(s, "T1", false);
  s = recordTransition(
    s,
    moveTable(s, "T1", t.x + 1, t.y, false, DATE, 1200, 1),
    stamp(DATE, 1200),
  );
  // Turn off the manual override without a hard lock, to exercise timeline validation itself.
  s = {
    ...s,
    tables: s.tables.map((t) => ({ ...t, manualMoveAllowed: false })),
  };
  s = selectServiceDate(s, DATE, 1215);
  t = s.tables.find((t) => t.id === "T1")!;
  assert.throws(
    () => moveTable(s, "T1", t.x + 1, t.y, false, DATE, 1215, 1),
    /spostamento/,
  );
});
test("A06 a geometrically invalid backup is rejected without overwriting the current archive", () => {
  const { repository: r, storage } = repo(),
    s = r.load();
  assert.ok(r.save(s));
  const original = storage.getItem(r.key),
    backup = JSON.parse(backupText(s));
  backup.payload.tables[0].x = backup.payload.tables[1].x;
  backup.payload.tables[0].y = backup.payload.tables[1].y;
  assert.throws(() => r.restore(JSON.stringify(backup)), /Allestimento/);
  assert.equal(storage.getItem(r.key), original);
});
test("A06 migration preserves the exact original bytes before the first upgraded save", () => {
  const { repository: r, storage } = repo(),
    old = empty();
  delete old.serviceTimeline;
  delete old.layoutTime;
  const raw = JSON.stringify(old, null, 2);
  storage.setItem(r.key, raw);
  const migrated = r.load();
  assert.equal(storage.getItem(r.key), raw);
  assert.equal(r.migrationRaw(), raw);
  assert.ok(r.save(migrated));
  assert.equal(storage.getItem(`${r.key}:before-v15`), raw);
  const newer = { ...migrated, revision: migrated.revision + 1 };
  assert.ok(r.save(newer));
  assert.equal(r.migrationRaw(), raw);
});
test("A06 legacy v13 history is migrated before semantic validation, recovering the overwritten earlier turn", () => {
  let s = empty();
  let next = add(s, booking("24", 24));
  s = recordTransition(s, next, stamp(DATE, TIME));
  next = add(s, booking("2", 2));
  s = recordTransition(s, next, stamp(DATE, TIME));
  next = saveBooking(s, booking("10", 10, "23:00"));
  s = recordTransition(s, next, stamp(DATE, TIME));
  s = selectServiceDate(s, DATE, 1380);
  next = applyProposal(s, optimize(s, DATE, 1380));
  s = recordTransition(s, next, stamp(DATE, 1380));
  delete s.serviceTimeline;
  delete s.layoutTime;
  const { repository: r, storage } = repo();
  storage.setItem(r.key, JSON.stringify(s));
  const loaded = r.load(),
    early = selectServiceDate(loaded, DATE, TIME);
  assert.equal(
    assignmentCapacity(
      early,
      early.bookings.find((b) => b.id === "24")!.tables,
    ),
    24,
  );
  assert.equal(validateBookings(early, -Infinity), null);
});
test("A07 full-day calendar cards stay aligned with civil hour labels on DST dates", () => {
  for (const date of ["2026-03-29", "2026-10-25"]) {
    const b = { ...booking("evening"), date, time: "19:30" };
    const event = calendarEvents([b], date, 0, 1440)[0];
    assert.equal(
      eventPositionForTest(event, date, 0, 1440).left,
      (19.5 / 24) * 100,
    );
  }
});
test("A06 the exported previous copy is itself a valid restorable backup", () => {
  const { repository: r } = repo();
  let original = r.load();
  assert.ok(r.save(original));
  const text = backupText(original);
  const changed = {
    ...original,
    revision: original.revision + 1,
    bookings: original.bookings.slice(1),
  };
  assert.ok(r.save(changed));
  r.restore(text);
  assert.deepEqual(parseBackup(r.recoveryBackup()).payload, changed);
});
