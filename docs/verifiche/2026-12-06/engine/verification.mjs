import assert from "node:assert/strict";
import { test } from "node:test";
import {
  backupText,
  parseBackup,
} from "../../../../src/storage.ts";
import { commitAssembly, previewAssembly } from "../../../../src/assemblyDraft.ts";
import { changeBookingStatus, saveBookingInput } from "../../../../src/bookingActions.ts";
import {
  bookingContext,
  changeBookingStatusAndFocus,
  saveBookingAndFocus,
} from "../../../../src/bookingWorkflow.ts";
import { calendarEvents, eventPosition } from "../../../../src/calendar.ts";
import { createDemo } from "../../../../src/data.ts";
import {
  applyProposal,
  assignmentCapacity,
  findAssignment,
  moveTable,
  optimize,
  optimizeAlternatives,
  saveRoomLayout,
  stamp,
  tableState,
  validateBookings,
  validateOperationalCirculation,
} from "../../../../src/engine.ts";
import { initializeLayouts, restoreDefaultPositions, selectServiceDate } from "../../../../src/layouts.ts";
import { civilParts } from "../../../../src/time.ts";
import { createLegacyDemo } from "../../../../tests/fixtures/legacy-demo.ts";

const date = "2026-12-06";
const time = 1170;
const stampAt = (clock) => stamp(date, clock);
const fixture = (...ids) => {
  const state = createLegacyDemo(date);
  state.tables = state.tables.filter((table) => ids.includes(table.id));
  state.bookings = [];
  return state;
};
const booking = (id, fields = {}) => ({
  id, name: id, date, time: "19:00", guests: 2, duration: 45, reset: 15,
  status: "pending", tables: [], zone: "any", notes: "", ...fields,
});
// Acknowledging a state through a backup roundtrip exercises save schema and reload validation.
const reload = (state) => parseBackup(backupText(state)).payload;

test("FINDING: late seating accepts a physically dismantled scheduled assembly after midnight", () => {
  let current = selectServiceDate(initializeLayouts(fixture("T1", "T2", "T3"), date), date, 1350);
  current.bookings = [booking("A", { time: "22:30", guests: 4 })];
  current = applyProposal(current, optimize(current, date, 1350));
  const ids = current.bookings[0].tables;
  assert.equal(assignmentCapacity(current, ids), 4);
  current = selectServiceDate(restoreDefaultPositions(current, date, 1410), date, 1455);
  assert.equal(current.assemblies.length, 0);
  assert.equal(assignmentCapacity(current, ids), 0);
  const after = reload(changeBookingStatusAndFocus(current, "A", "seated", date, 1455,
    stamp("2026-12-07", "00:15")).state);
  assert.equal(after.bookings[0].status, "seated");
  assert.equal(after.bookings[0].seatedAt, stamp("2026-12-07", "00:15"));
  assert.equal(after.assemblies.length, 0);
  assert.equal(assignmentCapacity(after, ids), 0);
  assert.ok(ids.every((id) => tableState(id, after, date, 1455) === "occupied"));
  assert.equal(validateBookings(after, -Infinity), null);
});

test("FINDING: normal geometry saves can persist a corridor narrower than the configured passages", () => {
  const current = createDemo(date);
  delete current.defaultLayout;
  current.room = {
    w: 700, h: 700,
    elements: [{ id: "door", kind: "door", label: "Ingresso", side: "south", x: 250, y: 675, w: 150, h: 25, accessDepth: 100 }],
  };
  current.tables = [{ ...current.tables.find((table) => table.id === "T10"), x: 180, y: 220 }];
  current.assemblies = [];
  current.bookings = [booking("A", { time: "19:30", status: "confirmed", tables: ["T10"] })];
  assert.equal(validateOperationalCirculation(current), null);
  const moved = reload(moveTable(current, "T10", 80, 220, false, date, time, 1));
  assert.match(validateOperationalCirculation(moved), /32 cm.*50 cm/);
  assert.equal(findAssignment(moved, booking("B", { time: "21:00" })), undefined);
  assert.equal(changeBookingStatus(moved, "A", "seated", stampAt("19:30")).bookings[0].status, "seated");
  const wall = { id: "wall", kind: "wall", label: "Muretto", x: 0, y: 500, w: 700, h: 25 };
  const updatedRoom = { ...current.room, elements: [...current.room.elements, wall] };
  const savedRoom = reload(saveRoomLayout(current, updatedRoom, current.tables, date, time));
  assert.match(validateOperationalCirculation(savedRoom), /0 cm.*50 cm/);
});

test("FINDING: booking alternatives reject a position-locked table that normal save can assign", () => {
  const current = fixture("T1");
  current.tables[0].locked = true;
  const request = booking("A", { time: "19:30" });
  const search = optimizeAlternatives({ ...current, bookings: [request] }, date, time, request.id);
  assert.deepEqual(search.proposals, []);
  assert.equal(search.exhausted, false);
  assert.deepEqual(saveBookingAndFocus(current, request, date, time).state.bookings[0].tables, ["T1"]);
});

test("SALA-02 fixed: notes do not fabricate timestamps for completed and seated legacy records", () => {
  for (const [status, key] of [["completed", "endedAt"], ["seated", "seatedAt"]]) {
    const current = fixture("T1");
    const original = booking("A", { status, duration: 30, tables: ["T1"] });
    current.bookings = [original];
    const after = reload(saveBookingAndFocus(current, { ...original, notes: "Nota sintetica" }, date, 1320).state);
    assert.equal(after.bookings[0][key], undefined);
    assert.equal(after.bookings[0].notes, "Nota sintetica");
    assert.equal(tableState("T1", after, date, 1260), status === "completed" ? "free" : "occupied");
  }
});

test("SALA-05 fixed: late automatic seating selects a free table and refuses when none is free", () => {
  const current = fixture("T1", "T2");
  current.bookings = [booking("B", { time: "20:00", status: "seated", tables: ["T1"], seatedAt: stampAt("20:05") })];
  const request = booking("A", { status: "seated" });
  const result = saveBookingInput(current, request, stampAt("21:00"));
  assert.deepEqual(result.bookings.find((item) => item.id === "A").tables, ["T2"]);
  current.bookings.push(booking("C", { time: "20:00", status: "seated", tables: ["T2"], seatedAt: stampAt("20:05") }));
  assert.throws(() => saveBookingInput(current, request, stampAt("21:00")), /non ci sono tavoli/i);
});

test("SALA-08 remains: confirming after early release prevents a later correction of the first service", () => {
  let state = fixture("T1");
  state.bookings = [booking("A", { status: "seated", tables: ["T1"], duration: 90, seatedAt: stampAt("19:00") })];
  state = changeBookingStatus(state, "A", "completed", stampAt("20:10"));
  state = saveBookingInput(state, booking("B", { status: "confirmed", time: "20:30", tables: ["T1"] }), stampAt("20:12"));
  assert.equal(state.bookings[1].status, "confirmed");
  assert.throws(() => saveBookingInput(state, state.bookings[0], stampAt("20:20")), /Conflitto di orario per B/);
});

test("SALA-09 remains: chart shows a false beginning for reset at spring daylight saving", () => {
  const dst = "2026-03-29";
  const [event] = calendarEvents([booking("A", { date: dst, time: "01:30", status: "confirmed" })], dst);
  const position = eventPosition(event, dst, 0, 1440);
  const displayedResetMinute = (position.left + position.width * (1 - position.reset / 100)) * 1440 / 100;
  assert.equal(Math.round(displayedResetMinute), 180);
  assert.equal(civilParts(event.diningEnd).time, "03:15");
  assert.equal(civilParts(event.end).time, "03:30");
});

test("PASS: the real 45-place comparison keeps head seat, geometry and other bookings", () => {
  const demo = reload(createDemo(date));
  const target = demo.bookings[0];
  const state = bookingContext(demo, target);
  const before = structuredClone(state);
  const search = optimizeAlternatives(state, date, 1140, target.id);
  const choice = search.proposals.find((proposal) =>
    proposal.comparison?.movedTables === 0 && proposal.comparison.usableSeats === 45);
  assert.ok(choice);
  assert.equal(choice.comparison.minimumPassage, 50);
  assert.ok(choice.assemblies.some((group) => group.seating?.T6 === "long-sides-with-head"));
  const draft = previewAssembly(state, date, 1140, "T1", [], target, undefined, choice);
  assert.equal(draft.error, null);
  const result = reload(commitAssembly(state, draft, date, 1140, target));
  assert.equal(validateBookings(result, -Infinity), null);
  assert.equal(validateOperationalCirculation(result), null);
  assert.deepEqual(result.room, before.room);
  assert.deepEqual(result.bookings.slice(1), JSON.parse(JSON.stringify(before.bookings.slice(1))));
  assert.deepEqual(state, before);
});
