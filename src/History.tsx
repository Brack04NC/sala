import { useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Download,
  History,
  Search,
  Table2,
  Users,
} from "lucide-react";
import type {
  AppState,
  Booking,
  BookingSnapshot,
  HistoryEntry,
  ResourceSnapshot,
} from "./types";
import { STATUS } from "./types";
import { bookingArchive, matchesArchive } from "./operations";
import type { ArchiveFilter } from "./operations";
import { downloadCsv } from "./reporting";
import { localDate } from "./engine";
import { LayoutArchive } from "./LayoutArchive";
import { timeZone } from "./time";

const unique = (values: string[]) => [...new Set(values)].join(", ");
export const snapshotLabels = (r: ResourceSnapshot[]) => ({
  tables: unique(r.map((t) => t.id)),
  zones: unique(r.map((t) => t.zoneName)),
  waiters: unique(r.map((t) => t.waiterName)),
});
const recorded = (at: number) =>
  new Intl.DateTimeFormat("it-IT", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
const ACTIONS: Record<HistoryEntry["action"], string> = {
  imported: "Stato importato",
  created: "Creata",
  updated: "Aggiornata",
  deleted: "Eliminata",
  restored: "Ripristinata",
};
export function ArchiveFilters({
  state,
  filter,
  onChange,
}: {
  state: AppState;
  filter: ArchiveFilter;
  onChange: (f: ArchiveFilter) => void;
}) {
  const resources = (state.history ?? []).flatMap((e) => [
    ...(e.before?.resources ?? []),
    ...(e.after?.resources ?? []),
    ...(e.tableBefore ? [e.tableBefore] : []),
    ...(e.tableAfter ? [e.tableAfter] : []),
  ]);
  const zones = new Map([
    ...resources
      .filter((r) => r.zoneId)
      .map((r) => [r.zoneId!, r.zoneName] as const),
    ...(state.team?.zones ?? []).map((z) => [z.id, z.name] as const),
  ]);
  const waiters = new Map([
    ...resources
      .filter((r) => r.waiterId)
      .map((r) => [r.waiterId!, r.waiterName] as const),
    ...(state.team?.waiters ?? []).map((w) => [w.id, w.name] as const),
  ]);
  const field = <K extends keyof ArchiveFilter>(
    key: K,
    value: ArchiveFilter[K],
  ) => onChange({ ...filter, [key]: value });
  return (
    <div className="archive-filters">
      <label>
        <span>Dal</span>
        <input
          aria-label="Storico dal"
          type="date"
          value={filter.from}
          onChange={(e) => field("from", e.target.value)}
        />
      </label>
      <label>
        <span>Al</span>
        <input
          aria-label="Storico al"
          type="date"
          value={filter.to}
          onChange={(e) => field("to", e.target.value)}
        />
      </label>
      <label>
        <span>Zona</span>
        <select
          aria-label="Zona storico"
          value={filter.zone}
          onChange={(e) => field("zone", e.target.value)}
        >
          <option value="all">Tutte le zone</option>
          <option value="none">Senza zona</option>
          {[...zones].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Cameriere</span>
        <select
          aria-label="Cameriere storico"
          value={filter.waiter}
          onChange={(e) => field("waiter", e.target.value)}
        >
          <option value="all">Tutti i camerieri</option>
          <option value="none">Non assegnato</option>
          {[...waiters].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Tavolo</span>
        <select
          aria-label="Tavolo storico"
          value={filter.table ?? ""}
          onChange={(e) => field("table", e.target.value)}
        >
          <option value="">Tutti i tavoli</option>
          {[
            ...new Set([
              ...state.tables.map((t) => t.id),
              ...resources.map((r) => r.id),
            ]),
          ]
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
            .map((id) => (
              <option key={id}>{id}</option>
            ))}
        </select>
      </label>
      <label>
        <span>Stato</span>
        <select
          aria-label="Stato storico"
          value={filter.status}
          onChange={(e) => field("status", e.target.value)}
        >
          <option value="all">Tutti gli stati</option>
          {Object.entries(STATUS).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="search-box">
        <Search size={15} />
        <input
          aria-label="Cerca nello storico"
          placeholder="Ospite, nota, tavolo…"
          value={filter.query}
          onChange={(e) => field("query", e.target.value)}
        />
      </div>
      <button
        className="text-button"
        onClick={() =>
          onChange({
            from: "",
            to: "",
            zone: "all",
            waiter: "all",
            query: "",
            status: "all",
            table: "",
          })
        }
      >
        Azzera filtri
      </button>
      {filter.from && filter.to && filter.from > filter.to && (
        <p className="form-error" role="alert">
          La data finale deve seguire quella iniziale.
        </p>
      )}
    </div>
  );
}
function Snapshot({ value }: { value: BookingSnapshot }) {
  const b = value.booking,
    labels = snapshotLabels(value.resources);
  return (
    <div className="snapshot-detail">
      <strong>
        {b.date} · {b.time} · {b.guests} persone
      </strong>
      <p>
        {STATUS[b.status]} · {labels.tables || "Da assegnare"}
      </p>
      <p>
        {labels.zones || "Senza zona"} · {labels.waiters || "Non assegnato"}
      </p>
      {b.notes && <p>{b.notes}</p>}
    </div>
  );
}
export function HistoryPage({
  state,
  onEdit,
  onRestore,
}: {
  state: AppState;
  onEdit: (b: Booking) => void;
  onRestore: (b: Booking) => void;
}) {
  const [mode, setMode] = useState<"bookings" | "tables">("bookings"),
    [expanded, setExpanded] = useState<string | null>(null);
  const [filter, setFilter] = useState<ArchiveFilter>({
    from: "",
    to: "",
    zone: "all",
    waiter: "all",
    query: "",
    status: "all",
    table: "",
  });
  const [page, setPage] = useState(1);
  const changeFilter = (f: ArchiveFilter) => {
    setFilter(f);
    setPage(1);
    setExpanded(null);
  };
  const rows = useMemo(
    () => bookingArchive(state).filter((row) => matchesArchive(row, filter)),
    [state, filter],
  );
  const tableEvents = useMemo(
    () =>
      [...(state.history ?? [])].reverse().filter((e) => {
        if (e.target === "booking")
          return [e.before, e.after].some(
            (s) => s && matchesArchive(s, filter),
          );
        const snapshot = e.tableAfter ?? e.tableBefore;
        if (!snapshot) return false;
        const day = localDate(new Date(e.effectiveAt));
        return (
          (!filter.from || day >= filter.from) &&
          (!filter.to || day <= filter.to) &&
          (!filter.table || snapshot.id === filter.table) &&
          [e.tableBefore, e.tableAfter].some(
            (r) =>
              r &&
              (filter.zone === "all" || (r.zoneId ?? "none") === filter.zone) &&
              (filter.waiter === "all" ||
                (r.waiterId ?? "none") === filter.waiter),
          ) &&
          filter.status === "all" &&
          `${snapshot.id} ${snapshot.zoneName} ${snapshot.waiterName}`
            .toLowerCase()
            .includes(filter.query.toLowerCase())
        );
      }),
    [state, filter],
  );
  const entries = mode === "bookings" ? rows : tableEvents,
    total = entries.length;
  const exportData = () => {
    if (mode === "bookings")
      downloadCsv(
        "storico-prenotazioni.csv",
        [
          "ID",
          "Ospite",
          "Data",
          "Ora",
          "Persone",
          "Stato",
          "Tavoli",
          "Zone",
          "Camerieri",
          "Eliminata",
        ],
        rows.map((r) => {
          const labels = snapshotLabels(r.resources);
          return [
            r.booking.id,
            r.booking.name,
            r.booking.date,
            r.booking.time,
            r.booking.guests,
            STATUS[r.booking.status],
            labels.tables,
            labels.zones,
            labels.waiters,
            r.deleted ? "Sì" : "No",
          ];
        }),
      );
    else
      downloadCsv(
        "storico-tavoli.csv",
        [
          "Registrato",
          "Riferimento servizio",
          "Azione",
          "Ospite",
          "Tavoli prima",
          "Zone prima",
          "Camerieri prima",
          "Tavoli dopo",
          "Zone dopo",
          "Camerieri dopo",
        ],
        tableEvents.map((e) => {
          const before = snapshotLabels(
              e.before?.resources ?? (e.tableBefore ? [e.tableBefore] : []),
            ),
            after = snapshotLabels(
              e.after?.resources ?? (e.tableAfter ? [e.tableAfter] : []),
            );
          return [
            recorded(e.at),
            recorded(e.effectiveAt),
            ACTIONS[e.action],
            (e.after ?? e.before)?.booking.name ?? "",
            before.tables,
            before.zones,
            before.waiters,
            after.tables,
            after.zones,
            after.waiters,
          ];
        }),
      );
  };
  return (
    <section className="panel history-panel">
      <div className="calendar-toolbar">
        <div>
          <span className="section-kicker">LA MEMORIA DELLA SALA</span>
          <h2>Ogni servizio ha una storia.</h2>
          <p className="feature-subtitle">
            Prenotazioni, tavoli e responsabilità, anche dopo un cambiamento.
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Tipo di storico">
          <button
            className={mode === "bookings" ? "active" : ""}
            aria-pressed={mode === "bookings"}
            onClick={() => {
              setMode("bookings");
              setPage(1);
              setExpanded(null);
            }}
          >
            Prenotazioni
          </button>
          <button
            className={mode === "tables" ? "active" : ""}
            aria-pressed={mode === "tables"}
            onClick={() => {
              setMode("tables");
              setPage(1);
              setExpanded(null);
            }}
          >
            Tavoli e servizio
          </button>
        </div>
        <button className="button secondary small" onClick={exportData}>
          <Download size={14} /> Esporta CSV
        </button>
      </div>
      <ArchiveFilters state={state} filter={filter} onChange={changeFilter} />
      <LayoutArchive state={state} />
      <div className="history-info">
        <History size={16} />
        <p>
          La cronologia registra le modifiche applicate da questa versione. Per
          i dati precedenti è disponibile lo stato importato, senza ricostruire
          eventi mai registrati. Le date dei filtri si riferiscono alla
          prenotazione; per gli allestimenti, al servizio visualizzato.
        </p>
      </div>
      {mode === "bookings" ? (
        <div className="table-scroll">
          <table className="bookings-table history-table">
            <thead>
              <tr>
                <th>Ospite</th>
                <th>Data e ora</th>
                <th>Tavoli / zona</th>
                <th>Cameriere</th>
                <th>Stato</th>
                <th>Azioni</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, page * 30).map((row) => {
                const b = row.booking,
                  labels = snapshotLabels(row.resources),
                  events = (state.history ?? [])
                    .filter(
                      (e) => e.target === "booking" && e.entityId === b.id,
                    )
                    .slice()
                    .reverse();
                return (
                  <HistoryRow
                    key={b.id}
                    open={expanded === b.id}
                    main={
                      <>
                        <td>
                          <strong>{b.name}</strong>
                          <small>
                            {b.guests} persone
                            {row.imported ? " · dato importato" : ""}
                          </small>
                        </td>
                        <td>
                          <strong>{b.date}</strong>
                          <small>{b.time}</small>
                        </td>
                        <td>
                          <strong>{labels.tables || "Da assegnare"}</strong>
                          <small>{labels.zones || "Senza zona"}</small>
                        </td>
                        <td>{labels.waiters || "Non assegnato"}</td>
                        <td>
                          <span className={`badge ${b.status}`}>
                            <i />
                            {row.deleted ? "Eliminata" : STATUS[b.status]}
                          </span>
                        </td>
                        <td>
                          <div className="row-actions">
                            <button
                              className="button secondary small"
                              aria-expanded={expanded === b.id}
                              onClick={() =>
                                setExpanded(expanded === b.id ? null : b.id)
                              }
                            >
                              Cronologia <ChevronDown size={13} />
                            </button>
                            {row.deleted ? (
                              <button
                                className="text-button"
                                onClick={() => onRestore(b)}
                              >
                                Ripristina
                              </button>
                            ) : (
                              <button
                                className="text-button"
                                onClick={() =>
                                  onEdit(
                                    state.bookings.find((x) => x.id === b.id) ??
                                      b,
                                  )
                                }
                              >
                                Apri
                              </button>
                            )}
                          </div>
                        </td>
                      </>
                    }
                    detail={
                      <div className="history-timeline">
                        {events.map((e) => (
                          <div key={e.id} className="history-timeline-item">
                            <span className="timeline-dot" />
                            <div>
                              <strong>{ACTIONS[e.action]}</strong>
                              <small>{recorded(e.at)}</small>
                              <div className="history-snapshots">
                                {e.before && (
                                  <div>
                                    <span>Prima</span>
                                    <Snapshot value={e.before} />
                                  </div>
                                )}
                                {e.after && (
                                  <div>
                                    <span>
                                      {e.action === "imported"
                                        ? "Stato disponibile"
                                        : "Dopo"}
                                    </span>
                                    <Snapshot value={e.after} />
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    }
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="table-history-list">
          {tableEvents.slice(0, page * 30).map((e) => {
            const b = (e.after ?? e.before)?.booking,
              before = snapshotLabels(
                e.before?.resources ?? (e.tableBefore ? [e.tableBefore] : []),
              ),
              after = snapshotLabels(
                e.after?.resources ?? (e.tableAfter ? [e.tableAfter] : []),
              );
            return (
              <article className="table-history-event" key={e.id}>
                <span className="history-event-icon">
                  {b ? <Users size={18} /> : <Table2 size={18} />}
                </span>
                <div>
                  <div className="table-event-title">
                    <strong>
                      {b
                        ? `${b.name} · ${ACTIONS[e.action].toLowerCase()}`
                        : `${e.entityId} · ${e.action === "imported" ? "stato importato" : e.action === "deleted" ? "tavolo rimosso" : "organizzazione / allestimento aggiornato"}`}
                    </strong>
                    <time>{recorded(e.at)}</time>
                  </div>
                  <p>
                    {b
                      ? `${b.date} · ${b.time} · ${b.guests} persone · ${STATUS[b.status]}`
                      : `Riferimento servizio: ${recorded(e.effectiveAt)}`}
                  </p>
                  <div className="assignment-change">
                    {before.tables && (
                      <span>
                        {before.tables} · {before.zones} · {before.waiters}
                      </span>
                    )}
                    {before.tables && after.tables && <ArrowRight size={14} />}
                    <strong>
                      {after.tables
                        ? `${after.tables} · ${after.zones} · ${after.waiters}`
                        : "Assegnazione rimossa"}
                    </strong>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {!total && (
        <div className="empty-state">
          <History size={32} />
          <h3>Nessun risultato con questi filtri.</h3>
          <p>Prova un intervallo più ampio o un’altra assegnazione.</p>
        </div>
      )}
      <div className="archive-footer">
        <span>
          {total} {mode === "bookings" ? "prenotazioni" : "eventi"} ·{" "}
          {Math.min(page * 30, total)} visibili
        </span>
        {total > page * 30 && (
          <button
            className="button secondary small"
            onClick={() => setPage((p) => p + 1)}
          >
            Mostra altri 30
          </button>
        )}
      </div>
    </section>
  );
}
function HistoryRow({
  main,
  detail,
  open,
}: {
  main: React.ReactNode;
  detail: React.ReactNode;
  open: boolean;
}) {
  return (
    <>
      <tr>{main}</tr>
      {open && (
        <tr className="history-expanded">
          <td colSpan={6}>{detail}</td>
        </tr>
      )}
    </>
  );
}
