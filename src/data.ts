import { restaurantConfig } from "./restaurant.config";
import type { AppState, Assembly, Booking, RoomPlan, Table } from "./types";
import { localDate, validateOperationalCirculation, validateSavedLayouts } from "./engine";
import { chooseAssemblySeating, configureSeating, validLayout } from "./geometry";

const tableModule = 66;
const clearance = 25;

const banquetX = 98;
const banquetY = 98;
const shortSide = tableModule;
const longSide = 2 * tableModule;
const smallTableX = 310;
const demoRoom: RoomPlan = {
  w: 700,
  h: 1000,
  elements: [
    { id: "north-door", kind: "door", label: "Porta superiore", side: "north", x: 595, y: 0, w: 100, h: 25, accessDepth: 100 },
    { id: "entry", kind: "door", label: "Ingresso", side: "south", x: 595, y: 975, w: 100, h: 25, accessDepth: 100 },
    { id: "column", kind: "column", label: "Colonna", x: 380, y: 480, w: 40, h: 40 },
    { id: "right-passage", kind: "passage", label: "Passaggio lato destro", x: 610, y: 0, w: 90, h: 1000 },
    { id: "banquet-turn", kind: "freezone", label: "Manovra", x: banquetX + shortSide, y: banquetY + shortSide, w: 48, h: 52 },
  ],
};

function demoTable(number: number, x: number, y: number, vertical = false): Table {
  const rectangle = number <= 9;
  const modules = rectangle ? 2 : 1;
  const seatProfile = rectangle ? "rectangle6" : "square4";
  return {
    id: `T${number}`,
    x,
    y,
    w: (vertical ? 1 : modules) * tableModule,
    h: (vertical ? modules : 1) * tableModule,
    seats: rectangle ? 6 : 4,
    rotation: vertical ? 90 : 0,
    locked: false,
    zone: "inner",
    seatProfile,
    specification: { seatProfile },
  };
}

export function migrateDemoRoom(state: AppState): AppState {
  const { room } = state;
  if (!room || room.w !== demoRoom.w || room.h !== demoRoom.h) return state;
  const oldElements: RoomPlan["elements"] = [
    ...demoRoom.elements.map((element) => element.id === "right-passage"
      ? { ...element, label: "Passaggio lato armadio", x: 560 }
      : element),
    { id: "wardrobe", kind: "fixed", label: "Armadio", x: 650, y: 400, w: 50, h: 200 },
  ];
  if (room.elements.length !== oldElements.length || !oldElements.every((expected) => {
    const element = room.elements.find(({ id }) => id === expected.id);
    return element && Object.keys(expected).length === Object.keys(element).length &&
      Object.entries(expected).every(([key, value]) => element[key as keyof typeof element] === value);
  })) return state;
  const next = { ...state, room: structuredClone(demoRoom), revision: state.revision + 1 };
  if (validLayout(next.tables, next.assemblies, next.settings.clearance, next.room) ||
      validateOperationalCirculation(next) || validateSavedLayouts(next)) return state;
  return next;
}

export function createDemo(date = localDate()): AppState {
  const room = structuredClone(demoRoom);
  const tables: Table[] = [];
  function placeRow(x: number, y: number, tableNumbers: number[], vertical = false) {
    for (const number of tableNumbers) {
      const table = demoTable(number, x, y, vertical);
      tables.push(table);
      if (vertical) y += table.h;
      else x += table.w;
    }
  }
  placeRow(banquetX, banquetY, [1, 2, 3, 4, 5, 6], true);
  placeRow(banquetX + shortSide, banquetY, [7, 8, 9]);
  const banquet: Assembly = {
    id: "demo-banquet-l",
    label: "Tavolata a L",
    tableIds: tables.map((table) => table.id),
    capacity: 0,
    seating: {
      T2: "long-sides", T3: "long-sides", T4: "long-sides", T5: "long-sides",
      T6: "long-sides-with-head", T8: "long-sides", T9: "long-sides",
    },
  };
  placeRow(smallTableX, 310, [10, 11, 12]);
  placeRow(smallTableX, 542, [13, 14, 15]);
  placeRow(smallTableX, 754, [16, 17, 18]);
  tables.push(demoTable(19, smallTableX + longSide, 754 + shortSide));
  const upper: Assembly = { id: "demo-upper", label: "Tavolata alta", tableIds: ["T10", "T11", "T12"], capacity: 0 };
  const center: Assembly = { id: "demo-center", label: "Tavolata centrale", tableIds: ["T13", "T14", "T15"], capacity: 0 };
  const lower: Assembly = { id: "demo-lower", label: "Tavolata bassa", tableIds: ["T16", "T17", "T18", "T19"], capacity: 0 };
  const assemblies = [banquet, upper, center, lower];
  const chairs = configureSeating(tables, assemblies, room, clearance);
  for (const assembly of assemblies)
    assembly.capacity = assembly.tableIds.reduce((total, id) => total + chairs[id].length, 0);
  const examples: Array<
    [string, number, string, string[], Booking["status"]]
  > = [
    ["Giulia Bianchi", 45, "19:00", banquet.tableIds, "confirmed"],
    ["Marco Rossi", 6, "19:15", upper.tableIds, "confirmed"],
    ["Sofia Moretti", 6, "19:30", center.tableIds, "arrived"],
    ["Luca Ferrari", 8, "19:30", lower.tableIds, "confirmed"],
    ["Anna Romano", 4, "21:00", upper.tableIds, "confirmed"],
    ["Davide Conti", 36, "21:00", [], "pending"],
  ];
  const bookings = examples.map<Booking>(
    ([name, guests, time, ids, status], index) => ({
      id: `demo-${index + 1}`,
      name,
      guests,
      time,
      date,
      tables: [...ids],
      status,
      duration: 90,
      reset: 15,
      zone: "any",
      notes: "",
    }),
  );
  return {
    schema: 1,
    revision: 0,
    demoOccupancyVersion: 1,
    defaultLayout: {
      positions: tables.map(({ id, x, y, rotation }) => ({ id, x, y, rotation })),
      assemblies: structuredClone(assemblies),
    },
    layoutDate: date,
    layoutTime: restaurantConfig.service.defaultView,
    serviceLayouts: {},
    tables,
    assemblies,
    bookings,
    room,
    settings: {
      name: restaurantConfig.name,
      clearance,
      duration: 90,
      reset: 15,
      tableModule,
      guestPassage: 50,
      serviceAisle: 50,
    },
  };
}

/** A measured starting point for the two upper rows in this demonstration room. */
export function demoParallelBanquet(state: AppState): {
  tables: Table[];
  groups: Assembly[];
} | undefined {
  const { room } = state;
  if (!room || room.w !== demoRoom.w || room.h !== demoRoom.h || state.tables.length !== 19)
    return;
  // The configurable maneuver zone can change which seats fit in the first row.
  const fixedFeatures = demoRoom.elements.filter(({ id }) => id !== "banquet-turn");
  const currentFeatures = room.elements.filter(({ id }) => id !== "banquet-turn");
  const sameRoom = currentFeatures.length === fixedFeatures.length && fixedFeatures.every((original) => {
    const element = currentFeatures.find(({ id }) => id === original.id);
    return element && element.kind === original.kind && element.x === original.x &&
      element.y === original.y && element.w === original.w && element.h === original.h &&
      element.side === original.side && element.accessDepth === original.accessDepth;
  });
  if (!sameRoom) return;

  const inventory = Array.from({ length: 19 }, (_, i) => state.tables.find(({ id }) => id === `T${i + 1}`));
  if (!inventory.every((table, i) => {
    const rectangular = i < 9;
    return table && table.seatProfile === (rectangular ? "rectangle6" : "square4") &&
      Math.min(table.w, table.h) === shortSide &&
      Math.max(table.w, table.h) === (rectangular ? longSide : shortSide);
  })) return;

  const positions = new Map<string, { x: number; y: number; vertical: boolean }>();
  for (let i = 0; i < 8; i++)
    positions.set(`T${i + 1}`, { x: 8 + (i % 4) * longSide, y: i < 4 ? banquetY : 310, vertical: false });
  positions.set("T9", { x: banquetX, y: 522, vertical: true });
  for (let i = 0; i < 3; i++)
    positions.set(`T${i + 10}`, { x: banquetX, y: 800 + i * shortSide, vertical: true });

  const tables = state.tables.map((table) => {
    const position = positions.get(table.id);
    if (!position) return table;
    const template = demoTable(Number(table.id.slice(1)), position.x, position.y, position.vertical);
    const { x, y, w, h, rotation } = template;
    return { ...table, x, y, w, h, rotation };
  });
  const rows: Assembly[] = [
    { id: "demo-banquet-row-1", label: "Prima tavolata alta", tableIds: ["T1", "T2", "T3", "T4"], capacity: 0 },
    { id: "demo-banquet-row-2", label: "Seconda tavolata alta", tableIds: ["T5", "T6", "T7", "T8"], capacity: 0 },
  ];
  return {
    tables,
    groups: rows.map((row) => chooseAssemblySeating(tables, rows, row.id, 24, room, state.settings.clearance)),
  };
}

const legacyOccupancy: Record<string, Pick<Booking, "name" | "guests" | "time" | "notes"> & { tableId: string }> = {
  "demo-1": { name: "Giulia Bianchi", guests: 2, time: "19:00", notes: "", tableId: "T1" },
  "demo-2": {
    name: "Marco Rossi", guests: 4, time: "19:15",
    notes: "Anniversario. Un piccolo pensiero a fine cena.", tableId: "T5",
  },
};

/** Repair only the two unchanged, automatically seated examples from v1-v9. */
export function migrateDemoOccupancy(state: AppState): AppState {
  if (state.demoOccupancyVersion === 1) return state;
  let changed = false;
  const bookings = state.bookings.map((b) => {
    const original = Object.hasOwn(legacyOccupancy, b.id) ? legacyOccupancy[b.id] : undefined;
    if (
      !original || b.status !== "seated" || b.seatedAt !== undefined ||
      b.endedAt !== undefined || b.name !== original.name ||
      b.guests !== original.guests || b.time !== original.time ||
      b.notes !== original.notes || b.duration !== 90 || b.reset !== 15 ||
      b.zone !== "any" || b.tables.length !== 1 || b.tables[0] !== original.tableId
    ) return b;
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
