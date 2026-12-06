import { useMemo, useState } from "react";
import { BarChart3, Clock3, Download, Users, Utensils } from "lucide-react";
import type { AppState } from "./types";
import { bookingArchive, matchesArchive, statistics } from "./operations";
import type { ArchiveFilter } from "./operations";
import { ArchiveFilters } from "./History";
import { downloadCsv } from "./reporting";
import { addDays, weekDates } from "./calendar";
const n = (value: number) =>
  new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 }).format(value);
export function StatisticsPage({
  state,
  date,
}: {
  state: AppState;
  date: string;
}) {
  const [filter, setFilter] = useState<ArchiveFilter>({
    from: date.slice(0, 7) + "-01",
    to: date,
    zone: "all",
    waiter: "all",
    query: "",
    status: "all",
    table: "",
  });
  const rows = useMemo(
    () => bookingArchive(state).filter((r) => matchesArchive(r, filter)),
    [state, filter],
  );
  const stats = statistics(rows),
    maximum = Math.max(1, ...stats.hours.map((h) => h.bookings)),
    peak = stats.hours.filter((h) => h.bookings === maximum && h.bookings > 0);
  return (
    <div className="statistics-page">
      <section className="panel">
        <div className="calendar-toolbar">
          <div>
            <span className="section-kicker">
              CONOSCERE IL PROPRIO SERVIZIO
            </span>
            <h2>I numeri, con il loro contesto.</h2>
            <p className="feature-subtitle">
              Riepiloghi dalle prenotazioni e dai servizi registrati in questo
              browser.
            </p>
          </div>
          <button
            className="button secondary small"
            onClick={() =>
              downloadCsv(
                "statistiche-prenotazioni.csv",
                ["Ora", "Prenotazioni", "Coperti previsti"],
                stats.hours.map((h) => [
                  `${h.hour.toString().padStart(2, "0")}:00`,
                  h.bookings,
                  h.guests,
                ]),
              )
            }
          >
            <Download size={14} /> Esporta orari
          </button>
        </div>
        <div className="period-shortcuts">
          <span>
            Periodo: {filter.from || "inizio archivio"} →{" "}
            {filter.to || "fine archivio"}
          </span>
          {[
            ["Oggi", date, date],
            ["Ultimi 7 giorni", addDays(date, -6), date],
            ["Questa settimana", weekDates(date)[0], weekDates(date)[6]],
            ["Questo mese", date.slice(0, 7) + "-01", date],
          ].map(([label, from, to]) => (
            <button
              key={label}
              className="button secondary small"
              onClick={() => setFilter({ ...filter, from, to })}
            >
              {label}
            </button>
          ))}
        </div>
        <ArchiveFilters state={state} filter={filter} onChange={setFilter} />
      </section>
      <p className="field-hint">
        Servizi aperti o conclusi: coperti registrati, distinti dalla
        previsione. {stats.completed} servizi conclusi · {stats.cancelled}{" "}
        prenotazioni annullate.
      </p>
      <div className="report-metrics">
        {[
          ["Richieste in attesa", stats.pending, "Ancora senza assegnazione"],
          [
            "Coperti previsti",
            stats.guests,
            "Domanda prenotata, non piatti ordinati",
          ],
          [
            "Coperti serviti",
            stats.servedGuests,
            "Accomodati o conclusi, registrati",
          ],
          [
            "Confermate / arrivate",
            stats.confirmed,
            "Assegnate, ancora da servire",
          ],
        ].map(([label, value, note]) => (
          <section className="panel report-metric" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{note}</small>
          </section>
        ))}
      </div>
      <section className="panel report-card">
        <div className="section-header">
          <div>
            <span className="section-kicker">QUANDO ARRIVANO GLI OSPITI</span>
            <h2>
              <Clock3 size={18} /> Le ore più richieste
            </h2>
            <p>
              {peak.length
                ? `Fasce di punta: ${peak.map((h) => `${h.hour.toString().padStart(2, "0")}:00`).join(", ")} · ${maximum} prenotazioni per fascia`
                : "Ancora nessuna prenotazione valida nel periodo selezionato."}
            </p>
          </div>
          <span className="tiny-badge">Fasce da 1 ora</span>
        </div>
        <div
          className="hour-chart"
          role="img"
          tabIndex={0}
          aria-label={stats.hours
            .map(
              (h) =>
                `${h.hour}:00: ${h.bookings} prenotazioni, ${h.guests} coperti`,
            )
            .join("; ")}
        >
          {stats.hours.map((h) => (
            <div
              className={`hour-column ${h.bookings === maximum && h.bookings ? "peak" : ""}`}
              key={h.hour}
              title={`${h.hour}:00–${h.hour}:59 · ${h.bookings} prenotazioni · ${h.guests} coperti previsti`}
            >
              <span>{h.bookings || ""}</span>
              <i style={{ height: `${(h.bookings / maximum) * 135}px` }} />
              <small>{h.hour.toString().padStart(2, "0")}</small>
            </div>
          ))}
        </div>
        <p className="field-hint">
          Conteggio per ora di inizio della prenotazione, su tutti i giorni del
          periodo. Non misura presenze effettive o ordinazioni.
        </p>
      </section>
      <div className="report-grid">
        <section className="panel report-card">
          <div className="section-header">
            <div>
              <span className="section-kicker">
                LE RESPONSABILITÀ REGISTRATE
              </span>
              <h2>
                <Users size={18} /> Il servizio dei camerieri
              </h2>
            </div>
            <button
              className="text-button"
              onClick={() =>
                downloadCsv(
                  "statistiche-camerieri.csv",
                  ["Cameriere", "Quota servizi", "Quota coperti"],
                  stats.waiters.map((w) => [
                    w.name,
                    n(w.bookings),
                    n(w.guests),
                  ]),
                )
              }
            >
              <Download size={14} /> CSV
            </button>
          </div>
          {stats.waiters.length ? (
            <div className="table-scroll">
              <table className="bookings-table">
                <thead>
                  <tr>
                    <th>Cameriere</th>
                    <th>Quota servizi</th>
                    <th>Quota coperti</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.waiters.map((w) => (
                    <tr key={w.id}>
                      <td>
                        <strong>{w.name}</strong>
                      </td>
                      <td>{n(w.bookings)}</td>
                      <td>{n(w.guests)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="report-empty">
              <Users size={28} />
              <h3>Nessun servizio registrato.</h3>
              <p>
                Quando accomodi o concludi una prenotazione, qui trovi i coperti
                associati al responsabile del tavolo.
              </p>
            </div>
          )}
          <p className="field-hint">
            Solo prenotazioni accomodate o concluse. Con più responsabili,
            coperti e servizi sono ripartiti in quote uguali tra i responsabili
            distinti, incluso «Non assegnato». Non è una valutazione delle
            prestazioni.
          </p>
        </section>
        <section className="panel report-card future-report">
          <span className="future-tag">IN FUTURO · RISTO + LUME</span>
          <Utensils size={28} />
          <h2>I piatti più ordinati</h2>
          <p>
            La classifica sarà disponibile con il futuro modulo ordini. Questa
            versione gestisce sala e prenotazioni: non raccoglie piatti,
            quantità o consegne al tavolo.
          </p>
          <div className="future-empty">
            <BarChart3 size={20} />
            <span>Nessun dato ordini disponibile</span>
          </div>
        </section>
      </div>
    </div>
  );
}
