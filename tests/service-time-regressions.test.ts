import assert from "node:assert/strict";
import { test } from "node:test";
import { changeBookingStatus, saveBookingInput } from "../src/bookingActions";
import {
  changeBookingStatusAndFocus,
  saveBookingAndFocus,
} from "../src/bookingWorkflow";
import { calendarEvents } from "../src/calendar";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import {
  applyProposal,
  assignmentCapacity,
  bookingDelay,
  bookingTableIds,
  moveTable,
  optimize,
  resourceFree,
  stamp,
  tableState,
  validateBookings,
} from "../src/engine";
import {
  initializeLayouts,
  restoreDefaultPositions,
  selectServiceDate,
} from "../src/layouts";
import { backupText, parseBackup } from "../src/storage";
import type { Booking } from "../src/types";

const date = "2026-11-27";
const at = (time: string) => stamp(date, time);
const booking = (overrides: Partial<Booking> = {}): Booking => ({
  id: "first",
  name: "Primo turno",
  date,
  time: "19:00",
  guests: 2,
  duration: 90,
  reset: 15,
  notes: "",
  zone: "any",
  tables: ["T1"],
  status: "confirmed",
  ...overrides,
});

test("Actual departure survives a delayed handoff, persistence and later operations", () => {
  const initial = createDemo(date);
  const second = booking({
    id: "second",
    name: "Secondo turno",
    time: "20:45",
  });
  initial.bookings = [second, booking()];
  const occupied = changeBookingStatus(initial, "first", "seated", at("19:10"));
  assert.equal(bookingDelay(occupied, second)?.availableAt, Infinity);
  let finished = changeBookingStatus(occupied, "first", "completed", at("20:40"));
  assert.equal(finished.bookings[1].endedAt, at("20:40"));
  assert.deepEqual(finished.bookings[0], second);
  assert.equal(bookingDelay(finished, second)?.availableAt, at("20:55"));
  assert.equal(validateBookings(finished, -Infinity), null);
  assert.equal(tableState("T1", finished, date, 20 * 60 + 50), "cleaning");
  assert.equal(
    resourceFree(
      ["T1"],
      booking({ id: "new", time: "20:52", tables: [] }),
      finished.bookings,
    ),
    false,
  );
  finished = parseBackup(backupText(finished)).payload;
  const another = finished.tables.find((table) => table.id === "T2")!;
  finished = moveTable(finished, another.id, another.x + 1, another.y, false, date, 1250, 1);
  assert.throws(
    () => changeBookingStatus(finished, second.id, "seated", at("20:54")),
    /impegnato/,
  );
  finished = changeBookingStatus(finished, second.id, "seated", at("20:55"));
  assert.equal(finished.bookings[0].seatedAt, at("20:55"));
  assert.equal(validateBookings(finished, -Infinity), null);
  assert.equal(tableState("T1", finished, date, 20 * 60 + 55), "occupied");
  assert.throws(
    () => saveBookingInput(finished, finished.bookings[1], at("20:41")),
    /Conflitto/,
  );
});

test("The archive still rejects a conflict between two planned bookings", () => {
  const state = createDemo(date);
  state.bookings = [
    booking(),
    booking({ id: "second", name: "Secondo turno", time: "20:40" }),
  ];
  assert.match(validateBookings(state, -Infinity) ?? "", /Conflitto/);
  assert.throws(() => parseBackup(backupText(state)), /Conflitto/);
});

test("An overrun keeps the original assembly blocked in the next planned layout", () => {
  const initial = createDemo(date);
  initial.tables = initial.tables.filter((t) => t.seats === 2).slice(0, 3);
  initial.bookings = [];
  let early = selectServiceDate(initializeLayouts(initial, date), date, 1140);
  early.bookings = [booking({ guests: 4, status: "pending", tables: [] })];
  early = applyProposal(early, optimize(early, date, 1140));
  const { tableIds } = early.assemblies[0];
  early.bookings = [booking({ tables: [tableIds[0]] })];
  const released = restoreDefaultPositions(early, date, 1245);
  assert.equal(released.assemblies.length, 0);
  const later = booking({
    id: "later",
    time: "20:45",
    tables: [tableIds[1]],
  });
  released.bookings.push(later);
  early = selectServiceDate(released, date, 1140);
  const occupied = changeBookingStatus(early, "first", "seated", at("19:10"));
  const next = selectServiceDate(occupied, date, 1245);
  assert.deepEqual(bookingTableIds(next, next.bookings[0]), tableIds);
  assert.equal(bookingDelay(next, later)?.availableAt, Infinity);
  assert.equal(tableState(tableIds[1], next, date, 1245), "occupied");
});

test("The floor plan and calendar respect actual times across midnight", () => {
  const state = createDemo(date);
  const seatedAt = at("23:10");
  const endedAt = stamp("2026-11-28", "00:10");
  state.bookings = [
    booking({ status: "completed", time: "23:00", seatedAt, endedAt }),
  ];
  assert.equal(tableState("T1", state, date, 23 * 60 + 5), "reserved");
  assert.equal(tableState("T1", state, date, 23 * 60 + 10), "occupied");
  assert.equal(tableState("T1", state, date, 1449), "occupied");
  assert.equal(tableState("T1", state, date, 1450), "cleaning");
  assert.equal(tableState("T1", state, date, 1465), "free");
  const [event] = calendarEvents(state.bookings, date, 1380, 1500);
  assert.equal(event.diningEnd, endedAt);
  assert.equal(event.end, stamp("2026-11-28", "00:25"));
});

test("First seating after midnight refuses a planned assembly already dismantled in that slot", () => {
  const initial = createDemo(date);
  initial.tables = initial.tables.filter((table) => table.seats === 2).slice(0, 3);
  initial.bookings = [booking({ guests: 4, time: "22:30", duration: 45, status: "pending", tables: [] })];
  const planned = selectServiceDate(initializeLayouts(initial, date), date, 1350);
  const arranged = applyProposal(planned, optimize(planned, date, 1350));
  const late = selectServiceDate(restoreDefaultPositions(arranged, date, 1410), date, 1455);
  const [reservation] = late.bookings;
  const actual = stamp("2026-11-28", "00:15");
  const before = structuredClone(late);
  assert.equal(assignmentCapacity(arranged, reservation.tables), 4);
  assert.equal(assignmentCapacity(late, reservation.tables), 0);
  assert.throws(
    () => changeBookingStatusAndFocus(late, reservation.id, "seated", date, 1455, actual),
    /ora effettiva di accomodamento/,
  );
  assert.throws(
    () => saveBookingAndFocus(late, { ...reservation, status: "seated" }, date, 1455, actual),
    /ora effettiva di accomodamento/,
  );
  assert.deepEqual(late, before);
  const restored = parseBackup(backupText(late)).payload;
  assert.equal(restored.bookings[0].status, "confirmed");
  assert.equal(restored.bookings[0].seatedAt, undefined);
  assert.equal(tableState(reservation.tables[0], late, date, 1455), "free");
});

test("New effective records preserve their explicit times and validate their order", () => {
  const initial = createDemo(date);
  initial.bookings = [];
  const result = saveBookingAndFocus(
    initial,
    booking({ status: "completed", tables: [] }),
    date,
    1170,
    at("20:45"),
  );
  const [completed] = result.state.bookings;
  assert.equal(completed.status, "completed");
  assert.equal(completed.endedAt, at("20:45"));
  assert.equal(completed.tables.length, 1);
  assert.throws(
    () => saveBookingInput(initial, booking({ status: "seated" }), at("18:59")),
    /prima di accomodare/,
  );
  const seated = saveBookingInput(initial, booking({ status: "seated" }), at("19:20"));
  assert.equal(seated.bookings[0].seatedAt, at("19:20"));
  assert.equal(tableState("T1", seated, date, 19 * 60 + 19), "reserved");
  assert.equal(tableState("T1", seated, date, 19 * 60 + 20), "occupied");
  assert.throws(
    () => saveBookingInput(seated, booking({ status: "completed" }), at("19:19")),
    /conclusione/,
  );
});

test("Changing a draft's status preserves its editable fields and releases a cancellation", () => {
  const state = createDemo(date);
  const pending = booking({ status: "pending", tables: [] });
  state.bookings = [pending];
  const edited = { ...pending, guests: 3, time: "21:00", notes: "Tavolo in sala" };
  const cancelled = saveBookingInput(state, { ...edited, status: "cancelled" }, at("19:00"));
  assert.deepEqual(cancelled.bookings[0], { ...edited, status: "cancelled" });
  const arrived = saveBookingInput(state, { ...edited, status: "arrived" }, at("21:00"));
  assert.equal(arrived.bookings[0].guests, 3);
  assert.equal(arrived.bookings[0].time, "21:00");
  assert.equal(arrived.bookings[0].status, "arrived");
  assert.equal(arrived.bookings[0].tables.length, 1);
});

test("Confirmation from an earlier view uses the composition saved for the booking's turn", () => {
  const initial = createDemo(date);
  initial.tables = initial.tables.filter((t) => t.seats === 2).slice(0, 3);
  initial.bookings = [];
  let late = selectServiceDate(initializeLayouts(initial, date), date, 1320);
  late.bookings = [
    booking({ guests: 4, time: "22:00", duration: 45, status: "pending", tables: [] }),
  ];
  late = applyProposal(late, optimize(late, date, 1320));
  const pending = booking({ id: "later", guests: 4, time: "23:00", status: "pending", tables: [] });
  late.bookings.push(pending);
  const early = selectServiceDate(late, date, 1170);
  assert.equal(early.assemblies.length, 0);
  const form = saveBookingAndFocus(early, { ...pending, status: "confirmed" }, date, 1170);
  const quick = changeBookingStatusAndFocus(early, pending.id, "confirmed", date, 1170);
  for (const result of [form, quick]) {
    assert.equal(result.time, 1380);
    const saved = result.state.bookings.find((b) => b.id === pending.id)!;
    assert.equal(saved.status, "confirmed");
    assert.deepEqual(saved.tables, late.assemblies[0].tableIds);
  }
});
