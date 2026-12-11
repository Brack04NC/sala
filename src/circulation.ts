import type { Rect, RoomElement, RoomPlan, Table, WallSide } from "./types";

type Point = { x: number; y: number };
type Span = { start: number; end: number };
type SeatAccess = {
  tableId: string;
  footprint: Rect;
  side: WallSide;
  rear: Point;
};
type Aisle = Point & { width: number };

export interface CirculationRoute {
  tableId: string;
  points: Point[];
  width: number;
  distance: number;
}

export interface CirculationBottleneck extends Aisle {
  required: number;
}

export interface CirculationAssessment {
  error: string | null;
  minimumWidth: number;
  margin: number;
  serviceDistance: number;
  guestRoutes: CirculationRoute[];
  serviceRoutes: CirculationRoute[];
  bottleneck?: CirculationBottleneck;
  guestBottleneck?: CirculationBottleneck;
  serviceBottleneck?: CirculationBottleneck;
}

const epsilon = 0.0001;
const horizontal = (side: WallSide) => side === "north" || side === "south";
const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w - epsilon && a.x + a.w > b.x + epsilon &&
  a.y < b.y + b.h - epsilon && a.y + a.h > b.y + epsilon;

function accessTo(table: Table, footprint: Rect): SeatAccess {
  const { x, y, w, h } = footprint;
  const side = y + h <= table.y + epsilon ? "north"
    : y >= table.y + table.h - epsilon ? "south"
    : x + w <= table.x + epsilon ? "west" : "east";
  return {
    tableId: table.id,
    footprint,
    side,
    rear: {
      x: horizontal(side) ? x + w / 2 : side === "west" ? x : x + w,
      y: horizontal(side) ? side === "north" ? y : y + h : y + h / 2,
    },
  };
}

function behind(access: SeatAccess, radius: number): Point {
  const { rear: { x, y }, side } = access;
  switch (side) {
    case "north": return { x, y: y - radius };
    case "south": return { x, y: y + radius };
    case "west": return { x: x - radius, y };
    case "east": return { x: x + radius, y };
  }
}

function doorWidth(door: RoomElement) {
  return horizontal(door.side ?? "south") ? door.w : door.h;
}

function doorEntry(door: RoomElement, room: RoomPlan, radius: number): Point {
  switch (door.side ?? "south") {
    case "north": return { x: door.x + door.w / 2, y: radius };
    case "south": return { x: door.x + door.w / 2, y: room.h - radius };
    case "west": return { x: radius, y: door.y + door.h / 2 };
    case "east": return { x: room.w - radius, y: door.y + door.h / 2 };
  }
}

function doorEntries(door: RoomElement, room: RoomPlan, width: number, obstacles: Rect[]) {
  const radius = width / 2;
  const center = doorEntry(door, room, radius);
  if (doorWidth(door) <= width) return [center];
  const alongX = horizontal(door.side ?? "south");
  const start = (alongX ? door.x : door.y) + radius;
  const end = start + doorWidth(door) - width;
  const breaks = obstacles.flatMap((o) => {
    const acrossStart = alongX ? o.y : o.x;
    const acrossLength = alongX ? o.h : o.w;
    const depth = alongX ? center.y : center.x;
    if (depth <= acrossStart - radius || depth >= acrossStart + acrossLength + radius)
      return [];
    const alongStart = alongX ? o.x : o.y;
    const alongLength = alongX ? o.w : o.h;
    return [alongStart - radius, alongStart + alongLength + radius].filter(
      (coordinate) => coordinate >= start && coordinate <= end,
    );
  });
  return [center, ...[start, end, ...breaks].map((coordinate) =>
    alongX ? { ...center, x: coordinate } : { ...center, y: coordinate },
  )];
}

/** Facing seats create a service aisle even if the table has another serving side. */
function narrowestAisle(seats: SeatAccess[], obstructions: Rect[]): Aisle | undefined {
  let narrowest: Aisle | undefined;
  for (const front of seats) {
    if (front.side !== "south" && front.side !== "east") continue;
    const alongX = front.side === "south";
    for (const back of seats) {
      if (
        back.side !== (alongX ? "north" : "west") ||
        back.tableId === front.tableId
      ) continue;
      const gap = alongX ? back.rear.y - front.rear.y : back.rear.x - front.rear.x;
      if (gap < 0 || gap >= (narrowest?.width ?? Infinity)) continue;
      const a = front.footprint, b = back.footprint;
      const start = alongX ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
      const end = alongX ? Math.min(a.x + a.w, b.x + b.w) : Math.min(a.y + a.h, b.y + b.h);
      if (end - start <= epsilon) continue;
      const space = alongX
        ? { x: start, y: front.rear.y, w: end - start, h: gap }
        : { x: front.rear.x, y: start, w: gap, h: end - start };
      if (gap > epsilon && obstructions.some((obstacle) => intersects(space, obstacle))) continue;
      narrowest = { x: space.x + space.w / 2, y: space.y + space.h / 2, width: gap };
    }
  }
  return narrowest;
}

interface Passage extends Span {
  x: number;
  y: number;
  distance: number;
  previous?: Passage;
}

/** Sweep the floor using obstacle edges, so a corridor at the exact threshold stays open. */
function connectFloor(
  room: RoomPlan,
  obstacles: Rect[],
  width: number,
  starts: Point[],
  targets: Point[],
) {
  const radius = width / 2;
  const left = radius, right = room.w - radius;
  const top = radius, bottom = room.h - radius;
  const expanded = obstacles.map((o) => ({
    left: o.x - radius, right: o.x + o.w + radius,
    top: o.y - radius, bottom: o.y + o.h + radius,
  })).sort((a, b) => a.top - b.top);
  const usableX = (x: number) => x >= left && x <= right;
  const edges = Array.from(new Set([
    left,
    right,
    ...expanded.flatMap((o) => [o.left, o.right]),
    ...starts.map((p) => p.x),
    ...targets.map((p) => p.x),
  ].filter(usableX))).sort((a, b) => a - b);
  const lines = edges.flatMap((edge, i) => i
    ? [(edge + edges[i - 1]) / 2, edge] : [edge]);
  const lanes = lines.map((x) => {
    const spans: Passage[] = [];
    const addSpan = (start: number, end: number) => {
      if (start <= end) spans.push({ x, start, end, distance: Infinity, y: start });
    };
    let cursor = top;
    for (const obstacle of expanded) {
      if (obstacle.top > bottom || cursor > bottom) break;
      if (
        x <= obstacle.left || x >= obstacle.right ||
        obstacle.bottom <= cursor
      ) continue;
      addSpan(cursor, obstacle.top);
      cursor = Math.max(cursor, obstacle.bottom);
    }
    addSpan(cursor, bottom);
    return spans;
  });
  const indices = new Map(lines.map((x, i) => [x, i]));
  const intervalAt = (i: number, y: number) =>
    lanes[i]?.find(({ start, end }) => y >= start - epsilon && y <= end + epsilon);
  const queue: Array<{ index: number; span: Passage }> = [];
  for (const p of starts) {
    const index = indices.get(p.x);
    if (index === undefined) continue;
    const span = intervalAt(index, p.y);
    if (span && span.distance === Infinity) {
      span.y = p.y;
      span.distance = 0;
      queue.push({ index, span });
    }
  }
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const { index, span } = queue[cursor];
    for (const next of [index - 1, index + 1]) {
      for (const neighbor of lanes[next] ?? []) {
        if (neighbor.start > span.end + epsilon) break;
        if (neighbor.distance !== Infinity || neighbor.end < span.start - epsilon) continue;
        neighbor.y = Math.min(
          Math.max(span.y, span.start, neighbor.start),
          span.end,
          neighbor.end,
        );
        neighbor.previous = span;
        neighbor.distance = span.distance + Math.abs(neighbor.y - span.y) + Math.abs(neighbor.x - span.x);
        queue.push({ index: next, span: neighbor });
      }
    }
  }
  return (point: Point) => {
    const index = indices.get(point.x);
    const span = index === undefined ? undefined : intervalAt(index, point.y);
    return span && Number.isFinite(span.distance) ? span : undefined;
  };
}

function routeTo(tableId: string, span: Passage, end: Point, width: number): CirculationRoute {
  const points = [end];
  const add = (point: Point) => {
    const previous = points.at(-1)!;
    if (point.x === previous.x && point.y === previous.y) return;
    const earlier = points.at(-2);
    if (earlier && (
      earlier.x === previous.x && previous.x === point.x ||
      earlier.y === previous.y && previous.y === point.y
    )) points[points.length - 1] = point;
    else points.push(point);
  };
  add({ x: span.x, y: span.y });
  for (let current = span; current.previous; current = current.previous) {
    add({ x: current.previous.x, y: current.y });
    add({ x: current.previous.x, y: current.previous.y });
  }
  return {
    tableId,
    points: points.reverse(),
    width,
    distance: span.distance + Math.abs(end.y - span.y),
  };
}

function routeBottleneck(points: Point[], seat: SeatAccess, obstacles: Rect[]) {
  let best: Aisle | undefined;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    for (const o of obstacles) {
      if (seat.footprint === o) continue;
      const closestToRect = (coordinate: number, start: number, span: number) =>
        Math.max(start - coordinate, coordinate - start - span, 0);
      const projectCenter = (start: number, span: number, u: number, v: number) =>
        Math.min(Math.max(u, v), Math.max(Math.min(u, v), start + span / 2));
      const x = projectCenter(o.x, o.w, a.x, b.x);
      const y = projectCenter(o.y, o.h, a.y, b.y);
      const width = 2 * Math.max(closestToRect(x, o.x, o.w), closestToRect(y, o.y, o.h));
      if (width < (best?.width ?? Infinity)) best = { x, y, width };
    }
  }
  return best;
}

interface FloorCheck {
  blocked?: SeatAccess;
  entryBlocked?: true;
  routes: CirculationRoute[];
}

/** A rectilinear route fits if a square of the specified width can follow its centerline. */
export function assessCirculation(
  room: RoomPlan,
  tables: Table[],
  seatsByTable: Readonly<Record<string, readonly Rect[]>>,
  guestPassage: number,
  serviceAisle: number,
  options?: { validateOnly?: boolean },
): CirculationAssessment {
  const empty = { error: null, minimumWidth: 0, margin: 0, serviceDistance: 0, guestRoutes: [], serviceRoutes: [] };
  if (!Number.isFinite(guestPassage) || !Number.isFinite(serviceAisle) || Math.min(guestPassage, serviceAisle) <= 0)
    return { ...empty, error: "Inserisci le larghezze dei passaggi e delle corsie di servizio." };
  const doors = room.elements.filter((element) => element.kind === "door");
  if (!doors.length) return { ...empty, error: "Indica almeno una porta di ingresso sulla planimetria." };
  const doorLimit = Math.max(...doors.map(doorWidth));
  if (doorLimit < guestPassage) {
    const door = doors.find((item) => doorWidth(item) === doorLimit)!;
    return {
      ...empty,
      error: `${door.label}: accesso di ${doorLimit} cm, servono ${guestPassage} cm.`,
      minimumWidth: doorLimit,
      margin: doorLimit - guestPassage,
      bottleneck: { ...doorEntry(door, room, 0), width: doorLimit, required: guestPassage },
    };
  }
  const seats = tables.flatMap((table) =>
    (seatsByTable[table.id] ?? []).map((rect) => accessTo(table, rect)),
  );
  if (!seats.length) return { ...empty, minimumWidth: doorLimit, margin: doorLimit - guestPassage };
  const fixed = room.elements.filter((e) => ["column", "fixed", "wall"].includes(e.kind));
  const obstacles = [...tables, ...fixed, ...seats.map((seat) => seat.footprint)];
  const aisle = narrowestAisle(seats, [...tables, ...fixed]);
  const chairTables = new Set(seats.map((seat) => seat.tableId));
  const check = (width: number, service: boolean, draw = false): FloorCheck => {
    const applicable = doors.filter((d) => doorWidth(d) >= (service ? guestPassage : width));
    if (!applicable.length) return { entryBlocked: true, routes: [] };
    const origins = applicable.flatMap((d) => doorEntries(d, room, width, obstacles));
    const targets = seats.map((seat) => behind(seat, width / 2));
    const connected = connectFloor(room, obstacles, width, origins, targets);
    const routes: CirculationRoute[] = [];
    const reached = new Map<string, { span: Passage; point: Point }>();
    for (const [index, seat] of seats.entries()) {
      const point = targets[index];
      const span = connected(point);
      if (!span) {
        if (!service) return { blocked: seat, routes };
        continue;
      }
      if (!service) {
        if (draw) routes.push(routeTo(seat.tableId, span, point, width));
      } else {
        const previous = reached.get(seat.tableId);
        if (
          !previous ||
          span.distance + Math.abs(point.y - span.y) <
            previous.span.distance + Math.abs(previous.point.y - previous.span.y)
        ) reached.set(seat.tableId, { span, point });
      }
    }
    if (service && reached.size !== chairTables.size)
      return { blocked: seats.find((seat) => !reached.has(seat.tableId)), routes };
    if (service && draw)
      for (const [id, { span, point }] of reached)
        routes.push(routeTo(id, span, point, width));
    return { routes };
  };
  // Width can only shrink floor connectivity; binary search resolves integer centimetres.
  const measure = (service: boolean, lower: number, upper: number) => {
    let lo = lower, hi = upper;
    while (lo < hi) {
      const middle = Math.ceil((lo + hi) / 2);
      const result = check(middle, service);
      if (result.blocked || result.entryBlocked) hi = middle - 1;
      else lo = middle;
    }
    return lo;
  };
  const blockedPassage = (required: number, serving: boolean, seat: SeatAccess): CirculationAssessment => {
    const width = measure(serving, 0, Math.ceil(required) - 1);
    const next = check(width + 1, serving).blocked ?? seat;
    const previous = width > 0 ? check(width, serving, true).routes : [];
    const end = behind(next, width / 2);
    const route = previous.find((item) =>
      item.tableId === next.tableId &&
      (serving || item.points.at(-1)?.x === end.x && item.points.at(-1)?.y === end.y),
    );
    const bottleneck = route ? routeBottleneck(route.points, next, obstacles) : undefined;
    const at = bottleneck && bottleneck.width < width + 1 ? bottleneck : next.rear;
    return {
      ...empty,
      error: `${next.tableId}: ${serving ? "corsia raggiungibile" : "passaggio per gli ospiti"} di ${width} cm, servono ${required} cm.`,
      minimumWidth: width,
      margin: width - required,
      bottleneck: { x: at.x, y: at.y, width, required },
    };
  };
  const guest = check(guestPassage, false);
  if (options?.validateOnly) {
    const service = check(serviceAisle, true);
    return guest.blocked || service.blocked || guest.entryBlocked || service.entryBlocked ||
      (aisle !== undefined && aisle.width + epsilon < serviceAisle)
      ? { ...empty, error: "Passaggi insufficienti per questa disposizione." }
      : empty;
  }
  if (guest.blocked) return blockedPassage(guestPassage, false, guest.blocked);
  if (aisle && aisle.width + epsilon < serviceAisle) {
    const width = Math.floor(aisle.width + epsilon);
    return {
      ...empty,
      error: `Corsia tra le sedie di ${width} cm, servono ${serviceAisle} cm.`,
      minimumWidth: width,
      margin: width - serviceAisle,
      bottleneck: { ...aisle, width, required: serviceAisle },
    };
  }
  const service = check(serviceAisle, true);
  if (service.blocked) return blockedPassage(serviceAisle, true, service.blocked);
  const maxGuest = measure(false, guestPassage, Math.floor(doorLimit));
  const maxService = measure(true, serviceAisle, Math.floor(Math.min(aisle?.width ?? Infinity, room.w, room.h)));
  const guestRoutes = check(maxGuest, false, true).routes;
  const serviceRoutes = check(maxService, true, true).routes;
  const limitingPoint = (width: number, serving: boolean, routes: CirculationRoute[]) => {
    if (serving && aisle && aisle.width < width + 1) return aisle;
    const wider = check(width + 1, serving);
    const seat = wider.blocked;
    const target = seat && behind(seat, width / 2);
    const route = seat && target && routes.find((candidate) => {
      const end = candidate.points.at(-1);
      return candidate.tableId === seat.tableId &&
        (serving || (end?.x === target.x && end.y === target.y));
    });
    const start = (route || routes[0])?.points[0];
    if (!serving && start) {
      const limitingDoor = doors.find((door) => {
        if (doorWidth(door) < width || doorWidth(door) >= width + 1) return false;
        return doorEntries(door, room, width, obstacles).some((entry) =>
          entry.x === start.x && entry.y === start.y,
        );
      });
      if (limitingDoor) return doorEntry(limitingDoor, room, 0);
    }
    const pinch = route && seat && routeBottleneck(route.points, seat, obstacles);
    return pinch && pinch.width < width + 1 ? pinch : seat?.rear;
  };
  const guestPoint = limitingPoint(maxGuest, false, guestRoutes);
  const servicePoint = limitingPoint(maxService, true, serviceRoutes);
  return {
    error: null,
    minimumWidth: Math.min(maxGuest, maxService),
    margin: Math.min(maxGuest - guestPassage, maxService - serviceAisle),
    serviceDistance: serviceRoutes.reduce((sum, route) => sum + route.distance, 0),
    guestRoutes,
    serviceRoutes,
    guestBottleneck: guestPoint && { x: guestPoint.x, y: guestPoint.y, width: maxGuest, required: guestPassage },
    serviceBottleneck: servicePoint && { x: servicePoint.x, y: servicePoint.y, width: maxService, required: serviceAisle },
  };
}
