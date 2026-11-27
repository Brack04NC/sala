import { restaurantConfig } from "./restaurant.config";

export type SessionStatus =
  | "idle"
  | "checking"
  | "active"
  | "blocked"
  | "unsupported";
export interface SessionLease {
  readonly active: boolean;
  readonly generation: number;
  assert(): void;
}
export class ExclusiveSession implements SessionLease {
  status: SessionStatus = "idle";
  generation = 0;
  error = "";
  private releaseLock?: () => void;
  private listeners = new Set<() => void>();
  private attempt = 0;
  constructor(
    private manager: LockManager | undefined,
    readonly name: string,
  ) {}
  get active() {
    return this.status === "active" && !!this.releaseLock;
  }
  assert() {
    if (!this.active)
      throw Error(
        "Questa scheda non possiede il controllo esclusivo. Premi Riprova nella schermata di blocco.",
      );
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private emit(status: SessionStatus) {
    this.status = status;
    this.listeners.forEach((listener) => listener());
  }
  async acquire(): Promise<boolean> {
    if (this.active) return true;
    if (this.status === "checking") return false;
    if (!this.manager) {
      this.error =
        "Questo browser non supporta il controllo esclusivo necessario. Apri Sala con un browser aggiornato in HTTPS (oppure localhost).";
      this.emit("unsupported");
      return false;
    }
    const attempt = ++this.attempt;
    this.emit("checking");
    return new Promise((resolve) => {
      void Promise.resolve()
        .then(() =>
          this.manager!.request(
            this.name,
            { mode: "exclusive", ifAvailable: true },
            async (lock) => {
              if (attempt !== this.attempt) {
                resolve(false);
                return;
              }
              if (!lock) {
                this.emit("blocked");
                resolve(false);
                return;
              }
              this.generation++;
              const held = new Promise<void>((release) => {
                this.releaseLock = release;
              });
              this.emit("active");
              resolve(true);
              await held;
            },
          ),
        )
        .catch((error) => {
          if (attempt === this.attempt) {
            this.releaseLock = undefined;
            this.error = String(error);
            this.emit("unsupported");
          }
          resolve(false);
        });
    });
  }
  release() {
    ++this.attempt;
    ++this.generation;
    const release = this.releaseLock;
    this.releaseLock = undefined;
    this.emit("blocked");
    release?.();
  }
}
export const session = new ExclusiveSession(
  typeof navigator === "undefined" ? undefined : navigator.locks,
  `sala:archive:${restaurantConfig.storageKey}`,
);
