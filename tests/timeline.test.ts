import { test } from "node:test";
import assert from "node:assert/strict";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  bookingTableIds,
  optimize,
  stamp,
  tableState,
  validateBookings,
} from "../src/engine";
import {
  captureLayout,
  initializeLayouts,
  rememberServiceLayout,
  selectServiceDate,
} from "../src/layouts";
import { saveBookingAndFocus } from "../src/bookingWorkflow";
import {
  bookingSnapshot,
  initializeOperations,
  recordTransition,
} from "../src/operations";
import { changeBookingStatus, setPositionLock } from "../src/bookingActions";
import { validLayout } from "../src/geometry";
import type { AppState, Booking } from "../src/types";
const DATE = "2026-10-29";
const empty = () => {
  const s = createDemo(DATE);
  s.bookings = [];
  return selectServiceDate(
    initializeLayouts(initializeOperations(s)),
    DATE,
    1170,
  );
};
const booking = (id: string, guests: number, time = "19:30"): Booking => ({
  id,
  name: id,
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
function add(s: AppState, b: Booking) {
  const f = saveBookingAndFocus(s, b, DATE, s.layoutTime ?? 1170);
  s = rememberServiceLayout(f.state);
  const p = optimize(s, DATE, f.time);
  return p.assigned.includes(b.id)
    ? rememberServiceLayout(applyProposal(s, p))
    : s;
}
const initial = () => {
  let s = add(empty(), booking("big", 24));
  s = add(s, booking("pair", 2));
  return add(s, booking("ten", 10));
};
const safe = (s: AppState) => {
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
  assert.equal(validateBookings(s), null);
  assert.equal(s.tables.length, 12);
};
function late(s = initial()) {
  const b = s.bookings.find((b) => b.id === "ten")!,
    f = saveBookingAndFocus(s, { ...b, time: "23:00" }, DATE, 1170);
  assert.equal(f.time, 1380);
  assert.equal(f.state.layoutTime, 1380);
  const p = optimize(f.state, DATE, 1380);
  assert.ok(p.assigned.includes("ten"));
  return rememberServiceLayout(applyProposal(f.state, p));
}

test("24 + 2 + 10 is impossible at 19:30; changing the ten to 23 selects that time and permits reconfiguration", () => {
  const s = initial();
  assert.equal(s.bookings.find((b) => b.id === "ten")!.status, "pending");
  assert.equal(
    s.tables.filter((t) => tableState(t.id, s, DATE, 1170) === "free").length,
    3,
  );
  const earlier = captureLayout(s),
    next = late(s);
  safe(next);
  assert.equal(next.bookings.find((b) => b.id === "ten")!.status, "confirmed");
  assert.notDeepEqual(captureLayout(next).positions, earlier.positions);
  const back = selectServiceDate(next, DATE, 1170);
  safe(back);
  assert.deepEqual(captureLayout(back), earlier);
  assert.equal(
    back.tables.filter((t) => tableState(t.id, back, DATE, 1170) === "free")
      .length,
    3,
  );
  assert.deepEqual(
    captureLayout(selectServiceDate(back, DATE, 1380)),
    captureLayout(next),
  );
});

test("Earlier bookings keep their original resources and positions after a later layout is approved", () => {
  const s = initial(),
    b = s.bookings.find((b) => b.id === "big")!,
    before = bookingSnapshot(s, b),
    next = late(s);
  assert.deepEqual(bookingSnapshot(next, b), before);
  assert.deepEqual(bookingTableIds(next, b), b.tables);
  assert.equal(
    bookingSnapshot(next, next.bookings.find((b) => b.id === "ten")!).resources
      .length,
    next.bookings.find((b) => b.id === "ten")!.tables.length,
  );
});

test("Timeline survives JSON reload, midnight navigation and changing service date", () => {
  let s = late();
  const lateLayout = captureLayout(s);
  s = initializeLayouts(JSON.parse(JSON.stringify(s)));
  s = selectServiceDate(s, DATE, 1170);
  const early = captureLayout(s);
  s = selectServiceDate(s, "2026-10-30", 1170);
  assert.equal(s.assemblies.length, 0);
  s = selectServiceDate(s, DATE, 1440);
  assert.deepEqual(captureLayout(s), lateLayout);
  s = selectServiceDate(s, DATE, 1170);
  assert.deepEqual(captureLayout(s), early);
  safe(s);
});

test("Time navigation does not add fake table movements or overwrite either saved turn", () => {
  let s = late();
  const before = JSON.stringify(s.serviceTimeline),
    history = JSON.stringify(s.history);
  for (const m of [1170, 1200, 1320, 1380, 1440, 1170])
    s = selectServiceDate(s, DATE, m);
  assert.equal(JSON.stringify(s.serviceTimeline), before);
  assert.equal(JSON.stringify(s.history), history);
  safe(s);
});

test("Editing notes preserves the viewed time while editing the booking hour focuses the exact new time", () => {
  let s = initial();
  const b = s.bookings.find((b) => b.id === "ten")!;
  const notes = saveBookingAndFocus(s, { ...b, notes: "Nota" }, DATE, 1200);
  assert.equal(notes.time, 1200);
  const changed = saveBookingAndFocus(
    notes.state,
    { ...b, time: "23:15" },
    DATE,
    1200,
  );
  assert.equal(changed.time, 1395);
  assert.equal(changed.state.layoutTime, 1395);
  const midnight = saveBookingAndFocus(
    s,
    { ...b, date: "2026-10-30", time: "00:30" },
    DATE,
    1170,
  );
  assert.equal(midnight.date, DATE);
  assert.equal(midnight.time, 1470);
});

test("An open actual occupation is still unavailable at 23 even after its expected end", () => {
  let s = initial();
  s = changeBookingStatus(s, "big", "seated", stamp(DATE, 1170));
  s = rememberServiceLayout(s);
  const b = s.bookings.find((b) => b.id === "ten")!,
    f = saveBookingAndFocus(s, { ...b, time: "23:00" }, DATE, 1170),
    p = optimize(f.state, DATE, 1380);
  assert.ok(p.unresolved.includes("ten"));
  assert.deepEqual(p.tables, f.state.tables);
  safe(f.state);
});

test("The previous turn can still be viewed after locking a different later composition", () => {
  const initialState = initial(),
    earlier = captureLayout(initialState);
  let s = late(initialState);
  s = setPositionLock(
    s,
    s.bookings.find((b) => b.id === "ten")!.tables[0],
    true,
  );
  s = rememberServiceLayout(s);
  s = selectServiceDate(s, DATE, 1170);
  safe(s);
  assert.deepEqual(captureLayout(s), earlier);
});

test("An earlier unapproved proposal cannot overwrite the later selected time", () => {
  const s = initial(),
    p = optimize(s, DATE, 1170),
    moved = selectServiceDate(s, DATE, 1380);
  assert.throws(() => applyProposal(moved, p, DATE, 1380), /cambiata|cambiato/);
});

test("Migrating a v13 save keeps its current valid scene, assignments and default positions", () => {
  const s = initial();
  delete s.serviceTimeline;
  delete s.layoutTime;
  const geometry = captureLayout(s),
    bookings = structuredClone(s.bookings),
    defaults = structuredClone(s.defaultLayout);
  const migrated = initializeLayouts(s);
  assert.deepEqual(captureLayout(migrated), geometry);
  assert.deepEqual(migrated.bookings, bookings);
  assert.deepEqual(migrated.defaultLayout, defaults);
  const next = late(migrated);
  safe(next);
  assert.deepEqual(
    captureLayout(selectServiceDate(next, DATE, 1170)),
    geometry,
  );
});

test("Recording a later geometry change does not create an attribution change for the earlier party", () => {
  const s = initial(),
    f = saveBookingAndFocus(
      s,
      { ...s.bookings.find((b) => b.id === "ten")!, time: "23:00" },
      DATE,
      1170,
    );
  const before = rememberServiceLayout(f.state),
    p = optimize(before, DATE, 1380),
    next = recordTransition(
      before,
      applyProposal(before, p),
      stamp(DATE, 1380),
    );
  assert.equal(
    next.history!.filter((e) => e.target === "booking" && e.entityId === "big")
      .length,
    0,
  );
});

test("A v13 save already overwritten at 23 recovers the 19:30 composition from recorded history", () => {
  const base = empty(),
    early = initial(),
    earlyLayout = captureLayout(early);
  let s = recordTransition(base, early, stamp(DATE, 1170));
  const f = saveBookingAndFocus(
    s,
    { ...s.bookings.find((b) => b.id === "ten")!, time: "23:00" },
    DATE,
    1170,
  );
  s = recordTransition(s, f.state, stamp(DATE, 1380));
  s = recordTransition(
    s,
    applyProposal(s, optimize(s, DATE, 1380)),
    stamp(DATE, 1380),
  );
  const current = captureLayout(s);
  delete s.serviceTimeline;
  delete s.layoutTime;
  const migrated = initializeLayouts(JSON.parse(JSON.stringify(s)));
  const back = selectServiceDate(migrated, DATE, 1170);
  safe(back);
  assert.deepEqual(captureLayout(back).positions, earlyLayout.positions);
  assert.deepEqual(back.assemblies, earlyLayout.assemblies);
  assert.deepEqual(captureLayout(selectServiceDate(back, DATE, 1380)), current);
});

test("Tables cannot be reused before reset ends; at its exact end a new turn becomes feasible", () => {
  let s = initial();
  const b = s.bookings.find((b) => b.id === "ten")!;
  let f = saveBookingAndFocus(s, { ...b, time: "21:00" }, DATE, 1170);
  assert.ok(optimize(f.state, DATE, f.time).unresolved.includes("ten"));
  f = saveBookingAndFocus(
    f.state,
    { ...f.state.bookings.find((b) => b.id === "ten")!, time: "21:15" },
    DATE,
    f.time,
  );
  const p = optimize(f.state, DATE, f.time);
  assert.ok(p.assigned.includes("ten"));
  s = applyProposal(f.state, p);
  safe(s);
});

test("Three distinct turns retain their own geometry, including a middle change before the last turn", () => {
  let s = late();
  const last = captureLayout(s),
    early = captureLayout(selectServiceDate(s, DATE, 1170));
  s = selectServiceDate(s, DATE, 1290);
  s = add(s, { ...booking("middle", 6, "21:30"), duration: 60 });
  const middle = captureLayout(s);
  assert.equal(s.bookings.find((b) => b.id === "middle")!.status, "confirmed");
  s = selectServiceDate(s, DATE, 1170);
  assert.deepEqual(captureLayout(s), early);
  safe(s);
  s = selectServiceDate(s, DATE, 1290);
  assert.deepEqual(captureLayout(s), middle);
  safe(s);
  s = selectServiceDate(s, DATE, 1380);
  assert.deepEqual(captureLayout(s), last);
  safe(s);
});

test("A booking cannot straddle a saved turn that dismantles its required composition", () => {
  let s = late();
  s = selectServiceDate(s, DATE, 1290);
  const before = JSON.stringify(s.serviceTimeline);
  const b = { ...booking("across", 6, "21:30"), duration: 90 };
  const f = saveBookingAndFocus(s, b, DATE, 1290),
    p = optimize(f.state, DATE, 1290);
  assert.ok(p.unresolved.includes("across"));
  assert.equal(JSON.stringify(f.state.serviceTimeline), before);
  safe(f.state);
});
