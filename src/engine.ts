import { captureLayout, tablesForLayout } from "./layouts";
import type {
  AppState,
  Assembly,
  Booking,
  Proposal,
  ProposalComparison,
  ProposalSearch,
  RoomPlan,
  ServiceLayout,
  Table,
} from "./types";
import { assessCirculation } from "./circulation";
import { measureUsableSpace, occupiedArea } from "./usableSpace";
import { bounds, configureSeating, validLayout } from "./geometry";
import {
  BANQUET_SHAPES,
  PARALLEL_BANQUET_SHAPE,
  assessSearchCirculation,
  joinedSeatUpperBound,
  areParallelRows,
  planBanquetVariants,
  proposalPassage,
  verifyBanquetVariant,
  planJoin,
  planRoomTables,
  planSeparate,
  type JoinedLayout,
  type JoinSearchReport,
  type ProposalPassage,
} from "./planner";
import { roomOf, validateRoom } from "./room";
import { layoutAt, nextLayoutTime, saveTimedLayout } from "./timeline";
import { restaurantConfig } from "./restaurant.config";
import { demoParallelBanquet } from "./data";
import {
  addCivilDays,
  civilMinute,
  clock,
  localDate,
  minutes,
  serviceDateTime,
  stamp,
} from "./time";
export { clock, localDate, minutes, serviceDateTime, stamp } from "./time";
export function bookingServiceDate(b: Pick<Booking, "date" | "time">): string {
  return minutes(b.time) > restaurantConfig.service.cutoff
    ? b.date
    : addCivilDays(b.date, -1);
}
const plannedDiningEnd = (b: Booking) =>
  stamp(b.date, b.time) + b.duration * 60000;
const hasActualService = (b: Booking) =>
  b.status === "seated" || b.status === "completed";
const seatingTime = (b: Booking) => b.seatedAt ?? stamp(b.date, b.time);
export function diningEnd(b: Booking): number {
  if (b.status === "seated") return Infinity;
  if (b.status === "completed" && b.endedAt !== undefined) return b.endedAt;
  return plannedDiningEnd(b);
}
export function interval(b: Booking): [number, number] {
  return [stamp(b.date, b.time), diningEnd(b) + b.reset * 60000];
}
export function overlaps(a: Booking, b: Booking) {
  if (a.status === "cancelled" || b.status === "cancelled") return false;
  const [a0, a1] = interval(a),
    [b0, b1] = interval(b);
  return a0 < b1 && b0 < a1;
}
export function activeAt(b: Booking, date: string, time: number) {
  if (!b.tables.length || b.status === "cancelled" || b.status === "pending")
    return false;
  const t = stamp(date, time),
    [s, e] = interval(b);
  return t >= s && t < e;
}
export function effectiveTableIds(ids: string[], groups: Assembly[]): string[] {
  return [
    ...new Set(
      ids.flatMap(
        (id) => groups.find((g) => g.tableIds.includes(id))?.tableIds ?? [id],
      ),
    ),
  ];
}
export const bookingMinute = (b: Pick<Booking, "date" | "time">) =>
  minutes(b.time) + (bookingServiceDate(b) !== b.date ? 1440 : 0);
/** Candidate geometry applies only to the viewed turn, never to earlier turns. */
export function bookingUsesCurrentLayout(s: AppState, b: Booking): boolean {
  const date = bookingServiceDate(b);
  if (!s.layoutDate) return true;
  if (date !== s.layoutDate) return false;
  if (s.layoutTime === undefined || !s.serviceTimeline) return true;
  // A late service still occupies the resources from its own layout.
  const layoutEnd = Math.min(
    interval(b)[1],
    plannedDiningEnd(b) + b.reset * 60000,
  );
  return (
    layoutEnd > stamp(date, s.layoutTime) &&
    stamp(b.date, b.time) < stamp(date, nextLayoutTime(s, date, s.layoutTime))
  );
}
export function bookingAssemblies(s: AppState, b: Booking): Assembly[] {
  if (bookingUsesCurrentLayout(s, b)) return s.assemblies;
  return layoutAt(s, bookingServiceDate(b), bookingMinute(b))?.assemblies ?? [];
}
export const bookingTableIds = (s: AppState, b: Booking) =>
  effectiveTableIds(b.tables, bookingAssemblies(s, b));
export function tableState(
  id: string,
  s: AppState,
  date: string,
  time: number,
) {
  const active = s.bookings.filter(
    (b) => bookingTableIds(s, b).includes(id) && activeAt(b, date, time),
  );
  if (!active.length) return "free";
  const at = stamp(date, time);
  if (
    active.some(
      (b) => hasActualService(b) && at >= seatingTime(b) && at < diningEnd(b),
    )
  )
    return "occupied";
  if (active.some((b) => at >= diningEnd(b))) return "cleaning";
  return "reserved";
}
export function options(tables: Table[], groups: Assembly[]) {
  const grouped = new Set(groups.flatMap((g) => g.tableIds));
  return [
    ...tables
      .filter((t) => !grouped.has(t.id))
      .map((t) => ({
        id: t.id,
        tableIds: [t.id],
        capacity: t.seats,
        label: t.id,
      })),
    ...groups,
  ];
}
export function roomAvailability(s: AppState, date: string, time: number) {
  const free = s.tables.filter(
    (t) => tableState(t.id, s, date, time) === "free",
  );
  const units = options(s.tables, s.assemblies).filter((o) =>
    o.tableIds.every((id) => free.some((t) => t.id === id)),
  );
  return {
    freeTables: free.length,
    totalTables: s.tables.length,
    singleTables: units.filter((o) => o.tableIds.length === 1).length,
    assemblies: units.filter((o) => o.tableIds.length > 1).length,
  };
}
export function resourceFree(
  ids: string[],
  booking: Booking,
  bookings: Booking[],
  groups: Assembly[] = [],
  state?: AppState,
) {
  const resources = effectiveTableIds(ids, groups);
  return !bookings.some(
    (b) =>
      b.id !== booking.id &&
      (state
        ? bookingTableIds(state, b)
        : effectiveTableIds(b.tables, groups)
      ).some((id) => resources.includes(id)) &&
      overlaps(b, booking),
  );
}
export function findAssignment(
  s: AppState,
  b: Booking,
  bookings = s.bookings,
  eligible?: (ids: string[]) => boolean,
) {
  return fittingAssignments(s, b, bookings, eligible)[0];
}
function fittingAssignments(
  s: AppState,
  b: Booking,
  bookings = s.bookings,
  eligible?: (ids: string[]) => boolean,
  checkCirculation = true,
) {
  if (checkCirculation && validateOperationalCirculation(s)) return [];
  const seats = s.tables.some((table) => table.seatProfile)
    ? configureSeating(s.tables, s.assemblies, roomOf(s), s.settings.clearance)
    : undefined;
  return options(s.tables, s.assemblies)
    .filter(
      (o) =>
        o.capacity >= b.guests &&
        (!seats ||
          o.tableIds.reduce((total, id) => total + (seats[id]?.length ?? 0), 0) >= b.guests) &&
        (!eligible || eligible(o.tableIds)) &&
        resourceFree(o.tableIds, b, bookings, s.assemblies, s) &&
        !validateBookingTimeline(s, {
          ...b,
          tables: o.tableIds,
          splitSeating: undefined,
          status: b.status === "pending" ? "confirmed" : b.status,
        }),
    )
    .sort((a, c) => {
      const zone = (ids: string[]) =>
        b.zone === "any" ||
        ids.every((id) => s.tables.find((t) => t.id === id)?.zone === b.zone)
          ? 0
          : 1;
      return (
        a.capacity - c.capacity ||
        zone(a.tableIds) - zone(c.tableIds) ||
        a.tableIds.length - c.tableIds.length ||
        a.id.localeCompare(c.id, undefined, { numeric: true })
      );
    });
}
export function splitAssignmentRows(assemblies: Assembly[], ids: string[]): [Assembly, Assembly] | undefined {
  const selected = new Set(ids);
  const rows = assemblies.filter((group) => group.tableIds.some((id) => selected.has(id)));
  if (
    rows.length !== 2 || rows[0].id === rows[1].id ||
    rows.some((row) => row.tableIds.length < 2) ||
    rows.flatMap((row) => row.tableIds).length !== ids.length ||
    new Set(rows.flatMap((row) => row.tableIds)).size !== ids.length ||
    rows.some((row) => row.tableIds.some((id) => !selected.has(id)))
  ) return undefined;
  return [rows[0], rows[1]];
}

export function sameSplitAssignmentRows(first: Assembly[], second: Assembly[], ids: string[]): boolean {
  const before = splitAssignmentRows(first, ids), after = splitAssignmentRows(second, ids);
  return !!before && !!after && before.every((row) => after.some((other) => groupMembers(row) === groupMembers(other)));
}

export function assignmentCapacity(s: AppState, ids: string[], splitSeating?: true): number {
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !s.tables.some((t) => t.id === id))
  )
    return 0;
  if (splitSeating) {
    const rows = splitAssignmentRows(s.assemblies, ids);
    return rows && areParallelRows(s.tables, rows)
      ? rows.reduce((total, row) => total + assignmentCapacity(s, row.tableIds), 0)
      : 0;
  }
  const assembly = s.assemblies.find((g) =>
    ids.every((id) => g.tableIds.includes(id)),
  );
  if (assembly) {
    const usesHead = ids.some((id) => assembly.seating?.[id] === "long-sides-with-head");
    const resolved = usesHead
      ? configureSeating(s.tables, s.assemblies, roomOf(s), s.settings.clearance)
      : undefined;
    const seats = ids.reduce(
      (sum, id) => {
        const table = s.tables.find((t) => t.id === id)!;
        const max =
          table.seatProfile === "rectangle6" &&
          assembly.seating?.[id] === "long-sides-with-head"
            ? 7
            : table.seats;
        return sum + (resolved ? Math.min(resolved[id]?.length ?? 0, max) : max);
      },
      0,
    );
    return Math.min(seats, assembly.capacity);
  }
  return ids.length === 1 ? s.tables.find((t) => t.id === ids[0])!.seats : 0;
}
function assignmentCapacityForLayout(
  s: AppState,
  ids: string[],
  layout: ServiceLayout,
  splitSeating?: true,
): number {
  const usesHead = layout.assemblies.some(
    (g) => ids.some((id) => g.seating?.[id] === "long-sides-with-head"),
  );
  return assignmentCapacity({
    ...s,
    assemblies: layout.assemblies,
    ...(usesHead || splitSeating ? { tables: tablesForLayout(s, layout), room: layout.room ?? s.room } : {}),
  }, ids, splitSeating);
}
/** An overrun can delay a later planned turn without invalidating its booking.
 * A correction may also delay a booking made after a previously recorded early release.
 * New assignments still use resourceFree, which includes the current actual release.
 */
export function reservationConflict(a: Booking, b: Booking): boolean {
  if (!overlaps(a, b)) return false;
  if (hasActualService(a) && hasActualService(b))
    return seatingTime(a) < interval(b)[1] && seatingTime(b) < interval(a)[1];
  const actual = hasActualService(a) ? a : b;
  const planned = actual === a ? b : a;
  return !(
    hasActualService(actual) &&
    (planned.status === "confirmed" || planned.status === "arrived") &&
    stamp(planned.date, planned.time) >= Math.min(
      plannedDiningEnd(actual) + actual.reset * 60000,
      actual.previousReleaseAt ?? Infinity,
    )
  );
}
export function bookingDelay(
  s: AppState,
  b: Booking,
): { booking: Booking; availableAt: number } | undefined {
  if (b.status !== "confirmed" && b.status !== "arrived") return;
  const ids = bookingTableIds(s, b);
  let delay: { booking: Booking; availableAt: number } | undefined;
  for (const other of s.bookings) {
    if (
      other.id === b.id ||
      !hasActualService(other) ||
      !bookingTableIds(s, other).some((id) => ids.includes(id)) ||
      !overlaps(b, other) ||
      reservationConflict(b, other)
    )
      continue;
    const availableAt = interval(other)[1];
    if (!delay || availableAt > delay.availableAt)
      delay = { booking: other, availableAt };
  }
  return delay;
}
/** Every saved change crossed by a reservation must keep its occupied unit. */
export function validateBookingTimeline(
  s: AppState,
  b: Booking,
): string | null {
  if (
    !s.serviceTimeline ||
    !b.tables.length ||
    ["pending", "cancelled", "completed"].includes(b.status)
  )
    return null;
  const date = bookingServiceDate(b),
    start = bookingMinute(b),
    end = stamp(b.date, b.time) + (b.duration + b.reset) * 60000;
  const candidate =
    s.layoutDate === date && s.layoutTime !== undefined
      ? {
          from: s.layoutTime,
          positions: s.tables.map(({ id, x, y, rotation }) => ({
            id,
            x,
            y,
            rotation,
          })),
          assemblies: s.assemblies,
          manualMoveIds: s.layoutManualMoveIds,
        }
      : undefined;
  const frames = [
    ...(s.serviceTimeline[date] ?? []).filter(
      (f) => f.from !== candidate?.from,
    ),
    ...(candidate ? [candidate] : []),
  ].sort((a, b) => a.from - b.from);
  const original = [...frames].reverse().find((f) => f.from <= start);
  if (!original) return null;
  const ids = effectiveTableIds(b.tables, original.assemblies).sort();
  let previous = original;
  for (const frame of frames.filter(
    (f) => f.from > start && stamp(date, f.from) < end,
  )) {
    if (
      assignmentCapacityForLayout(s, b.tables, frame, b.splitSeating) <
        b.guests ||
      (b.splitSeating && !sameSplitAssignmentRows(original.assemblies, frame.assemblies, b.tables)) ||
      JSON.stringify(effectiveTableIds(b.tables, frame.assemblies).sort()) !==
        JSON.stringify(ids)
    )
      return `La prenotazione ${b.name} attraversa il cambio di allestimento delle ${clock(frame.from)}: serve conservare la stessa composizione fino al termine del riassetto.`;
    if (
      ids.some((id) => {
        const a = previous.positions.find((p) => p.id === id),
          c = frame.positions.find((p) => p.id === id);
        return (
          (!a ||
            !c ||
            a.x !== c.x ||
            a.y !== c.y ||
            a.rotation !== c.rotation) &&
          !frame.manualMoveIds?.includes(id)
        );
      })
    )
      return `La prenotazione ${b.name} attraversa uno spostamento dei suoi tavoli alle ${clock(frame.from)}. Scegli un'altra risorsa o un orario che lasci terminare il riassetto.`;
    previous = frame;
  }
  return null;
}
export function validateBookings(
  s: AppState,
  since = s.layoutFrom ?? -Infinity,
): string | null {
  const bookings = s.bookings.filter((b) => interval(b)[1] > since);
  for (const b of bookings) {
    if (b.keepTogether && b.splitSeating)
      return `La prenotazione ${b.name} richiede una tavolata unica.`;
    if (
      b.endedAt !== undefined &&
      b.endedAt < (b.seatedAt ?? stamp(b.date, b.time))
    )
      return `La conclusione di ${b.name} precede l’accomodamento o la prenotazione.`;
    if (
      !b.tables.length ||
      b.status === "cancelled" ||
      b.status === "completed"
    )
      continue;
    const timelineError = validateBookingTimeline(s, b);
    if (timelineError) return timelineError;
    const usesCurrent = bookingUsesCurrentLayout(s, b);
    const layout = usesCurrent
      ? undefined
      : layoutAt(s, bookingServiceDate(b), bookingMinute(b));
    const capacity = layout
      ? assignmentCapacityForLayout(s, b.tables, layout, b.splitSeating)
      : assignmentCapacity(
          usesCurrent ? s : { ...s, assemblies: [] },
          b.tables,
          b.splitSeating,
        );
    if (capacity < b.guests)
      return `La composizione non è adatta alla prenotazione ${b.name}.`;
    const ids = bookingTableIds(s, b);
    if (
      bookings.some(
        (other) =>
          other.id !== b.id &&
          bookingTableIds(s, other).some((id) => ids.includes(id)) &&
          reservationConflict(b, other),
      )
    )
      return `Conflitto di orario per ${b.name}.`;
  }
  return null;
}
/** A smaller physical resource may be hidden inside an unused old assembly. */
function smallerInventoryExists(
  s: AppState,
  b: Booking,
  capacity: number,
): boolean {
  const reachable = new Set([0]);
  const available = s.tables.filter(
    (t) => !t.locked && resourceFree([t.id], b, s.bookings, s.assemblies, s),
  );
  for (const table of available) {
    const possible = available.length > 1 ? joinedSeatUpperBound(table) : table.seats;
    for (const size of [...reachable]) {
      if (size + table.seats < capacity) reachable.add(size + table.seats);
      if (size + possible < capacity) reachable.add(size + possible);
    }
  }
  return [...reachable].some((size) => size >= b.guests && size < capacity);
}
function bestFitPlan(state: AppState, b: Booking, date: string, time: number) {
  const current = findAssignment(state, b),
    limit = current?.capacity ?? Infinity;
  if (limit <= b.guests) return null;
  const now = stamp(date, time),
    protectedIds = protectedAutomaticTables(state, date, time);
  const validate = (s: AppState) => validateBookings(s, now);
  let base: AppState = state;
  const operations: string[] = [],
    moved = new Set<string>();
  // Detach only groups whose removal preserves every active or future booking.
  for (const group of state.assemblies) {
    if (
      group.tableIds.some(
        (id) =>
          protectedIds.has(id) ||
          tableState(id, state, date, time) === "cleaning" ||
          !resourceFree([id], b, state.bookings, state.assemblies, state),
      )
    )
      continue;
    const separated = planSeparate(base, group, protectedIds);
    if (!separated) continue;
    const candidate = { ...base, ...separated };
    if (validate(candidate)) continue;
    base = candidate;
    separated.affected.forEach((id) => moved.add(id));
    operations.push(
      `Separa la composizione libera ${group.label} e recupera i tavoli singoli.`,
    );
    const single = findAssignment(base, b);
    if (
      single &&
      single.capacity < limit &&
      single.tableIds.length === 1 &&
      single.capacity <= Math.ceil(b.guests / 2) * 2
    )
      return {
        tables: base.tables,
        assemblies: base.assemblies,
        assignment: single,
        moved: [...moved],
        operations,
      };
  }
  const direct = findAssignment(base, b);
  if (direct && direct.capacity < limit)
    return {
      tables: base.tables,
      assemblies: base.assemblies,
      assignment: direct,
      moved: [...moved],
      operations,
    };
  const movable = new Set(
    base.tables
      .filter(
        (t) =>
          !protectedIds.has(t.id) &&
          tableState(t.id, base, date, time) !== "cleaning",
      )
      .map((t) => t.id),
  );
  const available = new Set(
    [...movable].filter((id) =>
      resourceFree([id], b, base.bookings, base.assemblies, base),
    ),
  );
  const joined = planJoin(base, b, available, movable, validate, limit - 1);
  if (!joined) return null;
  joined.affected.forEach((id) => moved.add(id));
  operations.push(
    `Unisci ${joined.group.label}: ${joined.group.capacity} posti per ${b.guests} ospiti, senza impegnare una composizione più grande.`,
  );
  return {
    tables: joined.tables,
    assemblies: joined.assemblies,
    assignment: joined.group,
    moved: [...moved],
    operations,
  };
}

function releaseResizeAssemblies(
  initial: AppState,
  booking: Booking,
  date: string,
  time: number,
  deadline?: number,
) {
  let state = initial;
  const affected = new Set<string>();
  const released = new Set<string>();
  const operations: string[] = [];
  let failed = false;
  const now = stamp(date, time);
  const groups = booking.resizeFrom?.length
    ? state.assemblies.filter((g) =>
        g.tableIds.some((id) => booking.resizeFrom!.includes(id)))
    : [];
  for (const group of groups) {
    const needed = state.bookings.some((b) =>
      b.id !== booking.id &&
      b.status !== "cancelled" &&
      b.status !== "completed" &&
      interval(b)[1] > now &&
      bookingServiceDate(b) === date &&
      b.tables.length > 1 &&
      b.tables.some((id) => group.tableIds.includes(id)),
    );
    const inUse = group.tableIds.some((id) => automaticHold(state, id, date, time));
    if (needed || inUse) {
      operations.push(`Conserva ${group.label}: ${needed
        ? "serve anche ad altre prenotazioni"
        : "è impegnata nel servizio o nel riassetto"}. Cerca una nuova assegnazione per ${booking.name}.`);
      continue;
    }
    const protectedIds = new Set(state.tables
      .filter((t) => t.locked || tableState(t.id, state, date, time) !== "free")
      .map((t) => t.id));
    const separated = planSeparate(state, group, protectedIds, deadline);
    if (!separated || validateOperationalCirculation({ ...state, ...separated })) {
      failed = true;
      operations.push(`Conserva ${group.label}: non è stata trovata una separazione valida con i tavoli bloccati e gli ingombri attuali. Libera spazio per completare la riduzione.`);
      continue;
    }
    state = { ...state, tables: separated.tables, assemblies: separated.assemblies };
    separated.affected.forEach((id) => affected.add(id));
    group.tableIds.forEach((id) => released.add(id));
    operations.push(`Ridimensiona la sala per ${booking.name} (${booking.guests} persone): separa ${group.label} e riposiziona i tavoli non più necessari, rispettando sedute e passaggi.`);
  }
  return { state, affected, released, operations, failed };
}

export function optimize(
  state: AppState,
  date: string,
  viewTime: number,
  targetBookingId?: string,
): Proposal {
  const started = performance.now(),
    diagnostics: Record<string, string> = {};
  const s: AppState = {
    ...structuredClone(state),
    ...(state.serviceTimeline ? { layoutTime: viewTime } : {}),
  };
  const operations: string[] = [],
    moved = new Set<string>(),
    assigned: string[] = [],
    unresolved: string[] = [];
  const now = stamp(date, viewTime),
    validateCurrent = (candidate: AppState) => validateBookings(candidate, now);
  const pending = s.bookings
    .filter(
      (b) =>
        bookingServiceDate(b) === date &&
        b.status === "pending" &&
        (targetBookingId === undefined || b.id === targetBookingId) &&
        (!s.serviceTimeline || bookingUsesCurrentLayout(s, b)),
    )
    .sort(
      (a, b) =>
        stamp(a.date, a.time) - stamp(b.date, b.time) ||
        b.guests - a.guests ||
        a.id.localeCompare(b.id),
    );
  for (const booking of pending) {
    const resize = releaseResizeAssemblies(s, booking, date, viewTime);
    s.tables = resize.state.tables;
    s.assemblies = resize.state.assemblies;
    resize.affected.forEach((id) => moved.add(id));
    operations.push(...resize.operations);
    const released = resize.released;
    if (resize.failed) {
      unresolved.push(booking.id);
      booking.issue =
        "Riduzione salvata in attesa. Serve spazio per separare e riposizionare tutti i tavoli in eccesso; modifica la disposizione e ricalcola.";
      continue;
    }
    const searchReport: JoinSearchReport = { exhausted: false };
    let assignment = findAssignment(s, booking);
    if (
      assignment &&
      assignment.capacity > Math.ceil(booking.guests / 2) * 2 &&
      smallerInventoryExists(s, booking, assignment.capacity)
    ) {
      const better = bestFitPlan(s, booking, date, viewTime);
      if (better) {
        s.tables = better.tables;
        s.assemblies = better.assemblies;
        assignment = better.assignment;
        better.moved.forEach((id) => moved.add(id));
        operations.push(...better.operations);
      }
    }
    if (
      !assignment ||
      (booking.resizeFrom?.length &&
        assignment.capacity > booking.guests &&
        assignment.tableIds.some((id) => booking.resizeFrom!.includes(id)))
    ) {
      const protectedIds = protectedAutomaticTables(s, date, viewTime);
      const movable = new Set(
        s.tables
          .filter(
            (t) =>
              !protectedIds.has(t.id) &&
              tableState(t.id, s, date, viewTime) !== "cleaning",
          )
          .map((t) => t.id),
      );
      const available = new Set(
        [...movable].filter((id) =>
          resourceFree([id], booking, s.bookings, s.assemblies, s),
        ),
      );
      const layout = planJoin(
        s,
        booking,
        available,
        movable,
        validateCurrent,
        Infinity,
        searchReport,
      );
      if (layout) {
        s.tables = layout.tables;
        s.assemblies = layout.assemblies;
        assignment = layout.group;
        layout.affected.forEach((id) => moved.add(id));
        const footprint = layout.tables.filter((t) =>
          layout.group.tableIds.includes(t.id),
        );
        const width =
          Math.max(...footprint.map((t) => t.x + t.w)) -
          Math.min(...footprint.map((t) => t.x));
        const height =
          Math.max(...footprint.map((t) => t.y + t.h)) -
          Math.min(...footprint.map((t) => t.y));
        operations.push(
          `Unisci ${layout.group.label} (${layout.group.capacity} posti) per ${booking.name}, ore ${booking.time}. Ingombro con sedute: ${((width + 2 * s.settings.clearance) / 100).toFixed(2)} × ${((height + 2 * s.settings.clearance) / 100).toFixed(2)} m.`,
        );
        const relocated = layout.affected.filter(
          (id) => !layout.group.tableIds.includes(id),
        );
        if (relocated.length)
          operations.push(
            `Riposiziona ${relocated.join(", ")} per liberare lo spazio della composizione.`,
          );
        const rotated = layout.affected.filter((id) => {
          const before = state.tables.find((t) => t.id === id)!,
            after = layout.tables.find((t) => t.id === id)!;
          return (
            before.rotation !== after.rotation ||
            before.w !== after.w ||
            before.h !== after.h
          );
        });
        if (rotated.length)
          operations.push(
            `Ruota ${rotated.join(", ")} per adattare tavoli e sedute allo spazio disponibile.`,
          );
      }
    }
    if (assignment) {
      booking.tables = [...assignment.tableIds];
      booking.status = "confirmed";
      booking.issue = undefined;
      booking.resizeFrom = undefined;
      assigned.push(booking.id);
      if (!operations.some((o) => o.includes(`per ${booking.name},`)))
        operations.push(
          `Assegna ${assignment.label} a ${booking.name}, ore ${booking.time}.`,
        );
      const retained = effectiveTableIds(booking.tables, s.assemblies),
        spare = [...released].filter((id) => !retained.includes(id));
      if (spare.length)
        operations.push(
          `Libera ${spare.join(", ")} da ${booking.name}: tavoli indipendenti, riposizionati e disponibili per altre prenotazioni o spostamenti manuali.`,
        );
    } else {
      unresolved.push(booking.id);
      const upperBound = (tables: Table[]) => tables.reduce(
        (sum, table) =>
          sum + (tables.length > 1 ? joinedSeatUpperBound(table) : table.seats),
        0,
      );
      const total = upperBound(s.tables);
      const free = upperBound(s.tables.filter((t) =>
        resourceFree([t.id], booking, s.bookings, s.assemblies, s),
      ));
      const reason =
        total < booking.guests
          ? "Capienza totale insufficiente: la richiesta supera i posti fisici della sala."
          : free < booking.guests
            ? "Risorse impegnate: i posti liberi nell’intervallo, compreso il riassetto, non bastano."
            : searchReport.circulationError
              ? `Nessuna proposta ha rispettato i percorsi richiesti. ${searchReport.circulationError}`
            : searchReport.exhausted
              ? "Budget di ricerca esaurito senza soluzione. Non dimostra che la configurazione sia impossibile: modifica i vincoli o riprova."
              : s.tables.some((t) => t.locked)
                ? "Nessuna disposizione trovata con i blocchi e gli ingombri attuali. Verifica i tavoli bloccati e i passaggi."
                : "Nessuna disposizione valida trovata fra le combinazioni esplorate: verifica sedute, passaggi e aree vietate.";
      booking.issue = reason;
      diagnostics[booking.id] = reason;
    }
  }
  return {
    diagnostics,
    elapsedMs: performance.now() - started,
    revision: state.revision,
    serviceDate: date,
    viewTime,
    tables: s.tables,
    assemblies: s.assemblies,
    bookings: s.bookings,
    operations,
    moved: [...moved],
    assigned,
    unresolved,
  };
}

interface PartialArrangement extends ProposalPassage {
  state: AppState;
  assigned: string[];
  shape?: string;
  reflowBookingId?: string;
}

function movedTables(before: Map<string, Table>, after: Table[]): string[] {
  return after.filter((t) => {
    const old = before.get(t.id);
    return old && (
      t.x !== old.x || t.y !== old.y || t.rotation !== old.rotation ||
      t.w !== old.w || t.h !== old.h
    );
  }).map((t) => t.id);
}
const groupMembers = (g: Assembly) => JSON.stringify([...g.tableIds].sort());

function assemblyWork(before: Assembly[], after: Assembly[]) {
  const removed = before.filter((g) => !after.some((next) => groupMembers(next) === groupMembers(g)));
  const added = after.filter((g) => !before.some((old) => groupMembers(old) === groupMembers(g)));
  const reseated = after.flatMap((g) => {
    const old = before.find((item) => groupMembers(item) === groupMembers(g));
    return old?.tableIds.filter((id) => old.seating?.[id] !== g.seating?.[id]) ?? [];
  });
  return {
    affected: [...removed.flatMap((g) => g.tableIds), ...added.flatMap((g) => g.tableIds), ...reseated],
    operations: [
      ...removed.map((g) => `Separa la composizione ${g.label}.`),
      ...added.map((g) => `Unisci ${g.label} in una composizione da ${g.capacity} posti.`),
      ...(reseated.length ? [`Modifica le sedute per ${reseated.join(", ")}.`] : []),
    ],
  };
}

export function arrangementShape(tables: Table[]): string {
  if (tables.length <= 1) return "Tavolo singolo";
  if (tables.every((t) => t.x === tables[0].x) || tables.every((t) => t.y === tables[0].y))
    return "Linea";
  const box = bounds(tables);
  if (Math.abs(tables.reduce((area, t) => area + t.w * t.h, 0) - box.w * box.h) < 0.1)
    return "Blocco";
  const branches = (axis: "x" | "y", length: "w" | "h", cross: "x" | "y", depth: "w" | "h") => {
    const bands = [...new Set(tables.flatMap((t) => [t[axis], t[axis] + t[length]]))]
      .sort((a, b) => a - b);
    return Math.max(...bands.slice(1).map((edge, index) => {
      const sample = (edge + bands[index]) / 2;
      const segments = tables
        .filter((t) => t[axis] < sample && t[axis] + t[length] > sample)
        .sort((a, b) => a[cross] - b[cross]);
      let end = -Infinity;
      let count = 0;
      for (const t of segments) {
        if (t[cross] > end + 0.01) count++;
        end = Math.max(end, t[cross] + t[depth]);
      }
      return count;
    }));
  };
  const acrossX = branches("x", "w", "y", "h");
  const acrossY = branches("y", "h", "x", "w");
  const count = Math.max(acrossX, acrossY);
  const acrossWidth = [box.y + 0.01, box.y + box.h - 0.01].some((y) =>
    tables.filter((t) => t.y <= y && t.y + t.h >= y).reduce((n, t) => n + t.w, 0) >= box.w - 0.01);
  const acrossDepth = [box.x + 0.01, box.x + box.w - 0.01].some((x) =>
    tables.filter((t) => t.x <= x && t.x + t.w >= x).reduce((n, t) => n + t.h, 0) >= box.h - 0.01);
  if ((acrossWidth || acrossDepth) && count > 1) {
    if (count === 3) return "E";
    if (count === 2) return acrossWidth && acrossY === 2 ? "U" : "C";
    return "Tavolata";
  }
  return acrossWidth && acrossDepth ? "L" : "Tavolata";
}

function assignmentIdentity(s: AppState, ids: string[]) {
  return s.bookings
    .filter((b) => ids.includes(b.id))
    .map((b) => [b.id, [...b.tables].sort()])
    .sort(([a], [b]) => String(a).localeCompare(String(b)));
}

function layoutIdentity(s: AppState) {
  return JSON.stringify(s.tables.map((t) => {
    const group = s.assemblies.find((g) => g.tableIds.includes(t.id));
    return [
      t.x, t.y, t.w, t.h, t.seats, t.seatProfile ?? "", t.seatProfile ? "" : t.rotation,
      group?.tableIds.length ?? 1, group?.seating?.[t.id] ?? "",
    ].join(",");
  }).sort());
}
function physicalIdentity(s: AppState) {
  return JSON.stringify(s.tables.map((t) => [
    t.x, t.y, t.w, t.h, t.seats, t.seatProfile ?? "",
    !t.seatProfile && t.w === t.h ? t.rotation : "",
  ].join(",")).sort());
}

function alternativeOptions(
  initial: PartialArrangement,
  request: Booking,
  date: string,
  time: number,
  deadline: number,
  report: JoinSearchReport,
  targeted: boolean,
  previewFloor?: number,
): PartialArrangement[] {
  const resize = releaseResizeAssemblies(initial.state, request, date, time, deadline);
  if (resize.failed) {
    report.configurationError = "Serve spazio per separare i tavoli in eccesso e completare la riduzione.";
    report.exhausted ||= Date.now() >= deadline;
    return [];
  }
  const s = resize.state;
  const options: PartialArrangement[] = [];
  const add = (
    tables: Table[],
    assemblies: Assembly[],
    ids: string[],
    passage: ProposalPassage,
    shape?: string,
    splitSeating?: true,
    reflow = false,
  ) => {
    if (request.keepTogether && splitSeating) return false;
    const next = {
      ...s,
      tables,
      assemblies,
      bookings: s.bookings.map((b): Booking => b.id === request.id ? {
        ...b,
        status: request.status === "arrived" ? "arrived" : "confirmed",
        tables: [...ids],
        splitSeating,
        issue: undefined,
        resizeFrom: undefined,
        assignmentPaused: undefined,
      } : b),
    };
    if (validateBookings(next, -Infinity)) return false;
    const actualShape = shape ?? (targeted
      ? arrangementShape(tables.filter((table) => ids.includes(table.id)))
      : undefined);
    const { minimumPassage, reducedPassages, guestBottleneck, serviceBottleneck } = passage;
    options.push({
      state: next, assigned: [...initial.assigned, request.id], shape: actualShape,
      minimumPassage, reducedPassages, guestBottleneck, serviceBottleneck,
      reflowBookingId: reflow ? request.id : undefined,
    });
    return true;
  };
  const geometryError = validLayout(s.tables, s.assemblies, s.settings.clearance, roomOf(s));
  const originalRoutes = geometryError ? undefined : operationalCirculation(s, previewFloor);
  if (!geometryError && !originalRoutes?.error) {
    const eligible = targeted
      ? (ids: string[]) => ids.every((id) =>
          tableState(id, s, date, time) === "free")
      : undefined;
    const direct = fittingAssignments(s, request, s.bookings, eligible, false);
    for (const option of direct.slice(0, targeted ? 8 : 5))
      add(s.tables, s.assemblies, option.tableIds, proposalPassage(originalRoutes));
    if (direct.length > (targeted ? 8 : 5)) report.exhausted = true;
    const checkedPairs = new Set<string>();
    for (const previous of request.keepTogether ? [] : [request, ...s.bookings]) {
      if (!previous.splitSeating) continue;
      const key = JSON.stringify([...previous.tables].sort());
      if (checkedPairs.has(key)) continue;
      checkedPairs.add(key);
      const rows = splitAssignmentRows(s.assemblies, previous.tables);
      if (!rows || rows.some((row) => assignmentCapacity(s, row.tableIds) >= request.guests) ||
          assignmentCapacity(s, previous.tables, true) < request.guests ||
          (eligible && !eligible(previous.tables)) ||
          !resourceFree(previous.tables, request, s.bookings, s.assemblies, s)) continue;
      add(s.tables, s.assemblies, previous.tables, proposalPassage(originalRoutes), PARALLEL_BANQUET_SHAPE, true);
    }
  } else if (originalRoutes?.error) report.circulationError = originalRoutes.error;
  if (Date.now() >= deadline) {
    report.exhausted = true;
    return options;
  }

  const protectedIds = protectedAutomaticTables(s, date, time);
  const movable = new Set(s.tables.filter((t) =>
    !protectedIds.has(t.id) &&
    (!targeted || tableState(t.id, s, date, time) === "free") &&
    resourceFree([t.id], request, s.bookings, s.assemblies, s),
  ).map((t) => t.id));

  // Shifting a prepared unit can improve the passage without requiring a new
  // contact pattern or releasing furniture already promised to another party.
  const prepared = targeted && s.assemblies.find((g) =>
    request.tables.length > 1 && request.tables.every((id) => g.tableIds.includes(id)),
  );
  if (prepared && prepared.tableIds.every((id) => movable.has(id))) {
    if (prepared.capacity > request.guests && prepared.seating) {
      let fitted = prepared;
      let passage = proposalPassage(originalRoutes);
      const modes = Object.entries(prepared.seating)
        .filter(([, mode]) => mode === "long-sides")
        .map(([id]) => id)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const id of modes) {
        if (Date.now() >= deadline) break;
        const seating = { ...fitted.seating };
        delete seating[id];
        const candidate = { ...fitted, seating };
        const groups = s.assemblies.map((g) => g.id === fitted.id ? candidate : g);
        const seats = configureSeating(s.tables, groups, roomOf(s), s.settings.clearance);
        candidate.capacity = candidate.tableIds.reduce((sum, member) => sum + seats[member].length, 0);
        if (candidate.capacity < request.guests || candidate.capacity >= fitted.capacity ||
            validLayout(s.tables, groups, s.settings.clearance, roomOf(s))) continue;
        const routes = operationalCirculation({ ...s, assemblies: groups }, previewFloor);
        if (routes?.error) continue;
        fitted = candidate;
        passage = proposalPassage(routes);
      }
      if (fitted !== prepared)
        add(s.tables, s.assemblies.map((g) => g.id === fitted.id ? fitted : g), fitted.tableIds, passage);
    }
    const ids = new Set(prepared.tableIds);
    for (const [dx, dy] of [[-10, 0], [0, -10], [0, 10], [10, 0], [-25, 0], [0, -25], [0, 25], [25, 0]]) {
      if (Date.now() >= deadline) break;
      const tables = s.tables.map((t) => ids.has(t.id) ? { ...t, x: t.x + dx, y: t.y + dy } : t);
      if (validLayout(tables, s.assemblies, s.settings.clearance, roomOf(s))) continue;
      const routes = operationalCirculation({ ...s, tables }, previewFloor);
      if (routes?.error) continue;
      add(tables, s.assemblies, prepared.tableIds, proposalPassage(routes));
    }
  }
  const capacityHints = s.tables.filter((table) => movable.has(table.id)).map(joinedSeatUpperBound)
    .sort((a, b) => b - a);
  if (targeted && capacityHints.length >= 4 &&
    request.guests > capacityHints.slice(0, 3).reduce((sum, seats) => sum + seats, 0) &&
    request.guests <= capacityHints.reduce((sum, seats) => sum + seats, 0) && Date.now() < deadline) {
    const hard = reflowProtectedTables(s, date, time);
    const reflowMovable = new Set(s.tables.filter((table) => !hard.has(table.id)).map((table) => table.id));
    // The target may give up part of its current composition. Other groups move
    // as complete units and keep their assignments and declared capacities.
    const work = { ...s, assemblies: s.assemblies.filter((group) =>
      !group.tableIds.every((id) => movable.has(id) && request.tables.includes(id)),
    ) };
    const accept = (variant: NonNullable<ReturnType<typeof verifyBanquetVariant>>) => {
      const ids = variant.groups.flatMap((group) => group.tableIds);
      const proposed = {
        tables: variant.tables,
        assemblies: variant.assemblies,
        bookings: s.bookings,
        reflowBookingId: request.id,
      };
      if (validateProposalProtection(s, proposed, date, time)) return false;
      return add(variant.tables, variant.assemblies, ids, variant,
        variant.shape, variant.groups.length === 2 ? true : undefined, true);
    };
    const completed = options.filter((option) => !option.reducedPassages && option.shape &&
      layoutIdentity(option.state) !== layoutIdentity(s))
      .map((option) => option.shape!);
    if (request.keepTogether && request.splitSeating && work.defaultLayout) {
      const saved = work.defaultLayout;
      const group = saved.assemblies.find((assembly) =>
        request.tables.every((id) => assembly.tableIds.includes(id)) &&
        assembly.tableIds.every((id) => movable.has(id)));
      if (group) {
        const tables = tablesForLayout(work, saved);
        const shape = arrangementShape(tables.filter(({ id }) => group.tableIds.includes(id)));
        const restored = verifyBanquetVariant(work, request, tables, [group], shape, previewFloor);
        if (restored && accept(restored) && !restored.reducedPassages) completed.push(restored.shape);
      }
    }
    const seed = request.keepTogether ? undefined : demoParallelBanquet(work);
    const preferred = seed && seed.groups.every((group) => group.tableIds.every((id) => movable.has(id)))
      ? verifyBanquetVariant(work, request, seed.tables, seed.groups, PARALLEL_BANQUET_SHAPE, previewFloor)
      : undefined;
    if (preferred && accept(preferred) && !preferred.reducedPassages) completed.push(preferred.shape);
    const banquetDeadline = Math.min(deadline, Date.now() + (previewFloor === 1 ? 5700 : 4200));
    planBanquetVariants(work, request, movable, reflowMovable, banquetDeadline, accept, completed, report, previewFloor);
    report.searchedBanquet = true;
    report.exhausted = true;
  }
  const seen = new Set<string>();
  const searchLimit = Math.min(deadline, Date.now() + (targeted ? 1500 : options.length ? 120 : 540));
  const offer = (layout: JoinedLayout) => {
    const members = layout.tables.filter((t) => layout.group.tableIds.includes(t.id));
    const box = bounds(members);
    const key = JSON.stringify([
      [...layout.group.tableIds].sort(),
      layout.shape,
      Math.round(box.w * box.h),
      layout.group.capacity,
      layout.affected.length,
      layout.minimumPassage,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    add(layout.tables, layout.assemblies, layout.group.tableIds, layout, layout.shape);
    return !layout.reducedPassages && seen.size >= (targeted ? 15 : 6);
  };
  if (Date.now() < deadline) planJoin(
    s,
    request,
    movable,
    movable,
    (candidate) => validateBookings(candidate, -Infinity),
    Infinity,
    report,
    { deadline: searchLimit, offer, previewFloor },
  );
  return options;
}

function comparisonFor(
  arrangement: PartialArrangement,
  requests: Booking[],
  moved: string[],
): ProposalComparison {
  const { state: s, assigned } = arrangement;
  const placed = s.bookings.filter((b) => assigned.includes(b.id));
  const occupied = new Set(s.bookings
    .filter((b) => b.status !== "pending" && requests.some((request) => overlaps(request, b)))
    .flatMap((b) => bookingTableIds(s, b)));
  const availableTableIds = s.tables.filter((t) => !occupied.has(t.id)).map((t) => t.id);
  const room = roomOf(s);
  const { clearance, guestPassage, serviceAisle } = s.settings;
  const seats = configureSeating(s.tables, s.assemblies, room, clearance);
  const resources = placed.map((b) => bookingTableIds(s, b));
  const used = new Set(resources.flat());
  const members = s.tables.filter((table) => used.has(table.id));
  const footprintArea = occupiedArea([...members, ...members.flatMap((table) => seats[table.id] ?? [])]);
  const space = measureUsableSpace(room, s.tables, seats, clearance, guestPassage, serviceAisle);
  const circulation = !arrangement.reducedPassages && guestPassage && serviceAisle
    ? assessCirculation(room, s.tables, seats, guestPassage, serviceAisle)
    : undefined;
  return {
    shape: placed.length === 1
      ? arrangement.shape ?? arrangementShape(s.tables.filter((t) => resources[0].includes(t.id)))
      : undefined,
    usableSeats: placed.reduce((n, b) => n + assignmentCapacity(s, b.tables, b.splitSeating), 0),
    guests: placed.reduce((n, b) => n + b.guests, 0),
    movedTables: moved.length,
    availableTables: availableTableIds.length,
    availableTableIds,
    minimumPassage: circulation && !circulation.error ? circulation.minimumWidth : arrangement.minimumPassage,
    reducedPassages: arrangement.reducedPassages,
    guestBottleneck: circulation?.guestBottleneck ?? arrangement.guestBottleneck,
    serviceBottleneck: circulation?.serviceBottleneck ?? arrangement.serviceBottleneck,
    usableArea: space.area,
    seatGroups: placed.length === 1 && placed[0].splitSeating
      ? splitAssignmentRows(s.assemblies, placed[0].tables)?.map(({ tableIds, capacity }) => ({ tableIds, capacity }))
      : undefined,
    footprintArea,
  };
}

/** Search independent variants and keep a small beam for interacting turns. */
export function optimizeAlternatives(
  state: AppState,
  date: string,
  viewTime: number,
  targetBookingId?: string,
  searchMore = false,
): ProposalSearch {
  const start = Date.now();
  const base = { ...structuredClone(state), layoutTime: viewTime };
  const target = targetBookingId === undefined
    ? undefined
    : base.bookings.find((b) => b.id === targetBookingId);
  const targeted = targetBookingId !== undefined;
  const previewFloor = targeted ? searchMore ? 1 : 20 : undefined;
  const deadline = start + (targeted && target && target.guests > 18
    ? searchMore ? 7600 : 5800
    : searchMore && targeted ? 3600 : 2500);
  const requests = base.bookings.filter((b) =>
    bookingServiceDate(b) === date &&
    (targeted
      ? b === target && (b.status === "pending" || b.status === "confirmed" || b.status === "arrived")
      : b.status === "pending") &&
    (!base.serviceTimeline || bookingUsesCurrentLayout(base, b)),
  ).sort((a, b) => bookingMinute(a) - bookingMinute(b) || b.guests - a.guests || a.id.localeCompare(b.id));
  const requestIds = requests.map((b) => b.id);
  const original = new Map(base.tables.map((t) => [t.id, t]));
  const prepared: AppState = targeted ? {
    ...base,
    bookings: base.bookings.map((b): Booking => b === target && requestIds.includes(b.id)
      ? { ...b, status: "pending", tables: [], splitSeating: undefined }
      : b),
  } : base;
  let beam: PartialArrangement[] = [{ state: prepared, assigned: [] }];
  const reports = new Map<string, JoinSearchReport>();
  let exhausted = false;
  for (const request of requests) {
    if (Date.now() >= deadline) {
      exhausted = true;
      break;
    }
    const report: JoinSearchReport = { exhausted: false };
    const candidates = [...beam];
    for (const partial of beam) {
      if (Date.now() >= deadline) {
        exhausted = true;
        break;
      }
      candidates.push(...alternativeOptions(partial, request, date, viewTime, deadline, report, targeted, previewFloor));
    }
    reports.set(request.id, report);
    exhausted ||= report.exhausted;
    candidates.sort((a, b) =>
      b.assigned.length - a.assigned.length ||
      Number(Boolean(a.reducedPassages)) - Number(Boolean(b.reducedPassages)) ||
      (b.minimumPassage ?? 0) - (a.minimumPassage ?? 0) ||
      movedTables(original, a.state.tables).length - movedTables(original, b.state.tables).length,
    );
    const signatures = new Set<string>();
    const unique = candidates.filter((candidate) => {
      const key = JSON.stringify([
        assignmentIdentity(candidate.state, candidate.assigned),
        layoutIdentity(candidate.state),
        movedTables(original, candidate.state.tables).length,
      ]);
      if (signatures.has(key)) return false;
      signatures.add(key);
      return true;
    });
    if (targeted) {
      const families = new Set<string>();
      const distinctFamilies = unique.filter(({ shape }) => {
        if (!shape || families.has(shape)) return false;
        families.add(shape);
        return true;
      });
      beam = [...distinctFamilies, ...unique.filter((candidate) => !distinctFamilies.includes(candidate))].slice(0, 24);
      continue;
    }
    const assignments = new Set<string>();
    beam = unique.filter((candidate) => {
      // Include different table assignments before using a beam slot for
      // another position of the same assembly.
      if (!candidate.assigned.includes(request.id)) return false;
      const signature = JSON.stringify(assignmentIdentity(candidate.state, candidate.assigned));
      if (assignments.has(signature)) return false;
      assignments.add(signature);
      return true;
    }).slice(0, 5);
    const skip = unique.find((candidate) => !candidate.assigned.includes(request.id));
    if (skip) beam.push(skip);
    for (const candidate of unique) {
      if (beam.length === 6) break;
      if (!beam.includes(candidate)) beam.push(candidate);
    }
  }
  if (Date.now() >= deadline) exhausted = true;

  const diagnosis = (s: AppState, b: Booking) => {
    const cap = (tables: Table[]) => tables.reduce((sum, t) =>
      sum + (tables.length > 1 ? joinedSeatUpperBound(t) : t.seats), 0);
    const total = cap(s.tables);
    const free = cap(s.tables.filter((t) => resourceFree([t.id], b, s.bookings, s.assemblies, s)));
    if (total < b.guests) return "Capienza totale insufficiente per questa richiesta.";
    if (free < b.guests) return "Tavoli già impegnati nell’intervallo, compreso il riassetto.";
    if (reports.get(b.id)?.configurationError) return reports.get(b.id)!.configurationError!;
    if (exhausted) return "Limite di ricerca raggiunto prima di verificare altre disposizioni.";
    return reports.get(b.id)?.circulationError ??
      "Nessun’altra disposizione verificata con gli ingombri, le sedute e i percorsi attuali.";
  };
  const asProposal = (arrangement: PartialArrangement, isFallback = false): Proposal => {
    const { state: s, assigned } = arrangement;
    const pending = requests.filter((b) => !assigned.includes(b.id));
    const diagnostics = Object.fromEntries(pending.map((b) => [b.id, diagnosis(s, b)]));
    if (isFallback && targeted && !requests.length)
      diagnostics[targetBookingId] = "La prenotazione non può essere riallestita in questa fascia.";
    const moved = movedTables(original, s.tables);
    const work = assemblyWork(base.assemblies, s.assemblies);
    const rotated = moved.filter((id) => s.tables.find((t) => t.id === id)?.rotation !== original.get(id)?.rotation);
    return {
      revision: state.revision,
      serviceDate: date,
      viewTime,
      tables: s.tables,
      assemblies: s.assemblies,
      bookings: s.bookings,
      assigned,
      unresolved: isFallback && targeted && !requests.length ? [targetBookingId] : pending.map((b) => b.id),
      operations: [
        ...work.operations,
        ...(moved.length ? [`Riposiziona ${moved.join(", ")}.`] : []),
        ...(rotated.length ? [`Ruota ${rotated.join(", ")}.`] : []),
        ...s.bookings.filter((b) => assigned.includes(b.id))
          .map((b) => `Assegna ${bookingTableIds(s, b).join(" + ")} a ${b.name}, ore ${b.time}.`),
      ],
      moved: [...new Set([...moved, ...work.affected])],
      diagnostics,
      elapsedMs: Date.now() - start,
      ...(arrangement.reflowBookingId ? { reflowBookingId: arrangement.reflowBookingId } : {}),
      ...(isFallback ? {} : { comparison: comparisonFor(arrangement, requests, moved) }),
    };
  };
  const comparable = beam.filter((candidate) =>
    candidate.assigned.length > 0 &&
    (previewFloor === undefined || candidate.minimumPassage === undefined || candidate.minimumPassage >= previewFloor) &&
    (layoutIdentity(candidate.state) !== layoutIdentity(base) ||
      JSON.stringify(assignmentIdentity(candidate.state, candidate.assigned)) !==
        JSON.stringify(assignmentIdentity(base, candidate.assigned))),
  ).map((candidate) => ({ proposal: asProposal(candidate), state: candidate.state }));
  comparable.sort((a, b) =>
    Number(Boolean(a.proposal.comparison?.reducedPassages)) - Number(Boolean(b.proposal.comparison?.reducedPassages)) ||
    a.proposal.comparison!.movedTables - b.proposal.comparison!.movedTables ||
    a.proposal.moved.length - b.proposal.moved.length);
  const outcomes = new Set<string>();
  const footprints = new Set<string>();
  const distinct = comparable.filter(({ proposal, state: s }) => {
    const c = proposal.comparison!;
    const assigned = assignmentIdentity(s, proposal.assigned);
    const sameFootprint = JSON.stringify([
      assigned, physicalIdentity(s), c.usableSeats, c.availableTableIds,
      c.minimumPassage, c.usableArea, c.footprintArea,
    ]);
    const signature = JSON.stringify([
      assigned,
      c.shape, c.usableSeats, c.movedTables, c.availableTableIds,
      c.minimumPassage, c.usableArea, c.footprintArea,
    ]);
    if (outcomes.has(signature) || footprints.has(sameFootprint)) return false;
    outcomes.add(signature);
    footprints.add(sameFootprint);
    return true;
  }).map(({ proposal }) => proposal);
  const preferSpace = (a: Proposal, b: Proposal) =>
    (b.comparison!.usableArea ?? 0) - (a.comparison!.usableArea ?? 0);
  const comparePassageStatus = (a: Proposal, b: Proposal) =>
    Number(Boolean(a.comparison!.reducedPassages)) - Number(Boolean(b.comparison!.reducedPassages));
  const compare = (a: Proposal, b: Proposal) => b.assigned.length - a.assigned.length ||
    comparePassageStatus(a, b) ||
    (b.comparison!.minimumPassage ?? 0) - (a.comparison!.minimumPassage ?? 0) ||
    a.comparison!.movedTables - b.comparison!.movedTables ||
    preferSpace(a, b) ||
    a.comparison!.footprintArea! - b.comparison!.footprintArea! ||
    b.comparison!.availableTables - a.comparison!.availableTables;
  distinct.sort(compare);
  const banquetReport = targetBookingId ? reports.get(targetBookingId) : undefined;
  const banquet = banquetReport?.searchedBanquet;
  const proposals: Proposal[] = [];
  const families = BANQUET_SHAPES.filter((shape) => !target?.keepTogether || shape !== PARALLEL_BANQUET_SHAPE);
  if (banquet) {
    for (const shape of families) {
      const variant = distinct.find((proposal) => proposal.comparison?.shape === shape);
      if (variant) proposals.push(variant);
    }
    for (const variant of distinct) {
      if (proposals.length >= families.length) break;
      if (!proposals.some((chosen) => chosen.comparison?.shape === variant.comparison?.shape))
        proposals.push(variant);
    }
  } else {
    proposals.push(...distinct.slice(0, 1));
    for (const objective of [
      (p: Proposal) => p.comparison!.movedTables,
      (p: Proposal) => -(p.comparison!.usableArea ?? 0),
      (p: Proposal) => -p.comparison!.availableTables,
    ]) {
      if (proposals.length >= 3) break;
      const alternate = distinct.filter((p) => !proposals.includes(p))
        .sort((a, b) => b.assigned.length - a.assigned.length || comparePassageStatus(a, b) ||
          objective(a) - objective(b) || compare(a, b))[0];
      if (alternate) proposals.push(alternate);
    }
  }
  if (targeted && searchMore) {
    const belowFirstLimit = (p: Proposal) => (p.comparison?.minimumPassage ?? Infinity) < 20;
    if (!proposals.some(belowFirstLimit)) {
      const narrower = distinct.find(belowFirstLimit);
      if (narrower) proposals.push(narrower);
    }
  }
  proposals.sort(compare);
  proposals.forEach((p, index) => {
    const c = p.comparison!;
    const compared = proposals.filter((other) => other !== p);
    const seatingChanged = c.movedTables === 0 && p.moved.length > 0 &&
      p.assemblies.length === base.assemblies.length &&
      p.assemblies.every((g) => base.assemblies.some((old) => groupMembers(old) === groupMembers(g)));
    c.benefit = c.reducedPassages ? "Passaggi ridotti"
      : compared.some((other) => p.assigned.length > other.assigned.length)
      ? "Più richieste assegnate"
      : compared.some((other) => c.minimumPassage !== undefined && other.comparison!.minimumPassage !== undefined &&
          c.minimumPassage > other.comparison!.minimumPassage!)
        ? "Passaggio più ampio"
        : compared.some((other) => c.movedTables < other.comparison!.movedTables)
          ? "Meno tavoli da spostare"
          : compared.some((other) => preferSpace(p, other) < 0)
            ? "Più spazio utilizzabile"
            : compared.some((other) => c.availableTables > other.comparison!.availableTables)
              ? "Più tavoli disponibili"
              : seatingChanged ? "Sedute adattate al gruppo"
              : index === 0 ? "Disposizione verificata" : "Assegnazione diversa";
  });
  const missingShapes = families.filter((shape) =>
    !proposals.some((proposal) => proposal.comparison?.shape === shape));
  const notes = banquetReport?.shapeDiagnostics ?? {};
  return {
    proposals: proposals.map((proposal) => structuredClone(proposal)),
    fallback: asProposal({ state: base, assigned: [] }, true),
    exhausted,
    ...(targeted && !searchMore && requests.length ? { canLoadMore: true } : {}),
    ...(banquet ? {
      missingShapes,
      shapeDiagnostics: Object.fromEntries(missingShapes.flatMap((shape) =>
        notes[shape] ? [[shape, notes[shape]]] : [])),
    } : {}),
  };
}

export function applyProposal(
  state: AppState,
  p: Proposal,
  date = p.serviceDate,
  time = p.viewTime,
): AppState {
  if (p.revision !== state.revision)
    throw Error("La sala è cambiata: ricalcola la proposta.");
  if (p.serviceDate !== date || p.viewTime !== time)
    throw Error(
      "L’orario visualizzato è cambiato: ricalcola e approva la nuova proposta.",
    );
  const protectionError = validateProposalProtection(state, p, date, time);
  if (protectionError) throw Error(protectionError);
  const next = {
    ...state,
    tables: p.tables,
    assemblies: p.assemblies,
    bookings: p.bookings,
    layoutFrom: stamp(date, time),
    layoutManualMoveIds: [
      ...new Set([
        ...(state.layoutManualMoveIds ?? []),
        ...(p.manualMoved ?? []),
      ]),
    ],
    ...(state.serviceTimeline ? { layoutTime: time } : {}),
    revision: state.revision + 1,
  };
  const error =
    validLayout(
      next.tables,
      next.assemblies,
      next.settings.clearance,
      roomOf(next),
    ) || validateOperationalCirculation(next) || validateBookings(next);
  if (error) throw Error(error);
  return {
    ...next,
    serviceTimeline: saveTimedLayout(
      next,
      captureLayout(next),
      captureLayout(state),
    ),
  };
}

export function validateProposalProtection(
  state: AppState,
  p: Pick<Proposal, "tables" | "assemblies" | "bookings" | "manualMoved" | "reflowBookingId">,
  date: string,
  time: number,
): string | null {
  const target = p.reflowBookingId;
  const protectedIds = target ? reflowProtectedTables(state, date, time) : protectedAutomaticTables(state, date, time);
  if (target) {
    const original = state.bookings.find((booking) => booking.id === target);
    const others = state.bookings.filter((booking) => booking.id !== target);
    if ((original && !["pending", "confirmed", "arrived"].includes(original.status)) ||
      JSON.stringify(others) !== JSON.stringify(p.bookings.filter((booking) => booking.id !== target)))
      return "Il riallestimento deve conservare tutte le altre prenotazioni.";
    const inventorySignature = (table: Table) => {
      const { x, y, w, h, rotation, ...furniture } = table;
      return JSON.stringify([furniture, Math.min(w, h), Math.max(w, h)]);
    };
    const proposedTables = new Map(p.tables.map((table) => [table.id, table]));
    if (p.tables.length !== state.tables.length || state.tables.some((table) => {
      const next = proposedTables.get(table.id);
      return !next || inventorySignature(table) !== inventorySignature(next);
    })) return "Il riallestimento deve conservare tutti i tavoli e le loro misure.";
    const held = new Set(others.filter((booking) =>
      ["confirmed", "arrived", "seated"].includes(booking.status) && bookingUsesCurrentLayout(state, booking),
    ).flatMap((booking) => bookingTableIds(state, booking)));
    for (const id of protectedIds) held.add(id);
    const checkedGroups = new Set<string>();
    for (const id of held) {
      const old = state.assemblies.find((group) => group.tableIds.includes(id));
      const next = p.assemblies.find((group) => group.tableIds.includes(id));
      const signature = (group?: Assembly) => group && { ...group, capacity: undefined };
      if (JSON.stringify(signature(old)) !== JSON.stringify(signature(next)) ||
          (old && next && (next.capacity < 1 || next.capacity > old.capacity)))
        return "Il riallestimento deve conservare le composizioni delle altre prenotazioni.";
      if (old && !checkedGroups.has(old.id)) {
        checkedGroups.add(old.id);
        const before = state.tables.filter((table) => old.tableIds.includes(table.id));
        const after = old.tableIds.map((id) => proposedTables.get(id)!);
        if (!sameRigidGeometry(before, after))
          return "Le altre composizioni possono essere spostate soltanto mantenendo la geometria del gruppo.";
      }
    }
  }
  // A confirmed reduction may detach unlocked members from a manually locked
  // component. The explicit lock stays on that component, not on released tables.
  for (const group of state.assemblies) {
    const reduced = state.bookings.some((b) =>
      b.resizeFrom?.some((id) => group.tableIds.includes(id)),
    );
    if (!target &&
      reduced &&
      !p.assemblies.some((g) => g.id === group.id) &&
      !group.tableIds.some((id) => automaticHold(state, id, date, time))
    ) {
      for (const id of group.tableIds)
        if (!state.tables.find((t) => t.id === id)?.locked)
          protectedIds.delete(id);
    }
  }
  if (
    state.tables.some((old) => {
      const t = p.tables.find((t) => t.id === old.id);
      const explicit =
        !target && p.manualMoved?.includes(old.id) &&
        old.manualMoveAllowed &&
        !old.locked &&
        tableState(old.id, state, date, time) !== "cleaning";
      return (
        protectedIds.has(old.id) &&
        !explicit &&
        (!t ||
          t.x !== old.x ||
          t.y !== old.y ||
          t.w !== old.w ||
          t.h !== old.h ||
          t.rotation !== old.rotation)
      );
    })
  )
    return "La proposta sposterebbe un tavolo occupato o bloccato: ricalcola la disposizione.";
  return null;
}

function sameRigidGeometry(before: Table[], after: Table[]): boolean {
  const first = bounds(before), second = bounds(after);
  const next = new Map(after.map((table) => [table.id, table]));
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  return [0, 1, 2, 3].some((turn) => before.every((table) => {
    const moved = next.get(table.id)!;
    const x = table.x - first.x, y = table.y - first.y;
    const poses = [
      [x, y],
      [first.h - y - table.h, x],
      [first.w - x - table.w, first.h - y - table.h],
      [y, first.w - x - table.w],
    ];
    const [dx, dy] = poses[turn];
    return near(moved.x - second.x, dx) && near(moved.y - second.y, dy) &&
      near(moved.w, turn % 2 ? table.h : table.w) && near(moved.h, turn % 2 ? table.w : table.h) &&
      Math.abs(moved.rotation - table.rotation) % 180 === (turn % 2 ? 90 : 0);
  }));
}
export function saveBooking(
  state: AppState,
  b: Booking,
  seatedAt = stamp(b.date, b.time),
): AppState {
  if (b.keepTogether && b.splitSeating && b.status !== "cancelled" && b.status !== "pending")
    throw Error("Per riunire la prenotazione scegli una tavolata unica.");
  if (b.keepTogether && b.splitSeating && b.status === "pending")
    b = { ...b, tables: [], splitSeating: undefined };
  const next = structuredClone(state),
    previous = next.bookings.find((x) => x.id === b.id);
  const actual = { ...b };
  if (actual.status !== "completed") delete actual.previousReleaseAt;
  if (b.status === "seated" && previous?.status !== "seated")
    actual.seatedAt = seatedAt;
  if (
    previous?.status === "seated" &&
    (b.guests !== previous.guests ||
      b.date !== previous.date ||
      b.time !== previous.time)
  )
    throw Error(
      "Concludi il servizio prima di cambiare persone, data o orario di un tavolo occupato.",
    );
  const others = next.bookings.filter((x) => x.id !== b.id);
  const rescheduled =
    previous &&
    (b.date !== previous.date ||
      b.time !== previous.time ||
      b.duration !== previous.duration ||
      b.reset !== previous.reset);
  const oldGroup =
    previous &&
    next.assemblies.find((g) =>
      [...previous.tables, ...(previous.resizeFrom ?? [])].some((id) =>
        g.tableIds.includes(id),
      ),
    );
  const oversized =
    oldGroup &&
    previous!.tables.length > 1 &&
    oldGroup.capacity > b.guests &&
    oldGroup.tableIds.some(
      (id) => next.tables.find((t) => t.id === id)!.seats >= b.guests,
    );
  const resize =
    previous &&
    oldGroup &&
    ["pending", "confirmed", "arrived"].includes(b.status) &&
    (b.guests < previous.guests || oversized || previous.resizeFrom?.length);
  if (b.status === "cancelled") {
    actual.tables = [];
    delete actual.splitSeating;
    actual.issue = undefined;
    actual.resizeFrom = undefined;
  } else if (resize) {
    actual.tables = [];
    delete actual.splitSeating;
    actual.status = "pending";
    actual.resizeFrom = previous.splitSeating ? [...previous.tables] : [...oldGroup.tableIds];
    actual.issue = `Prenotazione aggiornata a ${b.guests} persone. Ricalcoliamo la composizione e liberiamo i tavoli in eccesso.`;
  } else if (b.status !== "completed") {
    const previousCapacity = assignmentCapacity(next, b.tables, b.splitSeating);
    if (
      rescheduled ||
      previousCapacity < b.guests ||
      validateOperationalCirculation(next) ||
      !resourceFree(b.tables, b, others, next.assemblies, next) ||
      (previous && b.guests < previous.guests)
    ) {
      const best = findAssignment(next, b, others);
      if (best) {
        actual.tables = best.tableIds;
        delete actual.splitSeating;
        actual.status = b.status === "pending" ? "confirmed" : b.status;
        actual.issue = undefined;
        if (
          !b.tables.length &&
          best.capacity > Math.ceil(b.guests / 2) * 2 &&
          smallerInventoryExists(next, b, best.capacity)
        ) {
          actual.tables = [];
          actual.status = "pending";
          actual.issue =
            "Verifica una disposizione con meno posti: separa le composizioni libere o unisci i tavoli più piccoli.";
        }
      } else {
        if (b.status === "seated")
          throw Error(
            "Impossibile accomodare: non ci sono tavoli disponibili.",
          );
        actual.tables = [];
        delete actual.splitSeating;
        actual.status = "pending";
        actual.issue =
          "Prenotazione salvata. Cerchiamo una composizione e ricalcoliamo gli spazi della sala.";
      }
    } else if (actual.status === "pending") {
      actual.status = "confirmed";
      actual.issue = undefined;
    }
  }
  next.bookings = previous
    ? next.bookings.map((x) => (x.id === b.id ? actual : x))
    : [...next.bookings, actual];
  const timelineError = validateBookingTimeline(next, actual);
  if (timelineError) {
    actual.status = "pending";
    actual.tables = [];
    delete actual.splitSeating;
    actual.issue = timelineError;
  }
  next.revision++;
  return next;
}
/** Rigid transformation of the clicked table or its entire assembly. */
export function transformTableUnit(
  state: AppState,
  id: string,
  x: number,
  y: number,
  rotate = false,
  snap = 25,
): Table[] {
  const anchor = state.tables.find((t) => t.id === id);
  if (!anchor) throw Error("Tavolo non trovato.");
  const members = new Set(
    state.assemblies.find((g) => g.tableIds.includes(id))?.tableIds ?? [id],
  );
  const unit = state.tables.filter((t) => members.has(t.id)),
    box = bounds(unit),
    step = Math.max(1, snap);
  const dx = Math.round(x / step) * step - anchor.x,
    dy = Math.round(y / step) * step - anchor.y;
  return state.tables.map((t) =>
    !members.has(t.id)
      ? t
      : rotate
        ? {
            ...t,
            x: box.x + box.h - (t.y - box.y) - t.h,
            y: box.y + (t.x - box.x),
            w: t.h,
            h: t.w,
            rotation: (t.rotation + 90) % 180,
          }
        : { ...t, x: t.x + dx, y: t.y + dy },
  );
}
export function movableTableIds(
  state: AppState,
  id: string,
  date: string,
  time: number,
): string[] {
  if (!state.tables.some((t) => t.id === id)) throw Error("Tavolo non trovato.");
  const ids = state.assemblies.find((g) => g.tableIds.includes(id))
    ?.tableIds ?? [id];
  if (state.tables.some((t) => ids.includes(t.id) && t.locked))
    throw Error("Il tavolo o un elemento della composizione è bloccato.");
  if (
    ids.some((id) => tableState(id, state, date, time) === "occupied") &&
    !ids.every((id) => state.tables.find((t) => t.id === id)?.manualMoveAllowed)
  )
    throw Error(
      "Tavolo occupato: usa Sblocca posizione nei dettagli prima di spostarlo manualmente.",
    );
  return ids;
}

export function moveTable(
  state: AppState,
  id: string,
  x: number,
  y: number,
  rotate: boolean,
  date: string,
  time: number,
  snap = 25,
): AppState {
  const ids = movableTableIds(state, id, date, time);
  const tables = transformTableUnit(state, id, x, y, rotate, snap);
  const next = {
    ...state,
    tables,
    layoutManualMoveIds: ids.every(
      (id) => state.tables.find((t) => t.id === id)?.manualMoveAllowed,
    )
      ? [...new Set([...(state.layoutManualMoveIds ?? []), ...ids])]
      : state.layoutManualMoveIds,
    revision: state.revision + 1,
  };
  const error =
    validLayout(
      tables,
      state.assemblies,
      state.settings.clearance,
      roomOf(state),
    ) || validateOperationalCirculation(next) || validateBookings(next);
  if (error) throw Error(error);
  return next;
}

export function protectedRoomTables(
  state: AppState,
  date: string,
  time: number,
): Set<string> {
  return new Set(
    effectiveTableIds(
      state.tables
        .filter(
          (t) => t.locked || tableState(t.id, state, date, time) === "occupied",
        )
        .map((t) => t.id),
      state.assemblies,
    ),
  );
}
function automaticHold(state: AppState, id: string, date: string, time: number) {
  const status = tableState(id, state, date, time);
  return status === "occupied" || status === "cleaning" ||
    (status === "reserved" && Boolean(state.settings.guestPassage || state.settings.serviceAisle));
}

function protectedAutomaticTables(state: AppState, date: string, time: number) {
  const ids = protectedRoomTables(state, date, time);
  const additional = state.tables
    .filter((table) => automaticHold(state, table.id, date, time))
    .map((table) => table.id);
  return new Set([...ids, ...effectiveTableIds(additional, state.assemblies)]);
}

function reflowProtectedTables(state: AppState, date: string, time: number) {
  const protectedIds = protectedRoomTables(state, date, time);
  const cleaning = state.tables.filter((table) => tableState(table.id, state, date, time) === "cleaning");
  return new Set([...protectedIds, ...effectiveTableIds(cleaning.map((table) => table.id), state.assemblies)]);
}

export function validateOperationalCirculation(state: AppState): string | null {
  return operationalCirculation(state)?.error ?? null;
}

function operationalCirculation(state: AppState, previewFloor?: number) {
  const { clearance, guestPassage, serviceAisle } = state.settings;
  if (!guestPassage && !serviceAisle) return undefined;
  const room = roomOf(state);
  const seats = configureSeating(state.tables, state.assemblies, room, clearance);
  return assessSearchCirculation(
    room,
    state.tables,
    seats,
    guestPassage ?? 0,
    serviceAisle ?? 0,
    previewFloor,
  );
}
export function repositionRoomTables(
  state: AppState,
  room: RoomPlan,
  date: string,
  time: number,
): Table[] {
  const definitionError = validateRoom(room);
  if (definitionError) throw Error(definitionError);
  const protectedIds = protectedRoomTables(state, date, time),
    fixed = state.tables.filter((t) => protectedIds.has(t.id));
  const fixedGroups = state.assemblies.filter((g) =>
    g.tableIds.every((id) => protectedIds.has(id)),
  );
  const fixedError = validLayout(
    fixed,
    fixedGroups,
    state.settings.clearance,
    room,
  );
  if (fixedError)
    throw Error(
      `${fixedError} I tavoli occupati o bloccati mantengono la posizione.`,
    );
  const tables = planRoomTables({ ...state, room }, protectedIds);
  if (!tables)
    throw Error(
      "Non è stata trovata una disposizione per tutti i tavoli. Aumenta lo spazio disponibile o modifica gli ingombri della bozza.",
    );
  return tables;
}
export function saveRoomLayout(
  state: AppState,
  room: RoomPlan,
  tables: Table[],
  date: string,
  time: number,
): AppState {
  const error =
    validateRoom(room) ||
    validLayout(tables, state.assemblies, state.settings.clearance, room);
  if (error) throw Error(error);
  if (
    tables.length !== state.tables.length ||
    new Set(tables.map((t) => t.id)).size !== tables.length ||
    tables.some(
      (t) =>
        !state.tables.some(
          (old) =>
            old.id === t.id && old.seats === t.seats && old.locked === t.locked,
        ),
    )
  )
    throw Error(
      "La modifica della sala deve conservare tutti i tavoli e le loro capienze.",
    );
  const protectedIds = protectedRoomTables(state, date, time);
  if (
    tables.some((t) => {
      const old = state.tables.find((o) => o.id === t.id)!;
      return (
        protectedIds.has(t.id) &&
        (t.x !== old.x ||
          t.y !== old.y ||
          t.w !== old.w ||
          t.h !== old.h ||
          t.rotation !== old.rotation)
      );
    })
  )
    throw Error(
      "I tavoli occupati o bloccati non possono essere riposizionati.",
    );
  const next = {
    ...state,
    room: structuredClone(room),
    tables: structuredClone(tables),
    layoutFrom: stamp(date, time),
    revision: state.revision + 1,
  };
  const operationalError = validateOperationalCirculation(next) || validateBookings(next);
  if (operationalError) throw Error(operationalError);
  const savedError = validateSavedLayouts({ ...next, defaultLayout: undefined }, date, time);
  if (savedError) throw Error(savedError);
  return next;
}

export function separateRoomAssembly(
  state: AppState,
  groupId: string,
  date?: string,
  time?: number,
): AppState {
  const group = state.assemblies.find((g) => g.id === groupId);
  if (!group) throw Error("Composizione non trovata.");
  const now =
    date !== undefined && time !== undefined
      ? stamp(date, time)
      : (state.layoutFrom ?? -Infinity);
  if (
    state.bookings.some(
      (b) =>
        b.status !== "cancelled" &&
        b.status !== "completed" &&
        interval(b)[1] > now &&
        b.tables.some((id) => group.tableIds.includes(id)),
    )
  )
    throw Error(
      "Riassegna o elimina le prenotazioni della composizione prima di separarla.",
    );
  const separated = planSeparate(state, group);
  if (!separated)
    throw Error(
      "Non è stata trovata una separazione valida nella sala attuale. Verifica ingombri e tavoli bloccati.",
    );
  const next = {
    ...state,
    tables: separated.tables,
    assemblies: separated.assemblies,
    ...(Number.isFinite(now) ? { layoutFrom: now } : {}),
    revision: state.revision + 1,
  };
  const error = validateOperationalCirculation(next);
  if (error) throw Error(error);
  return next;
}

export function validateSavedLayouts(
  s: AppState,
  date = s.layoutDate ?? localDate(),
  time = s.layoutTime ?? 0,
): string | null {
  const usedLayouts = new Set<ServiceLayout>();
  for (const booking of s.bookings) {
    if (!booking.tables.length || !["confirmed", "arrived", "seated"].includes(booking.status))
      continue;
    const serviceDate = bookingServiceDate(booking),
      start = bookingMinute(booking),
      release = interval(booking)[1],
      end = release === Infinity ? Infinity : civilMinute(serviceDate, release),
      initial = layoutAt(s, serviceDate, start),
      frames = s.serviceTimeline?.[serviceDate] ?? [];
    if (initial) usedLayouts.add(initial);
    for (const frame of frames)
      if (frame.from > start && frame.from < end) usedLayouts.add(frame);
  }
  const isFuture = (serviceDate: string, from: number) =>
    serviceDate > date || (serviceDate === date && from > time);
  const layouts = [
    ...(s.defaultLayout ? [{ layout: s.defaultLayout, reusable: true }] : []),
    ...Object.entries(s.serviceLayouts ?? {}).map(([serviceDate, layout]) => ({
      layout,
      reusable: isFuture(serviceDate, (s.serviceTimeline?.[serviceDate]?.[0]?.from ?? Infinity) - 1),
    })),
    ...Object.entries(s.serviceTimeline ?? {}).flatMap(([serviceDate, frames]) =>
      frames.map((layout) => ({ layout, reusable: isFuture(serviceDate, layout.from) })),
    ),
  ];
  for (const { layout, reusable } of layouts) {
    const operational = reusable || usedLayouts.has(layout);
    const snapshotInventory = !operational && layout.room ? layout.inventory : undefined;
    const tables = tablesForLayout({ tables: snapshotInventory ?? s.tables }, layout);
    const assemblies = layout.assemblies.filter((g) =>
      g.tableIds.every((id) => tables.some((t) => t.id === id)),
    );
    const error = validLayout(
      tables,
      assemblies,
      // Archived snapshots have no clearance setting. The current setting
      // applies to reusable or booked layouts, not to the past room.
      snapshotInventory ? 0 : s.settings.clearance,
      snapshotInventory ? layout.room : roomOf(s),
    ) || (operational && validateOperationalCirculation({ ...s, tables, assemblies }));
    if (error)
      return `La modifica invalida un allestimento salvato: ${error} Modifica prima la disposizione interessata.`;
  }
  return validateBookings(s, -Infinity);
}
