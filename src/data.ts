import { restaurantConfig } from "./restaurant.config";
import type { AppState, Booking, Table } from "./types";
import { localDate } from "./engine";
import { createDefaultRoom } from "./room";
export function createDemo(date = localDate()): AppState {
  const tables: Table[] = Array.from({ length: 12 }, (_, i) => {
    const row = Math.floor(i / 4),
      col = i % 4;
    return {
      id: `T${i + 1}`,
      x: [100, 290, 640, 830][col],
      y: [225, 425, 625][row],
      w: row === 1 ? 100 : 70,
      h: 70,
      seats: row === 1 ? 4 : 2,
      rotation: 0,
      locked: false,
      zone: col === 0 || col === 3 ? "window" : "inner",
    };
  });
  const rows: Array<
    [string, number, string, string[], Booking["status"], number?]
  > = [
    ["Giulia Bianchi", 2, "19:00", ["T1"], "confirmed"],
    ["Marco Rossi", 4, "19:15", ["T5"], "confirmed"],
    ["Sofia Moretti", 2, "19:30", ["T4"], "arrived"],
    ["Luca Ferrari", 4, "20:00", ["T6"], "confirmed"],
    ["Anna Romano", 2, "20:15", ["T2"], "confirmed"],
    ["Davide Conti", 6, "20:30", [], "pending"],
    ["Elena Ricci", 2, "21:00", ["T3"], "confirmed"],
    ["Matteo Gallo", 4, "21:15", ["T6"], "confirmed", 60],
    ["Chiara Costa", 2, "22:00", ["T9"], "confirmed"],
    ["Alessandro Greco", 4, "22:30", ["T6"], "confirmed"],
  ];
  // T6 turns at 21:15 and 22:30, including the 15 minute reset.
  const bookings: Booking[] = rows.map(
    ([name, guests, time, ids, status, duration], i) => ({
      id: `demo-${i + 1}`,
      name,
      guests,
      time,
      date,
      tables: ids,
      status,
      duration: i === 3 ? 60 : (duration ?? 90),
      reset: 15,
      zone: "any",
      notes:
        i === 1
          ? "Anniversario. Un piccolo pensiero a fine cena."
          : i === 5
            ? "Cena tra amici. Preferibilmente un tavolo unico."
            : "",
    }),
  );
  // Keep a pair of 4-seat tables unused all evening, so the 6-person request has a feasible proposal.
  return {
    schema: 1,
    revision: 0,
    demoOccupancyVersion: 1,
    defaultLayout: {
      positions: tables.map(({ id, x, y, rotation }) => ({
        id,
        x,
        y,
        rotation,
      })),
      assemblies: [],
    },
    layoutDate: date,
    layoutTime: restaurantConfig.service.defaultView,
    serviceLayouts: {},
    tables,
    assemblies: [],
    bookings,
    room: createDefaultRoom(),
    settings: {
      name: restaurantConfig.name,
      clearance: 25,
      duration: 90,
      reset: 15,
    },
  };
}

/** Repair only the two unchanged, automatically seated examples from v1-v9. */
export function migrateDemoOccupancy(state: AppState): AppState {
  if (state.demoOccupancyVersion === 1) return state;
  let changed = false;
  const bookings = state.bookings.map((b) => {
    if (
      !["demo-1", "demo-2"].includes(b.id) ||
      b.status !== "seated" ||
      b.seatedAt !== undefined ||
      b.endedAt !== undefined
    )
      return b;
    const original = createDemo(b.date).bookings.find((o) => o.id === b.id)!;
    const keys: Array<keyof Booking> = [
      "name",
      "guests",
      "date",
      "time",
      "duration",
      "reset",
      "zone",
      "notes",
    ];
    if (
      keys.some((key) => b[key] !== original[key]) ||
      JSON.stringify(b.tables) !== JSON.stringify(original.tables)
    )
      return b;
    changed = true;
    return { ...b, status: "confirmed" as const };
  });
  return {
    ...state,
    demoOccupancyVersion: 1,
    bookings,
    revision: state.revision + (changed ? 1 : 0),
  };
}
