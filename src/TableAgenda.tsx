import { Fragment, useMemo, useState, type ReactNode } from "react";
import { bookingServiceDate } from "./engine";
import { BookingHistoryTimeline, BookingSnapshotDetails } from "./History";
import { tableBookingAgenda } from "./operations";
import { STATUS, type AppState, type Booking } from "./types";
import "./table-agenda.css";

const modes = [
  ["service", "Servizio"],
  ["next", "Prossime"],
  ["history", "Storico"],
] as const;
type Mode = (typeof modes)[number][0];

export function TableAgenda({
  state,
  tableId,
  date,
  time,
  renderBooking,
}: {
  state: AppState;
  tableId: string;
  date: string;
  time: number;
  renderBooking: (booking: Booking) => ReactNode;
}) {
  const [mode, setMode] = useState<Mode>("service");
  const agenda = useMemo(
    () => tableBookingAgenda(state, tableId, date, time),
    [state, tableId, date, time],
  );
  const previousService = agenda.service.some((booking) => bookingServiceDate(booking) < date);
  const bookings = mode === "next" ? agenda.next : agenda.service;

  return (
    <section className="table-agenda" aria-label={`Agenda del tavolo ${tableId}`}>
      <h3 className="inspector-subtitle">Agenda tavolo</h3>
      <div className="panel-tabs" role="group" aria-label="Vista dell’agenda">
        {modes.map(([id, label]) => (
          <button
            type="button"
            key={id}
            className={id === mode ? "active" : ""}
            aria-pressed={id === mode}
            aria-label={label}
            onClick={() => setMode(id)}
          >
            {label} <span aria-hidden="true">{agenda[id].length}</span>
          </button>
        ))}
      </div>
      {mode === "history" ? (
        agenda.history.length > 0 ? (
          agenda.history.map(({ row, lastAssignment, events }) => (
            <details className="table-agenda-record" key={row.booking.id}>
              <summary>
                <strong>{row.booking.name}</strong>
                <span>
                  {row.booking.date} · {row.booking.time} ·{" "}
                  {row.deleted ? "Eliminata" : STATUS[row.booking.status]}
                </span>
              </summary>
              {events.length ? (
                <BookingHistoryTimeline events={[...events].reverse()} />
              ) : (
                <BookingSnapshotDetails value={lastAssignment} />
              )}
            </details>
          ))
        ) : (
          <p className="muted">Nessun movimento registrato per questo tavolo.</p>
        )
      ) : (
        <>
          {mode === "service" && previousService && (
            <p className="info-box">
              È ancora aperto un servizio precedente. Concludilo quando gli ospiti
              lasciano il tavolo.
            </p>
          )}
          {bookings.length > 0 ? (
            bookings.map((booking, index) => (
              <Fragment key={booking.id}>
                {mode === "next" && bookings[index - 1]?.date !== booking.date && (
                  <h4 className="table-agenda-date">
                    <time dateTime={booking.date}>
                      {new Intl.DateTimeFormat("it-IT", {
                        weekday: "long",
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                        timeZone: "UTC",
                      }).format(new Date(`${booking.date}T12:00:00Z`))}
                    </time>
                  </h4>
                )}
                {renderBooking(booking)}
              </Fragment>
            ))
          ) : (
            <p className="muted">
              {mode === "next"
                ? "Nessuna prenotazione per i prossimi servizi."
                : "Nessuna prenotazione su questo tavolo per il servizio selezionato."}
            </p>
          )}
        </>
      )}
    </section>
  );
}
