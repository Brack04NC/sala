import assert from "node:assert/strict";
import { test } from "node:test";
import { createDemo, demoParallelBanquet } from "../src/data";
import { applyProposal, optimizeAlternatives } from "../src/engine";
import { bookingContext } from "../src/bookingWorkflow";
import { validLayout } from "../src/geometry";
import { selectServiceDate } from "../src/layouts";
import { areParallelRows, planBanquetVariants, verifyBanquetVariant } from "../src/planner";
import type { RoomPlan, Table } from "../src/types";

test("the three-branch E can pass the configured capacity and path checks", () => {
  const demo = createDemo("2026-12-06");
  const booking = { ...demo.bookings[0], guests: 24 };
  const state = {
    ...demo,
    room: { w: 1300, h: 1200, elements: [{ id: "entrance", kind: "door" as const,
      label: "Ingresso", side: "south" as const, x: 1050, y: 1175, w: 120, h: 25 }] },
    settings: { ...demo.settings, guestPassage: 25, serviceAisle: 25 },
    tables: demo.tables.slice(0, 9),
    assemblies: [],
    bookings: [booking],
  };
  const available = new Set(booking.tables);
  const results = planBanquetVariants(state, booking, available, available, Date.now() + 2500,
    () => true, ["L", "Due tavolate parallele"]);
  const e = results.find(({ shape }) => shape === "E");
  assert.ok(e);
  assert.equal(e.groups.length, 1);
  assert.ok(e.groups[0].capacity >= booking.guests);
  assert.ok(e.minimumPassage! >= state.settings.guestPassage);
  assert.ok(verifyBanquetVariant(state, booking, e.tables, e.groups, e.shape));
});

test("an E can be placed in the entrance sector beyond the nearest offsets", () => {
  const demo = createDemo("2026-12-06");
  const room: RoomPlan = {
    w: 1300,
    h: 1600,
    elements: [
      { id: "entrance", kind: "door", label: "Ingresso", side: "south", x: 1050, y: 1575, w: 120, h: 25 },
      { id: "partition", kind: "wall", label: "Parete divisoria", x: 0, y: 700, w: 1300, h: 25 },
    ],
  };
  const poses = [
    { x: 133, y: 100 }, { x: 265, y: 100 }, { x: 397, y: 100 },
    { x: 100, y: 166 }, { x: 100, y: 298 }, { x: 298, y: 166 }, { x: 496, y: 166 },
  ];
  const tables = poses.map(({ x, y }, index): Table => ({
    id: `T${index + 1}`, x, y, seats: 4, locked: false, zone: "any",
    ...(index < 3 ? { w: 132, h: 66, rotation: 0 } : { w: 66, h: 132, rotation: 90 }),
  }));
  const tableIds = tables.map(({ id }) => id);
  const booking = { ...demo.bookings[0], guests: 24, tables: tableIds };
  const state = {
    ...demo, room, tables, bookings: [booking],
    assemblies: [{ id: "upper-e", label: "Tavolata alta", tableIds, capacity: 24 }],
  };
  assert.equal(validLayout(tables, state.assemblies, state.settings.clearance, room), null);
  const available = new Set(tableIds);
  const results = planBanquetVariants(state, booking, available, available, Date.now() + 2500,
    () => true, ["L", "Due tavolate parallele", "U", "Linea", "Blocco"]);
  const e = results.find(({ shape }) => shape === "E");
  assert.ok(e);
  assert.ok(e.tables.every(({ y }) => y >= 725));
  assert.ok(e.minimumPassage! >= 50);
  assert.ok(verifyBanquetVariant(state, booking, e.tables, e.groups, e.shape));
});

test("the maneuver zone changes only the first upper row's measured seats", () => {
  const demo = createDemo("2026-12-06");
  const [booking] = demo.bookings;
  const room = demo.room!;
  const largerFreeArea = {
    ...demo,
    room: { ...room, elements: room.elements.filter(({ id }) => id !== "banquet-turn") },
  };
  for (const [state, expected] of [[demo, [22, 24]], [largerFreeArea, [24, 24]]] as const) {
    const seed = demoParallelBanquet(state);
    assert.ok(seed);
    const result = verifyBanquetVariant(state, booking, seed.tables, seed.groups, "Due tavolate parallele");
    assert.ok(result);
    assert.deepEqual(result.groups.map(({ capacity }) => capacity), expected);
    assert.equal(result.minimumPassage, 50);
    assert.ok(areParallelRows(result.tables, result.groups));
  }
});

test("the following shift can reuse both free rows without moving furniture or the other parties", () => {
  const date = "2026-12-06";
  const demo = createDemo(date);
  const [giulia] = demo.bookings;
  const state = bookingContext(demo, giulia);
  const firstSearch = optimizeAlternatives(state, date, 1140, giulia.id);
  const split = firstSearch.proposals.find((proposal) => proposal.comparison?.seatGroups);
  assert.ok(split);
  const evening = selectServiceDate(applyProposal(state, split), date, 1260);
  const laterSearch = optimizeAlternatives(evening, date, 1260);
  const reuse = laterSearch.proposals.find((proposal) => proposal.comparison?.seatGroups);
  assert.ok(reuse);
  assert.deepEqual(reuse.tables, evening.tables);
  assert.deepEqual(reuse.assemblies, evening.assemblies);
  assert.deepEqual(reuse.assigned, ["demo-6"]);
  assert.deepEqual(reuse.bookings.filter(({ id }) => id !== "demo-6"), evening.bookings.filter(({ id }) => id !== "demo-6"));
  assert.equal(reuse.comparison?.guests, 36);
  assert.equal(reuse.comparison?.usableSeats, split.comparison?.usableSeats);
  assert.ok(reuse.comparison!.usableSeats >= 45);
  assert.equal(reuse.comparison?.minimumPassage, 50);
  const baseline = optimizeAlternatives(selectServiceDate(demo, date, 1260), date, 1260);
  assert.ok(baseline.proposals.some((proposal) => proposal.assigned.includes("demo-6") &&
    proposal.comparison!.usableSeats >= giulia.guests && !proposal.comparison?.seatGroups));
});
