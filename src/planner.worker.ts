import { optimize } from "./engine";
import type { AppState } from "./types";
self.onmessage = (
  event: MessageEvent<{
    id: number;
    state: AppState;
    date: string;
    time: number;
  }>,
) => {
  const { id, state, date, time } = event.data;
  try {
    self.postMessage({ id, proposal: optimize(state, date, time) });
  } catch (error) {
    self.postMessage({ id, error: (error as Error).message });
  }
};
