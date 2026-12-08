import type { AppState, SeatProfile, Settings, Table, Zone } from "./types";
import {
  interval,
  protectedRoomTables,
  stamp,
  validateBookings,
  validateOperationalCirculation,
  validateSavedLayouts,
} from "./engine";
import { SEAT_WIDTH, validLayout } from "./geometry";
import { planRoomTables } from "./planner";
import { roomOf } from "./room";
import { refreshDefaultLayout } from "./layouts";

export type TableSpecification = NonNullable<Table["specification"]>;
const minimumTableModule = Math.ceil((SEAT_WIDTH * 3) / 2);
export const tableModelMeasurements = [
  { key: "tableModule", label: "Modulo del tavolo", min: minimumTableModule, max: 500 },
  { key: "guestPassage", label: "Passaggio ospiti", min: 1, max: 5000 },
  { key: "serviceAisle", label: "Corridoio di servizio", min: 1, max: 5000 },
] as const;
type TableModelSettings = Pick<
  Settings,
  (typeof tableModelMeasurements)[number]["key"]
>;

export function tableModelError(
  settings: TableModelSettings,
  required = false,
) {
  if (
    !required &&
    tableModelMeasurements.every(({ key }) => settings[key] === undefined)
  )
    return null;
  for (const { key, label, min, max } of tableModelMeasurements) {
    const value = settings[key];
    if (value === undefined)
      return "Configura modulo, passaggio ospiti e corridoio di servizio per usare i profili tavolo.";
    if (!Number.isInteger(value) || value < min || value > max)
      return `${label}: inserisci una misura intera tra ${min} e ${max} cm.`;
  }
  return null;
}

export const seatProfileLabels: Record<SeatProfile, string> = {
  square4: "Quadrato · 4 posti",
  rectangle6: "Rettangolare · 6 posti",
};

export function matchesTableProfile(
  table: Pick<Table, "w" | "h" | "seats" | "seatProfile">,
) {
  const { w, h, seats, seatProfile } = table;
  if (seatProfile === undefined) return true;
  const shorter = Math.min(w, h);
  if (!Number.isInteger(shorter) || shorter < minimumTableModule || shorter > 500)
    return false;
  if (seatProfile === "square4") return seats === 4 && w === h;
  return seatProfile === "rectangle6" && seats === 6 && Math.max(w, h) === shorter * 2;
}

function specificationDimensions(spec: TableSpecification) {
  const seats = spec.seats ?? 2;
  return {
    seats,
    w: spec.width ?? (seats <= 2 ? 70 : Math.ceil(seats / 2) * 50),
    h: spec.height ?? 70,
  };
}

export function tableDimensions(
  spec: TableSpecification,
  settings: TableModelSettings = {},
) {
  if (spec.seatProfile) {
    const issue = tableModelError(settings, true);
    if (issue) throw Error(issue);
    const module = settings.tableModule!;
    if (spec.seatProfile === "square4")
      return { seats: 4, w: module, h: module };
    if (spec.seatProfile === "rectangle6")
      return { seats: 6, w: 2 * module, h: module };
    throw Error("Profilo tavolo non valido.");
  }
  const { seats, w, h } = specificationDimensions(spec);
  if (!Number.isInteger(seats) || seats < 1 || seats > 24)
    throw Error(
      "Posti sedia: inserisci un intero da 1 a 24 oppure lascia vuoto per 2.",
    );
  if (![w, h].every((n) => Number.isFinite(n) && n >= 30 && n <= 1000))
    throw Error(
      "Misure tavolo: da 0,30 a 10 metri oppure lascia vuoto per le misure automatiche.",
    );
  if (Math.max(w, h) < Math.ceil(seats / 2) * 32)
    throw Error(
      "Le dimensioni sono insufficienti per disporre le sedute dichiarate. Aumenta il lato lungo o riduci i posti.",
    );
  return { seats, w: Math.round(w), h: Math.round(h) };
}

const quarterTurn = (rotation: number) => Math.abs(rotation % 180) === 90;

export function inventorySpecification(table: Table): TableSpecification {
  if (table.seatProfile)
    return {
      seatProfile: table.seatProfile,
      seats: table.seats,
      width: Math.max(table.w, table.h),
      height: Math.min(table.w, table.h),
    };
  if (table.specification) return table.specification;
  const rotated = quarterTurn(table.rotation);
  return {
    seats: table.seats,
    width: rotated ? table.h : table.w,
    height: rotated ? table.w : table.h,
  };
}

export function inventoryFootprint(
  spec: TableSpecification,
  table?: Table,
  settings?: TableModelSettings,
) {
  if (spec.seatProfile && table?.seatProfile === spec.seatProfile)
    return { seats: table.seats, w: table.w, h: table.h };
  const shape = tableDimensions(spec, settings);
  if (!table) return shape;
  const previous = specificationDimensions(inventorySpecification(table));
  const width = Math.round(previous.w),
    height = Math.round(previous.h);
  if (shape.w === width && shape.h === height)
    return { seats: shape.seats, w: table.w, h: table.h };

  // The planner can align the long side of a table independently of its specification.
  const sameOrder = width === table.w && height === table.h;
  const reverseOrder = width === table.h && height === table.w;
  const rotated =
    sameOrder === reverseOrder ? quarterTurn(table.rotation) : reverseOrder;
  return rotated ? { seats: shape.seats, w: shape.h, h: shape.w } : shape;
}

export function nextTableId(s: AppState) {
  const ids = [
    ...(s.retiredTables ?? []).map((t) => t.id),
    ...s.tables.map((t) => t.id),
    ...s.bookings.flatMap((b) => b.tables),
    ...(s.history ?? [])
      .filter((e) => e.target === "table")
      .map((e) => e.entityId),
  ];
  let index = 1;
  while (ids.includes(`T${index}`)) index++;
  return `T${index}`;
}
function check(state: AppState, date: string, time: number) {
  const error =
    validLayout(
      state.tables,
      state.assemblies,
      state.settings.clearance,
      roomOf(state),
    ) || validateOperationalCirculation(state) || validateBookings(state, stamp(date, time));
  if (error) throw Error(error);
  return state;
}
export function parkTable(state: AppState, table: Table): Table {
  const room = roomOf(state),
    c = state.settings.clearance;
  const existing = state.tables.some((candidate) => candidate.id === table.id);
  if (!existing) {
    const accessError = validateOperationalCirculation(state);
    if (accessError) throw Error(accessError);
  }
  const others = state.tables.filter((candidate) => candidate.id !== table.id);
  let firstCirculationError: string | null = null;
  const fits = (t: Table) => {
    const tables = [...others, t];
    if (validLayout(tables, state.assemblies, c, room)) return false;
    if (existing) return true;
    const error = validateOperationalCirculation({ ...state, tables });
    firstCirculationError ??= error;
    return !error;
  };
  if (fits(table)) return table;
  const candidates: Table[] = [];
  for (let y = c; y + table.h + c <= room.h; y += 25)
    for (let x = c; x + table.w + c <= room.w; x += 25)
      candidates.push({ ...table, x, y });
  candidates.sort(
    (a, b) =>
      Math.abs(a.x - table.x) +
      Math.abs(a.y - table.y) -
      Math.abs(b.x - table.x) -
      Math.abs(b.y - table.y),
  );
  const found = candidates.find(fits);
  if (!found)
    throw Error(
      firstCirculationError ?? "Nessuna posizione valida per questo tavolo. Modifica misure, disposizione o planimetria.",
    );
  return found;
}
export function addInventoryTable(
  state: AppState,
  spec: TableSpecification,
  zone: Zone,
  date: string,
  time: number,
): AppState {
  if (state.tables.length >= 60)
    throw Error("Questa versione supporta fino a 60 tavoli fisici.");
  const table: Table = {
    id: nextTableId(state),
    ...tableDimensions(spec, state.settings),
    ...(spec.seatProfile ? { seatProfile: spec.seatProfile } : {}),
    specification: spec.seatProfile
      ? { seatProfile: spec.seatProfile }
      : { ...spec },
    x: 100,
    y: 100,
    rotation: 0,
    locked: false,
    zone,
    ...(state.team?.zones.some((z) => z.id === zone)
      ? { serviceZoneId: zone }
      : {}),
  };
  const positioned = parkTable(state, table);
  return check(
    {
      ...state,
      tables: [...state.tables, positioned],
      revision: state.revision + 1,
    },
    date,
    time,
  );
}
export function updateInventoryTable(
  state: AppState,
  id: string,
  spec: TableSpecification,
  zone: Zone,
  date: string,
  time: number,
): AppState {
  const old = state.tables.find((t) => t.id === id);
  if (!old) throw Error("Tavolo non trovato.");
  const shape = inventoryFootprint(spec, old, state.settings),
    changed =
      old.seats !== shape.seats ||
      old.w !== shape.w ||
      old.h !== shape.h ||
      old.seatProfile !== spec.seatProfile;
  const dependent =
    changed &&
    state.bookings.find(
      (b) =>
        !["completed", "cancelled"].includes(b.status) &&
        (b.tables.includes(id) || b.resizeFrom?.includes(id)),
    );
  if (dependent)
    throw Error(
      `Il tavolo serve a ${dependent.name} (${dependent.date} ${dependent.time}). Riassegna prima: la composizione potrebbe non essere adatta dopo la modifica di posti o dimensioni.`,
    );
  if (changed && protectedRoomTables(state, date, time).has(id))
    throw Error(
      "Concludi l’occupazione o rimuovi il blocco prima di cambiare misure e posti.",
    );
  if (changed && state.assemblies.some((g) => g.tableIds.includes(id)))
    throw Error(
      "Separa la composizione prima di modificare misure e posti di questo tavolo.",
    );
  const { seatProfile: _oldProfile, ...unchanged } = old;
  const table = {
    ...unchanged,
    ...shape,
    zone,
    ...(spec.seatProfile ? { seatProfile: spec.seatProfile } : {}),
    specification: spec.seatProfile
      ? { seatProfile: spec.seatProfile }
      : { ...spec },
  };
  const positioned = changed ? parkTable(state, table) : table;
  return check(
    {
      ...state,
      tables: state.tables.map((t) => (t.id === id ? positioned : t)),
      revision: state.revision + 1,
    },
    date,
    time,
  );
}
export function removeInventoryTable(
  state: AppState,
  id: string,
  date: string,
  time: number,
): AppState {
  if (!state.tables.some((t) => t.id === id))
    throw Error("Tavolo non trovato.");
  const group = state.assemblies.find((g) => g.tableIds.includes(id)),
    ids = group?.tableIds ?? [id];
  const protectedIds = protectedRoomTables(state, date, time);
  if (ids.some((t) => protectedIds.has(t)))
    throw Error(
      "Il tavolo o la composizione è occupato o bloccato: non può essere rimosso.",
    );
  const booking = state.bookings.find(
    (b) =>
      b.status !== "cancelled" &&
      b.status !== "completed" &&
      (b.tables.includes(id) || b.resizeFrom?.includes(id)),
  );
  if (booking)
    throw Error(
      `Il tavolo serve a ${booking.name}. Riassegna o annulla la prenotazione prima di rimuoverlo.`,
    );
  let next: AppState = {
    ...state,
    tables: state.tables.filter((t) => t.id !== id),
    retiredTables: [
      ...(state.retiredTables ?? []),
      structuredClone(state.tables.find((t) => t.id === id)!),
    ],
    assemblies: state.assemblies.filter((g) => g.id !== group?.id),
    revision: state.revision + 1,
  };
  if (
    group &&
    validLayout(
      next.tables,
      next.assemblies,
      next.settings.clearance,
      roomOf(next),
    )
  ) {
    const otherFixed = new Set(
      state.tables.filter((t) => !ids.includes(t.id)).map((t) => t.id),
    );
    const tables =
      planRoomTables(next, otherFixed) ?? planRoomTables(next, protectedIds);
    if (!tables)
      throw Error(
        "Serve spazio per separare e riposizionare i componenti restanti. Modifica prima la disposizione.",
      );
    next = { ...next, tables };
  }
  return check(next, date, time);
}
/** A draft cannot overwrite bookings or metadata changed while it was open. */
export function applyInventoryDraft(
  state: AppState,
  draft: AppState,
  baseRevision: number,
  date: string,
  time: number,
): AppState {
  if (state.revision !== baseRevision)
    throw Error(
      "La sala è cambiata. Scarta la bozza e ripeti le modifiche sui dati aggiornati.",
    );
  if (new Set(draft.tables.map((t) => t.id)).size !== draft.tables.length)
    throw Error("Codici tavolo duplicati.");
  // Recheck every removal against the operational state, not just the draft.
  for (const t of state.tables)
    if (!draft.tables.some((d) => d.id === t.id))
      removeInventoryTable(state, t.id, date, time);
  const protectedIds = protectedRoomTables(state, date, time);
  for (const old of state.tables) {
    const table = draft.tables.find((t) => t.id === old.id);
    if (!table) continue;
    if (
      protectedIds.has(old.id) &&
      (old.x !== table.x ||
        old.y !== table.y ||
        old.w !== table.w ||
        old.h !== table.h ||
        old.seats !== table.seats ||
        old.seatProfile !== table.seatProfile)
    )
      throw Error("La bozza modifica un tavolo occupato o bloccato.");
  }
  for (const table of draft.tables) {
    if (
      !Number.isInteger(table.seats) ||
      table.seats < 1 ||
      table.seats > 24 ||
      ![table.x, table.y, table.w, table.h].every(Number.isFinite) ||
      table.w < 30 ||
      table.h < 30 ||
      !matchesTableProfile(table)
    )
      throw Error("Misure o capienza del tavolo non valide.");
    if (!table.seatProfile) continue;
    const old = state.tables.find((candidate) => candidate.id === table.id);
    const expected =
      old?.seatProfile === table.seatProfile
        ? old
        : tableDimensions({ seatProfile: table.seatProfile }, state.settings);
    if (Math.min(table.w, table.h) !== Math.min(expected.w, expected.h))
      throw Error("Le misure del tavolo non corrispondono al profilo selezionato.");
  }
  for (const old of state.tables) {
    const t = draft.tables.find((t) => t.id === old.id);
    if (
      t &&
      (t.seats !== old.seats ||
        t.w !== old.w ||
        t.h !== old.h ||
        t.seatProfile !== old.seatProfile)
    )
      updateInventoryTable(
        state,
        old.id,
        inventorySpecification(t),
        t.zone,
        date,
        time,
      );
  }
  const next = refreshDefaultLayout(
    state,
    check(
      {
        ...state,
        retiredTables: structuredClone(
          draft.retiredTables ?? state.retiredTables ?? [],
        ),
        tables: structuredClone(draft.tables),
        assemblies: structuredClone(draft.assemblies),
        revision: state.revision + 1,
      },
      date,
      time,
    ),
  );
  const error = validateSavedLayouts(next, date, time);
  if (error) throw Error(error);
  return next;
}
