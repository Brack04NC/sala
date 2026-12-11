import { assessCirculation } from "./circulation";
import { bounds, configureSeating, envelope } from "./geometry";
import { forbiddenAreas } from "./room";
import type { Rect, RoomPlan, Table } from "./types";

export interface UsableSpace {
  area: number;
  zone?: Rect;
  reference?: Pick<Rect, "w" | "h">;
}

/** Physical footprint in square metres, counting each part of the floor once. */
export function occupiedArea(rectangles: readonly Rect[]): number {
  const edges = sortedEdges(rectangles.flatMap(({ x, w }) => [x, x + w]));
  let total = 0;
  for (let i = 1; i < edges.length; i++) {
    const left = edges[i - 1], right = edges[i];
    const vertical = rectangles.filter(({ x, w }) => x < right && x + w > left)
      .sort((a, b) => a.y - b.y);
    let height = 0, end = -Infinity;
    for (const { y, h } of vertical) {
      height += Math.max(0, y + h - Math.max(y, end));
      end = Math.max(end, y + h);
    }
    total += height * (right - left);
  }
  return total / 10000;
}

const sortedEdges = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

function emptyRectangles(room: RoomPlan, obstacles: Rect[], minimumHeight: number) {
  const clipped = obstacles.flatMap(({ x, y, w, h }) => {
    const left = Math.max(0, x), right = Math.min(room.w, x + w);
    const top = Math.max(0, y), bottom = Math.min(room.h, y + h);
    return left < right && top < bottom ? [{ left, right, top, bottom }] : [];
  });
  const xs = sortedEdges([0, room.w, ...clipped.flatMap(({ left, right }) => [left, right])]);
  const ys = sortedEdges([0, room.h, ...clipped.flatMap(({ top, bottom }) => [top, bottom])]);
  const xIndex = new Map(xs.map((x, i) => [x, i]));
  const yIndex = new Map(ys.map((y, i) => [y, i]));

  // The compressed cells follow obstacle edges, so a narrow usable strip cannot
  // be rounded away by a planning grid. Count intersections with a 2D difference array.
  const cells = ys.map(() => new Int32Array(xs.length));
  for (const { left, right, top, bottom } of clipped) {
    const x0 = xIndex.get(left)!, x1 = xIndex.get(right)!;
    const y0 = yIndex.get(top)!, y1 = yIndex.get(bottom)!;
    cells[y0][x0]++;
    cells[y0][x1]--;
    cells[y1][x0]--;
    cells[y1][x1]++;
  }
  const rowPrefix = cells.slice(0, -1).map((row, y) => {
    const prefix = new Int32Array(xs.length);
    for (let x = 0; x < xs.length - 1; x++) {
      row[x] += (row[x - 1] ?? 0) + (cells[y - 1]?.[x] ?? 0) - (cells[y - 1]?.[x - 1] ?? 0);
      prefix[x + 1] = prefix[x] + Number(row[x] > 0);
    }
    return prefix;
  });
  const blocked = (row: Int32Array, start: number, end: number) => row[end] > row[start];

  const rectangles: Rect[] = [];
  for (let top = 0; top < rowPrefix.length; top++) {
    const open = new Uint8Array(xs.length - 1).fill(1);
    for (let bottom = top; bottom < rowPrefix.length; bottom++) {
      const current = rowPrefix[bottom];
      for (let x = 0; x < open.length; x++) if (blocked(current, x, x + 1)) open[x] = 0;
      const height = ys[bottom + 1] - ys[top];
      if (height < minimumHeight) continue;

      for (let start = 0; start < open.length;) {
        if (!open[start]) { start++; continue; }
        let end = start + 1;
        while (end < open.length && open[end]) end++;
        if ((!top || blocked(rowPrefix[top - 1], start, end)) &&
            (bottom + 1 === rowPrefix.length || blocked(rowPrefix[bottom + 1], start, end)))
          rectangles.push({ x: xs[start], y: ys[top], w: xs[end] - xs[start], h: height });
        start = end;
      }
    }
  }
  return rectangles;
}

function withStandaloneSeats(t: Table, clearance: number) {
  const seats = configureSeating([t], [], undefined, clearance)[t.id];
  const furniture = t.seatProfile ? t : envelope(t, clearance);
  return { table: t, seats, footprint: bounds([furniture, ...seats]) };
}

function offsets(space: number, aisle: number) {
  return [...new Set([space / 2, Math.min(aisle, space), Math.max(0, space - aisle), 0, space])];
}

/** Largest verified continuous rectangular zone that fits a reference table with chairs. */
export function measureUsableSpace(
  room: RoomPlan,
  tables: Table[],
  seatsByTable: Readonly<Record<string, readonly Rect[]>>,
  clearance: number,
  guestPassage?: number,
  serviceAisle?: number,
): UsableSpace {
  // Use an extra copy of a real table model to measure floor capacity even when
  // every inventory table is already assigned. The inventory count stays separate.
  let candidateId = "reference";
  while (tables.some((table) => table.id === candidateId)) candidateId += "-";
  const base = tables.map((table) => withStandaloneSeats({ ...table, id: candidateId, x: 0, y: 0 }, clearance))
    .filter(({ table, seats }) => seats.length >= table.seats)
    .sort((a, b) => a.footprint.w * a.footprint.h - b.footprint.w * b.footprint.h)[0];
  if (!base) return { area: 0 };
  const { w, h } = base.footprint;
  const reference = { w, h };
  const turned = withStandaloneSeats({
    ...base.table, w: base.table.h, h: base.table.w, rotation: (base.table.rotation + 90) % 360,
  }, clearance);
  const orientations = w === h && base.table.seatProfile ? [base] : [base, turned];
  const obstacles = [
    ...forbiddenAreas(room),
    ...tables.map((table) => table.seatProfile ? table : envelope(table, clearance)),
    ...Object.values(seatsByTable).flat(),
  ];
  const zones = emptyRectangles(room, obstacles, Math.min(w, h))
    .filter((zone) => orientations.some(({ footprint }) => footprint.w <= zone.w && footprint.h <= zone.h))
    .sort((a, b) => b.w * b.h - a.w * a.h || a.y - b.y || a.x - b.x);

  // Verify a witness placement with its occupied chairs and keep every existing
  // seat in place. The access validator still permits routes through reserved
  // corridors, which the zone search excludes from furniture placement.
  const aisle = Math.max(guestPassage ?? 0, serviceAisle ?? 0);
  function canUse(zone: Rect) {
    if (!aisle) return true;
    for (const { table, seats, footprint } of orientations) {
      if (footprint.w > zone.w || footprint.h > zone.h) continue;
      const dxs = offsets(zone.w - footprint.w, aisle);
      const dys = offsets(zone.h - footprint.h, aisle);
      for (const dx of dxs) for (const dy of dys) {
        const x = zone.x + dx - footprint.x, y = zone.y + dy - footprint.y;
        const added = { ...table, x, y };
        const addedSeats = seats.map((seat) => ({ ...seat, x: seat.x + x, y: seat.y + y }));
        if (!assessCirculation(room, [...tables, added], { ...seatsByTable, [candidateId]: addedSeats },
          guestPassage ?? 0, serviceAisle ?? 0, { validateOnly: true }).error) return true;
      }
    }
    return false;
  }

  const zone = zones.find(canUse);
  return zone ? { area: zone.w * zone.h / 10000, zone, reference } : { area: 0, reference };
}
