import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, ProposalSearch } from "./types";
import { session } from "./session";

export function usePlanner(revision: number, date: string, time: number) {
  const current = useRef({ revision, date, time });
  current.current = { revision, date, time };
  const active = useRef<{
    worker: Worker;
    finish: (search: ProposalSearch | null) => void;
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
    async (
      state: AppState,
      targetDate: string,
      targetTime: number,
      targetBookingId?: string,
      searchMore?: boolean,
    ): Promise<ProposalSearch | null> => {
      cancel();
      session.assert();
      const generation = session.generation;
      const view = current.current;
      const worker = new Worker(
        new URL("./planner.worker.ts", import.meta.url),
        { type: "module" },
      );
      setBusy(true);
      return new Promise((resolve, reject) => {
        const task = { worker, finish: resolve };
        active.current = task;
        const finish = () => {
          if (active.current !== task) return false;
          worker.terminate();
          active.current = null;
          setBusy(false);
          return true;
        };
        const fail = () => {
          if (finish())
            reject(Error("Calcolo interrotto. I dati sono conservati; riprova."));
        };
        worker.onmessage = (event) => {
          if (!finish()) return;
          const c = current.current;
          if (
            !session.active ||
            session.generation !== generation ||
            c.revision !== (targetBookingId ? view.revision : state.revision) ||
            c.date !== (targetBookingId ? view.date : targetDate) ||
            c.time !== (targetBookingId ? view.time : targetTime)
          ) {
            resolve(null);
            return;
          }
          if (event.data.error) reject(Error(event.data.error));
          else resolve(event.data.search);
        };
        worker.onerror = fail;
        worker.onmessageerror = fail;
        try {
          worker.postMessage({
            id: generation,
            state,
            date: targetDate,
            time: targetTime,
            targetBookingId,
            searchMore,
          });
        } catch {
          fail();
        }
      });
    },
    [cancel],
  );
  return { run, cancel, busy };
}
