import { test } from "node:test";
import assert from "node:assert/strict";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  assignmentCapacity,
  bookingServiceDate,
  effectiveTableIds,
  moveTable,
  optimize,
  resourceFree,
  saveBooking,
  serviceDateTime,
  tableState,
  validateBookings,
} from "../src/engine";
import { validLayout } from "../src/geometry";
import { planSeparate } from "../src/planner";
import type { Booking } from "../src/types";

const DATE = "2026-10-28";
const empty = () => {
  const s = createDemo(DATE);
  s.bookings = [];
  return s;
};
const booking = (patch: Partial<Booking> = {}): Booking => ({
  id: "new",
  name: "Verifica",
  guests: 2,
  date: DATE,
  time: "20:00",
  duration: 90,
  reset: 15,
  status: "pending",
  tables: [],
  zone: "any",
  notes: "",
  ...patch,
});
const assembled = () => {
  const s = empty();
  s.bookings = [booking({ guests: 15 })];
  return applyProposal(s, optimize(s, DATE, 1080));
};

test("New bookings after midnight use the next calendar day, including month, year and leap boundaries", () => {
  for (const [date, next] of [
    ["2026-10-28", "2026-10-29"],
    ["2026-10-31", "2026-11-01"],
    ["2026-12-31", "2027-01-01"],
    ["2028-02-28", "2028-02-29"],
  ]) {
    assert.deepEqual(serviceDateTime(date, 1470), {
      date: next,
      time: "00:30",
    });
    assert.equal(bookingServiceDate({ date: next, time: "00:30" }), date);
  }
  assert.deepEqual(serviceDateTime(DATE, 1439), { date: DATE, time: "23:59" });
  assert.deepEqual(serviceDateTime(DATE, 1440), {
    date: "2026-10-29",
    time: "00:00",
  });
  assert.equal(bookingServiceDate({ date: DATE, time: "20:00" }), DATE);
});

test("After-midnight requests remain in the evening service and can be assigned there", () => {
  const s = empty();
  s.bookings = [booking({ guests: 8, ...serviceDateTime(DATE, 1470) })];
  const p = optimize(s, DATE, 1470);
  assert.ok(p.assigned.includes("new"));
  const next = applyProposal(s, p, DATE, 1470),
    b = next.bookings[0];
  assert.equal(b.date, "2026-10-29");
  assert.equal(b.time, "00:30");
  assert.equal(bookingServiceDate(b), DATE);
  assert.equal(validateBookings(next), null);
  assert.equal(optimize(s, "2026-10-29", 1080).assigned.length, 0);
});

test("Changing the booking time recalculates the best assignment and releases the previous table and slot", () => {
  let s = saveBooking(
    empty(),
    booking({ status: "confirmed", tables: ["T2"] }),
  );
  assert.deepEqual(s.bookings[0].tables, ["T2"]);
  s = saveBooking(s, { ...s.bookings[0], time: "22:00" });
  assert.deepEqual(s.bookings[0].tables, ["T1"]);
  assert.equal(tableState("T2", s, DATE, 1200), "free");
  assert.equal(tableState("T2", s, DATE, 1320), "free");
  const reused = saveBooking(
    s,
    booking({ id: "replacement", tables: ["T2"], status: "confirmed" }),
  );
  assert.deepEqual(
    reused.bookings.find((b) => b.id === "replacement")!.tables,
    ["T2"],
  );
  assert.equal(validateBookings(reused), null);
});

test("A booking moved to a full time slot stays pending without retaining its old assignment", () => {
  const s = empty();
  s.tables = s.tables.filter((t) => ["T1", "T2"].includes(t.id));
  s.bookings = [
    booking({ status: "confirmed", tables: ["T1"], duration: 30, reset: 0 }),
    booking({ id: "a", time: "21:00", status: "confirmed", tables: ["T1"] }),
    booking({ id: "b", time: "21:00", status: "confirmed", tables: ["T2"] }),
  ];
  const next = saveBooking(s, { ...s.bookings[0], time: "21:00" });
  assert.equal(next.bookings[0].status, "pending");
  assert.deepEqual(next.bookings[0].tables, []);
  assert.equal(tableState("T1", next, DATE, 1200), "free");
  assert.equal(optimize(next, DATE, 1080).unresolved.includes("new"), true);
  assert.equal(validateBookings(next), null);
});

test("Date, duration and reset changes also recheck the complete reservation interval", () => {
  for (const patch of [
    { date: "2026-10-29" },
    { duration: 120 },
    { reset: 45 },
  ]) {
    const s = empty();
    s.bookings = [booking({ status: "confirmed", tables: ["T2"] })];
    const next = saveBooking(s, { ...s.bookings[0], ...patch });
    assert.deepEqual(next.bookings[0].tables, ["T1"]);
    assert.equal(validateBookings(next), null);
  }
});

test("An old proposal cannot be applied at another view time or service date", () => {
  const s = empty();
  s.bookings = [booking({ guests: 8 })];
  const p = optimize(s, DATE, 1080);
  assert.throws(() => applyProposal(s, p, DATE, 1200), /orario.*cambiato/i);
  assert.throws(
    () => applyProposal(s, p, "2026-10-29", 1080),
    /orario.*cambiato/i,
  );
  assert.equal(s.assemblies.length, 0);
});

test("Replanning at the new view time preserves tables that became occupied", () => {
  const s = empty();
  s.bookings = [
    booking({ guests: 8, time: "18:00", duration: 60 }),
    booking({ id: "later", time: "20:00", status: "seated", tables: ["T6"] }),
  ];
  const before = optimize(s, DATE, 1080);
  assert.ok(before.assigned.includes("new"));
  assert.notDeepEqual(
    before.tables.find((t) => t.id === "T6"),
    s.tables.find((t) => t.id === "T6"),
  );
  const after = optimize(s, DATE, 1200);
  assert.deepEqual(
    after.tables.find((t) => t.id === "T6"),
    s.tables.find((t) => t.id === "T6"),
  );
  assert.throws(() => applyProposal(s, before, DATE, 1200), /ricalcola/);
  const applied = applyProposal(s, after, DATE, 1200);
  assert.deepEqual(
    applied.bookings.find((b) => b.id === "later"),
    s.bookings[1],
  );
  assert.equal(validateBookings(applied), null);
});

test("Even a proposal with matching context cannot move a currently occupied table", () => {
  const s = empty();
  s.bookings = [booking({ status: "seated", tables: ["T1"] })];
  const p = optimize(s, DATE, 1200);
  p.tables = p.tables.map((t) => (t.id === "T1" ? { ...t, x: t.x + 1 } : t));
  assert.throws(() => applyProposal(s, p, DATE, 1200), /occupato o bloccato/);
});

test("After reduction, every surplus table is independent, manually movable and reusable at the same time", () => {
  let s = assembled();
  const former = [...s.assemblies[0].tableIds];
  s = saveBooking(s, { ...s.bookings[0], guests: 4 });
  const p = optimize(s, DATE, 1080);
  s = applyProposal(s, p);
  const b = s.bookings[0],
    spare = former.filter((id) => !b.tables.includes(id));
  assert.ok(spare.length >= 3);
  assert.equal(s.assemblies.length, 0);
  assert.equal(b.resizeFrom, undefined);
  for (const id of spare) {
    assert.deepEqual(effectiveTableIds([id], s.assemblies), [id]);
    assert.equal(tableState(id, s, DATE, 1200), "free");
    assert.equal(
      resourceFree([id], booking({ id: "other" }), s.bookings, s.assemblies),
      true,
    );
    const t = s.tables.find((t) => t.id === id)!;
    let moved = false;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      try {
        const next = moveTable(s, id, t.x + dx, t.y + dy, false, DATE, 1200, 1);
        assert.deepEqual(next.bookings, s.bookings);
        moved = true;
        break;
      } catch {}
    }
    assert.equal(moved, true, `${id} must move independently`);
  }
  const reused = saveBooking(
    s,
    booking({
      id: "other",
      guests: s.tables.find((t) => t.id === spare[0])!.seats,
      tables: [spare[0]],
      status: "confirmed",
    }),
  );
  assert.deepEqual(reused.bookings.find((b) => b.id === "other")!.tables, [
    spare[0],
  ]);
  assert.equal(validateBookings(reused), null);
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
});

test("Reduction detaches surplus tables from a locked member without inheriting its lock", () => {
  let s = assembled();
  const group = s.assemblies[0],
    locked = s.tables.find((t) => t.id === group.tableIds[0])!;
  locked.locked = true;
  s = saveBooking(s, { ...s.bookings[0], guests: 4 });
  s = applyProposal(s, optimize(s, DATE, 1080));
  assert.equal(s.assemblies.length, 0);
  assert.deepEqual(
    s.tables.find((t) => t.id === locked.id),
    locked,
  );
  for (const id of group.tableIds.filter(
    (id) => id !== locked.id && !s.bookings[0].tables.includes(id),
  )) {
    assert.equal(s.tables.find((t) => t.id === id)!.locked, false);
    assert.deepEqual(effectiveTableIds([id], s.assemblies), [id]);
    assert.equal(tableState(id, s, DATE, 1200), "free");
  }
});

test("Repeated reduction and a later time change leave no stale booking resources", () => {
  let s = assembled();
  for (const guests of [9, 4]) {
    s = saveBooking(s, { ...s.bookings[0], guests });
    s = applyProposal(s, optimize(s, DATE, 1080));
  }
  const old = s.bookings[0].tables[0];
  s = saveBooking(s, { ...s.bookings[0], time: "22:00" });
  assert.equal(s.assemblies.length, 0);
  assert.equal(s.bookings[0].resizeFrom, undefined);
  assert.equal(tableState(old, s, DATE, 1200), "free");
  assert.equal(assignmentCapacity(s, s.bookings[0].tables), 4);
  assert.equal(validateBookings(s), null);
});

test("Reduction can relocate other free furniture when the original footprint cannot release every component", () => {
  const s = empty();
  s.room = { w: 400, h: 300, elements: [] };
  s.tables = s.tables
    .filter((t) => ["T5", "T6", "T7", "T8"].includes(t.id))
    .map((t, i) => ({
      ...t,
      h: 100,
      x: i < 3 ? 25 + i * 100 : 150,
      y: i < 3 ? 25 : 175,
    }));
  const group = {
    id: "tight",
    tableIds: ["T5", "T6", "T7"],
    capacity: 12,
    label: "T5 + T6 + T7",
  };
  s.assemblies = [group];
  s.bookings = [
    booking({ guests: 12, status: "confirmed", tables: group.tableIds }),
  ];
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
  assert.equal(
    planSeparate(s, group),
    null,
    "local separation alone cannot fit",
  );
  const pending = saveBooking(s, { ...s.bookings[0], guests: 4 }),
    p = optimize(pending, DATE, 1080);
  assert.ok(p.assigned.includes("new"));
  assert.ok(p.moved.includes("T8"));
  const next = applyProposal(pending, p);
  assert.equal(next.assemblies.length, 0);
  assert.equal(assignmentCapacity(next, next.bookings[0].tables), 4);
  assert.equal(validLayout(next.tables, [], 25, next.room), null);
});

test("An impossible separation stays pending instead of retaining a supersized assignment", () => {
  const s = empty();
  s.room = { w: 350, h: 200, elements: [] };
  s.tables = s.tables
    .filter((t) => ["T5", "T6", "T7"].includes(t.id))
    .map((t, i) => ({ ...t, h: 100, x: 25 + i * 100, y: 25 }));
  const group = {
    id: "tight",
    tableIds: ["T5", "T6", "T7"],
    capacity: 12,
    label: "T5 + T6 + T7",
  };
  s.assemblies = [group];
  s.bookings = [
    booking({ guests: 12, status: "confirmed", tables: group.tableIds }),
  ];
  assert.equal(validLayout(s.tables, s.assemblies, 25, s.room), null);
  const pending = saveBooking(s, { ...s.bookings[0], guests: 4 }),
    p = optimize(pending, DATE, 1080);
  assert.ok(p.unresolved.includes("new"));
  assert.deepEqual(p.bookings[0].tables, []);
  assert.equal(p.bookings[0].status, "pending");
  assert.ok(p.bookings[0].resizeFrom?.length);
  assert.deepEqual(p.assemblies, [group]);
  assert.deepEqual(p.tables, s.tables);
});
