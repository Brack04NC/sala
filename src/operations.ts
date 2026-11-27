import type {
  AppState,
  Booking,
  BookingSnapshot,
  HistoryEntry,
  ResourceSnapshot,
  Team,
} from "./types";
import {
  bookingAssemblies,
  bookingMinute,
  bookingServiceDate,
  bookingUsesCurrentLayout,
  effectiveTableIds,
  stamp,
} from "./engine";
import {
  captureLayout,
  rememberServiceLayout,
  selectServiceDate,
  tablesForLayout,
} from "./layouts";
import { layoutAt, sameServiceLayout } from "./timeline";
import { restaurantConfig } from "./restaurant.config";

export const defaultTeam = (): Team => ({
  useZones: true,
  useWaiters: false,
  zones: [
    { id: "window", name: "Lato finestre", color: "#729786" },
    { id: "inner", name: "Sala interna", color: "#a0ac74" },
  ],
  waiters: [],
});
export function resourceSnapshot(s: AppState, id: string): ResourceSnapshot {
  const table = s.tables.find((t) => t.id === id);
  if (!table) throw Error("Tavolo non trovato.");
  const team = s.team ?? defaultTeam();
  const zone = team.useZones
    ? team.zones.find((z) => z.id === table.serviceZoneId)
    : undefined;
  const waiter =
    team.useWaiters && table.waiterId !== null
      ? team.waiters.find(
          (w) => w.active && w.id === (table.waiterId || zone?.waiterId),
        )
      : undefined;
  return {
    id,
    seats: table.seats,
    ...(zone ? { zoneId: zone.id } : {}),
    zoneName: zone?.name ?? "Senza zona",
    ...(waiter ? { waiterId: waiter.id } : {}),
    waiterName: waiter?.name ?? "Non assegnato",
    x: table.x,
    y: table.y,
    w: table.w,
    h: table.h,
    rotation: table.rotation,
  };
}
export function bookingSnapshot(s: AppState, b: Booking): BookingSnapshot {
  const frame = bookingUsesCurrentLayout(s, b)
    ? undefined
    : layoutAt(s, bookingServiceDate(b), bookingMinute(b));
  const source = frame ? { ...s, tables: tablesForLayout(s, frame) } : s;
  const resources = effectiveTableIds(
    b.tables,
    bookingAssemblies(s, b),
  ).flatMap((id) => {
    if (s.tables.some((t) => t.id === id))
      return [resourceSnapshot(source, id)];
    for (const event of [...(s.history ?? [])].reverse()) {
      const old = [
        ...(event.after?.resources ?? []),
        ...(event.before?.resources ?? []),
        ...(event.tableAfter ? [event.tableAfter] : []),
        ...(event.tableBefore ? [event.tableBefore] : []),
      ].find((r) => r.id === id);
      if (old) return [structuredClone(old)];
    }
    const historical = layoutAt(s, bookingServiceDate(b), bookingMinute(b))
      ?.inventory?.find((t) => t.id === id);
    const retired = historical ?? s.retiredTables?.find((t) => t.id === id);
    return retired ? [resourceSnapshot({ ...s, tables: [retired] }, id)] : [];
  });
  return { booking: structuredClone(b), resources };
}
export function initializeOperations(
  state: AppState,
  at = Date.now(),
): AppState {
  const s: AppState = {
    ...state,
    settings: { ...state.settings, name: restaurantConfig.name },
    team: state.team ?? defaultTeam(),
    tables: state.tables.map((t) => ({
      ...t,
      ...(!state.team
        ? { serviceZoneId: t.zone === "any" ? undefined : t.zone }
        : {}),
    })),
  };
  if (s.historyVersion === 1) return { ...s, history: s.history ?? [] };
  const history: HistoryEntry[] = [...(s.history ?? [])];
  for (const b of s.bookings)
    history.push({
      id: `import-booking-${b.id}`,
      at,
      effectiveAt: stamp(b.date, b.time),
      target: "booking",
      entityId: b.id,
      action: "imported",
      after: bookingSnapshot(s, b),
    });
  for (const t of s.tables)
    history.push({
      id: `import-table-${t.id}`,
      at,
      effectiveAt: at,
      target: "table",
      entityId: t.id,
      action: "imported",
      tableAfter: resourceSnapshot(s, t.id),
    });
  return { ...s, historyVersion: 1, history };
}
const equal = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);
/** Append immutable snapshots only for applied changes; previews never call this function. */
export function recordTransition(
  previous: AppState,
  next: AppState,
  effectiveAt: number,
  at = Date.now(),
): AppState {
  const before = initializeOperations(previous, at);
  const after = initializeOperations(next, at);
  let beforeInView = before;
  if (
    after.layoutDate &&
    after.layoutTime !== undefined &&
    (before.layoutDate !== after.layoutDate ||
      before.layoutTime !== after.layoutTime)
  ) {
    try {
      beforeInView = selectServiceDate(before, after.layoutDate, after.layoutTime);
    } catch {
      // An operation can release an active constraint that prevented opening this turn.
    }
  }
  const history = [...before.history!];
  const append = (event: Omit<HistoryEntry, "id" | "at" | "effectiveAt">) =>
    history.push({
      ...event,
      id: `event-${at}-${next.revision}-${history.length}`,
      at,
      effectiveAt,
    });
  const oldBookings = new Map(before.bookings.map((b) => [b.id, b]));
  const newBookings = new Map(after.bookings.map((b) => [b.id, b]));
  const recordedSnapshots = new Map<string, BookingSnapshot>();
  for (const event of before.history!)
    if (event.target === "booking" && (event.after ?? event.before))
      recordedSnapshots.set(event.entityId, (event.after ?? event.before)!);
  for (const id of new Set([...oldBookings.keys(), ...newBookings.keys()])) {
    const old = oldBookings.get(id),
      current = newBookings.get(id);
    const frozen = recordedSnapshots.get(id);
    const oldSnapshot = old
      ? ["completed", "cancelled"].includes(old.status) && frozen
        ? { ...structuredClone(frozen), booking: structuredClone(old) }
        : bookingSnapshot(before, old)
      : undefined;
    let newSnapshot = current ? bookingSnapshot(after, current) : undefined;
    if (
      newSnapshot &&
      current &&
      ["completed", "cancelled"].includes(current.status) &&
      ((!old && frozen) ||
        (old && ["completed", "cancelled"].includes(old.status)))
    )
      newSnapshot = {
        ...newSnapshot,
        resources: structuredClone((oldSnapshot ?? frozen)!.resources),
      };
    // Cancellation clears live assignments; the archive keeps their last attribution.
    if (
      newSnapshot &&
      !newSnapshot.resources.length &&
      oldSnapshot?.resources.length &&
      current?.status === "cancelled"
    )
      newSnapshot = { ...newSnapshot, resources: oldSnapshot.resources };
    const bookingChanged = !equal(old, current);
    const attributionChanged =
      current &&
      !["completed", "cancelled"].includes(current.status) &&
      !equal(oldSnapshot?.resources, newSnapshot?.resources);
    if (!bookingChanged && !attributionChanged) continue;
    const wasDeleted = history.some(
      (e) =>
        e.target === "booking" && e.entityId === id && e.action === "deleted",
    );
    append({
      target: "booking",
      entityId: id,
      action: !current
        ? "deleted"
        : !old
          ? wasDeleted
            ? "restored"
            : "created"
          : "updated",
      before: oldSnapshot,
      after: newSnapshot,
    });
  }
  for (const table of after.tables) {
    const old = beforeInView.tables.find((t) => t.id === table.id);
    const a = old ? resourceSnapshot(beforeInView, table.id) : undefined,
      b = resourceSnapshot(after, table.id);
    if (!equal(a, b))
      append({
        target: "table",
        entityId: table.id,
        action: old ? "updated" : "created",
        tableBefore: a,
        tableAfter: b,
      });
  }
  for (const table of beforeInView.tables)
    if (!after.tables.some((t) => t.id === table.id))
      append({
        target: "table",
        entityId: table.id,
        action: "deleted",
        tableBefore: resourceSnapshot(beforeInView, table.id),
      });
  const recorded = {
    ...after,
    history,
    revision: Math.max(next.revision, previous.revision + 1),
  };
  if (!recorded.layoutDate) return recorded;
  // Release operations and undo provide an already prepared timeline.
  if (
    !equal(before.serviceTimeline, recorded.serviceTimeline) ||
    !equal(before.serviceLayouts, recorded.serviceLayouts)
  )
    return recorded;
  const baseline = captureLayout(beforeInView);
  if (!recorded.serviceTimeline?.[recorded.layoutDate]?.length) {
    return rememberServiceLayout(
      recorded,
      beforeInView.layoutDate === recorded.layoutDate ? baseline : undefined,
    );
  }
  if (
    beforeInView.layoutDate !== recorded.layoutDate ||
    beforeInView.layoutTime !== recorded.layoutTime
  )
    return recorded;
  return sameServiceLayout(baseline, captureLayout(recorded))
    ? recorded
    : rememberServiceLayout(recorded, baseline);
}
export interface ArchiveRow extends BookingSnapshot {
  deleted: boolean;
  imported: boolean;
}
/** Latest booking versions, including deleted records, without rewriting closed attribution. */
export function bookingArchive(s: AppState): ArchiveRow[] {
  const rows = new Map<string, ArchiveRow>();
  for (const e of s.history ?? [])
    if (e.target === "booking") {
      const snap = e.after ?? e.before;
      if (snap)
        rows.set(e.entityId, {
          ...snap,
          deleted: e.action === "deleted",
          imported: e.action === "imported",
        });
    }
  for (const b of s.bookings) {
    const archived = rows.get(b.id);
    if (!archived || !["completed", "cancelled"].includes(b.status))
      rows.set(b.id, {
        ...bookingSnapshot(s, b),
        deleted: false,
        imported: archived?.imported ?? true,
      });
  }
  return [...rows.values()].sort(
    (a, b) =>
      stamp(b.booking.date, b.booking.time) -
      stamp(a.booking.date, a.booking.time),
  );
}
export interface ArchiveFilter {
  from: string;
  to: string;
  zone: string;
  waiter: string;
  query: string;
  status: string;
  table?: string;
}
export function matchesArchive(row: BookingSnapshot, f: ArchiveFilter) {
  const b = row.booking;
  const resources = row.resources.length
    ? row.resources
    : [{ id: "", zoneId: undefined, waiterId: undefined }];
  const resourceMatches = resources.some(
    (r) =>
      (!f.table || r.id === f.table) &&
      (f.zone === "all" || (r.zoneId ?? "none") === f.zone) &&
      (f.waiter === "all" || (r.waiterId ?? "none") === f.waiter),
  );
  return (
    (!f.from || b.date >= f.from) &&
    (!f.to || b.date <= f.to) &&
    (f.status === "all" || b.status === f.status) &&
    resourceMatches &&
    `${b.name} ${b.notes} ${row.resources.map((r) => `${r.id} ${r.zoneName} ${r.waiterName}`).join(" ")}`
      .toLocaleLowerCase("it")
      .includes(f.query.toLocaleLowerCase("it"))
  );
}
export function saveTeam(
  state: AppState,
  team: Team,
  assignments: Array<{
    id: string;
    serviceZoneId?: string;
    waiterId?: string | null;
  }>,
): AppState {
  for (const values of [team.zones, team.waiters]) {
    if (
      new Set(values.map((v) => v.id)).size !== values.length ||
      values.some((v) => !v.id || !v.name.trim() || v.name.trim().length > 60)
    )
      throw Error("Usa nomi da 1 a 60 caratteri e identificativi distinti.");
    if (
      new Set(values.map((v) => v.name.trim().toLocaleLowerCase("it"))).size !==
      values.length
    )
      throw Error("Usa nomi distinti per zone e camerieri.");
  }
  if (team.zones.some((z) => !/^#[0-9a-f]{6}$/i.test(z.color)))
    throw Error("Colore di zona non valido.");
  const validWaiter = (id?: string | null) =>
    !id || team.waiters.some((w) => w.id === id && w.active);
  if (team.zones.some((z) => !validWaiter(z.waiterId)))
    throw Error("Rimuovi le assegnazioni ai camerieri non attivi.");
  if (
    assignments.length !== state.tables.length ||
    new Set(assignments.map((a) => a.id)).size !== state.tables.length ||
    state.tables.some((t) => !assignments.some((a) => a.id === t.id))
  )
    throw Error("Conserva tutti i tavoli nell’assegnazione.");
  if (
    assignments.some(
      (a) =>
        (a.serviceZoneId &&
          !team.zones.some((z) => z.id === a.serviceZoneId)) ||
        !validWaiter(a.waiterId),
    )
  )
    throw Error("Zona o cameriere non valido.");
  return {
    ...state,
    team: structuredClone(team),
    tables: state.tables.map((t) => ({
      ...t,
      ...assignments.find((a) => a.id === t.id)!,
    })),
    revision: state.revision + 1,
  };
}
export function statistics(rows: ArchiveRow[]) {
  const active = rows.filter(
    (r) => !r.deleted && r.booking.status !== "cancelled",
  );
  const served = active.filter((r) =>
    ["seated", "completed"].includes(r.booking.status),
  );
  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    bookings: 0,
    guests: 0,
  }));
  for (const { booking: b } of active) {
    const h = Number(b.time.slice(0, 2));
    hours[h].bookings++;
    hours[h].guests += b.guests;
  }
  const waiters = new Map<
    string,
    { id: string; name: string; bookings: number; guests: number }
  >();
  for (const row of served) {
    const staff = [
      ...new Map(
        row.resources.map((r) => [
          r.waiterId ?? "none",
          { id: r.waiterId ?? "none", name: r.waiterName },
        ]),
      ).values(),
    ];
    if (!staff.length) staff.push({ id: "none", name: "Non assegnato" });
    for (const w of staff) {
      const item = waiters.get(w.id) ?? { ...w, bookings: 0, guests: 0 };
      item.bookings += 1 / staff.length;
      item.guests += row.booking.guests / staff.length;
      waiters.set(w.id, item);
    }
  }
  return {
    active: active.length,
    pending: active.filter((r) => r.booking.status === "pending").length,
    confirmed: active.filter((r) =>
      ["confirmed", "arrived"].includes(r.booking.status),
    ).length,
    servedGuests: served.reduce((n, r) => n + r.booking.guests, 0),
    guests: active.reduce((sum, r) => sum + r.booking.guests, 0),
    completed: active.filter((r) => r.booking.status === "completed").length,
    cancelled: rows.filter(
      (r) => !r.deleted && r.booking.status === "cancelled",
    ).length,
    hours,
    waiters: [...waiters.values()].sort((a, b) => b.guests - a.guests),
  };
}
