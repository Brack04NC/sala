import type { AppState, Booking, Status } from "./types";
import {
  activeAt,
  assignmentCapacity,
  bookingMinute,
  bookingServiceDate,
  bookingTableIds,
  effectiveTableIds,
  findAssignment,
  interval,
  reservationConflict,
  resourceFree,
  sameSplitAssignmentRows,
  saveBooking,
  stamp,
  tableState,
  validateBookings,
  validateOperationalCirculation,
} from "./engine";
import { validLayout } from "./geometry";
import { tablesForLayout } from "./layouts";
import { roomOf } from "./room";
import { civilParts } from "./time";
import { layoutAt } from "./timeline";

export const bookingDetailsLocked = (b: Booking) => b.status !== "pending";
const protectedFields: Array<keyof Booking> = [
  "guests",
  "date",
  "time",
  "duration",
  "reset",
  "tables",
  "splitSeating",
];
export function changeBookingStatus(
  state: AppState,
  id: string,
  status: Status,
  now: number,
): AppState {
  const old = state.bookings.find((b) => b.id === id);
  if (!old) throw Error("Prenotazione non trovata.");
  if (old.status === status) return state;
  return applyBookingStatus(state, { ...old, status }, now, old);
}
function updateBooking(state: AppState, b: Booking): Booking[] {
  return state.bookings.some((old) => old.id === b.id)
    ? state.bookings.map((old) => (old.id === b.id ? b : old))
    : [...state.bookings, b];
}
function assertBookingValid(state: AppState, b: Booking, checkConclusion = true) {
  const error = validateBookings(state, -Infinity);
  if (error) throw Error(error);
  // Historical archives can contain legacy concluded records. Check newly
  // registered conclusions against other explicit conclusions at write time.
  if (b.status !== "completed" || !checkConclusion) return;
  const ids = bookingTableIds(state, b);
  const conflicting = state.bookings.find(
    (other) =>
      other.id !== b.id &&
      other.status === "completed" &&
      other.endedAt !== undefined &&
      bookingTableIds(state, other).some((id) => ids.includes(id)) &&
      reservationConflict(b, other),
  );
  if (conflicting)
    throw Error(`L’occupazione effettiva si sovrappone a ${conflicting.name}.`);
}
function layoutForSeating(state: AppState, at: number): AppState {
  const civil = civilParts(at),
    date = bookingServiceDate(civil),
    time = bookingMinute(civil),
    stored = layoutAt(state, date, time);
  if (
    state.layoutDate === date &&
    state.layoutTime !== undefined &&
    stored === layoutAt(state, date, state.layoutTime)
  )
    return state;
  const layout = stored ?? state.defaultLayout;
  return layout
    ? {
        ...state,
        tables: tablesForLayout(state, layout),
        room: layout.room ?? state.room,
        assemblies: layout.assemblies.filter((group) =>
          group.tableIds.every((id) => state.tables.some((table) => table.id === id)),
        ),
      }
    : state;
}
function applyBookingStatus(
  state: AppState,
  input: Booking,
  now: number,
  old?: Booking,
): AppState {
  const b = { ...input },
    { id, status } = b;
  delete b.previousReleaseAt;
  if (status === "pending" || status === "cancelled") {
    b.tables = [];
    delete b.splitSeating;
    delete b.seatedAt;
    delete b.endedAt;
    if (status === "pending") {
      b.assignmentPaused = true;
      const group = state.assemblies.find((g) =>
        g.tableIds.some((t) => old?.tables.includes(t)),
      );
      b.resizeFrom = old?.splitSeating
        ? [...old.tables]
        : group ? [...group.tableIds] : old?.resizeFrom;
      b.issue =
        "Da assegnare. Puoi modificare i dettagli e ricalcolare la sala.";
    } else {
      delete b.resizeFrom;
      delete b.issue;
      delete b.assignmentPaused;
    }
  } else {
    if ((status === "seated" || status === "completed") && !Number.isFinite(now))
      throw Error("Istante effettivo non valido.");
    if (status === "seated") {
      if (now < stamp(b.date, b.time))
        throw Error(
          "Sposta l’orario visualizzato all’arrivo della prenotazione prima di accomodare.",
        );
      b.seatedAt = now;
      delete b.endedAt;
    } else if (status === "completed") {
      if (old?.seatedAt !== undefined) b.seatedAt = old.seatedAt;
      if (now < (b.seatedAt ?? stamp(b.date, b.time)))
        throw Error(
          "La conclusione non può precedere l’accomodamento o l’inizio prenotato. Scegli esplicitamente un istante corretto.",
        );
      b.endedAt = now;
    } else {
      delete b.seatedAt;
      delete b.endedAt;
    }
    delete b.issue;
    delete b.resizeFrom;
    delete b.assignmentPaused;
    const actual = status === "seated" || status === "completed";
    const seating = status === "seated" ? layoutForSeating(state, now) : undefined;
    const matchesSeatingLayout = (
      tables: string[],
      splitSeating: Booking["splitSeating"],
    ) => {
      if (!seating) return true;
      const assigned = effectiveTableIds(tables, state.assemblies),
        present = effectiveTableIds(tables, seating.assemblies);
      if (
        assignmentCapacity(seating, tables, splitSeating) < b.guests ||
        assigned.length !== present.length ||
        !assigned.every((id) => present.includes(id))
      )
        return false;
      return !splitSeating || sameSplitAssignmentRows(state.assemblies, seating.assemblies, tables);
    };
    const blockingAtSeating = (tables: string[]) => {
      if (status !== "seated") return undefined;
      const ids = effectiveTableIds(tables, state.assemblies);
      return state.bookings.find(
        (other) =>
          other.id !== id &&
          other.status !== "cancelled" &&
          other.status !== "pending" &&
          bookingTableIds(state, other).some((t) => ids.includes(t)) &&
          interval(other)[0] <= now &&
          interval(other)[1] > now,
      );
    };
    const needsAssignment =
      !old ||
      old.status === "pending" ||
      !b.tables.length ||
      assignmentCapacity(state, b.tables, b.splitSeating) < b.guests;
    if (needsAssignment) {
      if (actual) {
        const request: Booking =
          status === "seated" ? { ...b, status: "confirmed" } : b;
        if (
          assignmentCapacity(state, b.tables, b.splitSeating) < b.guests ||
          !matchesSeatingLayout(b.tables, b.splitSeating) ||
          !resourceFree(
            b.tables,
            request,
            state.bookings,
            state.assemblies,
            state,
          ) ||
          blockingAtSeating(b.tables)
        ) {
          const assignment = findAssignment(
            state,
            { ...request, splitSeating: undefined },
            state.bookings,
            (ids) => matchesSeatingLayout(ids, undefined) && !blockingAtSeating(ids),
          );
          if (!assignment)
            throw Error(
              "Non ci sono tavoli disponibili per registrare questo servizio. Salva la richiesta Da assegnare per preparare un allestimento.",
            );
          b.tables = [...assignment.tableIds];
          delete b.splitSeating;
        }
      } else {
        const context = old
          ? {
              ...state,
              bookings: updateBooking(state, { ...b, status: "pending" }),
            }
          : state;
        // A turn that needs a physical reconfiguration still goes through the planner.
        const candidate = saveBooking(context, b, now);
        const assigned = candidate.bookings.find((x) => x.id === id)!;
        if (assigned.status === "pending") return candidate;
        b.tables = [...assigned.tables];
        if (assigned.splitSeating) b.splitSeating = true;
        else delete b.splitSeating;
      }
    }
    const blocking = blockingAtSeating(b.tables);
    if (blocking)
      throw Error(
        `Il tavolo è ancora impegnato da ${blocking.name}. Concludi il servizio o riassegna la prenotazione.`,
      );
    if (seating) {
      if (!matchesSeatingLayout(b.tables, b.splitSeating))
        throw Error(
          "La composizione assegnata non è disponibile all’ora effettiva di accomodamento. Riassegna la prenotazione nella fascia di servizio o prepara un nuovo allestimento.",
        );
      const error = validLayout(
        seating.tables,
        seating.assemblies,
        seating.settings.clearance,
        roomOf(seating),
      ) || validateOperationalCirculation(seating);
      if (error) throw Error(error);
    }
  }
  const resetMovement =
    status === "seated"
      ? new Set(effectiveTableIds(b.tables, state.assemblies))
      : new Set<string>();
  const next = {
    ...state,
    bookings: updateBooking(state, b),
    tables: state.tables.map((t) =>
      resetMovement.has(t.id) ? { ...t, manualMoveAllowed: false } : t,
    ),
    revision: state.revision + 1,
  };
  assertBookingValid(next, b);
  return next;
}
/** The user-facing form protects confirmed details; the lower-level planner API remains separate. */
export function saveBookingInput(
  state: AppState,
  input: Booking,
  now?: number,
): AppState {
  const old = state.bookings.find((b) => b.id === input.id);
  if (
    old && ["seated", "completed", "cancelled"].includes(old.status) &&
    Boolean(old.keepTogether) !== Boolean(input.keepTogether)
  )
    throw Error("La preferenza Gruppo unito è modificabile prima dell’accomodamento.");
  if (
    input.keepTogether && input.splitSeating &&
    input.status !== "pending" && input.status !== "cancelled"
  )
    throw Error("Usa «Trova disposizioni» e conferma una tavolata unica per il gruppo.");
  if (
    old &&
    bookingDetailsLocked(old) &&
    protectedFields.some(
      (key) => JSON.stringify(old[key]) !== JSON.stringify(input[key]),
    )
  )
    throw Error(
      "Dettagli bloccati: salva prima lo stato Da assegnare, poi riapri la prenotazione per modificarli.",
    );
  if (!old || old.status !== input.status) {
    if (!old && input.status === "pending") return saveBooking(state, input, now);
    const candidate = applyBookingStatus(
      state,
      input,
      now ?? stamp(input.date, input.time),
      old,
    );
    if (
      old?.status === "pending" &&
      input.status === "confirmed" &&
      candidate.bookings.find((b) => b.id === input.id)?.status !== "confirmed"
    )
      throw Error(
        "Conferma non disponibile per questi dettagli. Salva come Da assegnare per calcolare una proposta.",
      );
    return candidate;
  }
  if (bookingDetailsLocked(old)) {
    const eventField =
      input.status === "completed"
        ? "endedAt"
        : input.status === "seated"
          ? "seatedAt"
          : undefined;
    if (
      eventField &&
      now !== undefined &&
      (!Number.isFinite(now) ||
        now <
          (eventField === "endedAt"
            ? (old.seatedAt ?? stamp(old.date, old.time))
            : stamp(old.date, old.time)))
    )
      throw Error(
        "Istante effettivo non valido: rispetta l’ordine del servizio.",
      );
    const corrected: Booking = {
      ...old,
      name: input.name,
      notes: input.notes,
      zone: input.zone,
      keepTogether: input.keepTogether,
      ...(eventField && now !== undefined ? { [eventField]: now } : {}),
    };
    if (
      eventField === "endedAt" &&
      old.endedAt !== undefined &&
      corrected.endedAt !== old.endedAt
    ) {
      const previousReleaseAt = old.previousReleaseAt ?? interval(old)[1];
      if (previousReleaseAt < interval(corrected)[1])
        corrected.previousReleaseAt = previousReleaseAt;
      else delete corrected.previousReleaseAt;
    }
    const next = {
      ...state,
      bookings: updateBooking(state, corrected),
      revision: state.revision + 1,
    };
    assertBookingValid(next, corrected, corrected.endedAt !== old.endedAt);
    return next;
  }
  return saveBooking(state, { ...input, assignmentPaused: false }, now);
}
export function positionLocked(
  s: AppState,
  id: string,
  date: string,
  time: number,
): boolean {
  const ids = effectiveTableIds([id], s.assemblies),
    tables = s.tables.filter((t) => ids.includes(t.id));
  return (
    tables.some((t) => t.locked) ||
    (ids.some((id) => tableState(id, s, date, time) === "occupied") &&
      !tables.every((t) => t.manualMoveAllowed))
  );
}
export function setPositionLock(
  s: AppState,
  id: string,
  locked: boolean,
): AppState {
  if (!s.tables.some((t) => t.id === id)) throw Error("Tavolo non trovato.");
  const ids = new Set(effectiveTableIds([id], s.assemblies));
  return {
    ...s,
    tables: s.tables.map((t) =>
      ids.has(t.id) ? { ...t, locked, manualMoveAllowed: !locked } : t,
    ),
    revision: s.revision + 1,
  };
}
export function notesForTable(
  s: AppState,
  id: string,
  date: string,
  time: number,
): Booking[] {
  const now = stamp(date, time);
  return s.bookings.filter(
    (b) =>
      b.notes.trim() &&
      b.status !== "cancelled" &&
      b.status !== "pending" &&
      bookingTableIds(s, b).includes(id) &&
      ((bookingServiceDate(b) === date && interval(b)[1] > now) ||
        activeAt(b, date, time)),
  );
}
export const stripeColors = (s: AppState) => ({
  any: "",
  window: "#5c8fd4",
  inner: "#9b72bd",
  ...s.settings.zoneStripes,
});

/** Restore the exact booking and layouts only while the deletion is still the latest state. */
export function undoBookingDeletion(
  before: AppState,
  afterDeletion: AppState,
  current: AppState,
): AppState {
  if (current !== afterDeletion)
    throw Error(
      "La sala è cambiata dopo l’eliminazione. Le modifiche successive sono state conservate.",
    );
  return {
    ...before,
    history: current.history,
    revision: current.revision + 1,
  };
}
