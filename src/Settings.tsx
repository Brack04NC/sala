import { useState } from "react";
import { Check, LockKeyhole, RotateCcw, Utensils } from "lucide-react";
import type { AppState } from "./types";
import { ZONES } from "./types";
import { restaurantConfig } from "./restaurant.config";
import { metres, roomOf } from "./room";
import { useUnsavedChanges } from "./Modal";
import { tableModelError, tableModelMeasurements } from "./inventory";
export function Settings({
  state,
  onSave,
  onReset,
}: {
  state: AppState;
  onSave: (s: AppState["settings"]) => void;
  onReset: () => void;
}) {
  const [s, setS] = useState({ ...state.settings });
  const dirty = JSON.stringify(s) !== JSON.stringify(state.settings);
  useUnsavedChanges("impostazioni operative", dirty);
  const [error, setError] = useState("");
  return (
    <div className="settings-grid">
      <section className="panel settings-card">
        <div className="settings-icon">
          <Utensils size={23} />
        </div>
        <h2>Il tuo ristorante</h2>
        <p>Le piccole impostazioni che fanno la differenza.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            try {
              const issue = tableModelError(
                s,
                state.tables.some((table) => table.seatProfile !== undefined),
              );
              if (issue) throw Error(issue);
              onSave(s);
              setError("");
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <label className="form-field">
            Ristorante
            <input readOnly value={restaurantConfig.name} />
            <small>Profilo del ristorante configurato dal fornitore.</small>
          </label>
          <div className="form-row two">
            <label className="form-field">
              Durata predefinita (min)
              <input
                type="number"
                required
                min="15"
                max="480"
                step="15"
                value={s.duration}
                onChange={(e) =>
                  setS({ ...s, duration: Number(e.target.value) })
                }
              />
            </label>
            <label className="form-field">
              Riassetto predefinito (min)
              <input
                type="number"
                required
                min="0"
                max="120"
                step="5"
                value={s.reset}
                onChange={(e) => setS({ ...s, reset: Number(e.target.value) })}
              />
            </label>
          </div>
          <label className="form-field">
            Spazio operativo intorno ai tavoli (cm)
            <input
              required
              type="number"
              min="20"
              max="60"
              step="5"
              value={s.clearance}
              onChange={(e) =>
                setS({ ...s, clearance: Number(e.target.value) })
              }
            />
            <small>
              Parametro dimostrativo per le sedute. Le modifiche vengono
              controllate rispetto alla disposizione attuale.
            </small>
          </label>
          <div className="stripe-settings">
            <h3>Misure per i profili tavolo</h3>
            <p>
              Salva tutte e tre le misure per attivare i profili quadrato e
              rettangolare. Il modulo si applica ai tavoli creati o convertiti.
            </p>
            {tableModelMeasurements.map(({ key, label, min, max }) => (
              <label className="form-field" key={key}>
                {label} (cm)
                <input
                  type="number"
                  min={min}
                  max={max}
                  step="1"
                  value={s[key] ?? ""}
                  onChange={(event) => {
                    const input = event.currentTarget;
                    setS({
                      ...s,
                      [key]: input.value === "" ? undefined : input.valueAsNumber,
                    });
                  }}
                />
              </label>
            ))}
          </div>
          <div className="stripe-settings">
            <h3>Bande dei tavoli per preferenza</h3>
            <p>
              Il colore di base indica lo stato. Le bande distinguono la
              preferenza di posizione del tavolo.
            </p>
            {(["window", "inner", "any"] as const).map((zone) => (
              <div className="stripe-row" key={zone}>
                <span>{ZONES[zone]}</span>
                <input
                  type="color"
                  aria-label={`Colore bande ${ZONES[zone]}`}
                  value={
                    s.zoneStripes?.[zone] ||
                    (zone === "window"
                      ? "#5c8fd4"
                      : zone === "inner"
                        ? "#9b72bd"
                        : "#8fa17f")
                  }
                  onChange={(e) =>
                    setS({
                      ...s,
                      zoneStripes: { ...s.zoneStripes, [zone]: e.target.value },
                    })
                  }
                />
                <input
                  className="stripe-hex"
                  type="text"
                  maxLength={7}
                  aria-label={`Codice colore bande ${ZONES[zone]}`}
                  value={
                    s.zoneStripes?.[zone] ||
                    (zone === "window"
                      ? "#5c8fd4"
                      : zone === "inner"
                        ? "#9b72bd"
                        : "#8fa17f")
                  }
                  onChange={(e) =>
                    setS({
                      ...s,
                      zoneStripes: { ...s.zoneStripes, [zone]: e.target.value },
                    })
                  }
                />
                <label className="stripe-enable">
                  <input
                    type="checkbox"
                    aria-label={`Mostra bande ${ZONES[zone]}`}
                    checked={
                      s.zoneStripes?.[zone] !== undefined
                        ? !!s.zoneStripes[zone]
                        : zone !== "any"
                    }
                    onChange={(e) =>
                      setS({
                        ...s,
                        zoneStripes: {
                          ...s.zoneStripes,
                          [zone]: e.target.checked
                            ? zone === "window"
                              ? "#5c8fd4"
                              : zone === "inner"
                                ? "#9b72bd"
                                : "#8fa17f"
                            : "",
                        },
                      })
                    }
                  />
                  Mostra
                </label>
              </div>
            ))}
          </div>
          <p className="draft-label">
            {dirty
              ? "Modifiche alle impostazioni da salvare"
              : "Impostazioni aggiornate"}
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="button secondary"
            type="button"
            disabled={!dirty}
            onClick={() => {
              setS({ ...state.settings });
              setError("");
            }}
          >
            Scarta impostazioni
          </button>
          <button className="button primary" type="submit" disabled={!dirty}>
            <Check size={16} /> Salva impostazioni
          </button>
        </form>
      </section>
      <div>
        <section className="panel settings-card">
          <div className="settings-icon">
            <LockKeyhole size={23} />
          </div>
          <h2>Un ambiente per sperimentare</h2>
          <p>
            Versione demo: i dati sono salvati solo in questo browser e non sono
            condivisi con altri dispositivi.
          </p>
          <div className="settings-facts">
            <div>
              <span>Dimensioni sala</span>
              <strong>
                {metres(roomOf(state).w)} × {metres(roomOf(state).h)} metri
              </strong>
            </div>
            <div>
              <span>Griglia</span>
              <strong>25 × 25 cm</strong>
            </div>
            <div>
              <span>Inventario</span>
              <strong>{state.tables.length} tavoli fisici</strong>
            </div>
            <div>
              <span>Motore di calcolo</span>
              <strong>Composizioni dinamiche</strong>
            </div>
          </div>
          <div className="info-box">
            Le configurazioni e le misure sono dimostrative. Il motore verifica
            i vincoli modellati e cerca una soluzione tra le combinazioni
            disponibili.
          </div>
        </section>
        <section className="panel settings-card reset-card">
          <RotateCcw size={21} />
          <div>
            <h3>Una nuova partenza</h3>
            <p>Ripristina piantina e prenotazioni iniziali.</p>
          </div>
          <button className="button secondary small" onClick={onReset}>
            Ripristina dati demo
          </button>
        </section>
      </div>
    </div>
  );
}
