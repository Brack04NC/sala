import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  arrangeLanes,
  calendarEvents,
  eventPosition,
  monthDates,
  navigateDate,
  weekDates,
} from "../src/calendar";
import { stamp } from "../src/engine";
import type { Booking } from "../src/types";
const DATE = "2026-10-28";
const b = (patch: Partial<Booking> = {}): Booking => ({
  id: "test",
  name: "Ospite",
  guests: 2,
  date: DATE,
  time: "20:00",
  duration: 90,
  reset: 15,
  status: "confirmed",
  tables: ["T1"],
  zone: "any",
  notes: "",
  ...patch,
});
test("Weeks start on Monday and cross year boundaries", () => {
  assert.deepEqual(weekDates("2027-01-01"), [
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
    "2027-01-03",
  ]);
});
test("Month grid has six complete Monday-based weeks, including leap day", () => {
  const days = monthDates("2028-02-15");
  assert.equal(days.length, 42);
  assert.equal(days[0], "2028-01-31");
  assert.ok(days.includes("2028-02-29"));
  assert.equal(days[41], "2028-03-12");
});
test("Month navigation clamps end-of-month instead of jumping into the following month", () => {
  assert.equal(navigateDate("2027-01-31", "month", 1), "2027-02-28");
  assert.equal(navigateDate("2028-01-31", "month", 1), "2028-02-29");
  assert.equal(navigateDate("2026-10-28", "week", -1), "2026-10-21");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});
test("Daily service spans midnight without changing actual booking dates", () => {
  const bookings = [
    b({ time: "23:30" }),
    b({ id: "late", date: "2026-10-29", time: "00:30", duration: 30 }),
  ];
  const events = calendarEvents(bookings, DATE, 1080, 1500);
  assert.equal(events.length, 2);
  assert.equal(events[1].booking.date, "2026-10-29");
  assert.equal(events[0].continuesAfter, true);
  const next = calendarEvents(bookings, "2026-10-29");
  assert.equal(next.length, 2);
  assert.equal(next[0].continuesBefore, true);
});
test("Reservation beginning exactly at the range end is excluded and reset end is exclusive", () => {
  assert.equal(
    calendarEvents([b({ time: "01:00", date: "2026-10-29" })], DATE, 1080, 1500)
      .length,
    0,
  );
  assert.equal(
    calendarEvents(
      [b({ time: "18:00", duration: 45, reset: 15 })],
      DATE,
      1140,
      1200,
    ).length,
    0,
  );
});
test("An unfinished occupation from a previous day remains visible through the end of the range", () => {
  const e = calendarEvents(
    [b({ date: "2026-10-27", status: "seated" })],
    DATE,
    1080,
    1500,
  )[0];
  assert.equal(e.continuesBefore, true);
  assert.equal(e.continuesAfter, true);
  assert.equal(e.end, stamp(DATE, 1500));
  assert.equal(eventPosition(e, DATE, 1080, 1500).reset, 0);
});
test("Completed events use actual departure plus reset rather than forecast duration", () => {
  const e = calendarEvents(
    [b({ status: "completed", endedAt: stamp(DATE, "22:00") })],
    DATE,
    1080,
    1500,
  )[0];
  assert.equal(e.end, stamp(DATE, "22:15"));
  assert.equal(e.diningEnd, stamp(DATE, "22:00"));
});
test("Event position includes a separate proportional reset segment", () => {
  const e = calendarEvents([b()], DATE, 1080, 1500)[0],
    p = eventPosition(e, DATE, 1080, 1500);
  assert.ok(Math.abs(p.left - (120 / 420) * 100) < 0.001);
  assert.ok(Math.abs(p.width - (105 / 420) * 100) < 0.001);
  assert.ok(Math.abs(p.reset - (15 / 105) * 100) < 0.001);
});
test("Reset starts at its civil time across both daylight saving transitions", () => {
  const dayMinutes = 1440;
  for (const { date, duration, resetAt, endAt } of [
    { date: "2026-03-29", duration: 45, resetAt: 195, endAt: 210 },
    { date: "2026-10-25", duration: 120, resetAt: 150, endAt: 165 },
  ]) {
    const [event] = calendarEvents([b({ date, time: "01:30", duration })], date);
    const position = eventPosition(event, date, 0, dayMinutes);
    const displayedReset = position.left + position.width * (1 - position.reset / 100);
    assert.equal(event.end - event.diningEnd, 15 * 60000);
    assert.equal(Math.round((displayedReset * dayMinutes) / 100), resetAt);
    assert.equal(Math.round(((position.left + position.width) * dayMinutes) / 100), endAt);
  }
});
test("Overlapping events occupy separate lanes and exact end/start reuse a lane", () => {
  const events = calendarEvents(
    [
      b({ time: "19:00", duration: 60, reset: 0 }),
      b({ id: "overlap", time: "19:30", duration: 60, reset: 0 }),
      b({ id: "next", time: "20:00", duration: 60, reset: 0 }),
    ],
    DATE,
  );
  const layout = arrangeLanes(events);
  assert.equal(layout.lanes, 2);
  assert.equal(
    layout.events.find((e) => e.booking.id === "test")?.lane,
    layout.events.find((e) => e.booking.id === "next")?.lane,
  );
});
test("Full-day view includes lunch while evening view excludes it", () => {
  assert.equal(calendarEvents([b({ time: "12:00" })], DATE).length, 1);
  assert.equal(
    calendarEvents([b({ time: "12:00" })], DATE, 1080, 1500).length,
    0,
  );
});
