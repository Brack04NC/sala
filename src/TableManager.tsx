import { useUnsavedChanges, confirmDiscard } from "./Modal";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, Table2, Trash2 } from "lucide-react";
import type { AppState, SeatProfile, Table, Zone } from "./types";
import { ZONES } from "./types";
import {
  addInventoryTable,
  applyInventoryDraft,
  inventoryFootprint,
  inventorySpecification,
  nextTableId,
  removeInventoryTable,
  seatProfileLabels,
  tableModelError,
  updateInventoryTable,
} from "./inventory";
import { roomOf, metres } from "./room";
import { RoomFeature, RoomSurface } from "./RoomDrawing";
import { stripeColors } from "./bookingActions";
import { configureSeating } from "./geometry";

type Fields = {
  seats: string;
  width: string;
  height: string;
  zone: Zone;
  seatProfile: SeatProfile | "";
};
function fieldsFor(table?: Table): Fields {
  const { seats, width, height } = table ? inventorySpecification(table) : {};
  return {
    seats: seats?.toString() ?? "",
    width: width === undefined ? "" : String(width / 100),
    height: height === undefined ? "" : String(height / 100),
    zone: table?.zone ?? "any",
    seatProfile: table?.seatProfile ?? "",
  };
}

function specificationFromFields({ seats, width, height, seatProfile }: Fields) {
  if (seatProfile) return { seatProfile };
  return {
    ...(seats.trim() ? { seats: Number(seats) } : {}),
    ...(width.trim() ? { width: Number(width) * 100 } : {}),
    ...(height.trim() ? { height: Number(height) * 100 } : {}),
  };
}
export function TableManager({
  state,
  date,
  time,
  onSave,
}: {
  state: AppState;
  date: string;
  time: number;
  onSave: (s: AppState) => AppState;
}) {
  const [draft, setDraft] = useState(() => structuredClone(state)),
    [selected, setSelected] = useState(state.tables[0]?.id ?? "new");
  const [fields, setFields] = useState<Fields>(() =>
      fieldsFor(state.tables[0]),
    ),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const base = useRef(state.revision);
  const dirty =
    JSON.stringify({ tables: draft.tables, assemblies: draft.assemblies }) !==
    JSON.stringify({ tables: state.tables, assemblies: state.assemblies });
  const stale = base.current !== state.revision;
  useEffect(() => {
    if (stale && !dirty) {
      base.current = state.revision;
      setDraft(structuredClone(state));
    }
  }, [state, stale, dirty]);
  const table = draft.tables.find((t) => t.id === selected),
    initialFields = fieldsFor(table),
    formDirty = JSON.stringify(fields) !== JSON.stringify(initialFields);
  useUnsavedChanges("inventario tavoli", dirty || formDirty);
  const choose = (id: string, next = draft) => {
    if (next === draft && id !== selected && !confirmDiscard(formDirty)) return;
    setSelected(id);
    setFields(fieldsFor(next.tables.find((t) => t.id === id)));
    setError("");
    setMessage("");
  };
  const applyFields = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const spec = specificationFromFields(fields);
      const next =
        selected === "new"
          ? addInventoryTable(draft, spec, fields.zone, date, time)
          : updateInventoryTable(
              draft,
              selected,
              spec,
              fields.zone,
              date,
              time,
            );
      setDraft(next);
      const id = selected === "new" ? next.tables.at(-1)!.id : selected;
      choose(id, next);
      setMessage(
        "Tavolo aggiornato nella bozza. Controlla la piantina e salva l’inventario.",
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const remove = (id: string) => {
    if (!confirmDiscard(formDirty)) return;
    setError("");
    try {
      const next = removeInventoryTable(draft, id, date, time);
      setDraft(next);
      choose(next.tables[0]?.id ?? "new", next);
      setMessage(
        `${id} rimosso dalla bozza. Le prenotazioni e lo storico sono conservati.`,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const discard = () => {
    base.current = state.revision;
    setDraft(structuredClone(state));
    choose(state.tables[0]?.id ?? "new", state);
  };
  const room = roomOf(draft),
    colors = stripeColors(state);
  const seating = useMemo(
    () =>
      draft.tables.some((table) => table.seatProfile)
        ? configureSeating(
            draft.tables,
            draft.assemblies,
            room,
            draft.settings.clearance,
          )
        : {},
    [draft, room],
  );
  const profileIssue = tableModelError(draft.settings, true);
  let size: { seats: number; w: number; h: number } | null = null;
  try {
    size = inventoryFootprint(
      specificationFromFields(fields),
      table,
      draft.settings,
    );
  } catch {}
  const removed = state.tables.filter(
      (t) => !draft.tables.some((d) => d.id === t.id),
    ),
    added = draft.tables.filter(
      (t) => !state.tables.some((o) => o.id === t.id),
    ),
    changed = draft.tables.filter((t) => {
      const old = state.tables.find((o) => o.id === t.id);
      return old && JSON.stringify(t) !== JSON.stringify(old);
    });
  return (
    <section className="panel table-manager" aria-label="Gestione tavoli">
      <header className="section-header">
        <div>
          <span className="section-kicker">GESTIONE DELLA SALA</span>
          <h2>
            <Table2 size={20} /> I tavoli del ristorante
          </h2>
          <p>
            Aggiungi, modifica o rimuovi i tavoli fisici. La piantina mostra
            l’ingombro effettivo in proporzione alla sala.
          </p>
        </div>
        <button
          className="button secondary small"
          onClick={() => choose("new")}
        >
          <Plus size={15} /> Nuovo tavolo
        </button>
      </header>
      {stale && dirty && (
        <div className="form-error" role="alert">
          La sala è cambiata mentre questa bozza era aperta. Scarta le modifiche
          per ripartire dai dati aggiornati.
        </div>
      )}
      <div className="table-manager-layout">
        <aside className="inventory-list" aria-label="Elenco tavoli">
          {draft.tables.map((t) => (
            <div key={t.id} className={selected === t.id ? "selected" : ""}>
              <button className="inventory-choice" onClick={() => choose(t.id)}>
                <strong>{t.id}</strong>
                <span>
                  {t.seats} posti · {metres(t.w)} × {metres(t.h)} m
                </span>
                <small>
                  {t.seatProfile
                    ? `${seatProfileLabels[t.seatProfile]} · ${ZONES[t.zone]}`
                    : ZONES[t.zone]}
                </small>
              </button>
              <button
                className="icon-button danger"
                aria-label={`Rimuovi tavolo ${t.id}`}
                onClick={() => remove(t.id)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          {!draft.tables.length && <p>Nessun tavolo. Aggiungi il primo.</p>}
        </aside>
        <div className="inventory-main">
          <form className="table-spec-form" onSubmit={applyFields}>
            <div className="section-header">
              <h3>
                {selected === "new"
                  ? `Nuovo tavolo ${nextTableId(draft)}`
                  : `Tavolo ${selected}`}
              </h3>
              <span className="tiny-badge">
                {selected === "new" ? "Da aggiungere" : "Modifiche in bozza"}
              </span>
            </div>
            <div className="inventory-fields">
              <label className="form-field">
                Profilo del tavolo
                <select
                  value={fields.seatProfile}
                  onChange={(e) =>
                    setFields({
                      ...fields,
                      seatProfile: e.target.value as Fields["seatProfile"],
                    })
                  }
                >
                  <option value="">Personalizzato</option>
                  {Object.entries(seatProfileLabels).map(([id, label]) => (
                    <option
                      key={id}
                      value={id}
                      disabled={!!profileIssue && fields.seatProfile !== id}
                    >
                      {label}
                    </option>
                  ))}
                </select>
                {profileIssue && <small>{profileIssue}</small>}
              </label>
              {!fields.seatProfile && (
                <>
                  <label className="form-field">
                    Posti sedia <span className="optional">facoltativi</span>
                    <input
                      type="number"
                      min="1"
                      max="24"
                      step="1"
                      aria-label="Posti sedia del tavolo"
                      value={fields.seats}
                      placeholder="Automatico · 2"
                      onChange={(e) =>
                        setFields({ ...fields, seats: e.target.value })
                      }
                    />
                  </label>
                  <label className="form-field">
                    Larghezza (m) <span className="optional">facoltativa</span>
                    <input
                      type="number"
                      min="0.30"
                      max="10"
                      step="0.01"
                      aria-label="Larghezza del tavolo in metri"
                      value={fields.width}
                      placeholder="Automatica"
                      onChange={(e) =>
                        setFields({ ...fields, width: e.target.value })
                      }
                    />
                  </label>
                  <label className="form-field">
                    Profondità (m) <span className="optional">facoltativa</span>
                    <input
                      type="number"
                      min="0.30"
                      max="10"
                      step="0.01"
                      aria-label="Profondità del tavolo in metri"
                      value={fields.height}
                      placeholder="Automatica · 0,70"
                      onChange={(e) =>
                        setFields({ ...fields, height: e.target.value })
                      }
                    />
                  </label>
                </>
              )}
              <label className="form-field">
                Preferenza di posizione
                <select
                  aria-label="Preferenza di posizione del tavolo"
                  value={fields.zone}
                  onChange={(e) =>
                    setFields({ ...fields, zone: e.target.value as Zone })
                  }
                >
                  {Object.entries(ZONES).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="field-hint">
              {size
                ? `Valori effettivi: ${size.seats} posti · ${metres(size.w)} × ${metres(size.h)} m. `
                : ""}
              {fields.seatProfile
                ? "Il profilo usa il modulo salvato alla creazione o conversione del tavolo."
                : "Con i campi vuoti si usano 2 posti e le misure automatiche. Le misure indicano il piano del tavolo."}
            </p>
            <button
              className="button secondary small"
              type="submit"
              disabled={selected !== "new" && !formDirty}
            >
              <Check size={14} />
              {selected === "new"
                ? "Aggiungi alla bozza"
                : "Applica alla bozza"}
            </button>
          </form>
          <div className="inventory-preview">
            <svg
              viewBox={`-80 -70 ${room.w + 160} ${room.h + 130}`}
              style={{ aspectRatio: `${room.w + 160}/${room.h + 130}` }}
              aria-label={`Anteprima inventario nella sala di ${metres(room.w)} per ${metres(room.h)} metri`}
            >
              <RoomSurface room={room} gridId="inventory-grid" />
              {room.elements.map((e) => (
                <RoomFeature
                  key={e.id}
                  element={e}
                  room={room}
                  gridId="inventory-grid"
                />
              ))}
              <defs>
                {Object.entries(colors)
                  .filter(([, color]) => color)
                  .map(([zone, color]) => (
                    <pattern
                      key={zone}
                      id={`inventory-stripe-${zone}`}
                      width="17"
                      height="17"
                      patternUnits="userSpaceOnUse"
                      patternTransform="rotate(35)"
                    >
                      <line
                        x1="0"
                        x2="0"
                        y1="0"
                        y2="17"
                        stroke={color}
                        strokeWidth="4"
                        opacity=".65"
                      />
                    </pattern>
                  ))}
              </defs>
              {draft.tables.map((t) => (
                <g
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Seleziona tavolo ${t.id}`}
                  onClick={() => choose(t.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") choose(t.id);
                  }}
                >
                  {t.seatProfile ? (
                    seating[t.id]?.map((seat) => (
                      <rect
                        key={seat.id}
                        x={seat.x}
                        y={seat.y}
                        width={seat.w}
                        height={seat.h}
                        rx="6"
                        fill="#f3f6eb"
                        stroke="#a1b68e"
                      />
                    ))
                  ) : (
                    <rect
                      x={t.x - draft.settings.clearance}
                      y={t.y - draft.settings.clearance}
                      width={t.w + draft.settings.clearance * 2}
                      height={t.h + draft.settings.clearance * 2}
                      rx="8"
                      fill="none"
                      stroke="#b9c6af"
                      strokeDasharray="5 4"
                    />
                  )}
                  <rect
                    x={t.x}
                    y={t.y}
                    width={t.w}
                    height={t.h}
                    rx="8"
                    fill={selected === t.id ? "#d9e9b8" : "#eff3e5"}
                    stroke={selected === t.id ? "#426e47" : "#a1b68e"}
                    strokeWidth={selected === t.id ? 4 : 2}
                  />
                  {colors[t.zone] && (
                    <rect
                      x={t.x}
                      y={t.y}
                      width={t.w}
                      height={t.h}
                      rx="8"
                      fill={`url(#inventory-stripe-${t.zone})`}
                    />
                  )}
                  <text
                    x={t.x + t.w / 2}
                    y={t.y + t.h / 2 + 5}
                    textAnchor="middle"
                    fontSize="17"
                    fill="#36533c"
                  >
                    {t.id}
                  </text>
                </g>
              ))}
            </svg>
            <p>
              Anteprima in scala. Per i profili sono disegnate le sedute
              utilizzabili. Il tratteggio indica l’ingombro operativo dei
              tavoli personalizzati.
            </p>
          </div>
        </div>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <p className="inventory-message" role="status">
          {message}
        </p>
      )}
      <footer className="inventory-footer">
        <p>
          {dirty
            ? `${added.length} aggiunti · ${removed.length} rimossi · ${changed.length} modificati o riposizionati`
            : `${draft.tables.length} tavoli · inventario aggiornato`}
          {formDirty && " · Applica prima i campi alla bozza."}
        </p>
        <button
          className="button secondary small"
          disabled={!dirty && !formDirty && !stale}
          onClick={discard}
        >
          Scarta bozza tavoli
        </button>
        <button
          className="button primary small"
          disabled={!dirty || stale || formDirty}
          onClick={() => {
            setError("");
            try {
              const next = applyInventoryDraft(
                state,
                draft,
                base.current,
                date,
                time,
              );
              const saved = onSave(next);
              base.current = saved.revision;
              setDraft(saved);
              setMessage("Inventario tavoli salvato.");
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <Check size={15} /> Salva inventario
        </button>
      </footer>
    </section>
  );
}
