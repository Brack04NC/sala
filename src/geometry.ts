import type { Assembly, Rect, RoomPlan, Table, WallSide } from "./types";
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
export interface SeatSlot extends Rect {
  id: string;
  side: WallSide;
}
type SeatingMode = "long-sides" | "long-sides-with-head";
const sides: WallSide[] = ["north", "east", "south", "west"];
export const SEAT_WIDTH = 44;
const SEAT_DEPTH = 45;
const SEAT_GAP = 3;
const horizontal = (side: WallSide) => side === "north" || side === "south";

/** Portion of a's edge in contact with b, in room coordinates. */
export function sharedEdge(a: Rect, b: Rect) {
  const edges: Array<[WallSide, number, number]> = [
    ["north", a.y, b.y + b.h],
    ["east", a.x + a.w, b.x],
    ["south", a.y + a.h, b.y],
    ["west", a.x, b.x + b.w],
  ];
  for (const [side, first, second] of edges) {
    if (Math.abs(first - second) >= 1) continue;
    const alongX = horizontal(side);
    const from = alongX ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const to = alongX
      ? Math.min(a.x + a.w, b.x + b.w)
      : Math.min(a.y + a.h, b.y + b.h);
    if (to - from > 0.01) return { side, from, to };
  }
  return null;
}

/** Original furniture profiles keep their saved seat arrangement. */
function legacySlots(t: Table): SeatSlot[] {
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
      const direction: WallSide = horizontal
        ? side ? "south" : "north"
        : side ? "east" : "west";
      const rect = horizontal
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
      return { ...rect, id: `${t.id}-${direction}-${i}`, side: direction };
    }),
  );
}

function isLongSide(t: Table, side: WallSide) {
  return horizontal(side) === (t.w > t.h);
}

function joinedShortSides(t: Table, neighbors: Table[]) {
  return new Set(neighbors.flatMap((other) => {
    const edge = other.id !== t.id && sharedEdge(t, other);
    return edge && !isLongSide(t, edge.side) ? [edge.side] : [];
  }));
}

function exposedHead(t: Table, neighbors: Table[]) {
  const joins = joinedShortSides(t, neighbors);
  if (joins.size !== 1) return undefined;
  return sides.find((side) => !isLongSide(t, side) && !joins.has(side));
}

function sideSeats(t: Table, side: WallSide, mode?: SeatingMode, head?: WallSide) {
  if (t.seatProfile === "square4") return 1;
  if (mode) return isLongSide(t, side) ? 3 : side === head ? 1 : 0;
  return isLongSide(t, side) ? 2 : 1;
}

function axis(r: Rect, side: WallSide) {
  const start = horizontal(side) ? r.x : r.y;
  return { start, length: horizontal(side) ? r.w : r.h };
}

function chair(
  t: Table,
  side: WallSide,
  index: number,
  center: number,
  clearance: number,
): SeatSlot {
  const depth = Math.max(SEAT_DEPTH, clearance - SEAT_GAP);
  const start = center - SEAT_WIDTH / 2;
  const id = `${t.id}-${side}-${index}`;
  if (horizontal(side))
    return {
      id, side, x: start,
      y: side === "north" ? t.y - depth - SEAT_GAP : t.y + t.h + SEAT_GAP,
      w: SEAT_WIDTH, h: depth,
    };
  return {
    id, side, y: start,
    x: side === "west" ? t.x - depth - SEAT_GAP : t.x + t.w + SEAT_GAP,
    w: depth, h: SEAT_WIDTH,
  };
}

function profileSlots(t: Table, mode: SeatingMode | undefined, clearance: number, head?: WallSide) {
  return sides.flatMap((side) => {
    const count = sideSeats(t, side, mode, head);
    const { start, length } = axis(t, side);
    return Array.from({ length: count }, (_, index) => {
      const center = start + length * (index + 0.5) / count;
      return { t, side, index, center, slot: chair(t, side, index, center, clearance) };
    });
  });
}

function alongObstructions(slot: Rect, side: WallSide, obstacles: Rect[]) {
  const across = horizontal(side) ? "west" : "north";
  const footprint = axis(slot, across);
  return obstacles.flatMap((obstacle) => {
    const barrier = axis(obstacle, across);
    return footprint.start < barrier.start + barrier.length && footprint.start + footprint.length > barrier.start
      ? [axis(obstacle, side)]
      : [];
  });
}

function packedCenters(low: number, high: number, blocked: Array<{ start: number; length: number }>, limit: number) {
  const half = SEAT_WIDTH / 2;
  const result: number[] = [];
  let next = low;
  for (const { start, length } of [...blocked].sort((a, b) => a.start - b.start)) {
    while (result.length < limit && next <= high && next + half <= start) {
      result.push(next);
      next += SEAT_WIDTH;
    }
    next = Math.max(next, start + length + half);
  }
  while (result.length < limit && next <= high) {
    result.push(next);
    next += SEAT_WIDTH;
  }
  return result;
}

export function seatingSlots(t: Table, mode?: SeatingMode): Rect[] {
  if (t.seatProfile) return profileSlots(t, mode, 0).map(({ slot }) => slot);
  return legacySlots(t).map(({ x, y, w, h }) => ({ x, y, w, h }));
}

export function configureSeating(
  tables: Table[],
  assemblies: Assembly[],
  room?: RoomPlan,
  clearance = 0,
): Record<string, SeatSlot[]> {
  const groups = new Map(assemblies.flatMap((g) => g.tableIds.map((id) => [id, g] as const)));
  const slots = new Map<string, SeatSlot[]>();
  for (const t of tables) {
    const group = groups.get(t.id);
    const chairs = t.seatProfile ? [] : legacySlots(t).filter((seat) =>
      !tables.some((other) => other.id !== t.id && group?.tableIds.includes(other.id) && intersects(seat, other)),
    );
    slots.set(t.id, chairs);
  }
  if (!tables.some((t) => t.seatProfile)) return Object.fromEntries(slots);

  const obstructions = [
    ...tables,
    ...(room ? forbiddenAreas(room) : []),
    ...[...slots.values()].flat(),
  ];
  const inside = (seat: Rect) =>
    !room || (seat.x >= 0 && seat.y >= 0 && seat.x + seat.w <= room.w && seat.y + seat.h <= room.h);
  const fits = (seat: Rect) => inside(seat) &&
    !obstructions.some((obstruction) => intersects(seat, obstruction));
  const desired = tables
    .filter((t) => t.seatProfile)
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
    .flatMap((t) => {
      const mode = groups.get(t.id)?.seating?.[t.id];
      const head = mode === "long-sides-with-head" ? exposedHead(t, tables) : undefined;
      return profileSlots(t, mode, clearance, head);
    });
  const limits = (t: Table, side: WallSide) => {
    const { start, length } = axis(t, side);
    return { low: start + SEAT_WIDTH / 2, high: start + length - SEAT_WIDTH / 2 };
  };
  const accept = (tableId: string, seat: SeatSlot) => {
    slots.get(tableId)!.push(seat);
    obstructions.push(seat);
  };
  const missing = desired.filter(({ t, side, center, slot }) => {
    const { low, high } = limits(t, side);
    if (center < low || center > high || !fits(slot)) return true;
    accept(t.id, slot);
    return false;
  });
  for (const { t, side, index, center, slot } of missing) {
    const { low, high } = limits(t, side);
    const candidates = new Set([low, high]);
    for (const { start, length } of alongObstructions(slot, side, obstructions)) {
      candidates.add(start - SEAT_WIDTH / 2);
      candidates.add(start + length + SEAT_WIDTH / 2);
    }
    const replacement = [...candidates]
      .filter((candidate) => candidate >= low && candidate <= high)
      .sort((a, b) => Math.abs(a - center) - Math.abs(b - center) || a - b)
      .map((candidate) => chair(t, side, index, candidate, clearance))
      .find(fits);
    if (replacement) accept(t.id, replacement);
  }
  // A partial contact can leave enough room for both chairs if their spacing changes.
  // Try moving existing chairs only where preserving them leaves usable places empty.
  const visited = new Set<string>();
  for (const { t, side, slot } of missing) {
    const edgeKey = `${t.id}-${side}`;
    if (visited.has(edgeKey)) continue;
    visited.add(edgeKey);
    const edgeSlots = desired.filter((item) => item.t === t && item.side === side);
    const current = slots.get(t.id)!.filter((seat) => seat.side === side);
    if (current.length === edgeSlots.length) continue;
    const { low, high } = limits(t, side);
    if (!inside(chair(t, side, 0, low, clearance))) continue;
    const blocked = alongObstructions(slot, side, obstructions.filter((item) => !current.some((seat) => item === seat)));
    let best = current;
    let bestRetained = current.length;
    for (let mask = 0; mask < 2 ** current.length; mask++) {
      const retained = current.filter((_, index) => (mask & (1 << index)) !== 0);
      const remaining = edgeSlots.filter(({ slot }) => !retained.some((seat) => seat.id === slot.id));
      const packed = packedCenters(low, high, [...blocked, ...retained.map((seat) => axis(seat, side))], remaining.length);
      const proposed = [...retained, ...packed.map((center, i) => chair(t, side, remaining[i].index, center, clearance)).filter(inside)];
      if (proposed.length > best.length || (proposed.length === best.length && retained.length > bestRetained)) {
        best = proposed;
        bestRetained = retained.length;
      }
    }
    if (best === current) continue;
    slots.set(t.id, slots.get(t.id)!.filter((seat) => seat.side !== side));
    for (const seat of current) obstructions.splice(obstructions.indexOf(seat), 1);
    for (const seat of best) accept(t.id, seat);
  }
  return Object.fromEntries(slots);
}

export function seatingCapacity(
  tables: Table[],
  assemblies?: Assembly[],
  room?: RoomPlan,
  clearance = 0,
): number {
  // This form measures a proposed group. The layout form also accounts for its neighbors.
  const groups = assemblies ?? [{ id: "candidate", tableIds: tables.map((t) => t.id), capacity: 0, label: "" }];
  return Object.values(configureSeating(tables, groups, room, clearance))
    .reduce((sum, slots) => sum + slots.length, 0);
}

export function chooseAssemblySeating(
  tables: Table[],
  assemblies: Assembly[],
  groupId: string,
  guests: number,
  room?: RoomPlan,
  clearance = 0,
): Assembly {
  const group = assemblies.find((g) => g.id === groupId);
  if (!group) throw Error("Composizione non trovata.");
  const members = tables.filter((t) => group.tableIds.includes(t.id));
  const eligible = members.filter((t) => t.seatProfile === "rectangle6" && joinedShortSides(t, members).size);
  const eligibleHeads = eligible.filter((t) => exposedHead(t, tables));
  const { seating: previous, ...original } = group;
  const evaluate = (seating: Record<string, SeatingMode>) => {
    const modes = Object.entries(seating);
    const candidate: Assembly = { ...original, ...(modes.length ? { seating } : {}) };
    const result = configureSeating(tables, assemblies.map((g) => g.id === groupId ? candidate : g), room, clearance);
    if (modes.some(([id, mode]) => result[id].length !== (mode === "long-sides-with-head" ? 7 : 6))) return undefined;
    candidate.capacity = group.tableIds.reduce((total, id) => total + (result[id]?.length ?? 0), 0);
    return candidate;
  };
  let best = evaluate({})!;
  if (previous) {
    const preferred = Object.fromEntries(eligible.flatMap(({ id }) => {
      if (!previous[id]) return [];
      const mode = previous[id] === "long-sides-with-head" && eligibleHeads.some((t) => t.id === id)
        ? "long-sides-with-head" : "long-sides";
      return [[id, mode] as const];
    }));
    const keep = evaluate(preferred);
    if (keep) best = keep;
    else for (const [id, mode] of Object.entries(preferred)) {
      best = evaluate({ ...best.seating, [id]: mode }) ??
        evaluate({ ...best.seating, [id]: "long-sides" }) ?? best;
    }
  }
  const retained = best.seating ?? {};
  const modes: Array<[SeatingMode, Table[]]> = [["long-sides", eligible], ["long-sides-with-head", eligibleHeads]];
  for (const [mode, candidates] of modes) {
    while (best.capacity < guests) {
      const improved = candidates.filter(({ id }) =>
        mode === "long-sides" ? !best.seating?.[id] : best.seating?.[id] !== mode,
      )
        .map(({ id }) => ({ id, layout: evaluate({ ...best.seating, [id]: mode }) }))
        .filter((choice): choice is { id: string; layout: Assembly } =>
          Boolean(choice.layout && choice.layout.capacity > best.capacity),
        )
        .sort((a, b) => b.layout.capacity - a.layout.capacity || a.id.localeCompare(b.id, undefined, { numeric: true }))[0];
      if (!improved) break;
      best = improved.layout;
    }
  }
  if (best.capacity >= guests) {
    for (const id of Object.keys(best.seating ?? {})) {
      const { [id]: current, ...otherModes } = best.seating!;
      if (current === retained[id]) continue;
      const lighter = retained[id] ? { ...otherModes, [id]: retained[id] } : otherModes;
      let candidate = evaluate(lighter);
      if ((!candidate || candidate.capacity < guests) && current === "long-sides-with-head")
        candidate = evaluate({ ...otherModes, [id]: "long-sides" });
      if (candidate && candidate.capacity >= guests) best = candidate;
    }
  }
  return best;
}
export function bounds(rectangles: readonly Rect[]): Rect {
  const x = Math.min(...rectangles.map((rect) => rect.x)),
    y = Math.min(...rectangles.map((rect) => rect.y));
  return {
    x,
    y,
    w: Math.max(...rectangles.map((rect) => rect.x + rect.w)) - x,
    h: Math.max(...rectangles.map((rect) => rect.y + rect.h)) - y,
  };
}
export function validLayout(
  tables: Table[],
  assemblies: Assembly[],
  clearance: number,
  room: RoomPlan = DEFAULT_ROOM,
): string | null {
  const seen = new Set<string>();
  const profiled = tables.some((t) => t.seatProfile);
  const seats = profiled ? configureSeating(tables, assemblies, room, clearance) : undefined;
  for (const g of assemblies) {
    if (g.tableIds.length < 2)
      return "Una composizione richiede almeno due tavoli.";
    for (const id of g.tableIds) {
      if (seen.has(id)) return "Un tavolo appartiene a due composizioni.";
      if (!tables.some((t) => t.id === id))
        return "Tavolo della composizione mancante.";
      seen.add(id);
    }
    const members = tables.filter((t) => g.tableIds.includes(t.id));
    const modes = Object.entries(g.seating ?? {});
    if (modes.some(([id]) => {
      const t = members.find((member) => member.id === id);
      return t?.seatProfile !== "rectangle6" || !joinedShortSides(t, members).size;
    })) return "I posti 3+3 richiedono un tavolo rettangolare unito per la testata.";
    if (modes.some(([id, mode]) => mode === "long-sides-with-head" && seats?.[id]?.length !== 7))
      return "La disposizione 3+3 con capotavola richiede una testata libera e spazio per sette sedute.";
    if (modes.some(([id, mode]) => mode === "long-sides" && seats?.[id]?.length !== 6))
      return "La disposizione 3+3 richiede spazio per tutte e sei le sedute.";
    const capacity = seats
      ? g.tableIds.reduce((total, id) => total + seats[id].length, 0)
      : seatingCapacity(members);
    if (g.capacity > capacity)
      return "La capienza della composizione supera le sedute utilizzabili.";
  }
  const obstacles = forbiddenAreas(room);
  for (const t of tables) {
    const box = t.seatProfile ? t : envelope(t, clearance);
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
    if (t.seatProfile && !seen.has(t.id) && seats![t.id].length < t.seats)
      return `${t.id}: spazio insufficiente per tutte le sedute del tavolo.`;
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
      if (!same && !a.seatProfile && !b.seatProfile && intersects(envelope(a, clearance), envelope(b, clearance)))
        return `${a.id} e ${b.id}: spazio insufficiente tra le sedute.`;
      if (!same && Boolean(a.seatProfile) !== Boolean(b.seatProfile)) {
        const legacy = a.seatProfile ? b : a;
        const modeled = a.seatProfile ? a : b;
        if (intersects(modeled, envelope(legacy, clearance)))
          return `${a.id} e ${b.id}: spazio insufficiente tra le sedute.`;
      }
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
            if (!connected.has(b.id) && sharedEdge(a, b)) {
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
