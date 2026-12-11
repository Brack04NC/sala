import type { AppState } from "./types";
import { stamp } from "./time";
import { validateRoom, roomOf } from "./room";
import { validLayout } from "./geometry";
import { validateBookings } from "./engine";
import { matchesTableProfile, tableModelError } from "./inventory";

const object = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const unique = (v: string[]) => new Set(v).size === v.length;
const statuses = new Set([
  "pending",
  "confirmed",
  "arrived",
  "seated",
  "completed",
  "cancelled",
]);
const zones = new Set(["any", "window", "inner"]);
const sides = new Set(["north", "east", "south", "west"]);
function validateSeatingModes(value: unknown, tableIds: string[]) {
  if (
    value !== undefined &&
    (!object(value) ||
      Object.entries(value).some(
        ([id, mode]) => !tableIds.includes(id) ||
          (mode !== "long-sides" && mode !== "long-sides-with-head"),
      ))
  )
    throw Error("Disposizione delle sedute non valida.");
}
function booking(b: any) {
  if (
    !object(b) ||
    typeof b.id !== "string" ||
    !b.id ||
    typeof b.name !== "string" ||
    typeof b.notes !== "string" ||
    !Number.isInteger(b.guests) ||
    b.guests < 1 ||
    b.guests > 100 ||
    !statuses.has(b.status) ||
    !zones.has(b.zone) ||
    !finite(b.duration) ||
    b.duration < 15 ||
    b.duration > 480 ||
    !finite(b.reset) ||
    b.reset < 0 ||
    b.reset > 120 ||
    !strings(b.tables) ||
    !unique(b.tables) ||
    typeof b.date !== "string" ||
    typeof b.time !== "string"
  )
    throw Error("Prenotazione non valida.");
  if (b.keepTogether !== undefined && typeof b.keepTogether !== "boolean")
    throw Error("Preferenza Gruppo unito non valida.");
  if (b.splitSeating !== undefined && (
    b.splitSeating !== true || b.keepTogether || b.tables.length < 4 ||
    b.status === "pending" || b.status === "cancelled"
  ))
    throw Error("Assegnazione su due file non valida.");
  const startsAt = stamp(b.date, b.time);
  for (const key of ["seatedAt", "endedAt"])
    if (b[key] !== undefined && !finite(b[key]))
      throw Error("Istante del servizio non valido.");
  if (
    b.seatedAt !== undefined &&
    b.endedAt !== undefined &&
    b.endedAt < b.seatedAt
  )
    throw Error("La conclusione precede l’accomodamento.");
  if (
    b.previousReleaseAt !== undefined &&
    (!finite(b.previousReleaseAt) ||
      b.status !== "completed" ||
      b.endedAt === undefined ||
      b.previousReleaseAt < (b.seatedAt ?? startsAt) + b.reset * 60000 ||
      b.previousReleaseAt >= b.endedAt + b.reset * 60000)
  )
    throw Error("Istante di rilascio precedente non valido.");
  if (b.resizeFrom !== undefined && !strings(b.resizeFrom))
    throw Error("Riferimenti di composizione non validi.");
}
function table(t: any) {
  if (
    !object(t) ||
    typeof t.id !== "string" ||
    !t.id ||
    !["x", "y", "w", "h", "rotation", "seats"].every((k) => finite(t[k])) ||
    !Number.isInteger(t.seats) ||
    t.seats < 1 ||
    t.seats > 24 ||
    t.w < 30 ||
    t.h < 30 ||
    typeof t.locked !== "boolean" ||
    !zones.has(t.zone) ||
    !matchesTableProfile({
      w: t.w,
      h: t.h,
      seats: t.seats,
      seatProfile: t.seatProfile,
    })
  )
    throw Error("Tavolo non valido.");
}
function snapshot(s: any) {
  if (!object(s) || !Array.isArray(s.resources))
    throw Error("Istantanea storica non valida.");
  booking(s.booking);
  s.resources.forEach(resource);
  if (s.assemblies === undefined) return;
  if (!Array.isArray(s.assemblies))
    throw Error("Composizioni storiche non valide.");
  for (const group of s.assemblies) {
    if (
      !object(group) ||
      typeof group.id !== "string" ||
      typeof group.label !== "string" ||
      !Number.isInteger(group.capacity) ||
      group.capacity < 1 ||
      !strings(group.tableIds) ||
      group.tableIds.length < 2 ||
      !unique(group.tableIds) ||
      !Array.isArray(group.tables) ||
      group.tables.length !== group.tableIds.length ||
      group.tables.some(
        (member) =>
          !object(member) ||
          !group.tableIds.includes(member.id) ||
          !["x", "y", "w", "h", "seats", "rotation"].every((key) => finite(member[key])) ||
          member.w < 30 ||
          member.h < 30 ||
          !Number.isInteger(member.seats) ||
          member.seats < 1 ||
          member.seats > 24,
      ) ||
      !unique(group.tables.map((member) => member.id)) ||
      !Array.isArray(group.seatSlots) ||
      group.seatSlots.some(
        (slot) =>
          !object(slot) ||
          !group.tableIds.includes(slot.tableId) ||
          !finite(slot.x) ||
          !finite(slot.y) ||
          !sides.has(slot.side),
      )
    )
      throw Error("Composizione storica non valida.");
    validateSeatingModes(group.seating, group.tableIds);
  }
}
function resource(r: any) {
  if (
    !object(r) ||
    typeof r.id !== "string" ||
    typeof r.zoneName !== "string" ||
    typeof r.waiterName !== "string" ||
    !["seats", "x", "y", "w", "h", "rotation"].every((k) => finite(r[k]))
  )
    throw Error("Risorsa storica non valida.");
}
/** Strict at the boundary; optional legacy fields are migrated only after this check. */
export function validateArchive(
  value: unknown,
  domain = true,
): asserts value is AppState {
  const s = value as any;
  if (!object(s) || s.schema !== 1)
    throw Error(
      "Versione dell’archivio non supportata. Conserva una copia e usa una versione compatibile di Sala.",
    );
  if (
    !Number.isInteger(s.revision) ||
    s.revision < 0 ||
    !Array.isArray(s.tables) ||
    !Array.isArray(s.bookings) ||
    !Array.isArray(s.assemblies) ||
    !object(s.settings)
  )
    throw Error("Struttura dell’archivio non valida.");
  s.tables.forEach(table);
  s.bookings.forEach(booking);
  if (
    !unique(s.tables.map((t: any) => t.id)) ||
    !unique(s.bookings.map((b: any) => b.id))
  )
    throw Error("Identificativi duplicati.");
  if (s.retiredTables !== undefined) {
    if (!Array.isArray(s.retiredTables))
      throw Error("Inventario storico non valido.");
    s.retiredTables.forEach(table);
  }
  const ids = new Set(s.tables.map((t: any) => t.id));
  for (const b of s.bookings)
    if (
      !["completed", "cancelled"].includes(b.status) &&
      [...b.tables, ...(b.resizeFrom ?? [])].some((id: string) => !ids.has(id))
    )
      throw Error(`Tavolo mancante per ${b.name}.`);
  const groups = (items: any, known: Set<unknown>) => {
    if (!Array.isArray(items)) throw Error("Composizioni non valide.");
    const used = new Set<string>();
    for (const g of items) {
      if (
        !object(g) ||
        typeof g.id !== "string" ||
        typeof g.label !== "string" ||
        !strings(g.tableIds) ||
        !g.tableIds.length ||
        !unique(g.tableIds) ||
        !finite(g.capacity) ||
        g.capacity < 1 ||
        g.tableIds.some((id) => !known.has(id) || used.has(id))
      )
        throw Error("Composizione con riferimenti mancanti o duplicati.");
      validateSeatingModes(g.seating, g.tableIds);
      g.tableIds.forEach((id) => used.add(id));
    }
  };
  groups(s.assemblies, ids);
  if (
    typeof s.settings.name !== "string" ||
    !finite(s.settings.clearance) ||
    s.settings.clearance < 0 ||
    !finite(s.settings.duration) ||
    s.settings.duration < 15 ||
    !finite(s.settings.reset) ||
    s.settings.reset < 0
  )
    throw Error("Impostazioni operative non valide.");
  const tableModelIssue = tableModelError(
    s.settings,
    s.tables.some((table: { seatProfile?: string }) => table.seatProfile !== undefined),
  );
  if (tableModelIssue) throw Error(tableModelIssue);
  if (
    s.settings.zoneStripes !== undefined &&
    (!object(s.settings.zoneStripes) ||
      Object.values(s.settings.zoneStripes).some(
        (c) => typeof c !== "string" || (c !== "" && !/^#[\da-f]{6}$/i.test(c)),
      ))
  )
    throw Error("Colori delle bande non validi.");
  if (s.room !== undefined && validateRoom(s.room))
    throw Error("Planimetria non valida.");
  if (s.team !== undefined) {
    if (
      !object(s.team) ||
      typeof s.team.useZones !== "boolean" ||
      typeof s.team.useWaiters !== "boolean" ||
      !Array.isArray(s.team.zones) ||
      !Array.isArray(s.team.waiters)
    )
      throw Error("Organizzazione non valida.");
    for (const items of [s.team.zones, s.team.waiters])
      if (
        !unique(items.map((v: any) => v.id)) ||
        items.some(
          (v: any) =>
            !object(v) ||
            typeof v.id !== "string" ||
            typeof v.name !== "string",
        )
      )
        throw Error("Zone o camerieri non validi.");
    if (
      s.team.zones.some(
        (z: any) =>
          typeof z.color !== "string" || !/^#[\da-f]{6}$/i.test(z.color),
      ) ||
      s.team.waiters.some((w: any) => typeof w.active !== "boolean")
    )
      throw Error("Zone o camerieri non validi.");
  }
  if (s.history !== undefined) {
    if (!Array.isArray(s.history)) throw Error("Storico non valido.");
    for (const h of s.history) {
      if (
        !object(h) ||
        typeof h.id !== "string" ||
        typeof h.entityId !== "string" ||
        !finite(h.at) ||
        !finite(h.effectiveAt) ||
        !["booking", "table"].includes(h.target) ||
        !["imported", "created", "updated", "deleted", "restored"].includes(
          h.action,
        )
      )
        throw Error("Evento storico non valido.");
      for (const key of ["before", "after"]) if (h[key]) snapshot(h[key]);
      for (const key of ["tableBefore", "tableAfter"])
        if (h[key]) resource(h[key]);
    }
  }
  const frame = (f: any) => {
    if (!object(f) || !Array.isArray(f.positions))
      throw Error("Allestimento non valido.");
    if (
      !unique(f.positions.map((p: any) => p.id)) ||
      f.positions.some(
        (p: any) =>
          !object(p) ||
          typeof p.id !== "string" ||
          !["x", "y", "rotation"].every((k) => finite(p[k])),
      )
    )
      throw Error("Posizioni non valide.");
    const known = new Set(f.positions.map((p: any) => p.id));
    groups(f.assemblies, known);
    if (f.room !== undefined && validateRoom(f.room))
      throw Error("Planimetria storica non valida.");
    if (f.inventory !== undefined) {
      if (!Array.isArray(f.inventory))
        throw Error("Inventario allestimento non valido.");
      f.inventory.forEach(table);
    }
    if (f.layoutFrom !== undefined && !finite(f.layoutFrom))
      throw Error("Decorrenza non valida.");
    if (f.manualMoveIds !== undefined && !strings(f.manualMoveIds))
      throw Error("Autorizzazioni di spostamento non valide.");
  };
  if (s.defaultLayout) frame(s.defaultLayout);
  for (const key of ["serviceLayouts", "serviceTimeline"])
    if (s[key] !== undefined && !object(s[key]))
      throw Error("Archivio allestimenti non valido.");
  for (const f of Object.values(s.serviceLayouts ?? {})) frame(f);
  for (const [date, frames] of Object.entries(s.serviceTimeline ?? {}) as [
    string,
    any[],
  ][]) {
    stamp(date, 720);
    if (!Array.isArray(frames))
      throw Error("Sequenza allestimenti non valida.");
    let previous = -1;
    for (const f of frames) {
      frame(f);
      if (!Number.isInteger(f.from) || f.from < 0 || f.from <= previous)
        throw Error("Ordine degli allestimenti non valido.");
      previous = f.from;
    }
  }
  const geometry = validLayout(
    s.tables,
    s.assemblies,
    s.settings.clearance,
    roomOf(s),
  );
  if (geometry) throw Error(`Allestimento non valido: ${geometry}`);
  if (domain) {
    const bookingsError = validateBookings(s as unknown as AppState, -Infinity);
    if (bookingsError) throw Error(bookingsError);
  }
  if (s.layoutDate !== undefined) stamp(s.layoutDate, 720);
  if (s.layoutManualMoveIds !== undefined && !strings(s.layoutManualMoveIds))
    throw Error("Autorizzazioni di spostamento non valide.");
  if (
    s.layoutTime !== undefined &&
    (!Number.isInteger(s.layoutTime) || s.layoutTime < 0 || s.layoutTime > 2880)
  )
    throw Error("Ora visualizzata non valida.");
}
