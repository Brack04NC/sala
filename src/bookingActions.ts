import type { AppState, Booking, Status } from "./types";
import {
  activeAt,
  assignmentCapacity,
  bookingServiceDate,
  bookingTableIds,
  effectiveTableIds,
  interval,
  reservationConflict,
  saveBooking,
  stamp,
  tableState,
  validateBookings,
} from "./engine";

export const bookingDetailsLocked = (b: Booking) => b.status !== "pending";
const protectedFields: Array<keyof Booking> = [
  "guests",
  "date",
  "time",
  "duration",
  "reset",
  "tables",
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
  const b: Booking = { ...old, status };
  if (status === "pending" || status === "cancelled") {
    b.tables = [];
    delete b.seatedAt;
    delete b.endedAt;
    if (status === "pending") {
      b.assignmentPaused = true;
      const group = state.assemblies.find((g) =>
        g.tableIds.some((t) => old.tables.includes(t)),
      );
      b.resizeFrom = group ? [...group.tableIds] : old.resizeFrom;
      b.issue =
        "Da assegnare. Puoi modificare i dettagli e ricalcolare la sala.";
    } else {
      delete b.resizeFrom;
      delete b.issue;
      delete b.assignmentPaused;
    }
  } else {
    if (!b.tables.length || assignmentCapacity(state, b.tables) < b.guests) {
      const candidate = saveBooking(
        state,
        { ...b, status: "pending", tables: [], assignmentPaused: false },
        now,
      );
      const assigned = candidate.bookings.find((x) => x.id === id)!;
      // Reconfiguration still requires the usual physical approval, even when
      // requested by selecting Confirmed instead of editing the booking form.
      if (assigned.status === "pending") return candidate;
      b.tables = [...assigned.tables];
    }
    if (status === "seated") {
      if (now < stamp(b.date, b.time))
        throw Error(
          "Sposta l’orario visualizzato all’arrivo della prenotazione prima di accomodare.",
        );
      const ids = effectiveTableIds(b.tables, state.assemblies);
      const blocking = state.bookings.find(
        (other) =>
          other.id !== id &&
          other.status !== "cancelled" &&
          other.status !== "pending" &&
          bookingTableIds(state, other).some((t) => ids.includes(t)) &&
          interval(other)[0] <= now &&
          interval(other)[1] > now,
      );
      if (blocking)
        throw Error(
          `Il tavolo è ancora impegnato da ${blocking.name}. Concludi il servizio o riassegna la prenotazione.`,
        );
      if (b.seatedAt === undefined) b.seatedAt = now;
      delete b.endedAt;
    } else if (status === "completed") {
      if (now < (b.seatedAt ?? stamp(b.date, b.time)))
        throw Error(
          "La conclusione non può precedere l’accomodamento o l’inizio prenotato. Scegli esplicitamente un istante corretto.",
        );
      b.endedAt = now;
    } else {
      delete b.seatedAt;
      delete b.endedAt;
      const ids = effectiveTableIds(b.tables, state.assemblies);
      if (
        state.bookings.some(
          (other) =>
            other.id !== b.id &&
            bookingTableIds(state, other).some((id) => ids.includes(id)) &&
            reservationConflict(b, other),
        )
      )
        throw Error(
          "Il nuovo stato crea un conflitto con un’altra prenotazione. Torna a Da assegnare per ricalcolare il tavolo.",
        );
    }
    delete b.issue;
    delete b.resizeFrom;
    delete b.assignmentPaused;
  }
  const resetMovement =
    status === "seated"
      ? new Set(effectiveTableIds(b.tables, state.assemblies))
      : new Set<string>();
  const next = {
    ...state,
    bookings: state.bookings.map((old) => (old.id === id ? b : old)),
    tables: state.tables.map((t) =>
      resetMovement.has(t.id) ? { ...t, manualMoveAllowed: false } : t,
    ),
    revision: state.revision + 1,
  };
  const error = validateBookings(next, -Infinity);
  if (error) throw Error(error);
  return next;
}
/** The user-facing form protects confirmed details; the lower-level planner API remains separate. */
export function saveBookingInput(
  state: AppState,
  input: Booking,
  now: number,
): AppState {
  const old = state.bookings.find((b) => b.id === input.id);
  if (!old) return saveBooking(state, input, now);
  if (
    bookingDetailsLocked(old) &&
    protectedFields.some(
      (key) => JSON.stringify(old[key]) !== JSON.stringify(input[key]),
    )
  )
    throw Error(
      "Dettagli bloccati: salva prima lo stato Da assegnare, poi riapri la prenotazione per modificarli.",
    );
  if (old.status === "pending" && input.status === "confirmed") {
    const confirmation = { ...input };
    delete confirmation.assignmentPaused;
    delete confirmation.issue;
    delete confirmation.resizeFrom;
    delete confirmation.seatedAt;
    delete confirmation.endedAt;
    const candidate = saveBooking(
      {
        ...state,
        bookings: state.bookings.map((b) =>
          b.id === input.id ? { ...input, status: "pending" } : b,
        ),
      },
      confirmation,
      now,
    );
    if (
      candidate.bookings.find((b) => b.id === input.id)?.status !== "confirmed"
    )
      throw Error(
        "Conferma non disponibile per questi dettagli. Salva come Da assegnare per calcolare una proposta.",
      );
    const error = validateBookings(candidate, -Infinity);
    if (error) throw Error(error);
    return candidate;
  }
  if (old.status !== input.status) {
    const next = changeBookingStatus(state, old.id, input.status, now);
    return {
      ...next,
      bookings: next.bookings.map((b) =>
        b.id === input.id
          ? { ...b, name: input.name, notes: input.notes, zone: input.zone }
          : b,
      ),
    };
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
      now <
        (eventField === "endedAt"
          ? (old.seatedAt ?? stamp(old.date, old.time))
          : stamp(old.date, old.time))
    )
      throw Error(
        "Istante effettivo non valido: rispetta l’ordine del servizio.",
      );
    const next = {
      ...state,
      bookings: state.bookings.map((b) =>
        b.id === input.id
          ? {
              ...b,
              name: input.name,
              notes: input.notes,
              zone: input.zone,
              ...(eventField ? { [eventField]: now } : {}),
            }
          : b,
      ),
      revision: state.revision + 1,
    };
    const error = validateBookings(next, -Infinity);
    if (error) throw Error(error);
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
