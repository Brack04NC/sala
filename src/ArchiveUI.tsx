import { useEffect, useState } from "react";
import { LockKeyhole, Download, Upload, RotateCcw } from "lucide-react";
import type { AppState } from "./types";
import { session } from "./session";
import {
  ArchiveError,
  type ArchiveRepository,
  backupText,
  createRepository,
  downloadText,
  parseBackup,
  type Backup,
} from "./storage";
import { Modal } from "./Modal";
import { restaurantConfig } from "./restaurant.config";

export function SessionGate({
  children,
}: {
  children: (repository: ArchiveRepository) => React.ReactNode;
}) {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const unsubscribe = session.subscribe(() => setVersion((v) => v + 1));
    const hide = () => session.release();
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) void session.acquire();
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    void session.acquire();
    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      session.release();
    };
  }, []);
  if (session.active)
    return <OwnedArchive key={session.generation}>{children}</OwnedArchive>;
  return (
    <main
      className="session-screen"
      data-session-state={session.status}
      data-render={version}
    >
      <section className="panel session-card">
        <span className="modal-icon">
          <LockKeyhole size={28} />
        </span>
        <span className="eyebrow">RISTO · SALA</span>
        <h1>
          {session.status === "unsupported"
            ? "Questo browser non può aprire Sala in sicurezza."
            : session.status === "checking" || session.status === "idle"
              ? "Apertura della sala…"
              : "Sala è già aperta in un’altra scheda."}
        </h1>
        <p>
          {session.status === "unsupported"
            ? session.error
            : "Per proteggere le prenotazioni, puoi utilizzare una sola scheda alla volta. Continua nella scheda già aperta oppure chiudila e premi Riprova."}
        </p>
        <button
          className="button primary"
          disabled={session.status === "checking"}
          onClick={() => void session.acquire()}
        >
          Riprova
        </button>
        <small>
          Controllo valido per l’archivio di {restaurantConfig.name} in questo
          browser e profilo.
        </small>
      </section>
    </main>
  );
}
function OwnedArchive({
  children,
}: {
  children: (repository: ArchiveRepository) => React.ReactNode;
}) {
  const [repository] = useState(createRepository);
  return <>{children(repository)}</>;
}
export function ArchiveBoot({
  repository,
  children,
}: {
  repository: ArchiveRepository;
  children: (
    state: AppState,
    replace: (state: AppState) => void,
    epoch: number,
  ) => React.ReactNode;
}) {
  const [result, setResult] = useState<{
    epoch: number;
    state?: AppState;
    error?: ArchiveError;
  }>(() => {
    const epoch = repository.epoch;
    try {
      return { state: repository.load(), epoch };
    } catch (error) {
      return { error: error as ArchiveError, epoch };
    }
  });
  const [reset, setReset] = useState(false),
    [message, setMessage] = useState("");
  const replace = (state: AppState) =>
    setResult({ state, epoch: repository.epoch });
  if (result.state) return <>{children(result.state, replace, result.epoch)}</>;
  const error = result.error!;
  return (
    <main className="session-screen">
      <section className="panel session-card" role="alert">
        <h1>L’archivio richiede attenzione.</h1>
        <p>{error.message}</p>
        <p>
          I dati originali non sono stati sostituiti. Esporta una copia prima di
          tentare il recupero.
        </p>
        {error.raw !== null && (
          <button
            className="button secondary"
            onClick={() =>
              downloadText("Sala-archivio-originale.json", error.raw!)
            }
          >
            <Download size={16} /> Esporta originale
          </button>
        )}
        <BackupPanel repository={repository} onRestore={replace} />
        <button className="button secondary" onClick={() => setReset(true)}>
          Ripristina dati demo…
        </button>
        {message && <p className="form-error">{message}</p>}
        {reset && (
          <Modal onClose={() => setReset(false)} label="Conferma ripristino">
            <section className="modal compact-modal">
              <h2>Sostituire l’archivio con la demo?</h2>
              <p>
                Una copia dell’originale viene conservata prima della
                sostituzione. Se non può essere salvata, il ripristino viene
                interrotto.
              </p>
              <div className="modal-footer">
                <button
                  className="button secondary"
                  onClick={() => setReset(false)}
                >
                  Mantieni originale
                </button>
                <button
                  className="button primary"
                  onClick={() => {
                    try {
                      replace(repository.reset());
                    } catch (e) {
                      setMessage((e as Error).message);
                      setReset(false);
                    }
                  }}
                >
                  Ripristina demo
                </button>
              </div>
            </section>
          </Modal>
        )}
      </section>
    </main>
  );
}
export function BackupPanel({
  repository,
  state,
  onRestore,
}: {
  repository: ArchiveRepository;
  state?: AppState;
  onRestore: (state: AppState) => void;
}) {
  const [preview, setPreview] = useState<{
      raw: string;
      backup: Backup;
    } | null>(null),
    [error, setError] = useState("");
  const inspect = async (file?: File) => {
    setError("");
    if (!file) return;
    try {
      if (file.size > 40 * 1024 * 1024)
        throw Error("Il backup supera il limite di 40 MB.");
      const raw = await file.text();
      session.assert();
      setPreview({ raw, backup: parseBackup(raw) });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="panel settings-card backup-card">
      <h2>Backup e recupero</h2>
      <p>
        Esporta l’intero archivio: prenotazioni, storico, tavoli, zone,
        responsabili e disposizioni. I dati del profilo cliente restano definiti
        nei sorgenti.
      </p>
      <div className="inspector-actions">
        {state && (
          <button
            className="button secondary small"
            onClick={() =>
              downloadText(
                `Sala-backup-${new Date().toISOString().slice(0, 10)}.json`,
                backupText(state),
              )
            }
          >
            <Download size={16} /> Esporta backup completo
          </button>
        )}
        <label className="button secondary small">
          <Upload size={16} /> Importa backup
          <input
            className="sr-only"
            aria-label="Importa backup completo"
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              void inspect(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
        <button
          className="button secondary small"
          onClick={() => {
            try {
              const raw = repository.migrationRaw();
              if (raw === null)
                throw Error("Nessuna migrazione precedente disponibile.");
              downloadText("Sala-originale-prima-v15.json", raw);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Esporta originale prima dell’aggiornamento
        </button>
        <button
          className="button secondary small"
          onClick={() => {
            setError("");
            try {
              const raw = repository.recoveryRaw();
              if (raw === null)
                throw Error("Nessuna copia di recupero disponibile.");
              let backup: string;
              try {
                backup = repository.recoveryBackup();
              } catch {
                downloadText(
                  "Sala-copia-precedente-originale.txt",
                  raw,
                  "text/plain;charset=utf-8",
                );
                return;
              }
              downloadText("Sala-backup-copia-precedente.json", backup);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <RotateCcw size={16} /> Esporta copia precedente
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {preview && (
        <Modal
          onClose={() => setPreview(null)}
          label="Conferma importazione backup"
        >
          <section className="modal compact-modal">
            <h2>Ripristinare questo backup?</h2>
            <p>
              {preview.backup.payload.bookings.length} prenotazioni ·{" "}
              {preview.backup.payload.tables.length} tavoli ·{" "}
              {preview.backup.payload.history?.length ?? 0} eventi storici.
            </p>
            <p>
              L’archivio attuale sarà sostituito integralmente. Prima viene
              conservata una copia recuperabile. Le bozze aperte saranno
              scartate.
            </p>
            <div className="modal-footer">
              <button
                className="button secondary"
                onClick={() => setPreview(null)}
              >
                Annulla
              </button>
              <button
                className="button primary"
                onClick={() => {
                  try {
                    const next = repository.restore(preview.raw);
                    setPreview(null);
                    onRestore(next);
                  } catch (e) {
                    setError((e as Error).message);
                    setPreview(null);
                  }
                }}
              >
                Conferma ripristino
              </button>
            </div>
          </section>
        </Modal>
      )}
    </section>
  );
}
