import assert from "node:assert/strict";
import { test } from "node:test";
import { commitAssembly, previewAssembly } from "../src/assemblyDraft";
import { saveBookingInput } from "../src/bookingActions";
import { saveBookingAndFocus } from "../src/bookingWorkflow";
import { assessCirculation } from "../src/circulation";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import { applyProposal, assignmentCapacity, optimize, stamp } from "../src/engine";
import { configureSeating } from "../src/geometry";
import type { Booking, Table } from "../src/types";

const date = "2026-12-05";
const time = 1140;
const booking = (overrides: Partial<Booking> = {}): Booking => ({
  id: "request",
  name: "Gruppo",
  guests: 8,
  date,
  time: "19:00",
  duration: 45,
  reset: 15,
  tables: [],
  status: "pending",
  zone: "any",
  notes: "",
  ...overrides,
});
const squares = (): Table[] => [90, 300, 510].map((x, index) => ({
  id: `T${index + 1}`,
  x,
  y: 120,
  w: 80,
  h: 80,
  rotation: 0,
  locked: false,
  seats: 4,
  seatProfile: "square4",
  zone: "any",
}));
const state = () => ({
  ...createDemo(date),
  room: {
    w: 700,
    h: 620,
    elements: [{
      id: "entry",
      kind: "door" as const,
      label: "Ingresso",
      side: "south" as const,
      x: 290,
      y: 595,
      w: 120,
      h: 25,
    }],
  },
  tables: squares(),
  bookings: [booking()],
});

test("the planner tries a third square after losing two seats at the first contact", () => {
  const initial = state();
  const p = optimize(initial, date, time, "request");
  assert.deepEqual(p.assigned, ["request"]);
  assert.equal(p.assemblies[0].capacity, 8);
  assert.equal(p.assemblies[0].tableIds.length, 3);
  assert.equal(applyProposal(initial, p).bookings[0].status, "confirmed");
});

test("the planner counts each exposed head seat only after joining and fitting chairs", () => {
  const initial = state();
  initial.tables = [100, 400].map((x, i) => ({
    id: `T${i + 1}`,
    x,
    y: 120,
    w: 132,
    h: 66,
    seatProfile: "rectangle6",
    seats: 6,
    rotation: 0,
    locked: false,
    zone: "any",
  }));
  initial.bookings = [booking({ guests: 14 })];
  assert.equal(assignmentCapacity(initial, ["T1"]), 6);
  assert.equal(assignmentCapacity(initial, ["T2"]), 6);

  const proposal = optimize(initial, date, time, "request");
  assert.deepEqual(proposal.assigned, ["request"]);
  const confirmed = applyProposal(initial, proposal);
  const group = confirmed.assemblies[0];
  assert.equal(group.capacity, 14);
  assert.deepEqual(group.seating, {
    T1: "long-sides-with-head",
    T2: "long-sides-with-head",
  });
  assert.equal(assignmentCapacity(confirmed, group.tableIds), 14);
  assert.equal(assignmentCapacity(confirmed, ["T1"]), 7);
  assert.equal(assignmentCapacity(confirmed, ["T2"]), 7);

  const revised = previewAssembly(
    { ...confirmed, bookings: [] },
    date,
    time,
    "T1",
    [],
  );
  assert.equal(revised.error, null);
  assert.equal(revised.capacity, 14);
  assert.deepEqual(revised.group?.seating, group.seating);
});

test("the planner seats a group in a connected E when the room forces three arms", () => {
  const initial = createDemo(date);
  const cells = [
    ...[0, 1, 2, 3, 4].map((x) => [x * 70, 0]),
    ...[0, 2, 4].flatMap((x) => [[x * 70, 70], [x * 70, 140]]),
  ];
  initial.room = {
    w: 350,
    h: 210,
    elements: [70, 210].map((x) => ({
      id: `obstacle-${x}`,
      label: "Ingombro",
      kind: "fixed",
      x,
      y: 70,
      w: 70,
      h: 140,
    })),
  };
  initial.settings.clearance = 0;
  initial.tables = cells.map(([x, y], i) => ({
    id: `T${i + 1}`,
    x,
    y,
    w: 70,
    h: 70,
    rotation: 0,
    locked: false,
    seats: 4,
    zone: "any",
  }));
  initial.assemblies = [];
  initial.bookings = [booking({ guests: 38 })];

  const proposal = optimize(initial, date, time, "request");
  assert.deepEqual(proposal.assigned, ["request"]);
  assert.equal(proposal.assemblies.length, 1);
  assert.equal(proposal.assemblies[0].capacity, 38);
  assert.equal(proposal.assemblies[0].tableIds.length, cells.length);
  assert.deepEqual(
    proposal.tables.map(({ x, y }) => `${x},${y}`).sort(),
    cells.map(([x, y]) => `${x},${y}`).sort(),
  );
  assert.equal(applyProposal(initial, proposal).bookings[0].status, "confirmed");
});

test("the planner's profiled arrangement satisfies configured paths and targets only one request", () => {
  const initial = state();
  initial.settings = { ...initial.settings, guestPassage: 60, serviceAisle: 70, tableModule: 80 };
  initial.bookings.push(booking({ id: "outside-target", guests: 2, time: "22:00" }));
  const proposal = optimize(initial, date, time, "request");
  assert.deepEqual(proposal.assigned, ["request"]);
  assert.equal(proposal.bookings[1].status, "pending");
  const seats = configureSeating(proposal.tables, proposal.assemblies, initial.room, 25);
  const assessment = assessCirculation(initial.room, proposal.tables, seats, 60, 70);
  assert.equal(assessment.error, null);
  assert.ok(assessment.margin >= 0);
});

test("manual partial drafts retain positions, commit atomically and reject stale edits", () => {
  const initial = state();
  const original = structuredClone(initial);
  const b = initial.bookings[0];
  const partial = previewAssembly(
    initial,
    date,
    time,
    "T1",
    [{ id: "T2", x: 170, y: 120 }],
    b,
  );
  assert.equal(partial.capacity, 6);
  assert.match(partial.error ?? "", /Capienza disponibile/);
  assert.deepEqual(initial, original);
  assert.throws(() => commitAssembly(initial, partial, date, time), /Capienza/);
  const revised = previewAssembly(
    initial,
    date,
    time,
    "T1",
    [...partial.placements, { id: "T3", x: 250, y: 120 }],
    b,
  );
  assert.equal(revised.error, null);
  assert.equal(revised.capacity, 8);
  const saved = commitAssembly(initial, revised, date, time);
  assert.deepEqual(saved.bookings[0].tables, ["T1", "T2", "T3"]);
  assert.equal(saved.bookings[0].status, "confirmed");
  assert.deepEqual(saved.tables[0], original.tables[0]);
  assert.deepEqual(initial, original);
  assert.throws(() => commitAssembly(saved, revised, date, time), /cambiata/);
});

test("notes preserve a missing legacy timestamp and a new late seating selects a genuinely free table", () => {
  const initial = createDemo(date);
  initial.tables = initial.tables.filter((table) => ["T1", "T2"].includes(table.id));
  const legacy = booking({ guests: 2, tables: ["T1"], status: "completed" });
  initial.bookings = [legacy];
  const noted = saveBookingAndFocus(initial, { ...legacy, notes: "Nota" }, date, 1320);
  assert.equal(noted.state.bookings[0].endedAt, undefined);
  assert.equal(noted.state.bookings[0].notes, "Nota");
  initial.bookings = [booking({
    id: "ongoing",
    guests: 2,
    time: "20:00",
    tables: ["T1"],
    status: "seated",
    seatedAt: stamp(date, "20:05"),
  })];
  const late = saveBookingInput(
    initial,
    booking({ guests: 2, status: "seated" }),
    stamp(date, "21:00"),
  );
  assert.deepEqual(late.bookings.at(-1)?.tables, ["T2"]);
});
