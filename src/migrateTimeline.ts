import type {
  AppState,
  Booking,
  BookingSnapshot,
  ServiceLayout,
  Table,
  TimedLayout,
} from "./types";
import {
  assignmentCapacity,
  bookingMinute,
  bookingServiceDate,
  interval,
  splitAssignmentRows,
  stamp,
} from "./engine";
import { seatingCapacity, validLayout } from "./geometry";
import { roomOf } from "./room";
import { civilMinute } from "./time";
import { restaurantConfig } from "./restaurant.config";
export function legacyLayoutMinute(date: string, layout: ServiceLayout) {
  return layout.layoutFrom === undefined
    ? restaurantConfig.service.defaultView
    : Math.max(0, civilMinute(date, layout.layoutFrom));
}
/** Recover a v13 earlier composition from immutable before/after evidence when
 * the last global layout no longer supports that booking. Never guess poses. */
export function migrateServiceTimeline(
  state: AppState,
  layouts: Record<string, ServiceLayout>,
): Record<string, TimedLayout[]> {
  const result: Record<string, TimedLayout[]> = {};
  const history = [...(state.history ?? [])].sort(
    (a, b) => a.effectiveAt - b.effectiveAt || a.at - b.at,
  );
  for (const [date, current] of Object.entries(layouts)) {
    const end = legacyLayoutMinute(date, current),
      frames: TimedLayout[] = [];
    const bookings = state.bookings.filter(
      (b) =>
        bookingServiceDate(b) === date &&
        b.tables.length > 1 &&
        !["cancelled", "completed", "pending"].includes(b.status),
    );
    const unsupported = bookings.filter(
      (b) =>
        bookingMinute(b) < end &&
        assignmentCapacity(
          { ...state, assemblies: current.assemblies },
          b.tables,
          b.splitSeating,
        ) < b.guests,
    );
    const byMinute = new Map<number, Booking[]>();
    for (const b of unsupported) {
      const time = bookingMinute(b);
      const sameMinute = byMinute.get(time);
      if (sameMinute) sameMinute.push(b);
      else byMinute.set(time, [b]);
    }
    for (const [time, group] of byMinute) {
      const at = stamp(date, time);
      const snapshots = new Map<string, BookingSnapshot>();
      for (const event of history) {
        if (event.target !== "booking" || event.effectiveAt > at) continue;
        if (event.after?.resources.length)
          snapshots.set(event.entityId, event.after);
      }
      if (
        group.some((b) => {
          const evidence = snapshots.get(b.id);
          return (
            !evidence ||
            b.tables.some((id) => !evidence.resources.some((r) => r.id === id))
          );
        })
      )
        continue;
      const poses = new Map(
        (state.defaultLayout?.positions ?? current.positions).map((p) => [
          p.id,
          p,
        ]),
      );
      for (const event of history) {
        if (
          event.target === "table" &&
          event.tableAfter &&
          event.effectiveAt >= stamp(date, 0) &&
          event.effectiveAt <= at
        ) {
          const { id, x, y, rotation } = event.tableAfter;
          poses.set(id, { id, x, y, rotation });
        }
      }
      const active = bookings.filter(
        (other) =>
          stamp(other.date, other.time) <= at && interval(other)[1] > at,
      );
      for (const other of active)
        for (const { id, x, y, rotation } of snapshots.get(other.id)
          ?.resources ?? [])
          poses.set(id, { id, x, y, rotation });
      const tables: Table[] = state.tables.map((t) => {
        const p = poses.get(t.id);
        if (!p) return t;
        const rotate = Math.abs(t.rotation - p.rotation) % 180 === 90;
        return { ...t, ...p, w: rotate ? t.h : t.w, h: rotate ? t.w : t.h };
      });
      const assemblies = active.flatMap((other) => {
        const snapshot = snapshots.get(other.id);
        if (!snapshot) return [];
        if (other.splitSeating)
          return (splitAssignmentRows(snapshot.assemblies ?? [], other.tables) ?? []).map(
            ({ id, tableIds, capacity, label, seating }) => ({ id, tableIds, capacity, label, seating }),
          );
        const ids = [...other.tables].sort((a, b) =>
            a.localeCompare(b, undefined, { numeric: true }),
          ),
          members = tables.filter((t) => ids.includes(t.id));
        return [
          {
            id: `join-${[...ids].sort().join("-")}`,
            tableIds: ids,
            capacity: Math.min(
              members.reduce((n, t) => n + t.seats, 0),
              seatingCapacity(members),
            ),
            label: ids.join(" + "),
          },
        ];
      });
      if (
        validLayout(
          tables,
          assemblies,
          state.settings.clearance,
          roomOf(state),
        ) ||
        active.some(
          (other) =>
            assignmentCapacity({ ...state, tables, assemblies }, other.tables, other.splitSeating) <
            other.guests,
        )
      )
        continue;
      frames.push({
        from: time,
        positions: tables.map(({ id, x, y, rotation }) => ({
          id,
          x,
          y,
          rotation,
        })),
        assemblies,
        layoutFrom: at,
      });
    }
    result[date] = frames.length
      ? [
          ...(frames.some((frame) => frame.from === 0)
            ? []
            : [{ ...structuredClone(state.defaultLayout ?? current), from: 0 }]),
          ...frames,
          { ...structuredClone(current), from: end },
        ].sort((a, b) => a.from - b.from)
      : [{ ...structuredClone(current), from: 0 }];
  }
  return result;
}
