import { useUnsavedChanges, confirmDiscard } from "./Modal";
import { createId } from "./id";
import { useEffect, useState } from "react";
import { Check, Plus, Trash2, Users, MapPin } from "lucide-react";
import type { AppState, Team } from "./types";
import { saveTeam } from "./operations";

export function ServiceTeam({
  state,
  onSave,
}: {
  state: AppState;
  onSave: (s: AppState) => void;
}) {
  const [team, setTeam] = useState<Team>(() => structuredClone(state.team!));
  const [tables, setTables] = useState(() =>
    state.tables.map((t) => ({
      id: t.id,
      serviceZoneId: t.serviceZoneId,
      waiterId: t.waiterId,
    })),
  );
  const [error, setError] = useState("");
  useEffect(() => {
    setTeam(structuredClone(state.team!));
    setTables(
      state.tables.map((t) => ({
        id: t.id,
        serviceZoneId: t.serviceZoneId,
        waiterId: t.waiterId,
      })),
    );
  }, [state.team, state.tables]);
  const active = team.waiters.filter((w) => w.active);
  const dirty =
    JSON.stringify(team) !== JSON.stringify(state.team) ||
    tables.some((t) => {
      const old = state.tables.find((a) => a.id === t.id)!;
      return (
        t.serviceZoneId !== old.serviceZoneId || t.waiterId !== old.waiterId
      );
    });
  useUnsavedChanges("organizzazione della sala", dirty);
  const removeWaiter = (id: string) => {
    setTeam({
      ...team,
      waiters: team.waiters.map((w) =>
        w.id === id ? { ...w, active: false } : w,
      ),
      zones: team.zones.map((z) =>
        z.waiterId === id ? { ...z, waiterId: undefined } : z,
      ),
    });
    setTables(
      tables.map((t) =>
        t.waiterId === id ? { ...t, waiterId: undefined } : t,
      ),
    );
  };
  return (
    <div className="team-page">
      <section className="panel feature-intro">
        <div>
          <span className="section-kicker">IL SERVIZIO, INSIEME</span>
          <h2>Una squadra. Ogni tavolo al suo posto.</h2>
          <p>
            Organizza la sala come preferisci. Puoi usare le zone, i camerieri,
            entrambi o nessuno dei due.
          </p>
        </div>
        <Users size={32} />
      </section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          try {
            onSave(saveTeam(state, team, tables));
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <div className="team-switches">
          <label className="toggle-card">
            <input
              type="checkbox"
              checked={team.useZones}
              onChange={(e) => setTeam({ ...team, useZones: e.target.checked })}
            />
            <MapPin size={20} />
            <span>
              <strong>Organizza per zone</strong>
              <small>Raggruppa i tavoli della sala</small>
            </span>
          </label>
          <label className="toggle-card">
            <input
              type="checkbox"
              checked={team.useWaiters}
              onChange={(e) =>
                setTeam({ ...team, useWaiters: e.target.checked })
              }
            />
            <Users size={20} />
            <span>
              <strong>Assegna i camerieri</strong>
              <small>Responsabilità per zona o tavolo</small>
            </span>
          </label>
        </div>
        <div className="team-grid">
          <section className="panel team-card">
            <div className="section-header">
              <h2>
                Le zone <span className="tiny-badge">{team.zones.length}</span>
              </h2>
              <button
                type="button"
                className="button secondary small"
                disabled={!team.useZones}
                onClick={() =>
                  setTeam({
                    ...team,
                    zones: [
                      ...team.zones,
                      {
                        id: createId(),
                        name: `Zona ${team.zones.length + 1}`,
                        color: "#729786",
                      },
                    ],
                  })
                }
              >
                <Plus size={14} /> Aggiungi zona
              </button>
            </div>
            {!team.useZones && (
              <p className="soft-notice">
                Zone disattivate. Le assegnazioni restano salvate per quando
                vorrai riutilizzarle.
              </p>
            )}
            {team.zones.map((z) => (
              <div className="team-editor-row" key={z.id}>
                <input
                  aria-label={`Colore ${z.name}`}
                  type="color"
                  disabled={!team.useZones}
                  value={z.color}
                  onChange={(e) =>
                    setTeam({
                      ...team,
                      zones: team.zones.map((a) =>
                        a.id === z.id ? { ...a, color: e.target.value } : a,
                      ),
                    })
                  }
                />
                <label>
                  <span>Nome zona</span>
                  <input
                    required
                    maxLength={60}
                    disabled={!team.useZones}
                    aria-label={`Nome zona ${z.name}`}
                    value={z.name}
                    onChange={(e) =>
                      setTeam({
                        ...team,
                        zones: team.zones.map((a) =>
                          a.id === z.id ? { ...a, name: e.target.value } : a,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  <span>Cameriere della zona</span>
                  <select
                    disabled={!team.useZones || !team.useWaiters}
                    aria-label={`Cameriere della zona ${z.name}`}
                    value={z.waiterId ?? ""}
                    onChange={(e) =>
                      setTeam({
                        ...team,
                        zones: team.zones.map((a) =>
                          a.id === z.id
                            ? { ...a, waiterId: e.target.value || undefined }
                            : a,
                        ),
                      })
                    }
                  >
                    <option value="">Non assegnato</option>
                    {active.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="icon-button danger"
                  aria-label={`Elimina zona ${z.name}`}
                  disabled={!team.useZones}
                  onClick={() => {
                    setTeam({
                      ...team,
                      zones: team.zones.filter((a) => a.id !== z.id),
                    });
                    setTables(
                      tables.map((t) =>
                        t.serviceZoneId === z.id
                          ? { ...t, serviceZoneId: undefined }
                          : t,
                      ),
                    );
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {!team.zones.length && (
              <p className="soft-notice">
                Nessuna zona. I tavoli possono restare senza zona.
              </p>
            )}
          </section>
          <section className="panel team-card">
            <div className="section-header">
              <h2>
                I camerieri <span className="tiny-badge">{active.length}</span>
              </h2>
              <button
                type="button"
                className="button secondary small"
                disabled={!team.useWaiters}
                onClick={() =>
                  setTeam({
                    ...team,
                    waiters: [
                      ...team.waiters,
                      {
                        id: createId(),
                        name: `Cameriere ${team.waiters.length + 1}`,
                        active: true,
                      },
                    ],
                  })
                }
              >
                <Plus size={14} /> Aggiungi cameriere
              </button>
            </div>
            {!team.useWaiters && (
              <p className="soft-notice">
                Gestione camerieri facoltativa e attualmente disattivata.
              </p>
            )}
            {active.map((w) => (
              <div className="team-editor-row waiter-row" key={w.id}>
                <span className="staff-avatar">
                  {w.name.slice(0, 1).toUpperCase()}
                </span>
                <label>
                  <span>Nome cameriere</span>
                  <input
                    required
                    maxLength={60}
                    disabled={!team.useWaiters}
                    aria-label={`Nome cameriere ${w.name}`}
                    value={w.name}
                    onChange={(e) =>
                      setTeam({
                        ...team,
                        waiters: team.waiters.map((a) =>
                          a.id === w.id ? { ...a, name: e.target.value } : a,
                        ),
                      })
                    }
                  />
                </label>
                <button
                  type="button"
                  className="icon-button danger"
                  aria-label={`Rimuovi cameriere ${w.name}`}
                  disabled={!team.useWaiters}
                  onClick={() => removeWaiter(w.id)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {!active.length && (
              <div className="team-empty">
                <Users size={24} />
                <p>La sala funziona anche senza assegnazioni.</p>
              </div>
            )}
            <p className="field-hint">
              Rimuovere una zona o un cameriere libera le assegnazioni attuali.
              Lo storico conserva nomi e responsabilità già registrati.
            </p>
          </section>
        </div>
        <section className="panel team-card">
          <div className="section-header">
            <div>
              <h2>Assegnazioni dei tavoli</h2>
              <p>
                Il cameriere del tavolo ha precedenza su quello della zona.
                Lascia vuoto per ereditare la zona.
              </p>
            </div>
          </div>
          <div className="table-scroll">
            <table className="bookings-table assignment-table">
              <thead>
                <tr>
                  <th>Tavolo</th>
                  <th>Posti</th>
                  <th>Zona</th>
                  <th>Cameriere del tavolo</th>
                  <th>Responsabile effettivo</th>
                </tr>
              </thead>
              <tbody>
                {tables.map((t) => {
                  const original = state.tables.find((a) => a.id === t.id)!,
                    zone = team.useZones
                      ? team.zones.find((z) => z.id === t.serviceZoneId)
                      : undefined,
                    waiter =
                      team.useWaiters && t.waiterId !== null
                        ? active.find(
                            (w) => w.id === (t.waiterId || zone?.waiterId),
                          )
                        : undefined;
                  return (
                    <tr key={t.id}>
                      <td>
                        <strong>{t.id}</strong>
                      </td>
                      <td>{original.seats}</td>
                      <td>
                        <select
                          disabled={!team.useZones}
                          aria-label={`Zona ${t.id}`}
                          value={t.serviceZoneId ?? ""}
                          onChange={(e) =>
                            setTables(
                              tables.map((a) =>
                                a.id === t.id
                                  ? {
                                      ...a,
                                      serviceZoneId:
                                        e.target.value || undefined,
                                    }
                                  : a,
                              ),
                            )
                          }
                        >
                          <option value="">Senza zona</option>
                          {team.zones.map((z) => (
                            <option key={z.id} value={z.id}>
                              {z.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          disabled={!team.useWaiters}
                          aria-label={`Cameriere ${t.id}`}
                          value={
                            t.waiterId === null
                              ? "__none__"
                              : (t.waiterId ?? "")
                          }
                          onChange={(e) =>
                            setTables(
                              tables.map((a) =>
                                a.id === t.id
                                  ? {
                                      ...a,
                                      waiterId:
                                        e.target.value === "__none__"
                                          ? null
                                          : e.target.value || undefined,
                                    }
                                  : a,
                              ),
                            )
                          }
                        >
                          <option value="">Eredita dalla zona / nessuno</option>
                          <option value="__none__">
                            Non assegnato · non ereditare
                          </option>
                          {active.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <span className="responsibility">
                          {waiter?.name ?? "Non assegnato"}
                          {waiter && !t.waiterId && <small>dalla zona</small>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
        <div className="team-save">
          <span>
            {dirty ? "Modifiche da salvare" : "Assegnazioni aggiornate"}
          </span>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="button secondary"
            disabled={!dirty}
            onClick={() => {
              setTeam(structuredClone(state.team!));
              setTables(
                state.tables.map((t) => ({
                  id: t.id,
                  serviceZoneId: t.serviceZoneId,
                  waiterId: t.waiterId,
                })),
              );
              setError("");
            }}
          >
            Scarta modifiche
          </button>
          <button type="submit" className="button primary" disabled={!dirty}>
            <Check size={16} /> Salva organizzazione
          </button>
        </div>
      </form>
    </div>
  );
}
