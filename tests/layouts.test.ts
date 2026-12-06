import { test } from "node:test";
import assert from "node:assert/strict";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  bookingTableIds,
  optimize,
  saveBooking,
  stamp,
  tableState,
  validateBookings,
} from "../src/engine";
import {
  captureLayout,
  deleteReservation,
  initializeLayouts,
  refreshDefaultLayout,
  rememberServiceLayout,
  restoreDefaultPositions,
  saveDefaultLayout,
  selectServiceDate,
} from "../src/layouts";
import { validLayout } from "../src/geometry";
import {
  bookingSnapshot,
  initializeOperations,
  recordTransition,
} from "../src/operations";
import { changeBookingStatus } from "../src/bookingActions";
import type { AppState, Booking } from "../src/types";
const DATE = "2026-10-29",
  NEXT = "2026-10-30",
  TIME = 1200;
const empty = () => {
  const s = initializeOperations(createDemo(DATE));
  s.bookings = [];
  return initializeLayouts(s, DATE);
};
const booking = (id: string, guests: number, date = DATE): Booking => ({
  id,
  name: id,
  guests,
  date,
  time: "20:00",
  duration: 90,
  reset: 15,
  status: "pending",
  tables: [],
  zone: "any",
  notes: "",
});
const add = (state: AppState, id: string, guests: number, date = DATE) => {
  let s = saveBooking(state, booking(id, guests, date));
  if (s.bookings.find((b) => b.id === id)!.status === "pending")
    s = applyProposal(s, optimize(s, date, 1080));
  assert.equal(
    s.bookings.find((b) => b.id === id)!.status,
    "confirmed",
    `${id} assigned`,
  );
  return rememberServiceLayout(s);
};
const full = () => {
  let s = empty();
  for (const n of [24, 2, 6]) s = add(s, `p${n}`, n);
  return s;
};
const safe = (s: AppState) => {
  assert.equal(
    validLayout(s.tables, s.assemblies, s.settings.clearance, s.room),
    null,
  );
  assert.equal(validateBookings(s), null);
  assert.equal(s.tables.length, 12);
  assert.equal(new Set(s.tables.map((t) => t.id)).size, 12);
};

test("24 + 2 + 6 fills today; tomorrow has the exact default positions and no old compositions", () => {
  const s = full();
  safe(s);
  assert.equal(
    s.bookings.reduce((n, b) => n + b.guests, 0),
    32,
  );
  assert.ok(
    s.tables.every((t) => tableState(t.id, s, DATE, TIME) === "reserved"),
  );
  const next = selectServiceDate(s, NEXT, TIME);
  safe(next);
  assert.deepEqual(captureLayout(next).positions, s.defaultLayout!.positions);
  assert.equal(next.assemblies.length, 0);
  assert.ok(
    next.tables.every((t) => tableState(t.id, next, NEXT, TIME) === "free"),
  );
  assert.deepEqual(next.bookings, s.bookings);
  const back = selectServiceDate(next, DATE, TIME);
  safe(back);
  assert.deepEqual(back.tables, s.tables);
  assert.deepEqual(back.assemblies, s.assemblies);
});

test("Deleting each booking retains the others and fits all furniture safely; deleting all restores originals", () => {
  for (const order of [
    ["p24", "p2", "p6"],
    ["p6", "p24", "p2"],
    ["p2", "p6", "p24"],
    ["p24", "p6", "p2"],
    ["p6", "p2", "p24"],
    ["p2", "p24", "p6"],
  ]) {
    let s = full();
    const defaults = s.defaultLayout!.positions;
    for (const id of order) {
      const retained = s.bookings.filter((b) => b.id !== id);
      s = deleteReservation(s, id, DATE, TIME);
      safe(s);
      assert.deepEqual(s.bookings, retained);
    }
    assert.equal(s.assemblies.length, 0);
    assert.deepEqual(captureLayout(s).positions, defaults);
    assert.equal(s.layoutNotice, undefined);
  }
});

test("Deleting a moved single restores its exact original position", () => {
  let s = empty();
  s = {
    ...s,
    tables: s.tables.map((t) => (t.id === "T1" ? { ...t, y: 180 } : t)),
    bookings: [
      { ...booking("single", 2), status: "confirmed", tables: ["T1"] },
    ],
  };
  assert.equal(validLayout(s.tables, [], 25, s.room), null);
  s = deleteReservation(s, "single", DATE, TIME);
  assert.deepEqual(captureLayout(s).positions, s.defaultLayout!.positions);
  safe(s);
});

test("A lock blocking another original position forces a safe repack without moving the lock", () => {
  let s = empty();
  const t1 = s.tables.find((t) => t.id === "T1")!,
    t2 = s.tables.find((t) => t.id === "T2")!;
  s = {
    ...s,
    tables: s.tables.map((t) =>
      t.id === "T1"
        ? { ...t, x: t2.x, locked: true }
        : t.id === "T2"
          ? { ...t, x: t1.x }
          : t,
    ),
    bookings: [{ ...booking("two", 2), tables: ["T2"], status: "confirmed" }],
  };
  const locked = structuredClone(s.tables[0]);
  s = deleteReservation(s, "two", DATE, TIME);
  safe(s);
  assert.deepEqual(s.tables[0], locked);
  assert.notEqual(s.tables[1].x, t2.x);
});

test("An occupied unit keeps its position and assignment while freed furniture is restored", () => {
  let s = full();
  s = changeBookingStatus(s, "p6", "seated", stamp(DATE, TIME));
  const b = s.bookings.find((b) => b.id === "p6")!,
    ids = bookingTableIds(s, b),
    original = s.tables.filter((t) => ids.includes(t.id));
  s = deleteReservation(s, "p24", DATE, TIME);
  safe(s);
  assert.deepEqual(
    s.tables.filter((t) => ids.includes(t.id)),
    original,
  );
  assert.deepEqual(
    s.bookings.find((b) => b.id === "p6"),
    b,
  );
});

test("Open occupations carry across days without restoring furniture through seated guests", () => {
  let s = full();
  s = changeBookingStatus(s, "p24", "seated", stamp(DATE, TIME));
  s = rememberServiceLayout(s);
  const ids = s.bookings.find((b) => b.id === "p24")!.tables,
    original = s.tables.filter((t) => ids.includes(t.id));
  const next = selectServiceDate(s, NEXT, TIME);
  safe(next);
  assert.deepEqual(
    next.tables.filter((t) => ids.includes(t.id)),
    original,
  );
  assert.ok(ids.every((id) => tableState(id, next, NEXT, TIME) === "occupied"));
});

test("Tomorrow bookings are independent of today compositions, including table expansion and snapshots", () => {
  let s = full();
  const old = s.bookings.find((b) => b.id === "p24")!,
    oldIds = bookingTableIds(s, old);
  s = selectServiceDate(s, NEXT, TIME);
  s = add(s, "tomorrow", 2, NEXT);
  const b = s.bookings.find((b) => b.id === "tomorrow")!;
  assert.equal(b.tables.length, 1);
  assert.equal(bookingSnapshot(s, b).resources.length, 1);
  s = selectServiceDate(s, DATE, TIME);
  safe(s);
  assert.deepEqual(bookingTableIds(s, old), oldIds);
  assert.equal(bookingSnapshot(s, b).resources.length, 1);
  const again = selectServiceDate(s, NEXT, TIME);
  safe(again);
  assert.equal(bookingSnapshot(again, old).resources.length, oldIds.length);
});

test("Navigation does not create fake history movements; reload retains separate layouts", () => {
  let s = recordTransition(empty(), full(), stamp(DATE, TIME));
  const history = structuredClone(s.history),
    today = captureLayout(s);
  s = selectServiceDate(s, NEXT, TIME);
  assert.deepEqual(s.history, history);
  s = initializeLayouts(JSON.parse(JSON.stringify(s)));
  s = selectServiceDate(s, DATE, TIME);
  assert.deepEqual(captureLayout(s), today);
  assert.deepEqual(
    JSON.parse(JSON.stringify(s.history)),
    JSON.parse(JSON.stringify(history)),
  );
});

test("Custom saved default positions are reused instead of hardcoded demo coordinates", () => {
  let s = empty();
  s = { ...s, tables: s.tables.map((t) => ({ ...t, y: t.y - 15 })) };
  s = saveDefaultLayout(s);
  const defaults = captureLayout(s).positions;
  s = add(s, "big", 24);
  s = selectServiceDate(s, NEXT, TIME);
  safe(s);
  assert.deepEqual(captureLayout(s).positions, defaults);
});

test("Migration recovers the original custom layout from immutable table history", () => {
  let s = empty();
  s = {
    ...s,
    tables: s.tables.map((t) => ({ ...t, y: t.y - 15 })),
    history: undefined,
    historyVersion: undefined,
  };
  s = initializeOperations(s);
  const defaults = captureLayout(s).positions;
  s = add(s, "big", 24);
  delete s.defaultLayout;
  delete s.serviceLayouts;
  delete s.layoutDate;
  s = initializeLayouts(s, DATE);
  assert.deepEqual(s.defaultLayout!.positions, defaults);
  const next = selectServiceDate(s, NEXT, TIME);
  safe(next);
  assert.deepEqual(captureLayout(next).positions, defaults);
});

test("An impossible split keeps the last valid composition and explains why it cannot reset", () => {
  let s = empty();
  s.room = { w: 350, h: 200, elements: [] };
  s.tables = s.tables
    .filter((t) => ["T5", "T6", "T7"].includes(t.id))
    .map((t, i) => ({ ...t, h: 100, x: 25 + i * 100, y: 25 }));
  s.assemblies = [
    { id: "tight", tableIds: ["T5", "T6", "T7"], capacity: 12, label: "tight" },
  ];
  s.defaultLayout = {
    positions: s.tables.map(({ id, x, y, rotation }) => ({
      id,
      x,
      y,
      rotation,
    })),
    assemblies: [],
  };
  s.bookings = [
    {
      ...booking("tight", 12),
      status: "confirmed",
      tables: ["T5", "T6", "T7"],
    },
  ];
  const before = structuredClone(s.tables);
  const next = deleteReservation(s, "tight", DATE, TIME);
  assert.ok(next.layoutNotice);
  assert.deepEqual(next.tables, before);
  assert.deepEqual(next.assemblies, s.assemblies);
  assert.equal(validLayout(next.tables, next.assemblies, 25, next.room), null);
});

test("Changed room obstacles are validated when reusing a cached or default layout", () => {
  let s = empty();
  s = selectServiceDate(s, NEXT, TIME);
  s = selectServiceDate(s, DATE, TIME);
  const room = {
    ...s.room!,
    elements: [
      ...s.room!.elements,
      {
        id: "new",
        kind: "fixed" as const,
        label: "Armadio",
        x: 100,
        y: 225,
        w: 70,
        h: 70,
      },
    ],
  };
  const adjusted = { ...s, room };
  const tables = awaitlessRepack(adjusted);
  const next = refreshDefaultLayout(s, { ...adjusted, tables });
  assert.equal(validLayout(next.tables, next.assemblies, 25, room), null);
  const tomorrow = selectServiceDate(next, NEXT, TIME);
  safe(tomorrow);
  assert.equal(
    validLayout(tomorrow.tables, tomorrow.assemblies, 25, room),
    null,
  );
});
import { planRoomTables } from "../src/planner";
function awaitlessRepack(s: AppState) {
  const result = planRoomTables(s, new Set());
  assert.ok(result);
  return result;
}

test("After-midnight bookings stay with the preceding service and do not contaminate the next evening", () => {
  let s = empty();
  s = add(s, "late", 8);
  s = {
    ...s,
    bookings: s.bookings.map((b) => ({ ...b, date: NEXT, time: "00:30" })),
  };
  s = rememberServiceLayout(s);
  const next = selectServiceDate(s, NEXT, 1080);
  safe(next);
  assert.equal(next.assemblies.length, 0);
  assert.deepEqual(captureLayout(next).positions, s.defaultLayout!.positions);
});

test("Confirmed future turns remain assigned when deleting an earlier booking on the same composition", () => {
  let s = add(empty(), "early", 8);
  const first = s.bookings[0];
  s = {
    ...s,
    bookings: [first, { ...first, id: "late", name: "late", time: "22:00" }],
  };
  const next = deleteReservation(s, "early", DATE, TIME);
  safe(next);
  assert.deepEqual(next.bookings[0].tables, first.tables);
  assert.equal(next.assemblies.length, 1);
});

test("A locked composition keeps its entire footprint when switching to tomorrow", () => {
  let s = full();
  const group = s.assemblies[0];
  s = {
    ...s,
    tables: s.tables.map((t) =>
      group.tableIds.includes(t.id) ? { ...t, locked: true } : t,
    ),
  };
  const original = s.tables.filter((t) => group.tableIds.includes(t.id)),
    next = selectServiceDate(s, NEXT, TIME);
  safe(next);
  assert.deepEqual(
    next.tables.filter((t) => group.tableIds.includes(t.id)),
    original,
  );
  assert.deepEqual(next.bookings, s.bookings);
});

test("An unplaceable new day rejects navigation without mutating the last safe scene", () => {
  let s = empty();
  s.room = { w: 350, h: 200, elements: [] };
  s.tables = s.tables
    .filter((t) => ["T5", "T6", "T7"].includes(t.id))
    .map((t, i) => ({ ...t, h: 100, x: 25 + i * 100, y: 25 }));
  s.assemblies = [
    { id: "tight", tableIds: ["T5", "T6", "T7"], capacity: 12, label: "tight" },
  ];
  s.defaultLayout = {
    positions: s.tables.map(({ id, x, y, rotation }) => ({
      id,
      x,
      y,
      rotation,
    })),
    assemblies: [],
  };
  s.serviceLayouts = {};
  const original = structuredClone(s);
  assert.throws(() => selectServiceDate(s, NEXT, TIME), /disposizione sicura/);
  assert.deepEqual(s, original);
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
});

test("A real operation tomorrow does not rewrite attribution or positions of a different service", () => {
  let s = full();
  const before = bookingSnapshot(s, s.bookings.find((b) => b.id === "p24")!);
  s = selectServiceDate(s, NEXT, TIME);
  const changed = {
    ...s,
    tables: s.tables.map((t) => (t.id === "T1" ? { ...t, y: t.y - 10 } : t)),
  };
  s = recordTransition(s, changed, stamp(NEXT, TIME));
  assert.deepEqual(
    bookingSnapshot(s, s.bookings.find((b) => b.id === "p24")!),
    before,
  );
  assert.equal(
    s.history!.filter((e) => e.target === "booking" && e.entityId === "p24")
      .length,
    0,
  );
});

import {
  addInventoryTable,
  applyInventoryDraft,
  removeInventoryTable,
} from "../src/inventory";
test("Adding and removing furniture updates the reusable default and never revives deleted tables", () => {
  let s = empty();
  const draft = addInventoryTable(s, {}, "any", DATE, TIME);
  s = applyInventoryDraft(s, draft, s.revision, DATE, TIME);
  assert.equal(s.defaultLayout!.positions.length, 13);
  s = selectServiceDate(s, NEXT, TIME);
  assert.equal(s.tables.length, 13);
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
  const removed = removeInventoryTable(s, "T13", NEXT, TIME);
  s = applyInventoryDraft(s, removed, s.revision, NEXT, TIME);
  assert.equal(s.defaultLayout!.positions.length, 12);
  s = selectServiceDate(s, DATE, TIME);
  safe(s);
  assert.ok(!s.tables.some((t) => t.id === "T13"));
});
