import assert from "node:assert/strict";
import { test } from "node:test";
import { commitAssembly, previewAssembly } from "../src/assemblyDraft";
import { bookingContext } from "../src/bookingWorkflow";
import { createDemo } from "../src/data";
import { applyProposal, optimizeAlternatives, validateBookings } from "../src/engine";
import { backupText, parseBackup } from "../src/storage";
import type { AppState, Booking, Table } from "../src/types";

const date = "2026-12-06";
const time = 1140;
const booking = (id: string, patch: Partial<Booking> = {}): Booking => ({
  id,
  name: id,
  guests: 2,
  date,
  time: "19:00",
  duration: 60,
  reset: 15,
  tables: [],
  status: "pending",
  zone: "any",
  notes: "",
  ...patch,
});
const table = (id: string, x: number, seats = 2): Table => ({
  id, x, y: 120, w: 70, h: 70, seats, rotation: 0, zone: "any", locked: false,
});
const fixture = (tables: Table[], bookings: Booking[]): AppState => ({
  schema: 1,
  revision: 1,
  layoutDate: date,
  layoutTime: time,
  room: { w: 1600, h: 500, elements: [] },
  settings: { name: "Sala", clearance: 25, duration: 60, reset: 15 },
  tables,
  bookings,
  assemblies: [],
});

test("alternatives distinguish confirmed insufficiency from an available single table", () => {
  const tooLarge = fixture([table("T1", 100)], [booking("a", { guests: 5 })]);
  const zero = optimizeAlternatives(tooLarge, date, time, "a");
  assert.equal(zero.proposals.length, 0);
  assert.equal(zero.exhausted, false);
  assert.match(zero.fallback.diagnostics?.a ?? "", /capienza/i);

  const isolated = fixture([table("T1", 100)], [booking("a")]);
  const one = optimizeAlternatives(isolated, date, time, "a");
  assert.equal(one.proposals.length, 1);
  assert.deepEqual(one.proposals[0].bookings[0].tables, ["T1"]);
  assert.equal(one.proposals[0].comparison?.shape, "Tavolo singolo");
});

test("a verified alternative can assign a free position-locked table without moving it", () => {
  const locked = { ...table("T1", 100), locked: true };
  const request = booking("a");
  const state = bookingContext(fixture([locked], [request]), request);
  const [proposal] = optimizeAlternatives(state, date, time, request.id).proposals;
  assert.deepEqual(proposal.tables, [locked]);
  const draft = previewAssembly(state, date, time, locked.id, [], request, undefined, proposal);
  assert.equal(draft.error, null);
  const assigned = commitAssembly(state, draft, date, time, request);
  assert.deepEqual(assigned.tables, [locked]);
  assert.deepEqual(assigned.bookings[0].tables, [locked.id]);
  const taken = { ...state, bookings: [request, booking("taken", { status: "confirmed", tables: [locked.id] })] };
  assert.equal(optimizeAlternatives(taken, date, time, request.id).proposals.length, 0);
});

test("several meaningful alternatives survive the shortlist and stay independent", () => {
  const start = fixture(
    Array.from({ length: 10 }, (_, i) => table(`T${i + 1}`, 70 + i * 145)),
    [booking("solo")],
  );
  const baseline = structuredClone(start);
  const result = optimizeAlternatives(start, date, time, "solo");
  assert.equal(result.exhausted, true);
  assert.equal(result.proposals.length, 3);
  assert.equal(new Set(result.proposals.map((p) => p.bookings[0].tables.join(","))).size, 3);
  assert.deepEqual(start, baseline);
  const alternativeX = result.proposals[1].tables[0].x;
  result.proposals[0].tables[0].x += 10;
  assert.equal(result.proposals[1].tables[0].x, alternativeX);
  assert.equal(start.tables[0].x, alternativeX);
});

test("whole-slot search keeps an early assignment that also fits the later group", () => {
  const a = booking("early", { duration: 30 });
  const b = booking("later", { time: "19:15", duration: 90 });
  const c = booking("promised", { time: "20:30", status: "confirmed", tables: ["T2"] });
  const start = fixture([table("T1", 100), table("T2", 300, 4)], [a, b, c]);
  const result = optimizeAlternatives(start, date, time);
  const best = result.proposals[0];
  assert.deepEqual(best.assigned, ["early", "later"]);
  assert.deepEqual(best.bookings[0].tables, ["T2"]);
  assert.deepEqual(best.bookings[1].tables, ["T1"]);
  assert.deepEqual(best.bookings[2], c);
  assert.ok(result.proposals.every((p, index) => !index ||
    result.proposals[index - 1].assigned.length >= p.assigned.length));
  assert.equal(validateBookings(applyProposal(start, best)), null);
  assert.throws(() => applyProposal({ ...start, revision: 2 }, best), /cambiata/i);
});

test("equivalent swaps on the same footprint and with the same work do not duplicate outcomes", () => {
  const start = fixture([table("T1", 100, 4), table("T2", 300, 4)], [
    booking("party", { guests: 7 }),
  ]);
  const result = optimizeAlternatives(start, date, time, "party");
  assert.ok(result.proposals.length > 0);
  assert.ok(result.proposals.every((p) => p.bookings[0].tables.length === 2));
  const metrics = result.proposals.map((p) => JSON.stringify([
    p.comparison?.shape,
    p.comparison?.minimumPassage,
    p.comparison?.footprintArea,
    p.comparison?.movedTables,
    p.comparison?.usableSeats,
  ]));
  assert.equal(new Set(metrics).size, metrics.length);
});

test("resizing preserves disassembly and reports the resulting assembly work", () => {
  const start = fixture([table("T1", 100), table("T2", 170)], [
    booking("smaller", { resizeFrom: ["T1", "T2"] }),
  ]);
  start.assemblies = [{ id: "original", tableIds: ["T1", "T2"], capacity: 4, label: "T1 + T2" }];
  const result = optimizeAlternatives(start, date, time);
  assert.ok(result.proposals.some((p) => p.assemblies.length === 0 &&
    p.moved.includes("T1") && p.moved.includes("T2") &&
    p.operations.some((operation) => operation.includes("Separa"))));
  assert.equal(start.assemblies.length, 1);
});

test("demo alternatives seat all 45 guests and preserve the other parties and room", () => {
  const demo = parseBackup(backupText(createDemo(date))).payload;
  const target = demo.bookings[0];
  const start = bookingContext(demo, target);
  const original = structuredClone(start);
  const result = optimizeAlternatives(start, date, time, target.id);
  assert.ok(result.proposals.length >= 1);
  assert.ok(result.proposals.some((p) =>
    p.comparison?.movedTables === 0 &&
    p.comparison.usableSeats === 45 &&
    p.assemblies.some((g) => g.seating?.T6 === "long-sides-with-head"),
  ));
  for (const p of result.proposals) {
    const assigned = p.bookings.find((b) => b.id === target.id)!;
    const group = p.assemblies.find((g) => g.tableIds.every((id) => assigned.tables.includes(id)))!;
    assert.ok(group.capacity >= 45);
    assert.equal(assigned.guests, 45);
    assert.equal(p.comparison?.guests, 45);
    assert.ok(p.comparison!.minimumPassage! >= 50);
    assert.deepEqual(p.bookings.slice(1), original.bookings.slice(1));
    const draft = previewAssembly(start, date, time, assigned.tables[0], [], target, undefined, p);
    assert.equal(draft.error, null);
    assert.equal(draft.capacity, p.comparison?.usableSeats);
    const confirmed = commitAssembly(start, draft, date, time, target);
    assert.deepEqual(confirmed.room, original.room);
    assert.equal(validateBookings(confirmed), null);
  }
  assert.deepEqual(start, original);
});
