import { test } from "node:test";
import assert from "node:assert/strict";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import { applyProposal, optimize, saveBooking, stamp } from "../src/engine";
import {
  bookingArchive,
  bookingSnapshot,
  initializeOperations,
  matchesArchive,
  recordTransition,
  resourceSnapshot,
  saveTeam,
  statistics,
} from "../src/operations";
import type { ArchiveFilter } from "../src/operations";
import type { AppState, Booking, Team } from "../src/types";
import { restaurantConfig } from "../src/restaurant.config";
import { csvCell } from "../src/reporting";
import { ArchiveRepository } from "../src/storage";
import { initializeLayouts } from "../src/layouts";
import { createId } from "../src/id";
const DATE = "2026-10-28",
  NOW = stamp(DATE, "19:30");
const empty = () =>
  initializeOperations({ ...createDemo(DATE), bookings: [] }, NOW);
const b = (patch: Partial<Booking> = {}): Booking => ({
  id: "test",
  name: "Ospite",
  guests: 2,
  date: DATE,
  time: "20:00",
  duration: 90,
  reset: 15,
  status: "confirmed",
  tables: ["T1"],
  zone: "any",
  notes: "",
  ...patch,
});
const filter = (patch: Partial<ArchiveFilter> = {}): ArchiveFilter => ({
  from: "",
  to: "",
  zone: "all",
  waiter: "all",
  query: "",
  status: "all",
  ...patch,
});
function staffed(s = empty()) {
  const team: Team = {
    ...s.team!,
    useWaiters: true,
    waiters: [
      { id: "a", name: "Anna", active: true },
      { id: "b", name: "Bruno", active: true },
    ],
    zones: s.team!.zones.map((z) => ({
      ...z,
      waiterId: z.id === "window" ? "a" : "b",
    })),
  };
  return initializeOperations(
    saveTeam(
      s,
      team,
      s.tables.map((t) => ({
        id: t.id,
        serviceZoneId: t.serviceZoneId,
        waiterId: undefined,
      })),
    ),
    NOW,
  );
}
test("Legacy migration preserves inventory, bookings, geometry and storage schema", () => {
  const legacy = createDemo(DATE),
    copy = structuredClone(legacy),
    s = initializeOperations(legacy, NOW);
  assert.deepEqual(s.bookings, copy.bookings);
  assert.deepEqual(s.room, copy.room);
  assert.equal(s.revision, copy.revision);
  assert.equal(s.schema, 1);
  assert.deepEqual(
    s.tables.map(({ serviceZoneId, ...table }) => table),
    copy.tables,
  );
  assert.equal(s.team?.useWaiters, false);
  assert.equal(s.team?.waiters.length, 0);
  assert.equal(s.history?.filter((e) => e.target === "booking").length, 10);
  assert.ok(s.history?.every((e) => e.action === "imported"));
  assert.deepEqual(legacy, copy);
});
test("Migration is idempotent and preserves imported attribution and timestamps", () => {
  const s = initializeOperations(createDemo(DATE), NOW);
  assert.deepEqual(initializeOperations(s, NOW + 100000), s);
});
test("Client name comes from source configuration while operational settings survive", () => {
  const s = createDemo(DATE);
  s.settings = {
    ...s.settings,
    name: "Nome cambiato nel salvataggio",
    duration: 120,
  };
  const next = initializeOperations(s, NOW);
  assert.equal(next.settings.name, restaurantConfig.name);
  assert.equal(next.settings.duration, 120);
});
test("Local storage round trip preserves team and history without adding imported events", () => {
  const saved = new Map<string, string>();
  const old = globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => saved.set(k, v),
    },
  });
  try {
    const repository = new ArchiveRepository(globalThis.localStorage, {
      active: true,
      generation: 1,
      assert() {},
    });
    repository.load();
    let s = staffed();
    s = recordTransition(s, saveBooking(s, b()), NOW, NOW);
    s = initializeLayouts(s);
    assert.equal(repository.save(s), true);
    const loaded = repository.load();
    assert.deepEqual(loaded, JSON.parse(JSON.stringify(s)));
    assert.ok(saved.has(restaurantConfig.storageKey));
  } finally {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: old,
    });
  }
});
test("Creation, edit, deletion and restoration append versions and do not mutate previous history", () => {
  let s = empty();
  const before = JSON.stringify(s);
  let next = recordTransition(s, saveBooking(s, b()), NOW, NOW + 1);
  assert.equal(JSON.stringify(s), before);
  assert.equal(next.history?.at(-1)?.action, "created");
  s = next;
  next = recordTransition(
    s,
    saveBooking(s, { ...s.bookings[0], notes: "Senza glutine" }),
    NOW,
    NOW + 2,
  );
  assert.equal(next.history?.at(-1)?.before?.booking.notes, "");
  assert.equal(next.history?.at(-1)?.after?.booking.notes, "Senza glutine");
  s = next;
  next = recordTransition(
    s,
    { ...s, bookings: [], revision: s.revision + 1 },
    NOW,
    NOW + 3,
  );
  assert.equal(bookingArchive(next)[0].deleted, true);
  s = next;
  next = recordTransition(s, saveBooking(s, b()), NOW, NOW + 4);
  assert.equal(next.history?.at(-1)?.action, "restored");
  assert.equal(bookingArchive(next)[0].deleted, false);
});
test("A proposal has no history effects until applied; compositions reserve every physical member", () => {
  let s = initializeOperations(createDemo(DATE), NOW);
  const snapshot = JSON.stringify(s.history);
  const p = optimize(s, DATE, 1170);
  assert.equal(JSON.stringify(s.history), snapshot);
  s = recordTransition(s, applyProposal(s, p), NOW, NOW + 1);
  const row = bookingArchive(s).find((r) => r.booking.id === "demo-6")!;
  assert.ok(row.resources.length >= 2);
  assert.deepEqual(
    row.resources.map((r) => r.id).sort(),
    s.assemblies
      .find((g) => g.tableIds.includes(row.booking.tables[0]))!
      .tableIds.slice()
      .sort(),
  );
});
test("Zone waiter inheritance and table override are optional and preserve geometry", () => {
  let s = staffed(),
    before = structuredClone(s.tables);
  assert.equal(resourceSnapshot(s, "T1").waiterName, "Anna");
  s.tables = s.tables.map((t) => (t.id === "T1" ? { ...t, waiterId: "b" } : t));
  assert.equal(resourceSnapshot(s, "T1").waiterName, "Bruno");
  s.team!.useWaiters = false;
  assert.equal(resourceSnapshot(s, "T1").waiterId, undefined);
  s.team!.useZones = false;
  assert.equal(resourceSnapshot(s, "T1").zoneName, "Senza zona");
  assert.deepEqual(
    s.tables.map((t) => ({ x: t.x, y: t.y, w: t.w, h: t.h, seats: t.seats })),
    before.map((t) => ({ x: t.x, y: t.y, w: t.w, h: t.h, seats: t.seats })),
  );
});
test("Completed booking attribution stays frozen after renaming zones and changing waiters", () => {
  let s = staffed();
  s = recordTransition(
    s,
    saveBooking(s, b({ status: "seated" }), NOW),
    NOW,
    NOW + 1,
  );
  s = recordTransition(
    s,
    saveBooking(s, {
      ...s.bookings[0],
      status: "completed",
      endedAt: stamp(DATE, "21:00"),
    }),
    NOW,
    NOW + 2,
  );
  const row = structuredClone(bookingArchive(s)[0]);
  let next = structuredClone(s);
  next.team!.waiters[0].name = "Anna nuova";
  next.team!.zones[0].name = "Terrazza";
  next.tables[0].waiterId = "b";
  next.revision++;
  s = recordTransition(s, next, NOW, NOW + 3);
  assert.deepEqual(bookingArchive(s)[0], row);
  // Even later edits, deletion and restoring this terminal record retain its attribution.
  s = recordTransition(
    s,
    saveBooking(s, { ...s.bookings[0], notes: "Nota storica" }),
    NOW,
    NOW + 4,
  );
  assert.equal(bookingArchive(s)[0].resources[0].waiterName, "Anna");
  const booking = s.bookings[0];
  s = recordTransition(
    s,
    { ...s, bookings: [], revision: s.revision + 1 },
    NOW,
    NOW + 5,
  );
  assert.equal(bookingArchive(s)[0].resources[0].zoneName, "Lato finestre");
  s = recordTransition(s, saveBooking(s, booking), NOW, NOW + 6);
  assert.equal(bookingArchive(s)[0].resources[0].waiterName, "Anna");
});
test("Cancellation clears operational assignment but preserves its last resources in the archive", () => {
  let s = staffed();
  s = recordTransition(s, saveBooking(s, b()), NOW, NOW + 1);
  s = recordTransition(
    s,
    saveBooking(s, { ...s.bookings[0], status: "cancelled" }),
    NOW,
    NOW + 2,
  );
  assert.deepEqual(s.bookings[0].tables, []);
  assert.equal(bookingArchive(s)[0].resources[0].id, "T1");
  assert.equal(bookingArchive(s)[0].resources[0].waiterName, "Anna");
});
test("A team reassignment records both before and after while retaining all bookings and physical tables", () => {
  let s = staffed();
  s = recordTransition(s, saveBooking(s, b()), NOW, NOW + 1);
  const count = s.history!.length;
  const team = structuredClone(s.team!);
  team.zones[0].waiterId = "b";
  const next = recordTransition(
    s,
    saveTeam(
      s,
      team,
      s.tables.map((t) => ({
        id: t.id,
        serviceZoneId: t.serviceZoneId,
        waiterId: t.waiterId,
      })),
    ),
    NOW,
    NOW + 2,
  );
  assert.deepEqual(next.bookings, s.bookings);
  assert.equal(next.tables.length, s.tables.length);
  assert.ok(next.history!.length > count);
  const event = next.history!.find(
    (e) => e.at === NOW + 2 && e.target === "booking",
  )!;
  assert.equal(event.before?.resources[0].waiterName, "Anna");
  assert.equal(event.after?.resources[0].waiterName, "Bruno");
});
test("Team validation rejects missing inventory, unknown assignments, duplicate names and inactive staff", () => {
  const s = staffed(),
    assign = s.tables.map((t) => ({
      id: t.id,
      serviceZoneId: t.serviceZoneId,
      waiterId: t.waiterId,
    }));
  assert.throws(() => saveTeam(s, s.team!, assign.slice(1)), /tavoli/);
  assert.throws(
    () =>
      saveTeam(
        s,
        s.team!,
        assign.map((a) => ({ ...a, serviceZoneId: "missing" })),
      ),
    /valido/,
  );
  const duplicate = structuredClone(s.team!);
  duplicate.waiters[1].name = " ANNA ";
  assert.throws(() => saveTeam(s, duplicate, assign), /distinti/);
  const inactive = structuredClone(s.team!);
  inactive.waiters[0].active = false;
  assert.throws(() => saveTeam(s, inactive, assign), /non attivi/);
});
test("History resource filters match zone, waiter and table on the same physical resource", () => {
  const s = staffed(),
    snapshot = bookingSnapshot(s, b({ tables: ["T1", "T2"] }));
  assert.equal(
    matchesArchive(
      snapshot,
      filter({ zone: "window", waiter: "a", table: "T1" }),
    ),
    true,
  );
  assert.equal(
    matchesArchive(snapshot, filter({ zone: "window", waiter: "b" })),
    false,
  );
  assert.equal(
    matchesArchive(snapshot, filter({ from: DATE, to: DATE, query: "ospite" })),
    true,
  );
  assert.equal(matchesArchive(snapshot, filter({ from: "2026-10-29" })), false);
  assert.equal(
    matchesArchive(
      bookingSnapshot(s, b({ tables: [], status: "pending" })),
      filter({ zone: "none", waiter: "none" }),
    ),
    true,
  );
});
test("Statistics count each booking once, exclude deleted/cancelled rows and split shared responsibility", () => {
  const s = staffed();
  const snapshot = bookingSnapshot(
    s,
    b({ status: "completed", tables: ["T1", "T2"], guests: 4 }),
  );
  const rows = [
    { ...snapshot, deleted: false, imported: false },
    {
      ...bookingSnapshot(s, b({ id: "c", status: "cancelled" })),
      deleted: false,
      imported: false,
    },
    { ...bookingSnapshot(s, b({ id: "d" })), deleted: true, imported: false },
  ];
  const stats = statistics(rows);
  assert.equal(stats.active, 1);
  assert.equal(stats.guests, 4);
  assert.equal(stats.cancelled, 1);
  assert.equal(stats.completed, 1);
  assert.equal(stats.hours[20].bookings, 1);
  assert.equal(
    stats.waiters.reduce((n, w) => n + w.guests, 0),
    4,
  );
  assert.equal(stats.waiters[0].guests, 2);
  assert.equal(
    stats.waiters.reduce((n, w) => n + w.bookings, 0),
    1,
  );
});
test("Forecast reservations do not produce waiter service statistics", () => {
  const s = staffed();
  const stats = statistics([
    { ...bookingSnapshot(s, b()), deleted: false, imported: true },
  ]);
  assert.equal(stats.active, 1);
  assert.equal(stats.waiters.length, 0);
});
test("CSV quotes, newlines and spreadsheet-formula prefixes are escaped", () => {
  assert.equal(csvCell('Nome "ospite"'), '"Nome ""ospite"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell("  +2"), '"\'  +2"');
  assert.equal(csvCell("due\nrighe"), '"due\nrighe"');
});
test("A table can explicitly remain unassigned even when its zone has a waiter", () => {
  const s = staffed();
  s.tables[0].waiterId = null;
  assert.equal(resourceSnapshot(s, "T1").waiterId, undefined);
  const saved = saveTeam(
    s,
    s.team!,
    s.tables.map((t) => ({
      id: t.id,
      serviceZoneId: t.serviceZoneId,
      waiterId: t.waiterId,
    })),
  );
  assert.equal(saved.tables[0].waiterId, null);
  saved.tables[0].waiterId = undefined;
  assert.equal(resourceSnapshot(saved, "T1").waiterName, "Anna");
});
test("UUID fallback works when an HTTP intranet browser omits randomUUID", () => {
  const api = {
    getRandomValues: (bytes: Uint8Array) => {
      bytes.fill(17);
      return bytes;
    },
  } as Crypto;
  const id = createId(api);
  assert.match(
    id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  const real = Array.from({ length: 100 }, () => createId());
  assert.equal(new Set(real).size, 100);
});
