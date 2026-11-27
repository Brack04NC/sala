import type { AppState, Booking } from "./types";
import { bookingMinute, bookingServiceDate, stamp } from "./engine";
import { saveBookingInput } from "./bookingActions";
import { restoreReleasedLayouts, selectServiceDate } from "./layouts";
/** Select the requested turn before availability checks and proposal generation. */
export function saveBookingAndFocus(
  state: AppState,
  b: Booking,
  viewDate: string,
  viewTime: number,
  eventAt?: number,
) {
  const previous = state.bookings.find((x) => x.id === b.id),
    date = bookingServiceDate(b);
  const focus =
    !previous || previous.date !== b.date || previous.time !== b.time;
  const time = focus || date !== viewDate ? bookingMinute(b) : viewTime;
  const context = selectServiceDate(state, date, time);
  let next = saveBookingInput(context, b, eventAt ?? stamp(date, time));
  if (
    previous &&
    ["pending", "cancelled"].includes(b.status) &&
    previous.status !== b.status
  )
    next = restoreReleasedLayouts(next, previous, date, time);
  return { state: next, date, time };
}
