import type { Assembly, Rect, RoomPlan, Table } from "./types";
import { DEFAULT_ROOM, forbiddenAreas } from "./room";
export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w - 0.01 &&
  a.x + a.w > b.x + 0.01 &&
  a.y < b.y + b.h - 0.01 &&
  a.y + a.h > b.y + 0.01;
export const envelope = (r: Rect, c: number): Rect => ({
  x: r.x - c,
  y: r.y - c,
  w: r.w + 2 * c,
  h: r.h + 2 * c,
});
/** Real seat footprints on the two long edges, rotated with the table. */
export function seatingSlots(t: Table): Rect[] {
  const horizontal = t.w === t.h ? t.rotation % 180 === 0 : t.w > t.h;
  const length = horizontal ? t.w : t.h;
  const seatWidth = 26;
  const counts = [Math.floor(t.seats / 2), Math.ceil(t.seats / 2)];
  return counts.flatMap((count, side) =>
    Array.from({ length: count }, (_, i) => {
      // Use the full edge if the usual margins push adjacent chairs together.
      const along =
        length / (count + 1) >= seatWidth
          ? (length * (i + 1)) / (count + 1)
          : (length * (i + 0.5)) / count;
      return horizontal
        ? {
            x: t.x + along - seatWidth / 2,
            y: t.y + (side ? t.h + 3 : -19),
            w: seatWidth,
            h: 16,
          }
        : {
            x: t.x + (side ? t.w + 3 : -19),
            y: t.y + along - seatWidth / 2,
            w: 16,
            h: seatWidth,
          };
    }),
  );
}
export function seatingCapacity(tables: Table[]): number {
  return tables.reduce(
    (sum, t) =>
      sum +
      seatingSlots(t).filter(
        (seat) =>
          !tables.some((other) => other.id !== t.id && intersects(seat, other)),
      ).length,
    0,
  );
}
export function bounds(tables: Table[]): Rect {
  const x = Math.min(...tables.map((t) => t.x)),
    y = Math.min(...tables.map((t) => t.y));
  return {
    x,
    y,
    w: Math.max(...tables.map((t) => t.x + t.w)) - x,
    h: Math.max(...tables.map((t) => t.y + t.h)) - y,
  };
}
export function validLayout(
  tables: Table[],
  assemblies: Assembly[],
  clearance: number,
  room: RoomPlan = DEFAULT_ROOM,
): string | null {
  const seen = new Set<string>();
  for (const g of assemblies) {
    if (g.tableIds.length < 2)
      return "Una composizione richiede almeno due tavoli.";
    for (const id of g.tableIds) {
      if (seen.has(id)) return "Un tavolo appartiene a due composizioni.";
      if (!tables.some((t) => t.id === id))
        return "Tavolo della composizione mancante.";
      seen.add(id);
    }
    if (
      g.capacity >
      seatingCapacity(tables.filter((t) => g.tableIds.includes(t.id)))
    )
      return "La capienza della composizione supera le sedute utilizzabili.";
  }
  const obstacles = forbiddenAreas(room);
  for (const t of tables) {
    const box = envelope(t, clearance);
    if (
      box.x < 0 ||
      box.y < 0 ||
      box.x + box.w > room.w ||
      box.y + box.h > room.h
    )
      return `${t.id}: spazio insufficiente per le sedute dentro la sala.`;
    for (const o of obstacles)
      if (intersects(box, o))
        return `${t.id}: ingombro su ${o.label.toLowerCase()}.`;
  }
  for (let i = 0; i < tables.length; i++)
    for (let j = i + 1; j < tables.length; j++) {
      const a = tables[i],
        b = tables[j];
      const same = assemblies.some(
        (g) => g.tableIds.includes(a.id) && g.tableIds.includes(b.id),
      );
      if (intersects(a, b))
        return `${a.id} e ${b.id}: i piani dei tavoli si sovrappongono.`;
      if (!same && intersects(envelope(a, clearance), envelope(b, clearance)))
        return `${a.id} e ${b.id}: spazio insufficiente tra le sedute.`;
    }
  for (const g of assemblies) {
    const ts = tables.filter((t) => g.tableIds.includes(t.id));
    const connected = new Set([ts[0]?.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const a of ts)
        if (connected.has(a.id))
          for (const b of ts) {
            const adjacent =
              ((Math.abs(a.x + a.w - b.x) < 1 ||
                Math.abs(b.x + b.w - a.x) < 1) &&
                Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0) ||
              ((Math.abs(a.y + a.h - b.y) < 1 ||
                Math.abs(b.y + b.h - a.y) < 1) &&
                Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0);
            if (adjacent && !connected.has(b.id)) {
              connected.add(b.id);
              changed = true;
            }
          }
    }
    if (connected.size !== ts.length)
      return "I tavoli di una composizione devono essere affiancati.";
  }
  return null;
}
