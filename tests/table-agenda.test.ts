import assert from "node:assert/strict";
import test from "node:test";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import { stamp } from "../src/engine";
import { captureLayout } from "../src/layouts";
import {
  bookingArchive,
  bookingSnapshot,
  initializeOperations,
  recordTransition,
  tableBookingAgenda,
} from "../src/operations";
import type { AppState, Assembly, Booking, Table } from "../src/types";

const date = "2026-12-05";
const previous = "2026-12-04";
const next = "2026-12-06";
const at = stamp(date, "19:30");

const booking = (id: string, patch: Partial<Booking> = {}): Booking => ({
  id,
  name: id,
  guests: 2,
  date,
  time: "19:30",
  duration: 90,
  reset: 15,
  status: "confirmed",
  tables: ["T1"],
  zone: "any",
  notes: "",
  ...patch,
});

const table = (id: string, x: number, patch: Partial<Table> = {}): Table => ({
  id, x, y: 200, w: 100, h: 70, seats: 4, rotation: 0, zone: "any",
  locked: false,
  ...patch,
});
const grouped: Assembly = {
  id: "group", label: "T1 + T2", tableIds: ["T1", "T2"], capacity: 6,
};
const empty: AppState = {
  ...createDemo(date),
  room: { w: 1100, h: 800, elements: [] },
  tables: [table("T1", 100), table("T2", 360)],
  bookings: [],
};
const joined = {
  ...empty,
  tables: [table("T1", 100), table("T2", 200, { w: 70, h: 100, rotation: 90 })],
  assemblies: [grouped],
};

test("the table agenda includes earlier open services and uses future assignment layouts", () => {
  const bookings = [
    booking("open", { date: previous, status: "seated", seatedAt: stamp(previous, "19:30") }),
    booking("current"),
    booking("late-current", { date: next, time: "00:30" }),
    booking("future", { date: next, tables: ["T2"] }),
    booking("other", { date: next, time: "18:30", tables: ["T2"] }),
    booking("cancelled", { date: next, status: "cancelled" }),
  ];
  const state = {
    ...empty,
    bookings,
    serviceTimeline: {
      [next]: [{ ...captureLayout(empty), from: 0 }, { ...captureLayout(joined), from: 1170 }],
    },
  };
  const agenda = tableBookingAgenda(state, "T1", date, 1170);
  assert.deepEqual(agenda.service.map((b) => b.id), ["open", "current", "late-current"]);
  assert.deepEqual(agenda.next.map((b) => b.id), ["future"]);
});

test("a reassigned, cancelled, and deleted booking is listed once on both tables", () => {
  const original = booking("changed");
  const initial = initializeOperations({ ...empty, bookings: [original] }, at);
  const move = recordTransition(
    initial,
    { ...initial, bookings: [{ ...original, tables: ["T2"] }] },
    at,
  );
  const cancel = recordTransition(
    move,
    { ...move, bookings: [{ ...original, tables: [], status: "cancelled" }] },
    at,
  );
  const removed = recordTransition(cancel, { ...cancel, bookings: [] }, at);
  for (const id of ["T1", "T2"]) {
    const agenda = tableBookingAgenda(removed, id, date, 1170);
    assert.deepEqual(agenda.service, []);
    assert.equal(agenda.history.length, 1);
    const history = agenda.history[0];
    assert.equal(history.row.deleted, true);
    assert.equal(history.row.booking.status, "cancelled");
    assert.deepEqual(history.lastAssignment.resources.map((r) => r.id), [id]);
    assert.deepEqual(history.events.map((event) => event.action), [
      "imported", "updated", "updated", "deleted",
    ]);
    assert.deepEqual(history.events[1].before?.booking.tables, ["T1"]);
    assert.deepEqual(history.events[1].after?.booking.tables, ["T2"]);
  }
});

test("a closed group retains the orientation, available seats, and capacity of its service frame", () => {
  const planned = booking("closed", {
    guests: 6,
    date: previous,
    tables: ["T1", "T2"],
  });
  const closed = {
    ...planned,
    status: "completed" as const,
    seatedAt: stamp(previous, "19:35"),
    endedAt: stamp(previous, "20:45"),
  };
  const initial = initializeOperations({
    ...empty,
    bookings: [planned],
    serviceTimeline: { [previous]: [{ ...captureLayout(joined), from: 0 }] },
  }, at);
  const expected = bookingSnapshot(initial, planned).assemblies?.[0];
  assert.ok(expected);
  assert.equal(expected.capacity, 6);
  assert.deepEqual(expected.tables.map(({ id, w, h, rotation }) => [id, w, h, rotation]), [
    ["T1", 100, 70, 0],
    ["T2", 70, 100, 90],
  ]);
  assert.equal(expected.seatSlots.length, 6);
  assert.ok(expected.seatSlots.some((chair) => chair.tableId === "T2" && chair.side === "east"));
  const finished = recordTransition(initial, { ...initial, bookings: [closed] }, closed.endedAt);
  const changedLayout = {
    ...finished,
    serviceTimeline: { [previous]: [{ ...captureLayout(empty), from: 0 }] },
    bookings: [{ ...closed, notes: "Nota aggiunta dopo la separazione" }],
  };
  const updated = recordTransition(finished, changedLayout, at);
  assert.deepEqual(bookingArchive(updated)[0].assemblies, [expected]);
  assert.equal(bookingArchive(updated)[0].booking.notes, "Nota aggiunta dopo la separazione");
  assert.deepEqual(tableBookingAgenda(updated, "T2", date, 1170).history[0].lastAssignment.assemblies, [expected]);
});

test("a later physical move logs both poses without changing the saved booking frame", () => {
  const guest = booking("occupied", {
    tables: ["T1", "T2"],
    guests: 6,
    status: "seated",
    seatedAt: at,
  });
  const later = { ...joined, tables: joined.tables.map((t) => ({ ...t, x: t.x + 80 })) };
  const initial = initializeOperations({
    ...joined,
    bookings: [guest],
    layoutTime: 1230,
    serviceTimeline: { [date]: [{ ...captureLayout(joined), from: 0 }] },
  }, at);
  const changed = recordTransition(initial, {
    ...initial,
    tables: later.tables,
    serviceTimeline: {
      [date]: [...initial.serviceTimeline![date], { ...captureLayout(later), from: 1230 }],
    },
  }, stamp(date, "20:30"));
  const change = changed.history?.filter((e) => e.entityId === guest.id).at(-1);
  assert.equal(change?.before?.assemblies?.[0].tables[0].x, 100);
  assert.equal(change?.after?.assemblies?.[0].tables[0].x, 180);
  assert.equal(bookingSnapshot(changed, guest).assemblies?.[0].tables[0].x, 100);
});
