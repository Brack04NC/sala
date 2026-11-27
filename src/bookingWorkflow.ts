import type { AppState, Booking, Status } from "./types";
import { bookingMinute, bookingServiceDate, stamp } from "./engine";
import { changeBookingStatus, saveBookingInput } from "./bookingActions";
import { restoreReleasedLayouts, selectServiceDate } from "./layouts";

export function bookingContext(
  state: AppState,
  b: Pick<Booking, "date" | "time">,
) {
  stamp(b.date, b.time);
  return selectServiceDate(state, bookingServiceDate(b), bookingMinute(b));
}

function returnToView(
  state: AppState,
  previous: Booking | undefined,
  status: Status,
  date: string,
  time: number,
) {
  const released =
    previous &&
    previous.status !== status &&
    (status === "pending" || status === "cancelled") &&
    (previous.tables.length || previous.resizeFrom?.length);
  return {
    state: released
      ? restoreReleasedLayouts(state, previous, date, time)
      : selectServiceDate(state, date, time),
    date,
    time,
  };
}

export function saveBookingAndFocus(
  state: AppState,
  b: Booking,
  viewDate: string,
  viewTime: number,
  eventAt?: number,
) {
  const previous = state.bookings.find((x) => x.id === b.id),
    date = bookingServiceDate(b);
  const statusChanged = previous?.status !== b.status;
  const scheduledTimeChanged = previous?.date !== b.date || previous.time !== b.time;
  const fromDraft = previous?.status === "pending";
  const assignmentChanged =
    fromDraft &&
    b.status !== "cancelled" &&
    (statusChanged ||
      previous.guests !== b.guests ||
      previous.duration !== b.duration ||
      previous.reset !== b.reset ||
      previous.tables.join(",") !== b.tables.join(","));
  const focus = scheduledTimeChanged || assignmentChanged;
  const time = focus || date !== viewDate ? bookingMinute(b) : viewTime;
  const context =
    focus || fromDraft || statusChanged
      ? bookingContext(state, b)
      : selectServiceDate(state, date, time);
  const recorded =
    previous?.status === b.status
      ? b.status === "completed"
        ? previous.endedAt
        : b.status === "seated"
          ? previous.seatedAt
          : undefined
      : undefined;
  const next = saveBookingInput(
    context,
    b,
    eventAt ?? recorded ?? stamp(date, time),
  );
  return returnToView(next, previous, b.status, date, time);
}

export function changeBookingStatusAndFocus(
  state: AppState,
  id: string,
  status: Status,
  viewDate: string,
  viewTime: number,
  eventAt?: number,
) {
  const previous = state.bookings.find((b) => b.id === id);
  if (!previous) throw Error("Prenotazione non trovata.");
  if (previous.status === status) return { state, date: viewDate, time: viewTime };
  const date = bookingServiceDate(previous);
  const time =
    date !== viewDate || (previous.status === "pending" && status !== "cancelled")
      ? bookingMinute(previous)
      : viewTime;
  const next = changeBookingStatus(
    bookingContext(state, previous),
    id,
    status,
    eventAt ?? stamp(date, time),
  );
  return returnToView(next, previous, status, date, time);
}
