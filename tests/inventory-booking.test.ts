import { test } from "node:test";
import assert from "node:assert/strict";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  assignmentCapacity,
  findAssignment,
  moveTable,
  optimize,
  saveBooking,
  stamp,
  tableState,
  validateBookings,
} from "../src/engine";
import { intersects, seatingSlots, validLayout } from "../src/geometry";
import { saveBookingAndFocus } from "../src/bookingWorkflow";
import { planJoin } from "../src/planner";
import {
  bookingDetailsLocked,
  changeBookingStatus,
  notesForTable,
  positionLocked,
  saveBookingInput,
  setPositionLock,
  stripeColors,
} from "../src/bookingActions";
import {
  addInventoryTable,
  applyInventoryDraft,
  nextTableId,
  removeInventoryTable,
  tableDimensions,
  updateInventoryTable,
} from "../src/inventory";
import {
  bookingArchive,
  initializeOperations,
  recordTransition,
} from "../src/operations";
import { backupText, parseBackup } from "../src/storage";
import type { AppState, Booking, Table } from "../src/types";
const DATE = "2026-10-28",
  TIME = 1170,
  NOW = stamp(DATE, TIME);
const empty = (): AppState => ({ ...createDemo(DATE), bookings: [] });
const b = (patch: Partial<Booking> = {}): Booking => ({
  id: "new",
  name: "Ospite",
  guests: 3,
  date: DATE,
  time: "19:30",
  duration: 90,
  reset: 15,
  status: "pending",
  tables: [],
  zone: "any",
  notes: "",
  ...patch,
});
function oldSix(): AppState {
  const s = empty();
  s.room = { w: 800, h: 800, elements: [] };
  s.tables = [
    {
      id: "A",
      x: 100,
      y: 100,
      w: 100,
      h: 70,
      seats: 4,
      locked: false,
      zone: "inner",
      rotation: 0,
    },
    {
      id: "B",
      x: 200,
      y: 100,
      w: 70,
      h: 70,
      seats: 2,
      locked: false,
      zone: "inner",
      rotation: 0,
    },
  ];
  s.assemblies = [
    { id: "six", tableIds: ["A", "B"], capacity: 6, label: "A + B" },
  ];
  return s;
}

test("the united-table preference survives saving a confirmed booking, history and a backup round trip", () => {
  const initial = oldSix();
  const previous = b({ guests: 4, status: "confirmed", tables: ["A", "B"] });
  initial.bookings = [previous];
  const saved = saveBookingInput(initial, { ...previous, keepTogether: true }, NOW);
  const recorded = recordTransition(initial, saved, NOW);
  const restored = parseBackup(backupText(recorded)).payload;
  assert.equal(restored.bookings[0].keepTogether, true);
  assert.deepEqual(restored.bookings[0].tables, previous.tables);
  const updated = restored.history?.filter((entry) => entry.entityId === previous.id).at(-1);
  assert.equal(updated?.before?.booking.keepTogether, undefined);
  assert.equal(updated?.after?.booking.keepTogether, true);
  const malformed = JSON.parse(backupText(recorded));
  malformed.payload.bookings[0].keepTogether = "true";
  assert.throws(() => parseBackup(JSON.stringify(malformed)), /Gruppo unito/);
});

test("Assignment ranks seat fit before physical unit count and preferred zone", () => {
  const s = oldSix();
  s.assemblies = [];
  s.tables[1] = { ...s.tables[1], x: 400, w: 150, seats: 6, zone: "window" };
  assert.equal(findAssignment(s, b({ zone: "window" }))?.id, "A");
});
test("A free six-seat composition is split so three guests use its four-seat member", () => {
  const s = saveBooking(oldSix(), b());
  assert.equal(s.bookings[0].status, "pending");
  const p = optimize(s, DATE, TIME);
  assert.equal(p.bookings[0].status, "confirmed");
  assert.equal(p.bookings[0].tables.length, 1);
  const next = applyProposal(s, p);
  assert.equal(assignmentCapacity(next, next.bookings[0].tables), 4);
  assert.equal(next.assemblies.length, 0);
  assert.equal(next.tables.length, 2);
  assert.equal(validLayout(next.tables, next.assemblies, 25, next.room), null);
});
test("After 24 guests and an old unused six-seat group, parties of three or four use exactly four seats", () => {
  for (const guests of [3, 4]) {
    let s = empty();
    for (const size of [24, 6]) {
      s = saveBooking(
        s,
        b({ id: `g${size}`, name: `Gruppo ${size}`, guests: size }),
      );
      const p = optimize(s, DATE, TIME);
      assert.ok(p.assigned.includes(`g${size}`));
      s = applyProposal(s, p);
    }
    const large = structuredClone(s.bookings.find((b) => b.id === "g24")!);
    s = changeBookingStatus(s, "g6", "cancelled", NOW);
    s = saveBooking(s, b({ guests }));
    const p = optimize(s, DATE, TIME);
    assert.ok(p.operations.some((op) => op.startsWith("Separa")));
    s = applyProposal(s, p);
    assert.equal(
      assignmentCapacity(s, s.bookings.find((b) => b.id === "new")!.tables),
      4,
    );
    assert.deepEqual(
      s.bookings.find((b) => b.id === "g24"),
      large,
    );
    assert.equal(s.tables.length, 12);
    assert.equal(validateBookings(s), null);
    assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
  }
});
test("Two free two-seat tables are joined in preference to an available single six-seat table", () => {
  const s = empty();
  s.room = { w: 1000, h: 800, elements: [] };
  s.tables = s.tables.slice(0, 3).map((t, i) => ({
    ...t,
    x: 100 + i * 250,
    y: 200,
    seats: i === 2 ? 6 : 2,
    w: i === 2 ? 150 : 70,
  }));
  let next = saveBooking(s, b());
  assert.equal(next.bookings[0].status, "pending");
  next = applyProposal(next, optimize(next, DATE, TIME));
  assert.equal(assignmentCapacity(next, next.bookings[0].tables), 4);
  assert.equal(next.bookings[0].tables.length, 2);
});
test("An old composition needed by a later party is retained when no smaller safe layout exists", () => {
  let s = oldSix();
  s.bookings = [
    b({
      id: "later",
      guests: 6,
      time: "22:00",
      status: "confirmed",
      tables: ["A", "B"],
    }),
  ];
  s = saveBooking(s, b({ duration: 45 }));
  const p = optimize(s, DATE, TIME);
  const next = applyProposal(s, p);
  assert.ok(next.assemblies.some((g) => g.id === "six"));
  assert.deepEqual(next.bookings.find((b) => b.id === "later")!.tables, [
    "A",
    "B",
  ]);
  assert.equal(validateBookings(next), null);
});
test("Occupied or explicitly locked compositions are not separated for a new booking", () => {
  for (const occupied of [true, false]) {
    let s = oldSix();
    if (occupied)
      s.bookings = [
        b({ id: "occupied", status: "seated", guests: 6, tables: ["A", "B"] }),
      ];
    else s.tables[0].locked = true;
    s = saveBooking(s, b());
    const p = optimize(s, DATE, TIME);
    assert.deepEqual(p.assemblies, s.assemblies);
    assert.deepEqual(p.tables, s.tables);
  }
});
test("If the only resource is a six-seat table, the booking remains usable without inventing furniture", () => {
  let s = oldSix();
  s.assemblies = [];
  s.tables = [{ ...s.tables[0], seats: 6, w: 150 }];
  s = saveBooking(s, b());
  assert.equal(s.bookings[0].status, "confirmed");
  assert.equal(s.tables.length, 1);
  assert.equal(assignmentCapacity(s, s.bookings[0].tables), 6);
});
test("Subset search is bounded and works beyond 31 physical units", () => {
  const s = empty();
  s.room = { w: 5000, h: 5000, elements: [] };
  s.tables = Array.from(
    { length: 32 },
    (_, i) =>
      ({
        id: `N${i + 1}`,
        x: 100 + i * 150,
        y: 100,
        w: 70,
        h: 70,
        seats: 2,
        rotation: 0,
        locked: false,
        zone: "inner",
      }) as Table,
  );
  assert.equal(validLayout(s.tables, [], 25, s.room), null);
  const ids = new Set(s.tables.map((t) => t.id)),
    start = Date.now();
  const plan = planJoin(s, b({ guests: 3 }), ids, ids, (c) =>
    validateBookings(c),
  );
  assert.ok(plan);
  assert.ok(Date.now() - start < 3500);
  assert.equal(plan.group.capacity, 4);
});
test("Blank specification has effective defaults; explicit seats drive proportional dimensions", () => {
  assert.deepEqual(tableDimensions({}), { seats: 2, w: 70, h: 70 });
  assert.deepEqual(tableDimensions({ seats: 4 }), { seats: 4, w: 100, h: 70 });
  assert.deepEqual(tableDimensions({ seats: 6, width: 160, height: 80 }), {
    seats: 6,
    w: 160,
    h: 80,
  });
  assert.throws(() => tableDimensions({ seats: 0 }), /Posti/);
  assert.throws(() => tableDimensions({ width: NaN }), /Misure/);
  assert.throws(
    () => tableDimensions({ seats: 12, width: 70, height: 70 }),
    /insufficienti/,
  );
});
test("Four chairs fit the accepted 64 × 60 cm table in either orientation", () => {
  const base = oldSix().tables[0];
  for (const dimensions of [
    { w: 64, h: 60, rotation: 0 },
    { w: 60, h: 64, rotation: 90 },
  ]) {
    const seats = seatingSlots({ ...base, ...dimensions });
    assert.equal(seats.length, 4);
    assert.ok(
      seats.every((seat, i) =>
        seats.slice(i + 1).every((other) => !intersects(seat, other)),
      ),
    );
  }
  assert.deepEqual(
    seatingSlots(base)
      .slice(0, 2)
      .map((seat) => seat.x),
    [base.x + base.w / 3 - 13, base.x + (2 * base.w) / 3 - 13],
  );
});
test("Adding a table preserves all bookings and chooses a valid real-scale position", () => {
  const s = initializeOperations(createDemo(DATE), NOW),
    before = structuredClone(s);
  const next = addInventoryTable(s, {}, "window", DATE, TIME);
  assert.equal(next.tables.length, 13);
  assert.deepEqual(next.bookings, s.bookings);
  assert.equal(next.tables.at(-1)!.seats, 2);
  assert.equal(validLayout(next.tables, next.assemblies, 25, next.room), null);
  assert.deepEqual(s, before);
});
test("A table too large for the room is rejected without changing inventory", () => {
  const s = empty(),
    copy = structuredClone(s);
  assert.throws(
    () =>
      addInventoryTable(s, { width: 1000, height: 1000 }, "any", DATE, TIME),
    /posizione/,
  );
  assert.deepEqual(s, copy);
});
test("Changing optional capacity cannot invalidate a future confirmed booking", () => {
  const s = createDemo(DATE),
    copy = structuredClone(s);
  assert.throws(
    () =>
      updateInventoryTable(
        s,
        "T5",
        { seats: 2, width: 100, height: 70 },
        "window",
        DATE,
        1080,
      ),
    /adatta/,
  );
  assert.deepEqual(s, copy);
});
test("Future bookings and pending resize context prevent physical deletion", () => {
  const s = createDemo(DATE);
  assert.throws(() => removeInventoryTable(s, "T1", DATE, 1080), /Giulia/);
  const next = empty();
  next.bookings = [b({ resizeFrom: ["T12"] })];
  assert.throws(() => removeInventoryTable(next, "T12", DATE, 1080), /Ospite/);
});
test("A free component can be removed; remaining members are separated and remain valid", () => {
  const s = oldSix(),
    next = removeInventoryTable(s, "B", DATE, TIME);
  assert.equal(next.tables.length, 1);
  assert.equal(next.assemblies.length, 0);
  assert.equal(next.tables[0].id, "A");
  assert.equal(validLayout(next.tables, next.assemblies, 25, next.room), null);
});
test("Deleted table history and attribution of earlier reservations remain queryable", () => {
  let s = initializeOperations(empty(), NOW);
  s.bookings = [
    b({
      status: "completed",
      date: "2026-10-20",
      endedAt: stamp("2026-10-20", "21:00"),
      tables: ["T12"],
    }),
  ];
  s = initializeOperations(
    { ...s, historyVersion: undefined, history: [] },
    NOW,
  );
  const next = recordTransition(
    s,
    removeInventoryTable(s, "T12", DATE, TIME),
    NOW,
    NOW + 1,
  );
  assert.ok(
    next.history!.some(
      (e) =>
        e.target === "table" && e.entityId === "T12" && e.action === "deleted",
    ),
  );
  assert.equal(bookingArchive(next)[0].resources[0].id, "T12");
  assert.notEqual(nextTableId(next), "T12");
});
test("Stale and tampered inventory drafts cannot overwrite operational protections", () => {
  const s = empty(),
    draft = addInventoryTable(s, {}, "any", DATE, TIME);
  assert.throws(
    () => applyInventoryDraft({ ...s, revision: 3 }, draft, 0, DATE, TIME),
    /cambiata/,
  );
  s.tables[0].locked = true;
  const wrong = structuredClone(s);
  wrong.tables[0].w += 10;
  assert.throws(
    () => applyInventoryDraft(s, wrong, s.revision, DATE, TIME),
    /bloccato/,
  );
});
test("All service states are selectable without silent reassignment of a confirmed table", () => {
  let s = createDemo(DATE);
  const id = "demo-4",
    tables = [...s.bookings.find((b) => b.id === id)!.tables],
    now = stamp(DATE, "20:00");
  for (const status of [
    "arrived",
    "seated",
    "completed",
    "confirmed",
    "cancelled",
    "pending",
  ] as const) {
    s = changeBookingStatus(s, id, status, now);
    const actual = s.bookings.find((b) => b.id === id)!;
    assert.equal(actual.status, status);
    if (!["pending", "cancelled"].includes(status))
      assert.deepEqual(actual.tables, tables);
    else assert.deepEqual(actual.tables, []);
  }
});
test("Explicit pending releases resources and survives without becoming confirmed again", () => {
  const s = changeBookingStatus(createDemo(DATE), "demo-1", "pending", NOW),
    booking = s.bookings.find((b) => b.id === "demo-1")!;
  assert.equal(booking.status, "pending");
  assert.equal(booking.assignmentPaused, true);
  assert.deepEqual(booking.tables, []);
  assert.equal(tableState("T1", s, DATE, TIME), "free");
});
test("Selecting Confirmed also requests an appropriate physical setup instead of taking a spare six-seat group", () => {
  const s = oldSix();
  s.bookings = [b()];
  const next = changeBookingStatus(s, "new", "confirmed", NOW);
  assert.equal(next.bookings[0].status, "pending");
  assert.deepEqual(next.assemblies, s.assemblies);
  const applied = applyProposal(next, optimize(next, DATE, TIME));
  assert.equal(assignmentCapacity(applied, applied.bookings[0].tables), 4);
});
test("Confirmed form fields are protected while names and notes remain editable", () => {
  const s = createDemo(DATE),
    booking = s.bookings[0];
  assert.equal(bookingDetailsLocked(booking), true);
  for (const patch of [
    { guests: 3 },
    { date: "2026-10-29" },
    { time: "20:00" },
    { duration: 60 },
    { tables: ["T2"] },
  ])
    assert.throws(
      () => saveBookingInput(s, { ...booking, ...patch }, NOW),
      /bloccati/,
    );
  const next = saveBookingInput(
    s,
    { ...booking, name: "Nome corretto", notes: "Allergia" },
    NOW,
  );
  assert.equal(next.bookings[0].notes, "Allergia");
  assert.deepEqual(next.bookings[0].tables, booking.tables);
});
test("After saving pending, service details can be edited and assigned normally", () => {
  let s = changeBookingStatus(createDemo(DATE), "demo-1", "pending", NOW);
  const booking = s.bookings[0];
  assert.equal(bookingDetailsLocked(booking), false);
  s = saveBookingInput(s, { ...booking, guests: 3, time: "23:30" }, NOW);
  assert.equal(s.bookings[0].guests, 3);
  assert.equal(s.bookings[0].status, "confirmed");
  assert.equal(assignmentCapacity(s, s.bookings[0].tables), 4);
});
test("Confirming an edited pending reservation uses the updated turn, duration, party and table", () => {
  const state = empty();
  const original = b({ guests: 2, assignmentPaused: true });
  state.bookings = [original];
  const before = structuredClone(state);
  const edited = {
    ...original,
    date: "2026-10-29",
    time: "23:00",
    guests: 4,
    duration: 120,
    reset: 30,
    tables: ["T5"],
    status: "confirmed" as const,
  };
  const {
    state: saved,
    date,
    time,
  } = saveBookingAndFocus(state, edited, DATE, TIME);
  assert.equal(date, edited.date);
  assert.equal(time, 1380);
  const expected = { ...edited };
  delete expected.assignmentPaused;
  assert.deepEqual(saved.bookings[0], expected);
  assert.equal(validateBookings(saved, -Infinity), null);
  assert.deepEqual(state, before);
});
test("An unavailable edited confirmation leaves the original pending reservation and layout untouched", () => {
  const state = empty();
  const original = b({ guests: 2, assignmentPaused: true });
  state.tables = state.tables.filter((table) => table.id === "T5");
  state.bookings = [
    original,
    b({
      id: "reserved",
      time: "23:00",
      guests: 4,
      tables: ["T5"],
      status: "confirmed",
    }),
  ];
  const before = structuredClone(state);
  assert.throws(
    () =>
      saveBookingAndFocus(
        state,
        {
          ...original,
          time: "23:00",
          guests: 4,
          tables: ["T5"],
          status: "confirmed",
        },
        DATE,
        TIME,
      ),
    /conferma/i,
  );
  assert.deepEqual(state, before);
});
test("A customer can be seated on a table with a later non-overlapping turn", () => {
  const s = changeBookingStatus(
    createDemo(DATE),
    "demo-4",
    "seated",
    stamp(DATE, "20:00"),
  );
  assert.deepEqual(s.bookings.find((b) => b.id === "demo-4")!.tables, ["T6"]);
  assert.equal(s.bookings.find((b) => b.id === "demo-8")!.status, "confirmed");
  assert.equal(tableState("T6", s, DATE, 1200), "occupied");
  assert.equal(validateBookings(s), null);
  const inventory = addInventoryTable(s, {}, "any", DATE, 1200);
  assert.equal(inventory.tables.length, 13);
  assert.equal(
    inventory.bookings.find((b) => b.id === "demo-4")!.status,
    "seated",
  );
});
test("Seating rejects another currently occupying reservation and never moves the assigned table", () => {
  const s = empty();
  s.bookings = [
    b({ id: "a", guests: 2, status: "seated", tables: ["T1"] }),
    b({ id: "b", guests: 2, status: "confirmed", tables: ["T1"] }),
  ];
  assert.throws(() => changeBookingStatus(s, "b", "seated", NOW), /impegnato/);
  assert.deepEqual(s.bookings[1].tables, ["T1"]);
});
test("An occupied position is movable only after explicit unlock; automatic search stays protective", () => {
  let s = empty();
  s.bookings = [b({ guests: 2, status: "seated", tables: ["T1"] })];
  assert.equal(positionLocked(s, "T1", DATE, TIME), true);
  assert.throws(
    () => moveTable(s, "T1", 125, 225, false, DATE, TIME, 1),
    /Sblocca/,
  );
  s = setPositionLock(s, "T1", false);
  assert.equal(positionLocked(s, "T1", DATE, TIME), false);
  const moved = moveTable(s, "T1", 125, 225, false, DATE, TIME, 1);
  assert.equal(moved.tables[0].x, 125);
  assert.equal(moved.bookings[0].status, "seated");
  const next = saveBooking(s, b({ id: "large", guests: 8 })),
    proposal = optimize(next, DATE, TIME);
  assert.deepEqual(
    proposal.tables.find((t) => t.id === "T1"),
    s.tables[0],
  );
});
test("Unlocking any member unlocks the complete composition and keeps collision checks active", () => {
  let s = oldSix();
  s.bookings = [b({ guests: 6, status: "seated", tables: ["A", "B"] })];
  s.tables[0].locked = true;
  s = setPositionLock(s, "B", false);
  assert.ok(s.tables.every((t) => !t.locked && t.manualMoveAllowed));
  assert.equal(positionLocked(s, "A", DATE, TIME), false);
  assert.throws(
    () => moveTable(s, "A", -100, 100, false, DATE, TIME, 1),
    /sedute/,
  );
  const moved = moveTable(s, "A", 100, 125, false, DATE, TIME, 1);
  assert.equal(moved.tables[1].y, 125);
});
test("A new occupancy resets the explicit manual movement override", () => {
  let s = setPositionLock(createDemo(DATE), "T1", false);
  s = changeBookingStatus(s, "demo-1", "seated", NOW);
  assert.equal(s.tables.find((t) => t.id === "T1")!.manualMoveAllowed, false);
  assert.equal(positionLocked(s, "T1", DATE, TIME), true);
});
test("Only explicitly recorded manual preview movements can use an occupied position override", () => {
  let s = empty();
  s.bookings = [b({ guests: 2, status: "seated", tables: ["T1"] })];
  s = setPositionLock(s, "T1", false);
  const preview = optimize(s, DATE, TIME),
    moved = moveTable(s, "T1", 125, 225, false, DATE, TIME, 1);
  assert.throws(
    () => applyProposal(s, { ...preview, tables: moved.tables, moved: ["T1"] }),
    /occupato/,
  );
  const applied = applyProposal(s, {
    ...preview,
    tables: moved.tables,
    moved: ["T1"],
    manualMoved: ["T1"],
  });
  assert.equal(applied.tables[0].x, 125);
  assert.equal(applied.bookings[0].status, "seated");
});
test("Note badges ignore blank, cancelled and unassigned notes and cover every composition member", () => {
  const s = oldSix();
  s.bookings = [
    b({
      id: "note",
      guests: 6,
      status: "confirmed",
      tables: ["A", "B"],
      notes: "Allergia",
    }),
    b({ id: "blank", status: "confirmed", tables: ["A"], notes: "  " }),
    b({
      id: "cancel",
      status: "cancelled",
      tables: ["A"],
      notes: "Non mostrare",
    }),
    b({ id: "pending", notes: "In attesa" }),
  ];
  for (const id of ["A", "B"])
    assert.deepEqual(
      notesForTable(s, id, DATE, TIME).map((b) => b.id),
      ["note"],
    );
});
test("Future service notes are visible before arrival and midnight uses the service date", () => {
  const s = empty();
  s.bookings = [
    b({
      status: "confirmed",
      tables: ["T1"],
      time: "22:00",
      notes: "Compleanno",
    }),
    b({
      id: "late",
      status: "confirmed",
      tables: ["T2"],
      date: "2026-10-29",
      time: "00:30",
      notes: "Senza glutine",
    }),
  ];
  assert.equal(notesForTable(s, "T1", DATE, TIME).length, 1);
  assert.equal(notesForTable(s, "T2", DATE, TIME).length, 1);
  assert.equal(notesForTable(s, "T1", "2026-10-29", TIME).length, 0);
});
test("Stripe colors migrate by default and honor each optional saved color or disabled band", () => {
  const s = empty();
  assert.equal(stripeColors(s).window, "#5c8fd4");
  assert.equal(stripeColors(s).inner, "#9b72bd");
  s.settings.zoneStripes = { window: "#112233", inner: "" };
  assert.equal(stripeColors(s).window, "#112233");
  assert.equal(stripeColors(s).inner, "");
});
