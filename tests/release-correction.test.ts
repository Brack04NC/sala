import assert from "node:assert/strict";
import { test } from "node:test";
import { changeBookingStatus, saveBookingInput } from "../src/bookingActions";
import { bookingDelay, saveBooking, stamp, validateBookings } from "../src/engine";
import { backupText, parseBackup } from "../src/storage";
import type { Booking } from "../src/types";
import { createLegacyDemo } from "./fixtures/legacy-demo";

const date = "2026-11-27";
const at = (time: string) => stamp(date, time);
const first: Booking = {
  id: "first",
  name: "Primo turno fittizio",
  date,
  time: "19:00",
  guests: 2,
  duration: 90,
  reset: 15,
  status: "seated",
  tables: ["T1"],
  zone: "any",
  notes: "",
  seatedAt: at("19:00"),
};
const second: Booking = {
  ...first,
  id: "second",
  name: "Secondo turno fittizio",
  time: "20:30",
  status: "confirmed",
  seatedAt: undefined,
};

function correctEarlyRelease() {
  const demo = createLegacyDemo(date);
  const initial = {
    ...demo,
    tables: demo.tables.filter(({ id }) => id === "T1"),
    bookings: [first],
    defaultLayout: undefined,
  };
  const closed = changeBookingStatus(initial, first.id, "completed", at("20:10"));
  const booked = saveBookingInput(closed, second, at("20:12"));
  assert.equal(booked.bookings[1].status, "confirmed");
  return saveBookingInput(booked, booked.bookings[0], at("20:20"));
}

test("correcting an early release keeps the next assignment while delaying actual seating", () => {
  const corrected = correctEarlyRelease();
  assert.equal(corrected.bookings[0].previousReleaseAt, at("20:25"));
  const restored = parseBackup(backupText(corrected)).payload;
  const [closed, planned] = restored.bookings;
  assert.equal(closed.endedAt, at("20:20"));
  assert.equal(closed.previousReleaseAt, at("20:25"));
  assert.equal(planned.status, "confirmed");
  assert.deepEqual(planned.tables, ["T1"]);
  assert.equal(bookingDelay(restored, planned)?.availableAt, at("20:35"));
  assert.equal(validateBookings(restored, -Infinity), null);

  const newRequest = saveBooking({ ...restored, bookings: [closed] }, {
    ...second,
    id: "new",
    time: "20:28",
    status: "pending",
    tables: [],
  });
  assert.equal(newRequest.bookings[1].status, "pending");
  assert.deepEqual(newRequest.bookings[1].tables, []);
  assert.throws(
    () => changeBookingStatus(restored, planned.id, "seated", at("20:34")),
    /ancora impegnato/,
  );
  const seated = changeBookingStatus(restored, planned.id, "seated", at("20:35"));
  assert.equal(seated.bookings[1].seatedAt, at("20:35"));
  assert.throws(
    () => saveBookingInput(seated, closed, at("20:21")),
    /[Cc]onflitto/,
  );
});

test("repeated corrections keep the earliest release until a new release is at least as early", () => {
  const corrected = correctEarlyRelease();
  const revised = saveBookingInput(corrected, corrected.bookings[0], at("20:17"));
  assert.equal(revised.bookings[0].previousReleaseAt, at("20:25"));
  assert.equal(bookingDelay(revised, revised.bookings[1])?.availableAt, at("20:32"));

  const earlier = saveBookingInput(revised, revised.bookings[0], at("20:09"));
  assert.equal(earlier.bookings[0].previousReleaseAt, undefined);
  assert.equal(bookingDelay(earlier, earlier.bookings[1]), undefined);
});

test("a recorded previous release is discarded on reopening and validated when importing a backup", () => {
  const corrected = correctEarlyRelease();
  const [closed] = corrected.bookings;
  const reopened = changeBookingStatus(corrected, closed.id, "pending", at("20:22"));
  assert.equal(reopened.bookings[0].previousReleaseAt, undefined);
  const historyRestored = saveBooking({ ...corrected, bookings: [] }, {
    ...closed,
    seatedAt: undefined,
    endedAt: undefined,
    status: "pending",
    tables: [],
  });
  assert.equal(historyRestored.bookings[0].previousReleaseAt, undefined);

  for (const patch of [
    { status: "confirmed" },
    { endedAt: undefined },
    { previousReleaseAt: at("19:14") },
    { previousReleaseAt: at("20:35") },
    { previousReleaseAt: Infinity },
  ]) {
    const invalid = { ...corrected, bookings: [{ ...closed, ...patch } as Booking] };
    assert.throws(() => parseBackup(backupText(invalid)), /rilascio precedente non valido/);
  }
});
