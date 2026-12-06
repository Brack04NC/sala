import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { undoBookingDeletion } from "../src/bookingActions";
import { saveBookingAndFocus } from "../src/bookingWorkflow";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import { applyProposal, moveTable, optimize, saveBooking, saveRoomLayout, stamp } from "../src/engine";
import {
  applyInventoryDraft,
  removeInventoryTable,
  updateInventoryTable,
} from "../src/inventory";
import { captureLayout, deleteReservation, initializeLayouts, selectServiceDate } from "../src/layouts";
import { recordTransition } from "../src/operations";
import { ReservationCalendar } from "../src/ReservationCalendar";
import { resizeRoom, roomOf } from "../src/room";
import { saveTimedLayout } from "../src/timeline";
import type { AppState, Booking, RoomElement } from "../src/types";

const DATE = "2026-11-25";
const NEXT = "2026-11-26";
const TIME = 1170;
const empty = () => initializeLayouts({ ...createDemo(DATE), bookings: [] });

function retireTable(state: AppState, id: string) {
  const tomorrow = selectServiceDate(state, NEXT, TIME);
  const draft = removeInventoryTable(tomorrow, id, NEXT, TIME);
  return recordTransition(
    tomorrow,
    applyInventoryDraft(tomorrow, draft, tomorrow.revision, NEXT, TIME),
    stamp(NEXT, TIME),
  );
}

test("Browsing preserved layouts after a table retirement does not change the snapshots", () => {
  const before = empty();
  const move = moveTable(before, "T12", 831, 625, false, DATE, TIME, 1);
  const moved = recordTransition(before, move, stamp(DATE, TIME));
  const retired = retireTable(moved, "T12");
  const timeline = structuredClone(retired.serviceTimeline);
  const serviceLayouts = structuredClone(retired.serviceLayouts);
  const history = structuredClone(retired.history);
  const browse = selectServiceDate(retired, DATE, TIME);

  assert.ok(!browse.tables.some((t) => t.id === "T12"));
  assert.equal(timeline![DATE].at(-1)?.inventory?.find((t) => t.id === "T12")?.x, 831);
  assert.deepEqual(browse.serviceTimeline, timeline);
  assert.deepEqual(browse.serviceLayouts, serviceLayouts);
  assert.deepEqual(browse.history, history);

  const settingsEdit = { ...browse, settings: { ...browse.settings, duration: 120 } };
  const saved = recordTransition(browse, settingsEdit, stamp(DATE, TIME));
  assert.deepEqual(saved.serviceTimeline, timeline);
});

test("Room changes preserve archived geometry and still protect an empty future setup", () => {
  const baseline = { ...empty(), room: { w: 1000, h: 800, elements: [] } };
  const table = baseline.tables.find((candidate) => candidate.id === "T12")!;
  const previous = captureLayout({ ...baseline, tables: [table], assemblies: [] });
  const live = { ...baseline, tables: [{ ...table, x: table.x - 250 }], assemblies: [] };
  const current = captureLayout(live);
  const state = {
    ...live,
    defaultLayout: current,
    layoutDate: NEXT,
    layoutTime: TIME,
    serviceLayouts: { [DATE]: previous, [NEXT]: current },
    serviceTimeline: { [DATE]: [{ ...previous, from: 0 }], [NEXT]: [{ ...current, from: 0 }] },
  };
  const column: RoomElement = {
    id: "pillar", label: "Pilastro", kind: "column", x: table.x, y: table.y, w: 40, h: 40,
  };
  const room = roomOf(state);
  const changedRoom = { ...room, elements: [...room.elements, column] };
  const saved = saveRoomLayout(state, changedRoom, state.tables, NEXT, TIME);
  assert.deepEqual(saved.room, changedRoom);
  assert.deepEqual(saved.serviceTimeline?.[DATE], state.serviceTimeline[DATE]);
  const planned = {
    ...state,
    serviceTimeline: {
      ...state.serviceTimeline,
      [NEXT]: [...state.serviceTimeline[NEXT], { ...previous, from: TIME + 30 }],
    },
  };
  assert.throws(() => saveRoomLayout(planned, changedRoom, planned.tables, NEXT, TIME), /allestimento salvato/);
});

test("Room and furniture dimensions create new snapshots without position changes", () => {
  const before = empty();
  const room = roomOf(before);
  const wider = saveRoomLayout(
    before,
    resizeRoom(room, room.w + 100, room.h),
    before.tables,
    DATE,
    TIME,
  );
  const savedRoom = recordTransition(before, wider, stamp(DATE, TIME));
  const context = selectServiceDate(savedRoom, DATE, TIME + 30);
  const draft = updateInventoryTable(
    context,
    "T12",
    { seats: 2, width: 72, height: 70 },
    "window",
    DATE,
    TIME + 30,
  );
  const next = applyInventoryDraft(context, draft, context.revision, DATE, TIME + 30);
  const saved = recordTransition(context, next, stamp(DATE, TIME + 30));
  const frames = saved.serviceTimeline![DATE];
  assert.deepEqual(frames.map((f) => f.from), [0, TIME, TIME + 30]);
  assert.deepEqual(frames.map((f) => f.room?.w), [1000, 1100, 1100]);
  assert.deepEqual(frames.map((f) => f.inventory?.find((t) => t.id === "T12")?.w), [70, 70, 72]);
  assert.deepEqual(frames[0].positions, frames[2].positions);
});

test("A first physical change archives the previous layout on a date with no snapshots", () => {
  const start = empty();
  const context = selectServiceDate(start, NEXT, TIME);
  assert.deepEqual(context.serviceTimeline, start.serviceTimeline);
  const changed = moveTable(context, "T12", 831, 625, false, NEXT, TIME, 1);
  const saved = recordTransition(context, changed, stamp(NEXT, TIME));
  assert.deepEqual(saved.serviceTimeline![NEXT].map((f) => f.from), [0, TIME]);
  assert.deepEqual(saved.serviceTimeline![NEXT].map((f) => f.positions.find((p) => p.id === "T12")?.x), [830, 831]);
});

test("Table zone changes and manual move authorizations are preserved at their own boundaries", () => {
  const before = empty();
  const draft = updateInventoryTable(
    before,
    "T12",
    { seats: 2, width: 70, height: 70 },
    "any",
    DATE,
    TIME,
  );
  const next = applyInventoryDraft(before, draft, before.revision, DATE, TIME);
  const saved = recordTransition(before, next, stamp(DATE, TIME));
  const context = selectServiceDate(saved, DATE, TIME + 30);
  const frames = saveTimedLayout(context, {
    ...captureLayout(context),
    manualMoveIds: ["T12"],
  })![DATE];

  assert.deepEqual(frames.map((f) => f.from), [0, TIME, TIME + 30]);
  assert.deepEqual(frames.map((f) => f.inventory?.find((t) => t.id === "T12")?.zone), ["window", "any", "any"]);
  assert.deepEqual(frames.at(-1)?.manualMoveIds, ["T12"]);
});

test("The day calendar shows a completed reservation on its retired table without offering new slots there", () => {
  const before = empty();
  const booking: Booking = {
    id: "closed-t12",
    name: "Servizio concluso",
    date: DATE,
    time: "19:30",
    duration: 90,
    reset: 15,
    guests: 2,
    status: "completed",
    tables: ["T12"],
    zone: "any",
    notes: "",
  };
  const next = recordTransition(before, { ...before, bookings: [booking] }, stamp(DATE, TIME));
  const retired = retireTable(next, "T12");
  const html = renderToStaticMarkup(createElement(ReservationCalendar, {
    state: retired,
    date: DATE,
    onDate: () => {},
    onEdit: () => {},
    onNew: () => {},
  }));
  assert.match(html, /<strong>T12<\/strong><small>Tavolo ritirato<\/small>/);
  assert.match(html, /Servizio concluso/);
  assert.doesNotMatch(html, /Prenota T12 alle/);
  assert.match(html, /Prenota T11 alle/);
});

test("Deleting and undoing a reservation preserves the historical furniture and room", () => {
  const start = empty();
  const booking: Booking = {
    id: "group",
    name: "Gruppo del primo giorno",
    date: DATE,
    time: "19:30",
    duration: 90,
    reset: 15,
    guests: 6,
    status: "pending",
    tables: [],
    zone: "any",
    notes: "",
  };
  const pending = saveBooking(start, booking);
  const service = stamp(DATE, TIME);
  const assigned = recordTransition(
    start,
    applyProposal(pending, optimize(pending, DATE, TIME)),
    service,
  );
  const firstFrame = assigned.serviceTimeline![DATE].at(-1)!;
  assert.equal(firstFrame.assemblies.length, 1);
  const laterView = selectServiceDate(assigned, NEXT, TIME);
  const wider = recordTransition(
    laterView,
    saveRoomLayout(laterView, resizeRoom(roomOf(laterView), 1100, 800), laterView.tables, NEXT, TIME),
    stamp(NEXT, TIME),
  );
  const table = laterView.tables.find((t) => !firstFrame.assemblies[0].tableIds.includes(t.id))!;
  const draft = updateInventoryTable(wider, table.id, {
    width: table.w + 2,
    height: table.h,
    seats: table.seats,
  }, table.zone, NEXT, TIME);
  const updated = recordTransition(
    wider,
    applyInventoryDraft(wider, draft, wider.revision, NEXT, TIME),
    stamp(NEXT, TIME),
  );
  const beforeDelete = selectServiceDate(updated, DATE, TIME);
  const deleted = recordTransition(beforeDelete, deleteReservation(beforeDelete, booking.id, DATE, TIME), service);
  const afterDelete = deleted.serviceTimeline![DATE].at(-1)!;
  assert.equal(afterDelete.assemblies.length, 0);
  assert.equal(afterDelete.room?.w, 1000);
  assert.equal(afterDelete.inventory?.find((t) => t.id === table.id)?.w, table.w);

  const undo = undoBookingDeletion(beforeDelete, deleted, deleted);
  const restored = recordTransition(deleted, selectServiceDate(undo, DATE, TIME), service);
  assert.deepEqual(restored.serviceTimeline, beforeDelete.serviceTimeline);
  assert.deepEqual(restored.serviceLayouts, beforeDelete.serviceLayouts);
  assert.deepEqual(restored.bookings, beforeDelete.bookings);
  assert.equal(roomOf(restored).w, 1100);
  assert.equal(restored.tables.find((t) => t.id === table.id)?.w, table.w + 2);
});

test("Editing a historical note from another service does not log a table movement", () => {
  const start = initializeLayouts(createDemo(DATE));
  const moved = recordTransition(
    start,
    moveTable(start, "T11", 641, 625, false, DATE, TIME, 1),
    stamp(DATE, TIME),
  );
  const nextDay = selectServiceDate(moved, NEXT, TIME);
  const booking = nextDay.bookings.find((b) => b.id === "demo-3")!;
  const edit = saveBookingAndFocus(nextDay, { ...booking, notes: "Nota storica" }, NEXT, TIME);
  const recorded = recordTransition(nextDay, edit.state, stamp(DATE, TIME));
  const events = recorded.history!.slice(nextDay.history!.length);

  assert.equal(recorded.layoutDate, DATE);
  assert.equal(recorded.tables.find((t) => t.id === "T11")?.x, 641);
  assert.deepEqual(recorded.serviceTimeline, moved.serviceTimeline);
  assert.equal(events.length, 1);
  assert.equal(events[0].target, "booking");
  assert.equal(events[0].after?.booking.notes, "Nota storica");
});
