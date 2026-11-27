import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, Proposal } from "./types";
import { session } from "./session";

export function usePlanner(revision: number, date: string, time: number) {
  const current = useRef({ revision, date, time });
  current.current = { revision, date, time };
  const active = useRef<{
    worker: Worker;
    finish: (proposal: Proposal | null) => void;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = useCallback(() => {
    const task = active.current;
    active.current = null;
    task?.worker.terminate();
    task?.finish(null);
    setBusy(false);
  }, []);
  useEffect(() => {
    cancel();
    return cancel;
  }, [revision, date, time, cancel]);
  const run = useCallback(
    (
      state: AppState,
      targetDate: string,
      targetTime: number,
    ): Promise<Proposal | null> => {
      cancel();
      session.assert();
      const generation = session.generation;
      const worker = new Worker(
        new URL("./planner.worker.ts", import.meta.url),
        { type: "module" },
      );
      setBusy(true);
      return new Promise((resolve, reject) => {
        const task = { worker, finish: resolve };
        active.current = task;
        worker.onmessage = (event) => {
          if (active.current !== task) return;
          worker.terminate();
          active.current = null;
          setBusy(false);
          const c = current.current;
          if (
            !session.active ||
            session.generation !== generation ||
            c.revision !== state.revision ||
            c.date !== targetDate ||
            c.time !== targetTime
          ) {
            resolve(null);
            return;
          }
          if (event.data.error) reject(Error(event.data.error));
          else resolve(event.data.proposal);
        };
        worker.onerror = () => {
          if (active.current !== task) return;
          cancel();
          reject(Error("Calcolo interrotto. I dati sono conservati; riprova."));
        };
        worker.postMessage({
          id: generation,
          state,
          date: targetDate,
          time: targetTime,
        });
      });
    },
    [cancel],
  );
  return { run, cancel, busy };
}
