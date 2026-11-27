import { captureLayout } from "./layouts";
import type {
  AppState,
  Assembly,
  Booking,
  Proposal,
  RoomPlan,
  Table,
} from "./types";
import { bounds, validLayout } from "./geometry";
import { planJoin, planRoomTables, planSeparate } from "./planner";
import { roomOf, validateRoom } from "./room";
import { layoutAt, nextLayoutTime, saveTimedLayout } from "./timeline";
import { restaurantConfig } from "./restaurant.config";
import {
  addCivilDays,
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
export function findAssignment(s: AppState, b: Booking, bookings = s.bookings) {
  return options(s.tables, s.assemblies)
    .filter(
      (o) =>
        o.capacity >= b.guests &&
        resourceFree(o.tableIds, b, bookings, s.assemblies, s) &&
        !validateBookingTimeline(s, {
          ...b,
          tables: o.tableIds,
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
    })[0];
}
export function assignmentCapacity(s: AppState, ids: string[]): number {
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !s.tables.some((t) => t.id === id))
  )
    return 0;
  const assembly = s.assemblies.find((g) =>
    ids.every((id) => g.tableIds.includes(id)),
  );
  if (assembly) {
    const seats = ids.reduce(
      (sum, id) => sum + s.tables.find((t) => t.id === id)!.seats,
      0,
    );
    return Math.min(seats, assembly.capacity);
  }
  return ids.length === 1 ? s.tables.find((t) => t.id === ids[0])!.seats : 0;
}
/** An overrun can delay a later planned turn without invalidating its booking.
 * New assignments still use resourceFree, which includes the actual release.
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
    stamp(planned.date, planned.time) >=
      plannedDiningEnd(actual) + actual.reset * 60000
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
      assignmentCapacity({ ...s, assemblies: frame.assemblies }, b.tables) <
        b.guests ||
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
    if (
      assignmentCapacity(
        { ...s, assemblies: bookingAssemblies(s, b) },
        b.tables,
      ) < b.guests
    )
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
  for (const table of s.tables.filter(
    (t) => !t.locked && resourceFree([t.id], b, s.bookings, s.assemblies, s),
  )) {
    for (const size of [...reachable])
      if (size + table.seats < capacity) reachable.add(size + table.seats);
  }
  return [...reachable].some((size) => size >= b.guests && size < capacity);
}
function bestFitPlan(state: AppState, b: Booking, date: string, time: number) {
  const current = findAssignment(state, b),
    limit = current?.capacity ?? Infinity;
  if (limit <= b.guests) return null;
  const now = stamp(date, time),
    protectedIds = protectedRoomTables(state, date, time);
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
export function optimize(
  state: AppState,
  date: string,
  viewTime: number,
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
        (!s.serviceTimeline || bookingUsesCurrentLayout(s, b)),
    )
    .sort(
      (a, b) =>
        stamp(a.date, a.time) - stamp(b.date, b.time) ||
        b.guests - a.guests ||
        a.id.localeCompare(b.id),
    );
  for (const booking of pending) {
    let releaseFailed = false;
    const released = new Set<string>();
    if (booking.resizeFrom?.length) {
      const groups = s.assemblies.filter((g) =>
        g.tableIds.some((id) => booking.resizeFrom!.includes(id)),
      );
      for (const group of groups) {
        const needed = s.bookings.some(
          (b) =>
            b.id !== booking.id &&
            b.status !== "cancelled" &&
            b.status !== "completed" &&
            interval(b)[1] > now &&
            bookingServiceDate(b) === date &&
            b.tables.length > 1 &&
            b.tables.some((id) => group.tableIds.includes(id)),
        );
        const occupied = group.tableIds.some(
          (id) => tableState(id, s, date, viewTime) === "occupied",
        );
        const protectedIds = new Set(
          s.tables
            .filter(
              (t) => t.locked || tableState(t.id, s, date, viewTime) !== "free",
            )
            .map((t) => t.id),
        );
        const separated =
          !needed && !occupied ? planSeparate(s, group, protectedIds) : null;
        if (separated) {
          s.tables = separated.tables;
          s.assemblies = separated.assemblies;
          separated.affected.forEach((id) => moved.add(id));
          group.tableIds.forEach((id) => released.add(id));
          operations.push(
            `Ridimensiona la sala per ${booking.name} (${booking.guests} persone): separa ${group.label} e riposiziona i tavoli non più necessari, rispettando sedute e passaggi.`,
          );
        } else {
          if (!needed && !occupied) releaseFailed = true;
          operations.push(
            `Conserva ${group.label}: ${needed ? "serve anche ad altre prenotazioni" : occupied ? "è attualmente occupata" : "non è stata trovata una separazione valida con i tavoli bloccati e gli ingombri attuali"}. ${releaseFailed ? "Libera spazio per completare la riduzione." : `Cerca una nuova assegnazione per ${booking.name}.`}`,
          );
        }
      }
    }
    if (releaseFailed) {
      unresolved.push(booking.id);
      booking.issue =
        "Riduzione salvata in attesa. Serve spazio per separare e riposizionare tutti i tavoli in eccesso; modifica la disposizione e ricalcola.";
      continue;
    }
    const searchReport = { exhausted: false };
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
      const protectedIds = protectedRoomTables(s, date, viewTime);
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
      const total = s.tables.reduce((n, t) => n + t.seats, 0),
        free = s.tables
          .filter((t) =>
            resourceFree([t.id], booking, s.bookings, s.assemblies, s),
          )
          .reduce((n, t) => n + t.seats, 0);
      const reason =
        total < booking.guests
          ? "Capienza totale insufficiente: la richiesta supera i posti fisici della sala."
          : free < booking.guests
            ? "Risorse impegnate: i posti liberi nell’intervallo, compreso il riassetto, non bastano."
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
  const protectedIds = protectedRoomTables(state, date, time);
  // A confirmed reduction may detach unlocked members from a manually locked
  // component. The explicit lock stays on that component, not on released tables.
  for (const group of state.assemblies) {
    const reduced = state.bookings.some((b) =>
      b.resizeFrom?.some((id) => group.tableIds.includes(id)),
    );
    if (
      reduced &&
      !p.assemblies.some((g) => g.id === group.id) &&
      !group.tableIds.some(
        (id) => tableState(id, state, date, time) === "occupied",
      )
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
        p.manualMoved?.includes(old.id) && old.manualMoveAllowed && !old.locked;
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
    throw Error(
      "La proposta sposterebbe un tavolo occupato o bloccato: ricalcola la disposizione.",
    );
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
    ) || validateBookings(next);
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
export function saveBooking(
  state: AppState,
  b: Booking,
  seatedAt = stamp(b.date, b.time),
): AppState {
  const next = structuredClone(state),
    previous = next.bookings.find((x) => x.id === b.id);
  const actual = { ...b };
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
    actual.issue = undefined;
    actual.resizeFrom = undefined;
  } else if (resize) {
    actual.tables = [];
    actual.status = "pending";
    actual.resizeFrom = [...oldGroup.tableIds];
    actual.issue = `Prenotazione aggiornata a ${b.guests} persone. Ricalcoliamo la composizione e liberiamo i tavoli in eccesso.`;
  } else if (b.status !== "completed") {
    const previousCapacity = assignmentCapacity(next, b.tables);
    if (
      rescheduled ||
      previousCapacity < b.guests ||
      !resourceFree(b.tables, b, others, next.assemblies, next) ||
      (previous && b.guests < previous.guests)
    ) {
      const best = findAssignment(next, b, others);
      if (best) {
        actual.tables = best.tableIds;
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
  const t = state.tables.find((t) => t.id === id);
  if (!t) throw Error("Tavolo non trovato.");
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
    ) || validateBookings(next);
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
  const bookingError = validateBookings(next);
  if (bookingError) throw Error(bookingError);
  const savedError = validateSavedLayouts({
    ...next,
    defaultLayout: undefined,
  });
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
  return {
    ...state,
    tables: separated.tables,
    assemblies: separated.assemblies,
    ...(Number.isFinite(now) ? { layoutFrom: now } : {}),
    revision: state.revision + 1,
  };
}

export function validateSavedLayouts(s: AppState): string | null {
  const layouts = [
    ...(s.defaultLayout ? [s.defaultLayout] : []),
    ...Object.values(s.serviceLayouts ?? {}),
    ...Object.values(s.serviceTimeline ?? {}).flat(),
  ];
  for (const layout of layouts) {
    const tables = s.tables.map((t) => {
      const p = layout.positions.find((p) => p.id === t.id);
      if (!p) return t;
      const rotated = Math.abs(t.rotation - p.rotation) % 180 === 90;
      return { ...t, ...p, w: rotated ? t.h : t.w, h: rotated ? t.w : t.h };
    });
    const assemblies = layout.assemblies.filter((g) =>
      g.tableIds.every((id) => tables.some((t) => t.id === id)),
    );
    const error = validLayout(
      tables,
      assemblies,
      s.settings.clearance,
      roomOf(s),
    );
    if (error)
      return `La modifica invalida un allestimento salvato: ${error} Modifica prima la disposizione interessata.`;
  }
  return validateBookings(s, -Infinity);
}
