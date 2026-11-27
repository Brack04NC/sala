import type { AppState } from "./types";
import { createDemo, migrateDemoOccupancy } from "./data";
import { initializeOperations } from "./operations";
import { initializeLayouts } from "./layouts";
import { createDefaultRoom } from "./room";
import { restaurantConfig } from "./restaurant.config";
import { validateArchive } from "./validation";
import { session, type SessionLease } from "./session";

export class ArchiveError extends Error {
  constructor(
    message: string,
    readonly raw: string | null,
    readonly kind: "invalid" | "unavailable",
  ) {
    super(message);
  }
}
export interface Backup {
  format: "risto-sala-backup";
  version: 1;
  clientId: string;
  exportedAt: string;
  payload: AppState;
}
export const backupText = (state: AppState) =>
  JSON.stringify(
    {
      format: "risto-sala-backup",
      version: 1,
      clientId: restaurantConfig.id,
      exportedAt: new Date().toISOString(),
      payload: state,
    } satisfies Backup,
    null,
    2,
  );
export function parseBackup(raw: string): Backup {
  const value = JSON.parse(raw);
  if (value?.format !== "risto-sala-backup" || value.version !== 1)
    throw Error("Formato o versione del backup non supportata.");
  if (value.clientId !== restaurantConfig.id)
    throw Error(
      "Questo backup appartiene a un altro ristorante. Nessun dato è stato importato.",
    );
  validateArchive(value.payload, false);
  return { ...value, payload: migrate(value.payload) };
}
function migrate(state: AppState): AppState {
  const result = initializeLayouts(
    initializeOperations(
      migrateDemoOccupancy({
        ...structuredClone(state),
        room: state.room ?? createDefaultRoom(),
      }),
    ),
  );
  validateArchive(result);
  return JSON.parse(JSON.stringify(result));
}
export function downloadText(
  name: string,
  value: string,
  type = "application/json",
) {
  const url = URL.createObjectURL(new Blob([value], { type })),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Every mutating path is owned by the same session and fenced against stale archives. */
export class ArchiveRepository {
  readonly key = restaurantConfig.storageKey;
  private expectedRaw: string | null | undefined;
  private generation: number;
  private writable = false;
  private migrationOriginal?: string;
  error = "";
  constructor(
    private storage: Storage,
    private lease: SessionLease,
  ) {
    this.generation = lease.generation;
  }
  private assert() {
    this.lease.assert();
    if (this.generation !== this.lease.generation)
      throw Error(
        "Sessione scaduta: riapri Sala per rileggere i dati aggiornati.",
      );
  }
  private current() {
    this.assert();
    return this.storage.getItem(this.key);
  }
  private fence() {
    const raw = this.current();
    if (this.expectedRaw === undefined || raw !== this.expectedRaw)
      throw Error(
        "L’archivio è cambiato fuori da questa sessione. Esporta le modifiche non salvate e ricarica Sala.",
      );
    return raw;
  }
  load(): AppState {
    let raw: string | null;
    try {
      raw = this.current();
      this.expectedRaw = raw;
    } catch (error) {
      throw new ArchiveError(
        `Archivio non accessibile: ${(error as Error).message}`,
        null,
        "unavailable",
      );
    }
    if (raw === null) {
      this.writable = true;
      return migrate(createDemo());
    }
    try {
      const value = JSON.parse(raw);
      validateArchive(value, false);
      const migrated = migrate(value);
      this.writable = true;
      if (JSON.stringify(migrated) !== raw) this.migrationOriginal = raw;
      return migrated;
    } catch (error) {
      throw new ArchiveError(
        `Impossibile aprire l’archivio: ${(error as Error).message}`,
        raw,
        "invalid",
      );
    }
  }
  save(state: AppState): boolean {
    try {
      if (!this.writable)
        throw Error(
          "Archivio in recupero: le scritture operative sono sospese.",
        );
      this.fence();
      validateArchive(state);
      const raw = JSON.stringify(state);
      this.assert();
      if (
        this.migrationOriginal !== undefined &&
        this.storage.getItem(`${this.key}:before-v15`) === null
      ) {
        this.assert();
        this.storage.setItem(`${this.key}:before-v15`, this.migrationOriginal);
      }
      this.assert();
      this.storage.setItem(this.key, raw);
      this.migrationOriginal = undefined;
      this.expectedRaw = raw;
      this.error = "";
      return true;
    } catch (error) {
      this.error = (error as Error).message;
      return false;
    }
  }
  readView(): { date: string; time: number } | null {
    try {
      this.assert();
      const value = JSON.parse(
        this.storage.getItem(`${this.key}:view`) ?? "null",
      );
      return value &&
        /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
        Number.isInteger(value.time) &&
        value.time >= 0 &&
        value.time <= 2880
        ? value
        : null;
    } catch {
      return null;
    }
  }
  saveView(date: string, time: number) {
    try {
      this.assert();
      this.storage.setItem(`${this.key}:view`, JSON.stringify({ date, time }));
    } catch {
      /* Operational data are not affected by a failed view preference. */
    }
  }
  migrationRaw() {
    this.assert();
    return (
      this.storage.getItem(`${this.key}:before-v15`) ??
      this.migrationOriginal ??
      null
    );
  }
  recoveryRaw() {
    this.assert();
    return this.storage.getItem(`${this.key}:recovery`);
  }
  recoveryBackup() {
    const raw = this.recoveryRaw();
    if (raw === null) throw Error("Nessuna copia precedente disponibile.");
    const value = JSON.parse(raw);
    validateArchive(value, false);
    return backupText(migrate(value));
  }
  restore(raw: string): AppState {
    this.assert();
    const backup = parseBackup(raw);
    return this.replace(backup.payload);
  }
  private replace(state: AppState) {
    validateArchive(state);
    const old = this.fence();
    // Stop if the recovery copy cannot be made. The original must remain recoverable.
    if (old !== null) {
      this.assert();
      this.storage.setItem(`${this.key}:recovery`, old);
    }
    const wasWritable = this.writable;
    this.writable = true;
    if (!this.save(state)) {
      this.writable = wasWritable;
      throw Error(this.error);
    }
    return state;
  }
  reset() {
    return this.replace(migrate(createDemo()));
  }
}
const browserStorage: Storage = {
  get length() {
    return localStorage.length;
  },
  clear() {
    localStorage.clear();
  },
  key(index) {
    return localStorage.key(index);
  },
  getItem(key) {
    return localStorage.getItem(key);
  },
  setItem(key, value) {
    localStorage.setItem(key, value);
  },
  removeItem(key) {
    localStorage.removeItem(key);
  },
};
export const createRepository = () =>
  new ArchiveRepository(browserStorage, session);
