import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Search,
  Users,
} from "lucide-react";
import type { AppState, Booking, ResourceSnapshot } from "./types";
import { STATUS } from "./types";
import { bookingTableIds, effectiveTableIds, localDate, serviceDateTime, stamp } from "./engine";
import {
  addDays,
  arrangeLanes,
  calendarEvents,
  eventPosition,
  monthDates,
  navigateDate,
  timeLabel,
  weekDates,
} from "./calendar";
import type { CalendarEvent, CalendarMode } from "./calendar";
import {
  bookingArchive,
  bookingSnapshot,
  resourceSnapshot,
  matchesArchive,
} from "./operations";
import { downloadCsv } from "./reporting";
import { restaurantConfig } from "./restaurant.config";

const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("it-IT", options).format(
    new Date(`${date}T12:00:00`),
  );
export function ReservationCalendar({
  state,
  date,
  onDate,
  onEdit,
  onNew,
}: {
  state: AppState;
  date: string;
  onDate: (date: string) => void;
  onEdit: (b: Booking) => void;
  onNew: (date: string, time: string, table?: string) => void;
}) {
  const [mode, setMode] = useState<CalendarMode>("day"),
    [range, setRange] = useState<"service" | "full">("service");
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [zone, setZone] = useState("all"),
    [waiter, setWaiter] = useState("all");
  const [focusedSlot, setFocusedSlot] = useState("");
  const scroller = useRef<HTMLDivElement>(null),
    weekScroller = useRef<HTMLDivElement>(null);
  const slotInstructions = useId();
  const start = range === "service" ? restaurantConfig.service.start : 0,
    end = range === "service" ? restaurantConfig.service.end : 1440;
  const archive = useMemo(
    () => new Map(bookingArchive(state).map((row) => [row.booking.id, row])),
    [state],
  );
  const idsFor = (b: Booking) =>
    archive.get(b.id)?.resources.map((r) => r.id) ??
    effectiveTableIds(b.tables, state.assemblies);
  const filtered = useMemo(
    () =>
      state.bookings.filter((b) => {
        const snapshot = archive.get(b.id) ?? bookingSnapshot(state, b);
        return matchesArchive(snapshot, {
          from: "",
          to: "",
          zone,
          waiter,
          query,
          status,
          table: "",
        });
      }),
    [state, archive, query, status, zone, waiter],
  );
  const weekLayouts = weekDates(date).map((d) =>
    arrangeLanes(calendarEvents(filtered, d, start, end)),
  );
  const weekColumns = `65px ${weekLayouts.map((l) => `${Math.max(180, l.lanes * 140)}px`).join(" ")}`;
  const weekWidth =
    65 + weekLayouts.reduce((sum, l) => sum + Math.max(180, l.lanes * 140), 0);
  useEffect(() => {
    if (mode !== "week" || !weekScroller.current) return;
    const index = weekDates(date).indexOf(date);
    weekScroller.current.scrollLeft = weekLayouts
      .slice(0, Math.max(0, index))
      .reduce((sum, l) => sum + Math.max(180, l.lanes * 140), 0);
  }, [mode, date, range, weekColumns]);
  const dayEvents = calendarEvents(filtered, date, start, end),
    days = mode === "week" ? weekDates(date) : monthDates(date);
  const matchesResource = (r: ResourceSnapshot) =>
    (zone === "all" || (r.zoneId ?? "none") === zone) &&
    (waiter === "all" || (r.waiterId ?? "none") === waiter);
  const dayResources = new Map<string, ResourceSnapshot>();
  for (const { booking } of dayEvents)
    for (const r of archive.get(booking.id)?.resources ?? [])
      if (matchesResource(r) && !dayResources.has(r.id))
        dayResources.set(r.id, r);
  const liveIds = new Set(state.tables.map((t) => t.id));
  const tables = state.tables
    .map((t) => resourceSnapshot(state, t.id))
    .filter((r) => matchesResource(r) || dayResources.has(r.id));
  const retired = [...dayResources.values()].filter((r) => !liveIds.has(r.id));
  const dayRows = [...tables, ...retired, null];
  const bookingRow = new Map(
    dayEvents.map(({ booking }) => {
      const ids = idsFor(booking);
      return [booking.id, dayRows.find((r) => r && ids.includes(r.id))?.id ?? "unassigned"];
    }),
  );
  const occupied = new Map<string, CalendarEvent[]>();
  const slotTimes = mode === "day"
    ? Array.from({ length: (end - start) / 30 }, (_, index) => {
        const minute = start + index * 30;
        try {
          return { minute, instant: stamp(date, minute) };
        } catch {
          // A repeated or skipped wall-clock time cannot start a booking.
          return { minute, instant: undefined };
        }
      })
    : [];
  if (mode === "day") {
    // Filtering the display must not make an occupied table bookable.
    for (const event of calendarEvents(state.bookings, date, start, end)) {
      if (event.booking.status === "cancelled") continue;
      for (const id of bookingTableIds(state, event.booking)) {
        const events = occupied.get(id) ?? [];
        events.push(event);
        occupied.set(id, events);
      }
    }
  }
  const daySlots = dayRows.map((r) => {
    if (r && !liveIds.has(r.id)) return [];
    const assigned = r ? occupied.get(r.id) ?? [] : [];
    return slotTimes.map(({ minute, instant }) => ({
      id: `${date}:${r?.id ?? "unassigned"}:${minute}`,
      minute,
      enabled: instant !== undefined &&
        !assigned.some((event) => instant < event.end && event.start < instant + 30 * 60_000),
    }));
  });
  const enabledSlots = daySlots.flat().filter((slot) => slot.enabled);
  const activeSlot = enabledSlots.find((slot) => slot.id === focusedSlot) ?? enabledSlots[0];
  const moveSlotFocus = (event: KeyboardEvent<HTMLButtonElement>, row: number, column: number) => {
    const key = event.key;
    if (key === "Home" || key === "End") {
      event.preventDefault();
      const positions = daySlots[row].flatMap((slot, index) => slot.enabled ? [index] : []);
      const next = key === "Home" ? positions[0] : positions.at(-1);
      scroller.current?.querySelector<HTMLButtonElement>(
        `[data-slot-row="${row}"][data-slot-column="${next}"]`,
      )?.focus();
      return;
    }
    const rowStep = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
    const colStep = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    if (!rowStep && !colStep) return;
    event.preventDefault();
    for (
      let nextRow = row + rowStep, nextColumn = column + colStep;
      nextRow >= 0 && nextRow < dayRows.length &&
        nextColumn >= 0 && nextColumn < slotTimes.length;
      nextRow += rowStep, nextColumn += colStep
    ) {
      if (!daySlots[nextRow][nextColumn]?.enabled) continue;
      scroller.current?.querySelector<HTMLButtonElement>(
        `[data-slot-row="${nextRow}"][data-slot-column="${nextColumn}"]`,
      )?.focus();
      return;
    }
  };
  const hours = Array.from(
    { length: Math.ceil((end - start) / 60) + 1 },
    (_, i) => start + i * 60,
  );
  const periodStart =
    mode === "day"
      ? stamp(date, start)
      : stamp(mode === "week" ? days[0] : date.slice(0, 7) + "-01", 0);
  const monthEnd = addDays(
    date.slice(0, 7) + "-01",
    new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0).getDate(),
  );
  const periodEnd =
    mode === "day"
      ? stamp(date, end)
      : stamp(mode === "week" ? addDays(days[6], 1) : monthEnd, 0);
  const inPeriod = filtered.filter((b) =>
    mode === "week"
      ? days.some(
          (d) =>
            stamp(b.date, b.time) >= stamp(d, start) &&
            stamp(b.date, b.time) < stamp(d, end),
        )
      : stamp(b.date, b.time) >= periodStart &&
        stamp(b.date, b.time) < periodEnd,
  );
  useEffect(() => {
    if (mode === "day" && range === "full" && scroller.current)
      scroller.current.scrollLeft = 17 * 88;
  }, [mode, range, date]);
  function card(e: CalendarEvent, row: string) {
    const p = eventPosition(e, date, start, end);
    const b = e.booking;
    const duplicate = row !== bookingRow.get(b.id);
    return (
      <button
        key={b.id}
        className={`calendar-event ${b.status}`}
        style={{ left: `${p.left}%`, width: `${p.width}%`, top: 10 + e.lane * 58 }}
        tabIndex={duplicate ? -1 : undefined}
        aria-hidden={duplicate || undefined}
        onMouseDown={duplicate ? (event) => event.preventDefault() : undefined}
        onClick={() => onEdit(b)}
        title={`${b.name} · ${b.guests} persone · ${b.date} ${b.time} · ${STATUS[b.status]} · ${idsFor(b).join(" + ") || "Da assegnare"}${b.status === "seated" ? " · occupazione aperta fino a Concludi" : ""}`}
      >
        <strong>
          {e.continuesBefore ? "← " : ""}
          {b.time} · {b.name}
          {e.continuesAfter ? " →" : ""}
        </strong>
        <span>
          <Users size={10} />
          {b.guests} · {idsFor(b).join(" + ") || "Da assegnare"} ·{" "}
          {STATUS[b.status]}
        </span>
        {p.reset > 0 && b.status !== "cancelled" && (
          <i
            className="calendar-reset"
            style={{ width: `${p.reset}%` }}
            title={`${b.reset} minuti di riassetto`}
          />
        )}
      </button>
    );
  }
  return (
    <section className="panel calendar-panel">
      <div className="calendar-toolbar">
        <div className="calendar-title">
          <span className="section-kicker">IL TEMPO DELL’ACCOGLIENZA</span>
          <h2>
            {mode === "day"
              ? dateLabel(date, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })
              : mode === "month"
                ? dateLabel(date, { month: "long", year: "numeric" })
                : `${dateLabel(days[0], { day: "numeric", month: "short" })} – ${dateLabel(days[6], { day: "numeric", month: "short", year: "numeric" })}`}
          </h2>
        </div>
        <div className="calendar-navigation">
          <button
            className="button secondary small"
            onClick={() => onDate(localDate())}
          >
            Oggi
          </button>
          <button
            className="icon-button"
            aria-label="Periodo precedente"
            onClick={() => onDate(navigateDate(date, mode, -1))}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            className="icon-button"
            aria-label="Periodo successivo"
            onClick={() => onDate(navigateDate(date, mode, 1))}
          >
            <ChevronRight size={18} />
          </button>
          <label className="calendar-date-input">
            <span className="sr-only">Data calendario</span>
            <input
              type="date"
              aria-label="Data calendario"
              value={date}
              onChange={(e) => e.target.value && onDate(e.target.value)}
            />
          </label>
        </div>
        <div className="segmented" role="group" aria-label="Vista calendario">
          {(
            [
              ["day", "Giorno"],
              ["week", "Settimana"],
              ["month", "Mese"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              aria-pressed={mode === id}
              className={mode === id ? "active" : ""}
              onClick={() => setMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="calendar-filters">
        <div className="search-box">
          <Search size={15} />
          <input
            aria-label="Cerca nel calendario"
            placeholder="Ospite, tavolo o nota…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          aria-label="Stato nel calendario"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="all">Tutti gli stati</option>
          {Object.entries(STATUS).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        {state.team?.useZones && (
          <select
            aria-label="Zona nel calendario"
            value={zone}
            onChange={(e) => setZone(e.target.value)}
          >
            <option value="all">Tutte le zone</option>
            <option value="none">Senza zona</option>
            {state.team.zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        )}
        {state.team?.useWaiters && (
          <select
            aria-label="Cameriere nel calendario"
            value={waiter}
            onChange={(e) => setWaiter(e.target.value)}
          >
            <option value="all">Tutti i camerieri</option>
            <option value="none">Non assegnato</option>
            {state.team.waiters
              .filter((w) => w.active)
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
          </select>
        )}
        {mode !== "month" && (
          <select
            aria-label="Fascia del calendario"
            value={range}
            onChange={(e) => setRange(e.target.value as typeof range)}
          >
            <option value="service">
              Servizio · {timeLabel(start)}–{timeLabel(end)}
            </option>
            <option value="full">Intera giornata · 00:00–24:00</option>
          </select>
        )}
        <button
          className="button secondary small"
          onClick={() =>
            downloadCsv(
              `prenotazioni-${mode}-${date}.csv`,
              [
                "Nome",
                "Persone",
                "Data",
                "Ora",
                "Durata",
                "Riassetto",
                "Stato",
                "Tavoli",
              ],
              inPeriod.map((b) => [
                b.name,
                b.guests,
                b.date,
                b.time,
                b.duration,
                b.reset,
                STATUS[b.status],
                idsFor(b).join(" + "),
              ]),
            )
          }
        >
          <Download size={14} /> CSV
        </button>
      </div>
      {stamp(date, 1440) - stamp(date, 0) !== 86400000 && (
        <p className="info-box">
          Questo giorno contiene un cambio dell’ora. La griglia mostra le ore
          civili del ristorante; durata e riassetto sono calcolati come tempo
          effettivo. Le ore di inizio inesistenti o ripetute richiedono un
          orario non ambiguo.
        </p>
      )}
      <div className="calendar-summary">
        <span>
          <strong>{inPeriod.length}</strong> prenotazioni nel periodo ·{" "}
          <strong>
            {inPeriod
              .filter((b) => b.status !== "cancelled")
              .reduce((n, b) => n + b.guests, 0)}
          </strong>{" "}
          coperti previsti
        </span>
        <span>
          {mode === "day"
            ? "Seleziona uno spazio libero per prenotare"
            : mode === "week"
              ? "Clic su un giorno per aprire la vista tavoli"
              : "Clic su un giorno per esplorare i tavoli"}
        </span>
      </div>
      {mode === "day" && (
        <div
          className="day-calendar-scroll"
          ref={scroller}
          role="region"
          aria-label="Calendario giornaliero"
          aria-describedby={slotInstructions}
        >
          <p id={slotInstructions} className="sr-only">
            Usa le frecce negli spazi liberi per cambiare ora o tavolo e premi Invio per prenotare.
          </p>
          <div
            className="day-calendar"
            style={{ minWidth: 160 + ((end - start) / 60) * 88 }}
          >
            <div className="day-header">
              <div className="table-label">TAVOLI / ORARI</div>
              <div className="time-track">
                {hours.map((h, i) => (
                  <span
                    key={h}
                    style={{ left: `${(i / (hours.length - 1)) * 100}%` }}
                  >
                    {timeLabel(h)}
                  </span>
                ))}
              </div>
            </div>
            {dayRows.map((r, row) => {
              const id = r?.id ?? "unassigned",
                retiredTable = r !== null && !liveIds.has(id);
              const assigned =
                r
                  ? dayEvents.filter((e) => idsFor(e.booking).includes(id))
                  : dayEvents.filter((e) => !idsFor(e.booking).length);
              const lane = arrangeLanes(assigned),
                z = state.team?.zones.find((z) => z.id === r?.zoneId);
              return (
                <div
                  key={id}
                  className={`day-row ${r ? "" : "unassigned-row"}`}
                  style={{ height: Math.max(78, lane.lanes * 58 + 20) }}
                >
                  <div className="table-label">
                    <strong>{r ? id : "Da assegnare"}</strong>
                    {retiredTable && <small>Tavolo ritirato</small>}
                    <small>
                      {r
                        ? `${r.seats} posti${state.team?.useZones ? " · " + r.zoneName : ""}`
                        : "Richieste in attesa"}
                    </small>
                    {r && state.team?.useWaiters && (
                      <small>{r.waiterName}</small>
                    )}
                    {z && (
                      <i
                        className="zone-stripe"
                        style={{ background: z.color }}
                      />
                    )}
                  </div>
                  <div
                    className="day-track"
                    style={{
                      backgroundSize: `${100 / (hours.length - 1)}% 100%`,
                    }}
                  >
                    {!retiredTable && (
                      <div className="time-slot-buttons">
                        {daySlots[row].map((slot, column) => (
                          <button
                            key={slot.id}
                            aria-label={`${slot.enabled ? "Prenota" : "Non disponibile"} ${r ? id : "senza tavolo"} alle ${timeLabel(slot.minute)}`}
                            disabled={!slot.enabled}
                            tabIndex={slot.id === activeSlot?.id ? 0 : -1}
                            data-slot-row={row}
                            data-slot-column={column}
                            onFocus={() => setFocusedSlot(slot.id)}
                            onKeyDown={(event) => moveSlotFocus(event, row, column)}
                            onClick={() => {
                              const moment = serviceDateTime(date, slot.minute);
                              onNew(moment.date, moment.time, r?.id);
                            }}
                          />
                        ))}
                      </div>
                    )}
                    {lane.events.map((e) => card(e, id))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {mode === "week" && (
        <div className="week-scroll" ref={weekScroller}>
          <div className="week-calendar" style={{ minWidth: weekWidth }}>
            <div
              className="week-labels"
              style={{ gridTemplateColumns: weekColumns }}
            >
              <div />
              {days.map((d) => (
                <button
                  key={d}
                  className={d === localDate() ? "today" : ""}
                  onClick={() => {
                    onDate(d);
                    setMode("day");
                  }}
                >
                  <span>{dateLabel(d, { weekday: "short" })}</span>
                  <strong>{dateLabel(d, { day: "numeric" })}</strong>
                </button>
              ))}
            </div>
            <div
              className="week-body"
              style={{
                height: ((end - start) / 60) * 74,
                gridTemplateColumns: weekColumns,
              }}
            >
              <div className="week-hours">
                {hours.map((h) => (
                  <span
                    key={h}
                    style={{ top: `${((h - start) / (end - start)) * 100}%` }}
                  >
                    {timeLabel(h)}
                  </span>
                ))}
              </div>
              {days.map((d) => {
                const lane = arrangeLanes(
                  calendarEvents(filtered, d, start, end),
                );
                return (
                  <div
                    className="week-day"
                    key={d}
                    style={{
                      backgroundSize: `100% ${100 / (hours.length - 1)}%`,
                    }}
                  >
                    <button
                      className="week-empty-action"
                      aria-label={`Nuova prenotazione ${d}`}
                      onClick={() =>
                        onNew(
                          d,
                          timeLabel(restaurantConfig.service.defaultView).slice(
                            0,
                            5,
                          ),
                        )
                      }
                    />
                    {lane.events.map((e) => {
                      const p = eventPosition(e, d, start, end);
                      return (
                        <button
                          key={e.booking.id}
                          className={`calendar-event vertical ${e.booking.status}`}
                          style={{
                            top: `${p.left}%`,
                            height: `${p.width}%`,
                            left: `${(e.lane / (e.laneCount ?? lane.lanes)) * 100}%`,
                            width: `${100 / (e.laneCount ?? lane.lanes)}%`,
                          }}
                          onClick={() => onEdit(e.booking)}
                          title={`${e.booking.time} · ${e.booking.name} · ${idsFor(e.booking).join(" + ")}`}
                        >
                          <strong>
                            {e.booking.time} · {e.booking.name}
                          </strong>
                          <span>
                            {e.booking.guests} persone ·{" "}
                            {idsFor(e.booking).join(" + ") || "Da assegnare"}
                          </span>
                          {p.reset > 0 && (
                            <i
                              className="calendar-reset"
                              style={{ height: `${p.reset}%` }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {mode === "month" && (
        <div className="month-scroll">
          <div className="month-calendar">
            {["lun", "mar", "mer", "gio", "ven", "sab", "dom"].map((d) => (
              <div key={d} className="month-weekday">
                {d}
              </div>
            ))}
            {days.map((d) => {
              const bookings = filtered.filter((b) => b.date === d);
              return (
                <div
                  key={d}
                  className={`month-day ${d.slice(0, 7) !== date.slice(0, 7) ? "outside" : ""} ${d === localDate() ? "today" : ""}`}
                >
                  <button
                    className="month-date"
                    aria-label={`Apri ${d}`}
                    onClick={() => {
                      onDate(d);
                      setMode("day");
                      setRange("full");
                    }}
                  >
                    {Number(d.slice(-2))}
                  </button>
                  <button
                    className="month-add"
                    aria-label={`Prenota il ${d}`}
                    onClick={() =>
                      onNew(
                        d,
                        timeLabel(restaurantConfig.service.defaultView).slice(
                          0,
                          5,
                        ),
                      )
                    }
                  >
                    <Plus size={14} />
                  </button>
                  <small>
                    {bookings
                      .filter((b) => b.status !== "cancelled")
                      .reduce((n, b) => n + b.guests, 0)}{" "}
                    coperti
                  </small>
                  {bookings
                    .slice()
                    .sort((a, b) => a.time.localeCompare(b.time))
                    .slice(0, 3)
                    .map((b) => (
                      <button
                        key={b.id}
                        className={`month-booking ${b.status}`}
                        onClick={() => onEdit(b)}
                      >
                        <i />
                        {b.time} {b.name}
                      </button>
                    ))}
                  {bookings.length > 3 && (
                    <button
                      className="month-more"
                      onClick={() => {
                        onDate(d);
                        setMode("day");
                        setRange("full");
                      }}
                    >
                      Altre {bookings.length - 3} prenotazioni
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {!inPeriod.length && (
        <div className="calendar-empty-note">
          <CalendarDays size={17} /> Nessuna prenotazione inizia nel periodo con
          questi filtri. Puoi crearne una dal calendario.
        </div>
      )}
      <div className="calendar-legend">
        {Object.entries(STATUS).map(([id, name]) => (
          <span key={id}>
            <i className={id} />
            {name}
          </span>
        ))}
        <span>
          <i className="reset-pattern" /> Riassetto
        </span>
        <small>
          {range === "service" && mode !== "month"
            ? `La parte dopo mezzanotte appartiene alla data successiva (fino alle ${timeLabel(restaurantConfig.service.end)}). `
            : ""}
          Le composizioni compaiono su tutti i tavoli riservati. L’occupazione
          aperta prosegue fino a «Concludi». Le intestazioni mostrano
          l’organizzazione attuale; gli eventi conclusi conservano le
          assegnazioni registrate.
        </small>
      </div>
    </section>
  );
}
