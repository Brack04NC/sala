import { useState } from "react";
import type { Booking, Status } from "./types";
import { STATUS } from "./types";
import { bookingServiceDate, serviceDateTime, stamp } from "./engine";
import { formatInstant } from "./time";
import { Modal } from "./Modal";
export function ServiceMoment({
  booking,
  status,
  viewDate,
  viewTime,
  onClose,
  onApply,
}: {
  booking: Booking;
  status: Status;
  viewDate: string;
  viewTime: number;
  onClose: () => void;
  onApply: (at: number) => void;
}) {
  const context =
    viewDate === bookingServiceDate(booking)
      ? serviceDateTime(viewDate, viewTime)
      : { date: booking.date, time: booking.time };
  const [date, setDate] = useState(context.date),
    [time, setTime] = useState(context.time),
    [error, setError] = useState("");
  const apply = () => {
    try {
      const at = stamp(date, time);
      if (
        at <
        (status === "completed"
          ? (booking.seatedAt ?? stamp(booking.date, booking.time))
          : stamp(booking.date, booking.time))
      )
        throw Error(
          "L’istante non può precedere l’accomodamento o l’inizio della prenotazione.",
        );
      onApply(at);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal onClose={onClose} label="Istante del servizio">
      <section className="modal compact-modal">
        <h2>
          {STATUS[status]} · {booking.name}
        </h2>
        <p>
          Conferma l’istante effettivo da registrare. La vista del calendario è
          un’anteprima e non modifica da sola lo storico.
        </p>
        <p>
          Demo: ora proposta dal servizio selezionato ·{" "}
          {formatInstant(stamp(context.date, context.time))}. Fuso del
          ristorante.
        </p>
        <div className="form-row two">
          <label className="form-field">
            Data effettiva
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label className="form-field">
            Ora effettiva
            <input
              type="time"
              required
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
        </div>
        {booking.seatedAt !== undefined && (
          <p>Accomodamento registrato: {formatInstant(booking.seatedAt)}</p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-footer">
          <button className="button secondary" onClick={onClose}>
            Annulla
          </button>
          <button className="button primary" onClick={apply}>
            Conferma {STATUS[status].toLowerCase()}
          </button>
        </div>
      </section>
    </Modal>
  );
}
