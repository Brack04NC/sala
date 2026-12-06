import { optimizeAlternatives } from "./engine";
import type { AppState } from "./types";
self.onmessage = (
  event: MessageEvent<{
    id: number;
    state: AppState;
    date: string;
    time: number;
    targetBookingId?: string;
  }>,
) => {
  const { id, state, date, time, targetBookingId } = event.data;
  try {
    self.postMessage({ id, search: optimizeAlternatives(state, date, time, targetBookingId) });
  } catch (error) {
    self.postMessage({ id, error: (error as Error).message });
  }
};
