import assert from "node:assert/strict";
import { test } from "node:test";
import { commitAssembly, previewAssembly } from "../src/assemblyDraft";
import { changeBookingStatus } from "../src/bookingActions";
import { bookingContext } from "../src/bookingWorkflow";
import { createDemo } from "../src/data";
import { applyProposal, assignmentCapacity, optimizeAlternatives, stamp, tableState, validateBookings } from "../src/engine";
import { configureSeating } from "../src/geometry";
import { recordTransition } from "../src/operations";
import { roomOf } from "../src/room";
import { backupText, parseBackup } from "../src/storage";
import type { AppState, Booking, Proposal, Table } from "../src/types";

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

test("booking previews use a 20 cm floor and broaden only on explicit request", () => {
  const request = booking("small");
  const room = {
    w: 500, h: 400, elements: [{ id: "entrance", label: "Ingresso", kind: "door" as const,
      side: "south" as const, x: 200, y: 375, w: 100, h: 25 }],
  };
  const fixed = (y: number): Table => ({
    ...table("T1", 150, 4), y, w: 66, h: 66, locked: true, seatProfile: "square4",
  });
  const close = fixture([fixed(68)], [request]);
  close.room = room;
  close.settings = { ...close.settings, guestPassage: 50, serviceAisle: 50 };
  const normal = optimizeAlternatives(close, date, time, request.id);
  assert.equal(normal.canLoadMore, true);
  const [preview] = normal.proposals;
  assert.ok(preview);
  assert.equal(preview.comparison?.minimumPassage, 20);
  assert.equal(preview.comparison?.reducedPassages, true);
  assert.equal(preview.comparison?.guestBottleneck?.required, 50);
  assert.deepEqual(preview.tables, close.tables);
  assert.throws(() => applyProposal(close, preview), /passaggio.*20 cm/i);
  assert.deepEqual(close.bookings, [request]);
  assert.equal(optimizeAlternatives(close, date, time).proposals.length, 0);

  const tighter = { ...close, tables: [fixed(60)] };
  const firstSearch = optimizeAlternatives(tighter, date, time, request.id);
  assert.equal(firstSearch.proposals.length, 0);
  assert.equal(firstSearch.canLoadMore, true);
  const more = optimizeAlternatives(tighter, date, time, request.id, true);
  assert.equal(more.canLoadMore, undefined);
  assert.equal(more.proposals[0]?.comparison?.minimumPassage, 12);
  assert.equal(more.proposals[0]?.comparison?.reducedPassages, true);

  const lowerSettings = { ...tighter, settings: { ...tighter.settings, guestPassage: 10, serviceAisle: 10 } };
  assert.equal(optimizeAlternatives(lowerSettings, date, time, request.id).proposals.length, 0);
  const [permitted] = optimizeAlternatives(lowerSettings, date, time, request.id, true).proposals;
  assert.equal(permitted?.comparison?.minimumPassage, 12);
  assert.equal(permitted?.comparison?.reducedPassages, undefined);
  assert.equal(applyProposal(lowerSettings, permitted).bookings[0].status, "confirmed");
});

test("a two-row draft commits and restores both rows for one booking", () => {
  const target = booking("gruppo", { guests: 7 });
  const other = booking("confermato", { status: "confirmed", tables: ["T5", "T6"], guests: 3 });
  const initial = fixture([
    table("T1", 100), table("T2", 250),
    { ...table("T3", 100), y: 310 }, { ...table("T4", 250), y: 310 },
    table("T5", 450), table("T6", 520),
  ], [target, other]);
  const otherAssembly = { id: "confirmed-row", label: "Tavolata del turno", tableIds: other.tables, capacity: 4 };
  initial.assemblies = [otherAssembly];
  const state = bookingContext(initial, target);
  const rowIds = [["T1", "T2"], ["T3", "T4"]];
  const seed: Proposal = {
    revision: state.revision,
    serviceDate: date,
    viewTime: time,
    tables: state.tables.map((t) => ["T2", "T4"].includes(t.id) ? { ...t, x: 170 }
      : other.tables.includes(t.id) ? { ...t, y: 250 } : t),
    assemblies: [...rowIds.map((tableIds, i) => ({
      id: `row-${i + 1}`, label: `Fila ${i + 1}`, tableIds, capacity: 4,
    })), otherAssembly],
    bookings: [{ ...target, tables: rowIds.flat(), status: "confirmed", splitSeating: true }, other],
    operations: [],
    moved: ["T2", "T4", ...other.tables],
    assigned: [target.id],
    unresolved: [],
    reflowBookingId: target.id,
  };

  const incomplete = {
    ...seed,
    bookings: [{ ...seed.bookings[0], tables: ["T1", "T2", "T3"] }, other],
  };
  const partial = previewAssembly(state, date, time, "T1", [], target, undefined, incomplete);
  assert.throws(() => commitAssembly(state, partial, date, time), /entrambe le file/);
  const occupied: AppState = {
    ...state,
    bookings: [target, { ...other, status: "seated" }],
  };
  const blocked = previewAssembly(occupied, date, time, "T1", [], target, undefined, {
    ...seed,
    bookings: [seed.bookings[0], occupied.bookings[1]],
  });
  assert.throws(() => commitAssembly(occupied, blocked, date, time), /occupato o bloccato/);
  const undersized = previewAssembly(state, date, time, "T1", [], target, undefined, {
    ...seed,
    assemblies: seed.assemblies.map((g) => g.id === otherAssembly.id ? { ...g, capacity: 2 } : g),
  });
  assert.throws(() => commitAssembly(state, undersized, date, time), /composizione non è adatta.*confermato/i);

  const preview = previewAssembly(state, date, time, "T1", [], target, undefined, seed);
  assert.equal(preview.error, null);
  assert.equal(preview.group, undefined);
  assert.deepEqual(preview.groups?.map((row) => row.tableIds), rowIds);
  assert.equal(preview.capacity, 8);
  const confirmed = commitAssembly(state, preview, date, time);
  assert.equal(confirmed.bookings[0].splitSeating, true);
  assert.deepEqual(confirmed.bookings[0].tables, rowIds.flat());
  assert.deepEqual(confirmed.bookings[1], other);
  assert.deepEqual(confirmed.assemblies.find((g) => g.id === otherAssembly.id), otherAssembly);
  assert.deepEqual(confirmed.tables.filter((t) => other.tables.includes(t.id)).map(({ x, y }) => [x, y]), [
    [450, 250], [520, 250],
  ]);
  const seats = configureSeating(confirmed.tables, confirmed.assemblies, roomOf(confirmed), confirmed.settings.clearance);
  assert.equal(other.tables.reduce((total, id) => total + seats[id].length, 0), 4);
  assert.equal(assignmentCapacity(confirmed, rowIds.flat()), 0);
  assert.equal(assignmentCapacity(confirmed, rowIds.flat(), true), 8);

  const logged = recordTransition(state, confirmed, stamp(date, time));
  const restored = parseBackup(backupText(logged)).payload;
  const snapshot = restored.history?.filter((event) => event.entityId === target.id).at(-1)?.after;
  assert.deepEqual(snapshot?.assemblies?.map((row) => row.tableIds), rowIds);
  assert.equal(snapshot?.booking.splitSeating, true);
  const seated = changeBookingStatus(restored, target.id, "seated", stamp(date, time));
  assert.equal(seated.bookings[0].splitSeating, true);
  assert.ok(rowIds.flat().every((id) => tableState(id, seated, date, time) === "occupied"));
  const pending = changeBookingStatus(restored, target.id, "pending", stamp(date, time));
  assert.equal(pending.bookings[0].splitSeating, undefined);
  assert.deepEqual(pending.bookings[0].resizeFrom, rowIds.flat());
});

test("the together preference prevents automatic reuse of two separate rows", () => {
  const rows = [["T1", "T2"], ["T3", "T4"]];
  const previous = booking("previous", {
    guests: 7, time: "17:00", status: "confirmed", tables: rows.flat(), splitSeating: true,
  });
  const target = booking("next", { guests: 7 });
  const tables = rows.flatMap((ids, row) => ids.map((id, column) => ({
    ...table(id, 100 + 70 * column), y: 120 + 190 * row, locked: true,
  })));
  const state = fixture(tables, [previous, target]);
  state.assemblies = rows.map((tableIds, i) => ({
    id: `row-${i}`, label: `Tavolata ${i + 1}`, tableIds, capacity: 4,
  }));
  const [unrestricted] = optimizeAlternatives(state, date, time).proposals;
  assert.equal(unrestricted?.bookings.find(({ id }) => id === target.id)?.splitSeating, true);

  const together = { ...state, bookings: [previous, { ...target, keepTogether: true }] };
  assert.equal(optimizeAlternatives(together, date, time).proposals.length, 0);
  assert.equal(optimizeAlternatives(together, date, time, target.id, true).proposals.length, 0);
  assert.equal(validateBookings(together), null);
});

test("the broader united-group search offers distinct connected C and U previews", () => {
  const target = booking("united", { guests: 16, keepTogether: true });
  const tables = Array.from({ length: 6 }, (_, index): Table => ({
    ...table(`T${index + 1}`, 100 + 200 * index, 4), y: 100, w: 132, h: 66,
  }));
  const state = fixture(tables, [target]);
  state.room = {
    w: 1500, h: 1200, elements: [{ id: "entrance", label: "Ingresso", kind: "door",
      side: "south", x: 1000, y: 1175, w: 100, h: 25 }],
  };
  state.settings = { ...state.settings, guestPassage: 50, serviceAisle: 50 };
  const result = optimizeAlternatives(state, date, time, target.id, true);
  assert.equal(result.proposals[0]?.comparison?.reducedPassages, undefined);
  assert.ok(result.proposals.every((p) => !p.bookings[0].splitSeating));
  assert.ok(!result.missingShapes?.includes("Due tavolate parallele"));
  for (const shape of ["C", "U"]) {
    const preview = result.proposals.find((p) => p.comparison?.shape === shape);
    assert.ok(preview);
    assert.equal(preview.bookings[0].keepTogether, true);
    assert.ok(preview.comparison!.usableSeats >= target.guests);
    assert.equal(preview.comparison?.reducedPassages, true);
    assert.ok(preview.assemblies.some((group) => group.tableIds.length === preview.bookings[0].tables.length &&
      preview.bookings[0].tables.every((id) => group.tableIds.includes(id))));
  }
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
    p.comparison?.usableArea,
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
  assert.ok(result.proposals.length >= 2 && result.proposals.length <= 5);
  assert.ok(result.proposals.some((p) =>
    p.comparison?.shape === "L" &&
    p.comparison?.movedTables === 0 &&
    p.comparison.usableSeats >= target.guests &&
    p.assemblies.some((g) => g.seating?.T6 === "long-sides-with-head"),
  ));
  const e = result.proposals.some((p) => p.comparison?.shape === "E");
  assert.equal(result.missingShapes?.includes("E"), !e);
  const parallel = result.proposals.find((proposal) =>
    proposal.bookings.find((b) => b.id === target.id)?.splitSeating,
  );
  assert.ok(parallel);
  assert.equal(parallel.comparison?.shape, "Due tavolate parallele");
  assert.deepEqual(parallel.comparison?.availableTableIds, ["T9"]);
  const other = start.assemblies.find((g) => g.id === "demo-upper")!;
  const moved = parallel.assemblies.find((g) => g.id === other.id)!;
  assert.deepEqual(moved, { ...other, capacity: 7 });
  const before = start.tables.filter((t) => other.tableIds.includes(t.id));
  const after = parallel.tables.filter((t) => other.tableIds.includes(t.id));
  assert.notDeepEqual(after.map(({ x, y }) => [x, y]), before.map(({ x, y }) => [x, y]));
  const spacing = ([first, ...rest]: Table[]) => rest.map((t) =>
    Math.hypot(t.x - first.x, t.y - first.y),
  );
  assert.deepEqual(spacing(after), spacing(before));
  const parallelSeats = configureSeating(parallel.tables, parallel.assemblies, roomOf(start), start.settings.clearance);
  assert.equal(other.tableIds.reduce((total, id) => total + parallelSeats[id].length, 0), moved.capacity);
  for (const p of result.proposals) {
    const assigned = p.bookings.find((b) => b.id === target.id)!;
    assert.ok(assignmentCapacity({ ...start, ...p }, assigned.tables, assigned.splitSeating) >= 45);
    assert.equal(assigned.guests, 45);
    assert.equal(p.comparison?.guests, 45);
    assert.ok(p.comparison!.minimumPassage! >= 20);
    assert.deepEqual(p.bookings.slice(1), original.bookings.slice(1));
    if (p.comparison?.reducedPassages) {
      assert.throws(() => applyProposal(start, p), /passaggio|corsia/i);
      continue;
    }
    const draft = previewAssembly(start, date, time, assigned.tables[0], [], target, undefined, p);
    assert.equal(draft.error, null);
    assert.equal(draft.capacity, p.comparison?.usableSeats);
    const confirmed = commitAssembly(start, draft, date, time, target);
    assert.deepEqual(confirmed.room, original.room);
    assert.equal(validateBookings(confirmed), null);
    if (p === parallel) {
      const logged = recordTransition(start, confirmed, stamp(date, time));
      const restored = bookingContext(parseBackup(backupText(logged)).payload, target);
      const restoredBooking = restored.bookings.find((b) => b.id === target.id)!;
      assert.equal(restoredBooking.splitSeating, true);
      assert.deepEqual(restoredBooking.tables, assigned.tables);
      assert.equal(assignmentCapacity(restored, restoredBooking.tables, true), draft.capacity);
      const seated = changeBookingStatus(restored, target.id, "seated", stamp(date, time));
      assert.ok(assigned.tables.every((id) => tableState(id, seated, date, time) === "occupied"));
    }
  }
  assert.deepEqual(start, original);
});
