import type {
  AppState,
  AssemblySnapshot,
  Booking,
  BookingSnapshot,
  HistoryEntry,
  ResourceSnapshot,
  Team,
} from "./types";
import {
  bookingMinute,
  bookingServiceDate,
  bookingTableIds,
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
import { configureSeating } from "./geometry";
import { roomOf } from "./room";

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
export function bookingSnapshot(
  s: AppState,
  b: Booking,
  recordMovement = false,
): BookingSnapshot {
  const date = bookingServiceDate(b);
  const saved = layoutAt(s, date, bookingMinute(b));
  const selected = s.layoutTime === undefined ? undefined : layoutAt(s, date, s.layoutTime);
  const useLive = bookingUsesCurrentLayout(s, b) &&
    (recordMovement || !saved || selected === saved);
  const frame = useLive ? undefined : saved;
  const groups = useLive ? s.assemblies : (frame?.assemblies ?? []);
  const savedTables = frame?.inventory &&
    tablesForLayout({ tables: frame.inventory }, frame);
  const liveTables = frame ? tablesForLayout(s, frame) : s.tables;
  const archivedById = new Map(savedTables?.map((t) => [t.id, t]));
  const tables = liveTables.map((t) => {
    const recorded = archivedById.get(t.id);
    if (!recorded) return t;
    archivedById.delete(t.id);
    return {
      ...recorded,
      serviceZoneId: t.serviceZoneId,
      waiterId: t.waiterId,
    };
  });
  tables.push(...archivedById.values());
  const source = { ...s, tables };
  const resources = effectiveTableIds(b.tables, groups).flatMap((id) => {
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
    const historical = saved?.inventory?.find((t) => t.id === id);
    const retired = historical ?? s.retiredTables?.find((t) => t.id === id);
    return retired ? [resourceSnapshot({ ...s, tables: [retired] }, id)] : [];
  });
  const result = { booking: structuredClone(b), resources };
  const usedGroups = groups.filter((group) =>
    group.tableIds.some((id) => b.tables.includes(id)) &&
    group.tableIds.every((id) => tables.some((table) => table.id === id)),
  );
  if (!usedGroups.length) return result;
  const seating = configureSeating(
    tables,
    groups,
    frame?.room ?? roomOf(s),
    s.settings.clearance,
  );
  const assemblies: AssemblySnapshot[] = usedGroups.map((group) => ({
    ...structuredClone(group),
    tables: group.tableIds.map((id) => {
      const { x, y, w, h, seats, rotation } = tables.find((table) => table.id === id)!;
      return { id, x, y, w, h, seats, rotation };
    }),
    seatSlots: group.tableIds.flatMap((tableId) =>
      (seating[tableId] ?? []).map(({ x, y, w, h, side }) => ({
        tableId,
        x: x + w / 2,
        y: y + h / 2,
        side,
      })),
    ),
  }));
  return { ...result, assemblies };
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
  const baseline = captureLayout(beforeInView);
  const updatedLayout = captureLayout(after);
  const recordMovement = beforeInView.layoutDate === after.layoutDate &&
    beforeInView.layoutTime === after.layoutTime &&
    !sameServiceLayout(baseline, updatedLayout);
  const snapshotBefore = recordMovement ? beforeInView : before;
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
        : bookingSnapshot(snapshotBefore, old, recordMovement)
      : undefined;
    let newSnapshot = current ? bookingSnapshot(after, current, recordMovement) : undefined;
    if (newSnapshot && current && ["completed", "cancelled"].includes(current.status)) {
      const prior =
        !old
          ? frozen
          : ["completed", "cancelled"].includes(old.status) ||
              (current.status === "cancelled" && oldSnapshot?.resources.length)
            ? oldSnapshot
            : undefined;
      // Closed attribution survives geometry changes, cancellations, and exact undo.
      if (prior)
        newSnapshot = { ...structuredClone(prior), booking: structuredClone(current) };
    }
    const bookingChanged = !equal(old, current);
    const attributionChanged =
      current &&
      !["completed", "cancelled"].includes(current.status) &&
      (!equal(oldSnapshot?.resources, newSnapshot?.resources) ||
        !equal(oldSnapshot?.assemblies, newSnapshot?.assemblies));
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
  return sameServiceLayout(baseline, updatedLayout)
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
function usesTable(snap: BookingSnapshot | undefined, tableId: string): snap is BookingSnapshot {
  return !!snap && (
    snap.booking.tables.includes(tableId) ||
    snap.resources.some((resource) => resource.id === tableId) ||
    (snap.assemblies ?? []).some((assembly) => assembly.tableIds.includes(tableId))
  );
}

export function tableBookingAgenda(
  state: AppState,
  tableId: string,
  date: string,
  time: number,
) {
  const start = (b: Booking) => stamp(b.date, b.time);
  const now = stamp(date, time);
  const assigned = state.bookings
    .filter((b) =>
      b.status !== "pending" && b.status !== "cancelled" &&
      bookingTableIds(state, b).includes(tableId),
    )
    .sort((a, b) => start(a) - start(b));
  const service = assigned.filter((b) => {
    const day = bookingServiceDate(b);
    return day === date ||
      (day < date && b.status === "seated" && (b.seatedAt ?? start(b)) <= now);
  });
  const next = assigned.filter((b) =>
    (b.status === "confirmed" || b.status === "arrived") && bookingServiceDate(b) > date,
  );
  const byBooking = new Map<string, { events: HistoryEntry[]; last?: BookingSnapshot }>();
  for (const event of state.history ?? []) {
    if (event.target !== "booking") continue;
    const track = byBooking.get(event.entityId) ?? { events: [] as HistoryEntry[], last: undefined };
    track.events.push(event);
    if (usesTable(event.after, tableId)) track.last = event.after;
    else if (usesTable(event.before, tableId)) track.last = event.before;
    byBooking.set(event.entityId, track);
  }
  const history = bookingArchive(state).flatMap((row) => {
    const track = byBooking.get(row.booking.id);
    const lastAssignment = usesTable(row, tableId) ? row : track?.last;
    return lastAssignment ? [{ row, lastAssignment, events: track?.events ?? [] }] : [];
  });
  return { service, next, history };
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
