import type { Booking } from "./types";
import { clock, interval, stamp } from "./engine";
import { addCivilDays, civilMinute } from "./time";
export type CalendarMode = "day" | "week" | "month";
export const addDays = addCivilDays;
export function weekDates(date: string) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const first = addDays(date, -((day + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}
export function monthDates(date: string) {
  const first = date.slice(0, 7) + "-01";
  return Array.from({ length: 42 }, (_, i) => addDays(weekDates(first)[0], i));
}
export function navigateDate(date: string, mode: CalendarMode, delta: number) {
  if (mode !== "month") return addDays(date, delta * (mode === "week" ? 7 : 1));
  const d = new Date(`${date}T12:00:00Z`),
    day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + delta);
  const last = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
  ).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
export interface CalendarEvent {
  booking: Booking;
  start: number;
  end: number;
  diningEnd: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  lane: number;
  laneCount?: number;
}
export function calendarEvents(
  bookings: Booking[],
  date: string,
  startMinute = 0,
  endMinute = 1440,
): CalendarEvent[] {
  const from = stamp(date, startMinute),
    to = stamp(date, endMinute);
  return bookings
    .flatMap((b) => {
      const [start, rawEnd] = interval(b),
        end = b.status === "cancelled" ? start + b.duration * 60000 : rawEnd;
      if (start >= to || end <= from) return [];
      const diningEnd =
        b.status === "seated"
          ? Infinity
          : b.status === "completed"
            ? (b.endedAt ?? start + b.duration * 60000)
            : start + b.duration * 60000;
      return [
        {
          booking: b,
          start: Math.max(start, from),
          end: Math.min(end, to),
          diningEnd: Math.min(diningEnd, to),
          continuesBefore: start < from,
          continuesAfter: end > to,
          lane: 0,
        },
      ];
    })
    .sort(
      (a, b) =>
        a.start - b.start ||
        b.end - a.end ||
        a.booking.id.localeCompare(b.booking.id),
    );
}
export function arrangeLanes(events: CalendarEvent[]) {
  const sorted = [...events].sort((a, b) => a.start - b.start || b.end - a.end),
    result: CalendarEvent[] = [];
  let cluster: CalendarEvent[] = [],
    ends: number[] = [],
    clusterEnd = -Infinity,
    maximum = 1;
  const flush = () => {
    const count = Math.max(1, ends.length);
    maximum = Math.max(maximum, count);
    result.push(...cluster.map((e) => ({ ...e, laneCount: count })));
    cluster = [];
    ends = [];
  };
  for (const e of sorted) {
    if (e.start >= clusterEnd && cluster.length) flush();
    let lane = ends.findIndex((end) => end <= e.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = e.end;
    cluster.push({ ...e, lane });
    clusterEnd = Math.max(clusterEnd, e.end);
  }
  if (cluster.length) flush();
  return { events: result, lanes: maximum };
}
export function eventPosition(
  e: CalendarEvent,
  date: string,
  startMinute: number,
  endMinute: number,
) {
  const start = civilMinute(date, e.start),
    end = civilMinute(date, e.end),
    duration = endMinute - startMinute;
  return {
    left: ((start - startMinute) / duration) * 100,
    width: Math.max(0.2, ((end - start) / duration) * 100),
    reset:
      (Math.max(0, e.end - Math.max(e.start, e.diningEnd)) /
        (e.end - e.start)) *
      100,
  };
}
export const timeLabel = (m: number) => clock(m) + (m >= 1440 ? " +1" : "");
