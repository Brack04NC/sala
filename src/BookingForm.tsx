import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  LockKeyhole,
  Minus,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { AppState, Booking, Status, Zone } from "./types";
import { STATUS, ZONES } from "./types";
import { bookingDetailsLocked } from "./bookingActions";
import { bookingContext } from "./bookingWorkflow";
import { bookingAssemblies, bookingServiceDate, options, resourceFree, stamp } from "./engine";
import { civilParts } from "./time";
import { Modal, confirmDiscard, useUnsavedChanges } from "./Modal";
export function BookingForm({
  booking,
  isNew,
  state,
  viewTime,
  onClose,
  onSave,
  onDelete,
  onCompose,
  onCancelCompose,
  onInputChange,
  composing,
  composeError,
  composeTriggerRef,
}: {
  booking: Booking;
  isNew: boolean;
  state: AppState;
  viewTime: number;
  onClose: () => void;
  onSave: (b: Booking, eventAt?: number) => void;
  onDelete: () => void;
  onCompose: (booking: Booking, automatic: boolean) => void;
  onCancelCompose: () => void;
  onInputChange?: () => void;
  composing: boolean;
  composeError?: string;
  composeTriggerRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const [b, setB] = useState({ ...booking }),
    [error, setError] = useState("");
  const formError = error || composeError;
  const bookingDirty = JSON.stringify(b) !== JSON.stringify(booking);
  const locked = !isNew && bookingDetailsLocked(booking);
  const { date, time } = b;
  const context = useMemo(() => {
    if (!date || !time) return { error: "" };
    try {
      return {
        state: locked ? state : bookingContext(state, { date, time }),
        start: stamp(date, time),
        error: "",
      };
    } catch (error) {
      return { error: (error as Error).message };
    }
  }, [date, time, locked, state]);
  const recordedMoment =
    b.status === "completed"
      ? booking.endedAt
      : b.status === "seated"
        ? booking.seatedAt
        : undefined;
  const start = context.start ?? viewTime;
  const earliest =
    b.status === "completed" ? Math.max(start, booking.seatedAt ?? start) : start;
  const viewMoment = civilParts(viewTime);
  const sameService =
    bookingServiceDate(civilParts(start)) === bookingServiceDate(viewMoment);
  const suggestedMoment = civilParts(
    recordedMoment ?? (sameService ? Math.max(earliest, viewTime) : earliest),
  );
  const [momentInput, setMomentInput] = useState<{
    date: string;
    time: string;
  } | null>(null);
  const moment = momentInput ?? suggestedMoment;
  const recordsMoment = b.status === "seated" || b.status === "completed";
  const momentChanged =
    moment.date !== suggestedMoment.date || moment.time !== suggestedMoment.time;
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);
  const field = <K extends keyof Booking>(key: K, value: Booking[K]) => {
    onInputChange?.();
    setB((x) => ({ ...x, [key]: value }));
  };
  const dirty = bookingDirty || (recordsMoment && momentChanged);
  useUnsavedChanges("prenotazione", dirty);
  const close = () => {
    if (confirmDiscard(dirty)) onClose();
  };
  const resources = context.state;
  const selection = resources
    ? options(resources.tables, resources.assemblies)
    : [];
  const selectedTables = b.tables.join(",");
  const splitChoice = b.splitSeating ? selectedTables : "";
  const splitGroups = splitChoice ? bookingAssemblies(resources ?? state, b).filter(
    (group) => group.tableIds.every((id) => b.tables.includes(id)),
  ) : [];
  const tableChoice = splitChoice || (selection.some(
    (o) => o.tableIds.join(",") === selectedTables,
  )
    ? selectedTables
    : "");
  const canCompose =
    ["pending", "confirmed", "arrived"].includes(booking.status) &&
    ["pending", "confirmed", "arrived"].includes(b.status);
  const needsUnitedLayout = b.keepTogether && b.splitSeating && canCompose;
  const measuresReady =
    !!state.settings.tableModule && !!state.settings.guestPassage && !!state.settings.serviceAisle;
  const submit = (action: "save" | "manual" | "automatic") => {
    setError("");
    if (!b.name.trim() || !b.date || !b.time) {
      setError("Inserisci nome, data e orario.");
      return;
    }
    if (!Number.isInteger(b.guests) || b.guests < 1 || b.guests > 100) {
      setError("Il numero di persone deve essere compreso tra 1 e 100.");
      return;
    }
    if (
      !Number.isFinite(b.duration) ||
      b.duration < 15 ||
      b.duration > 480 ||
      !Number.isFinite(b.reset) ||
      b.reset < 0 ||
      b.reset > 120
    ) {
      setError("Durata: 15–480 minuti. Riassetto: 0–120 minuti.");
      return;
    }
    try {
      if (context.error) throw Error(context.error);
      const tables = !locked && !tableChoice ? [] : b.tables;
      const input = {
        ...b,
        name: b.name.trim(),
        tables,
        splitSeating: tables.length ? b.splitSeating : undefined,
      };
      if (action !== "save") {
        onCompose(input, action === "automatic");
        return;
      }
      const actualAt = recordsMoment && (isNew || b.status !== booking.status || momentChanged)
        ? stamp(moment.date, moment.time)
        : undefined;
      onSave(input, actualAt);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const compose = (trigger: HTMLButtonElement, mode: "manual" | "automatic") => {
    if (composeTriggerRef) composeTriggerRef.current = trigger;
    submit(mode);
  };
  return (
    <Modal onClose={close} label="Prenotazione">
      <section
        className="modal booking-modal"
        aria-labelledby="booking-form-title"
      >
        <div className="modal-heading">
          <span className="modal-icon">
            <CalendarDays size={23} />
          </span>
          <button
            className="icon-button"
            onClick={close}
            aria-label="Chiudi prenotazione"
          >
            <X size={21} />
          </button>
        </div>
        <div className="eyebrow">UN POSTO IN PIÙ A TAVOLA</div>
        <h2 id="booking-form-title">
          {isNew ? "Nuova prenotazione" : "Dettagli prenotazione"}
        </h2>
        <p>
          {isNew
            ? "Accogli i prossimi ospiti. Al tavolo pensiamo insieme."
            : "Tutti i dettagli per un’accoglienza curata."}
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit("save");
          }}
          aria-describedby={formError ? "booking-error" : undefined}
        >
          {locked && (
            <div className="info-box booking-lock-info">
              <LockKeyhole size={14} /> I dettagli del servizio sono bloccati.
              Puoi cambiare stato, nome, preferenza e note. Per modificare
              persone o orari, salva prima «Da assegnare» e riapri la prenotazione.
            </div>
          )}
          <label className="form-field">
            Nome e cognome
            <input
              ref={nameRef}
              required
              maxLength={80}
              placeholder="Es. Francesca Martini"
              value={b.name}
              onChange={(e) => field("name", e.target.value)}
            />
          </label>
          <div className="form-row">
            <label className="form-field">
              Persone
              <div className="number-input">
                <button
                  type="button"
                  disabled={locked}
                  aria-label="Una persona in meno"
                  onClick={() => field("guests", Math.max(1, b.guests - 1))}
                >
                  <Minus size={15} />
                </button>
                <input
                  disabled={locked}
                  aria-label="Numero di persone"
                  type="number"
                  min="1"
                  max="100"
                  required
                  value={b.guests}
                  onChange={(e) => field("guests", Number(e.target.value))}
                />
                <button
                  type="button"
                  disabled={locked}
                  aria-label="Una persona in più"
                  onClick={() => field("guests", Math.min(100, b.guests + 1))}
                >
                  <Plus size={15} />
                </button>
              </div>
            </label>
            <label className="form-field">
              Data
              <input
                disabled={locked}
                type="date"
                required
                value={b.date}
                onInput={(e) => field("date", e.currentTarget.value)}
                onChange={(e) => field("date", e.target.value)}
              />
            </label>
            <label className="form-field">
              Orario
              <input
                disabled={locked}
                type="time"
                required
                aria-describedby={
                  context.error ? "booking-schedule-error" : undefined
                }
                aria-invalid={!!context.error}
                value={b.time}
                onInput={(e) => field("time", e.currentTarget.value)}
                onChange={(e) => field("time", e.target.value)}
              />
            </label>
          </div>
          {context.error && (
            <p className="form-error" id="booking-schedule-error" role="status">
              {context.error}
            </p>
          )}
          <div className="form-row two">
            <label className="form-field">
              Durata prevista (min)
              <input
                disabled={locked}
                type="number"
                min="15"
                max="480"
                step="15"
                required
                value={b.duration}
                onChange={(e) => field("duration", Number(e.target.value))}
              />
            </label>
            <label className="form-field">
              Riassetto (min)
              <input
                disabled={locked}
                type="number"
                min="0"
                max="120"
                step="5"
                required
                value={b.reset}
                onChange={(e) => field("reset", Number(e.target.value))}
              />
            </label>
          </div>
          <div className="form-row two">
            <label className="form-field">
              Preferenza di zona
              <select
                value={b.zone}
                onChange={(e) => field("zone", e.target.value as Zone)}
              >
                {Object.entries(ZONES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field">
              Stato
              <select
                aria-label="Stato"
                value={b.status}
                onChange={(e) => {
                  setMomentInput(null);
                  field("status", e.target.value as Status);
                }}
              >
                {Object.entries(STATUS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {recordsMoment && (
            <fieldset className="service-moment-fields">
              <legend>Istante effettivo da registrare</legend>
              <p>
                Demo: il valore proposto usa la vista solo se appartiene allo
                stesso servizio. Verifica e conferma l’ora effettiva.
              </p>
              <div className="form-row two">
                <label className="form-field">
                  Data effettiva
                  <input
                    type="date"
                    required
                    value={moment.date}
                    onChange={(e) =>
                      setMomentInput({ date: e.target.value, time: moment.time })
                    }
                  />
                </label>
                <label className="form-field">
                  Ora effettiva
                  <input
                    type="time"
                    required
                    value={moment.time}
                    onChange={(e) =>
                      setMomentInput({ date: moment.date, time: e.target.value })
                    }
                  />
                </label>
              </div>
            </fieldset>
          )}
          <label className="form-field">
            Assegnazione tavolo
            <select
              aria-label="Assegnazione tavolo"
              disabled={locked || !resources}
              value={tableChoice}
              onChange={(e) => {
                const next = e.target.value;
                if (splitChoice && next === splitChoice) return;
                onInputChange?.();
                setB((current) => ({ ...current, tables: next ? next.split(",") : [], splitSeating: undefined }));
              }}
            >
              <option value="">Automatica · migliore disponibilità</option>
              {splitChoice && <option value={splitChoice}>
                Tavolate separate{splitGroups.length ? ` · ${splitGroups.map(({ capacity }) => capacity).join(" + ")} posti` : ""}
              </option>}
              {selection.map((o) => (
                <option value={o.tableIds.join(",")} key={o.id}>
                  {o.label} · {o.capacity} posti
                  {o.capacity < b.guests
                    ? " · capienza insufficiente"
                    : resources && !resourceFree(
                          o.tableIds,
                          b,
                          resources.bookings,
                          resources.assemblies,
                          resources,
                        )
                      ? " · non disponibile"
                      : ""}
                </option>
              ))}
            </select>
            <small>
              {splitChoice ? (splitGroups.length
                ? splitGroups.map(({ tableIds }) => tableIds.join(" + ")).join(" / ")
                : b.tables.join(" + ")) : resources
                ? "Se il tavolo scelto non è disponibile, cerchiamo un’alternativa."
                : "Inserisci una data e un orario validi per vedere i tavoli."}
            </small>
          </label>
          <label className="form-field">
            <span className="booking-group-choice">
              <input
                type="checkbox"
                aria-labelledby="booking-group-label"
                aria-describedby="booking-group-description"
                checked={!!b.keepTogether}
                disabled={!canCompose}
                onChange={(e) => field("keepTogether", e.target.checked || undefined)}
              />
              <span id="booking-group-label">Gruppo unito</span>
            </span>
            <small id="booking-group-description">
              {needsUnitedLayout
                ? "Per salvare la preferenza, cerca e conferma una tavolata unica con «Trova disposizioni»."
                : "Cerca una sola tavolata con posto per tutti."}
            </small>
          </label>
          <label className="form-field">
            Note <span className="optional">facoltative</span>
            <textarea
              maxLength={500}
              rows={2}
              placeholder="Un’occasione speciale, una preferenza…"
              value={b.notes}
              onChange={(e) => field("notes", e.target.value)}
            />
          </label>
          {formError && (
            <div
              id="booking-error"
              className="form-error"
              role="alert"
              tabIndex={-1}
            >
              {formError}
            </div>
          )}
          {b.issue && <div className="info-box">{b.issue}</div>}
          {canCompose && (
            <div className="booking-compose">
              {measuresReady ? (
                <>
                  <button
                    className="button secondary small"
                    type="button"
                    disabled={composing}
                    onClick={(event) => compose(event.currentTarget, "manual")}
                  >
                    <Plus size={15} />
                    {booking.splitSeating ? "Cambia disposizione" : booking.tables.length ? "Cambia tavolata" : "Aggiungi tavolo"}
                  </button>
                  <button
                    className="button secondary small"
                    type="button"
                    onClick={(event) => composing ? onCancelCompose() : compose(event.currentTarget, "automatic")}
                  >
                    {composing ? <X size={15} /> : <Sparkles size={15} />}
                    {composing ? "Interrompi ricerca" : "Trova disposizioni"}
                  </button>
                  <small className="booking-search-status" role="status">
                    {composing ? "Verifica delle disposizioni in corso…" : ""}
                  </small>
                </>
              ) : (
                <small>Per comporre una tavolata, inserisci le misure del locale nelle Impostazioni.</small>
              )}
            </div>
          )}
          <div className="modal-footer">
            {!isNew && (
              <button
                className="icon-button danger delete-button"
                type="button"
                onClick={() => {
                  setError("");
                  try {
                    onDelete();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
                aria-label="Elimina prenotazione"
              >
                <Trash2 size={18} />
              </button>
            )}
            <button className="button secondary" type="button" onClick={close}>
              Annulla
            </button>
            <button className="button primary" type="submit">
              <Check size={16} />
              {isNew ? "Aggiungi prenotazione" : "Salva modifiche"}
            </button>
          </div>
        </form>
      </section>
    </Modal>
  );
}
