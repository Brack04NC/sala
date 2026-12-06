import assert from "node:assert/strict";
import { test } from "node:test";
import { undoBookingDeletion } from "../src/bookingActions";
import { createLegacyDemo as createDemo } from "./fixtures/legacy-demo";
import { stamp } from "../src/engine";
import {
  deleteReservation,
  initializeLayouts,
  selectServiceDate,
} from "../src/layouts";
import {
  bookingArchive,
  initializeOperations,
  recordTransition,
} from "../src/operations";
import type { Booking } from "../src/types";

const date = "2026-10-29";
const time = 1170;
const booking: Booking = {
  id: "restored",
  name: "Ospite di collaudo",
  date,
  time: "19:30",
  guests: 2,
  duration: 90,
  reset: 15,
  status: "completed",
  tables: ["T4"],
  seatedAt: stamp(date, "19:45"),
  endedAt: stamp(date, "21:00"),
  zone: "any",
  notes: "Nota di collaudo",
};

function snapshot(reservation: Booking) {
  const initial = initializeOperations({
    ...createDemo(date),
    bookings: [reservation],
  });
  const before = selectServiceDate(
    initializeLayouts(initial, date),
    date,
    time,
  );
  const serviceAt = reservation.endedAt ?? stamp(date, time);
  const after = recordTransition(
    before,
    deleteReservation(before, reservation.id, date, time),
    serviceAt,
  );
  return { before, after, serviceAt };
}

test("Undo restores a closed booking with the original table, times, and history", () => {
  const { before, after, serviceAt } = snapshot(booking);
  const restored = recordTransition(
    after,
    undoBookingDeletion(before, after, after),
    serviceAt,
  );
  assert(
    bookingArchive(after).find((row) => row.booking.id === booking.id)?.deleted,
  );
  assert.deepEqual(restored.bookings, before.bookings);
  assert.deepEqual(restored.serviceTimeline, before.serviceTimeline);
  const originalRow = bookingArchive(before).find(
    (row) => row.booking.id === booking.id,
  );
  const restoredRow = bookingArchive(restored).find(
    (row) => row.booking.id === booking.id,
  );
  assert.equal(restoredRow?.deleted, false);
  assert.deepEqual(restoredRow?.booking, originalRow?.booking);
  assert.deepEqual(restoredRow?.resources, originalRow?.resources);
  assert.deepEqual(
    restored.history
      ?.filter((event) => event.entityId === booking.id)
      .map((event) => event.action),
    ["imported", "deleted", "restored"],
  );
});

test("Undo can restore an active reservation exactly and refuses to overwrite subsequent changes", () => {
  const { seatedAt, endedAt, ...details } = booking;
  const confirmed = { ...details, status: "confirmed" } as const;
  const { before, after } = snapshot(confirmed);
  const restored = undoBookingDeletion(before, after, after);
  assert.deepEqual(restored.bookings, before.bookings);
  assert.deepEqual(restored.serviceTimeline, before.serviceTimeline);
  const later = {
    ...after,
    revision: after.revision + 1,
    bookings: [{ ...confirmed, id: "later" }],
  };
  assert.throws(
    () => undoBookingDeletion(before, after, later),
    /sala è cambiata/,
  );
  assert.equal(later.bookings[0].id, "later");
});
