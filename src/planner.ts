import type {
  AppState,
  Assembly,
  Booking,
  Rect,
  RoomPlan,
  Table,
} from "./types";
import {
  bounds,
  chooseAssemblySeating,
  configureSeating,
  envelope,
  intersects,
  seatingSlots,
  validLayout,
} from "./geometry";
import { assessCirculation, type CirculationAssessment, type CirculationBottleneck } from "./circulation";
import { forbiddenAreas, roomOf } from "./room";

export interface ProposalPassage {
  minimumPassage?: number;
  reducedPassages?: true;
  guestBottleneck?: CirculationBottleneck;
  serviceBottleneck?: CirculationBottleneck;
}

type AssessedPassage = CirculationAssessment & { reducedPassages?: true };

/** Lower widths are for inspection. The room's acceptance thresholds stay unchanged. */
export function assessSearchCirculation(
  room: RoomPlan,
  tables: Table[],
  seats: Readonly<Record<string, readonly Rect[]>>,
  guestPassage: number,
  serviceAisle: number,
  previewFloor?: number,
): AssessedPassage {
  const strict = assessCirculation(room, tables, seats, guestPassage, serviceAisle);
  if (!previewFloor || !guestPassage || !serviceAisle) return strict;
  if (!strict.error) {
    if (strict.minimumWidth >= previewFloor) return strict;
    return {
      ...strict,
      margin: strict.minimumWidth - previewFloor,
      error: `Il passaggio minimo di ${strict.minimumWidth} cm è inferiore ai ${previewFloor} cm della ricerca.`,
    };
  }
  const preview = assessCirculation(room, tables, seats, previewFloor, previewFloor);
  if (preview.error) return strict;
  const guest = preview.guestBottleneck;
  const service = preview.serviceBottleneck;
  return {
    ...preview,
    margin: Math.min(
      (guest?.width ?? preview.minimumWidth) - guestPassage,
      (service?.width ?? preview.minimumWidth) - serviceAisle,
    ),
    reducedPassages: true,
    guestBottleneck: guest && { ...guest, required: guestPassage },
    serviceBottleneck: service && { ...service, required: serviceAisle },
  };
}

export function proposalPassage(circulation?: AssessedPassage): ProposalPassage {
  return {
    minimumPassage: circulation && !circulation.error ? circulation.minimumWidth : undefined,
    reducedPassages: circulation?.reducedPassages,
    guestBottleneck: circulation?.guestBottleneck,
    serviceBottleneck: circulation?.serviceBottleneck,
  };
}

export interface JoinedLayout extends ProposalPassage {
  tables: Table[];
  assemblies: Assembly[];
  group: Assembly;
  affected: string[];
  shape?: string;
}
export interface BanquetVariant extends ProposalPassage {
  tables: Table[];
  assemblies: Assembly[];
  groups: Assembly[];
  shape: string;
}
export const PARALLEL_BANQUET_SHAPE = "Due tavolate parallele";
export const BANQUET_SHAPES = ["E", "L", "C", "U", PARALLEL_BANQUET_SHAPE] as const;

export function verifyBanquetVariant(
  state: AppState,
  booking: Booking,
  tables: Table[],
  groups: Assembly[],
  shape: string,
  previewFloor?: number,
): BanquetVariant | undefined {
  const room = roomOf(state), { clearance, guestPassage, serviceAisle } = state.settings;
  const selected = new Set(groups.flatMap((group) => group.tableIds));
  const external = state.assemblies.filter((group) => !group.tableIds.some((id) => selected.has(id)));
  const seats = configureSeating(tables, [...external, ...groups], room, clearance);
  const fitted = groups.map((group) => ({
    ...group, capacity: group.tableIds.reduce((sum, id) => sum + (seats[id]?.length ?? 0), 0),
  }));
  const assemblies = [...external.map((group) => {
    const capacity = group.tableIds.reduce((sum, id) => sum + (seats[id]?.length ?? 0), 0);
    return capacity < group.capacity ? { ...group, capacity } : group;
  }), ...fitted];
  if (
    fitted.reduce((sum, group) => sum + group.capacity, 0) < booking.guests ||
    (fitted.length === 2 && (booking.keepTogether || !areParallelRows(tables, fitted))) ||
    validLayout(tables, assemblies, clearance, room)
  ) return;
  const circulation = guestPassage || serviceAisle
    ? assessSearchCirculation(room, tables, seats, guestPassage ?? 0, serviceAisle ?? 0, previewFloor)
    : undefined;
  if (circulation?.error) return;
  return { tables, assemblies, groups: fitted, shape, ...proposalPassage(circulation) };
}
interface Unit {
  ids: string[];
  seats: number;
}
export const joinedSeatUpperBound = (table: Table) =>
  table.seatProfile === "rectangle6" ? 7 : table.seats;
interface SearchBudget {
  remaining: number;
  repacks: number;
  deadline: number;
}
export interface JoinSearchReport {
  exhausted: boolean;
  searchedBanquet?: boolean;
  shapeDiagnostics?: Record<string, string>;
  circulationError?: string;
  configurationError?: string;
}
interface JoinVariantSearch {
  deadline: number;
  previewFloor?: number;
  offer(layout: JoinedLayout): boolean;
}
const changed = (a: Table, b: Table) =>
  a.x !== b.x ||
  a.y !== b.y ||
  a.w !== b.w ||
  a.h !== b.h ||
  a.rotation !== b.rotation;
const footprint = (t: Table, clearance: number) =>
  envelope(t, t.seatProfile ? 0 : clearance);
function legalBox(
  r: Rect,
  clearance: number,
  room: RoomPlan,
  obstacles: Rect[],
) {
  const e = envelope(r, clearance);
  return (
    e.x >= 0 &&
    e.y >= 0 &&
    e.x + e.w <= room.w &&
    e.y + e.h <= room.h &&
    !obstacles.some((o) => intersects(e, o))
  );
}
function anchors(max: number, preferred: number[]) {
  const step = 25 * Math.max(1, Math.ceil(max / 25 / 48));
  return [
    ...new Set(
      [
        ...preferred,
        ...Array.from(
          { length: Math.max(0, Math.floor(max / step)) },
          (_, i) => (i + 1) * step,
        ),
      ].filter((n) => n >= 0 && n <= max),
    ),
  ];
}

/** Separate an old assembly; optionally repack other free units if local space is insufficient. */
export function planSeparate(
  state: AppState,
  group: Assembly,
  protectedIds?: Set<string>,
  deadline = Infinity,
): { tables: Table[]; assemblies: Assembly[]; affected: string[] } | null {
  const room = roomOf(state),
    obstacles = forbiddenAreas(room);
  const ids = new Set(group.tableIds),
    assemblies = state.assemblies.filter((g) => g.id !== group.id);
  const fixed = state.tables.filter(
    (t) => !ids.has(t.id) || t.locked || protectedIds?.has(t.id),
  );
  if (validLayout(fixed, assemblies, state.settings.clearance, room))
    return null;
  const moving = state.tables
    .filter((t) => ids.has(t.id) && !t.locked && !protectedIds?.has(t.id))
    .sort((a, b) => b.w * b.h - a.w * a.h || a.id.localeCompare(b.id));
  let budget = 1500;
  function park(index: number, placed: Table[]): Table[] | null {
    if (index === moving.length) return placed;
    if (--budget < 0 || Date.now() >= deadline) return null;
    const old = moving[index],
      candidates: Array<{ table: Table; cost: number }> = [];
    for (const rotate of [false, true]) {
      if (rotate && old.w === old.h) continue;
      const shape = rotate
        ? { ...old, w: old.h, h: old.w, rotation: (old.rotation + 90) % 180 }
        : old;
      for (const x of anchors(room.w - shape.w, [old.x])) {
        if (Date.now() >= deadline) return null;
        for (const y of anchors(room.h - shape.h, [old.y])) {
          const table = { ...shape, x, y };
          if (
            !legalBox(table, state.settings.clearance, room, obstacles) ||
            [...fixed, ...placed].some((t) =>
              intersects(
                envelope(table, state.settings.clearance),
                envelope(t, state.settings.clearance),
              ),
            )
          )
            continue;
          candidates.push({
            table,
            cost: Math.abs(x - old.x) + Math.abs(y - old.y) + (rotate ? 50 : 0),
          });
        }
      }
    }
    candidates.sort(
      (a, b) =>
        a.cost - b.cost || a.table.y - b.table.y || a.table.x - b.table.x,
    );
    for (const candidate of candidates.slice(0, 32)) {
      const result = park(index + 1, [...placed, candidate.table]);
      if (result) return result;
    }
    return null;
  }
  const parked = park(0, []);
  if (!parked) {
    // If the old footprint is too tight, search the current room with the old
    // assembly removed. Occupied/reserved units and explicit locks stay protected.
    const tables = protectedIds
      ? planRoomTables(
          { ...state, assemblies },
          protectedIds,
          Math.min(deadline, Date.now() + 2200),
        )
      : null;
    return tables
      ? {
          tables,
          assemblies,
          affected: state.tables
            .filter((t) => changed(t, tables.find((n) => n.id === t.id)!))
            .map((t) => t.id),
        }
      : null;
  }
  const tables = state.tables.map(
    (t) => parked.find((p) => p.id === t.id) ?? t,
  );
  return validLayout(tables, assemblies, state.settings.clearance, room)
    ? null
    : { tables, assemblies, affected: group.tableIds };
}

/** Repack only movable tables obstructing a proposed banquet; all other furniture stays put. */
function clearSpace(
  state: AppState,
  joined: Table[],
  assemblies: Assembly[],
  selected: Set<string>,
  movable: Set<string>,
  budget: SearchBudget,
): Table[] | null {
  const room = roomOf(state),
    obstacles = forbiddenAreas(room);
  const grouped = new Set(state.assemblies.flatMap((g) => g.tableIds));
  const { clearance } = state.settings;
  const rest = state.tables.filter((t) => !selected.has(t.id));
  const blockers = rest.filter((t) =>
    joined.some((j) => intersects(footprint(j, clearance), footprint(t, clearance))),
  );
  if (blockers.some((t) => !movable.has(t.id))) return null;
  if (!blockers.length)
    return state.tables.map((t) => joined.find((j) => j.id === t.id) ?? t);
  const repack = () => {
    if (budget.repacks-- <= 0 || Date.now() > budget.deadline) return null;
    const tables = state.tables.map(
      (t) => joined.find((j) => j.id === t.id) ?? t,
    );
    const protectedIds = new Set([
      ...selected,
      ...state.tables.filter((t) => !movable.has(t.id)).map((t) => t.id),
    ]);
    return planRoomTables(
      { ...state, tables, assemblies },
      protectedIds,
      budget.deadline,
    );
  };
  // Existing empty compositions remain rigid but may rotate or move together.
  if (blockers.some((t) => grouped.has(t.id))) return repack();
  const blockedIds = new Set(blockers.map((t) => t.id));
  const kept = [...joined, ...rest.filter((t) => !blockedIds.has(t.id))];
  blockers.sort((a, b) => b.w * b.h - a.w * a.h || a.id.localeCompare(b.id));
  function park(index: number, placed: Table[]): Table[] | null {
    if (index === blockers.length) return placed;
    if (budget.remaining <= 0 || Date.now() > budget.deadline) return null;
    const table = blockers[index];
    const placements: Array<{ table: Table; cost: number }> = [];
    for (const rotate of [false, true]) {
      if (rotate && table.w === table.h) continue;
      const shape = rotate
        ? {
            ...table,
            w: table.h,
            h: table.w,
            rotation: (table.rotation + 90) % 180,
          }
        : table;
      for (const x of anchors(room.w - shape.w, [table.x]))
        for (const y of anchors(room.h - shape.h, [table.y])) {
          const candidate = { ...shape, x, y };
          if (!legalBox(candidate, state.settings.clearance, room, obstacles))
            continue;
          if (
            [...kept, ...placed].some((t) =>
              intersects(
                envelope(candidate, state.settings.clearance),
                envelope(t, state.settings.clearance),
              ),
            )
          )
            continue;
          placements.push({
            table: candidate,
            cost:
              Math.abs(x - table.x) + Math.abs(y - table.y) + (rotate ? 50 : 0),
          });
        }
    }
    placements.sort(
      (a, b) =>
        a.cost - b.cost || a.table.y - b.table.y || a.table.x - b.table.x,
    );
    for (const candidate of placements.slice(0, 8)) {
      budget.remaining--;
      const result = park(index + 1, [...placed, candidate.table]);
      if (result) return result;
    }
    return null;
  }
  const parked = park(0, []);
  if (!parked) return repack();
  return state.tables.map(
    (t) =>
      joined.find((j) => j.id === t.id) ??
      parked.find((p) => p.id === t.id) ??
      t,
  );
}

/** Generate compositions from actual inventory rather than a fixed list of party sizes. */
function alongAxis(table: Table, vertical: boolean): Table {
  const isVertical = table.w === table.h
    ? Math.abs(table.rotation % 180) === 90
    : table.h > table.w;
  return isVertical === vertical
    ? table
    : {
        ...table,
        w: table.h,
        h: table.w,
        rotation: (table.rotation + 90) % 180,
      };
}

function row(tables: Table[], vertical: boolean): Table[] {
  let offset = 0;
  return tables.map((table) => {
    const shape = alongAxis(table, vertical);
    const placed = { ...shape, x: vertical ? 0 : offset, y: vertical ? offset : 0 };
    offset += vertical ? shape.h : shape.w;
    return placed;
  });
}

function rotateShape(tables: Table[]): Table[] {
  const box = bounds(tables);
  return tables.map((t) => ({
    ...t,
    x: box.h - (t.y - box.y) - t.h,
    y: t.x - box.x,
    w: t.h,
    h: t.w,
    rotation: (t.rotation + 90) % 180,
  }));
}

function blockShape(tables: Table[], columns: number): Table[] {
  const placed: Table[] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < tables.length; i += columns) {
    const level = row(tables.slice(i, i + columns), false)
      .map((t) => ({ ...t, x: t.x + x, y }));
    placed.push(...level);
    const deepest = level.reduce((a, b) => b.h > a.h ? b : a);
    x = deepest.x;
    y += deepest.h;
  }
  return placed;
}

function leg(tables: Table[], anchor: Table, right: boolean): Table[] {
  let y = anchor.y + anchor.h;
  return tables.map((table) => {
    const shape = alongAxis(table, true);
    const x = right ? anchor.x + anchor.w - shape.w : anchor.x;
    const placed = { ...shape, x, y };
    y += shape.h;
    return placed;
  });
}

function threeBranches(
  order: Table[],
  spineLength: number,
  armLengths: readonly number[],
  spread = 0,
  middleOffset = 0,
) {
  const spine = row(order.slice(0, spineLength), false);
  const span = bounds(spine).w;
  let start = spineLength;
  const arms = armLengths.map((length) => {
    const arm = order.slice(start, start + length).map((table) => alongAxis(table, true));
    start += length;
    return arm;
  });
  const widths = arms.map((arm) => Math.max(...arm.map((table) => table.w)));
  const overhang = Math.min(widths[0], widths[2]) * spread;
  const gap = (span + 2 * overhang - widths.reduce((total, width) => total + width, 0)) / 2;
  if (gap <= 0) return null;
  let left = -overhang;
  const branches = arms.flatMap((arm, index) => {
    const width = widths[index];
    const center = left + width / 2 + (index === 1 ? gap * middleOffset : 0);
    left += width + gap;
    const first = arm[0];
    const at = center - first.w / 2;
    let y = Math.max(...spine
      .filter((table) => table.x < at + first.w && table.x + table.w > at)
      .map((table) => table.h));
    return arm.map((table) => {
      const placed = { ...table, x: center - table.w / 2, y };
      y += table.h;
      return placed;
    });
  });
  return [...spine, ...branches];
}

function* joinShapes(order: Table[], vertical: boolean, variants: boolean, focus?: string) {
  if (focus === "E" && order.length < 6) return;
  yield { label: "Linea", tables: row(order, vertical) };
  if (order.length < 3) return;
  const offer = (label: string, shape: Table[]) => {
    if (vertical) return { label, tables: rotateShape(shape) };
    const box = bounds(shape);
    return {
      label,
      tables: shape.map((t) => ({ ...t, x: t.x - box.x, y: t.y - box.y })),
    };
  };
  const mirror = (shape: Table[]) => shape.map((t) => ({ ...t, y: -t.y - t.h }));
  for (const columns of new Set([
    Math.ceil(Math.sqrt(order.length)),
    Math.ceil(order.length / 2),
  ])) yield offer("Blocco", blockShape(order, columns));

  const legLength = Math.max(1, Math.floor(order.length / 3));
  for (const length of focus === "L" ? new Set([legLength, legLength - 1, legLength + 1]) : [legLength]) {
    if (length < 1 || length >= order.length) continue;
    const l = row(order.slice(0, -length), false);
    const elbow = [...l, ...leg(order.slice(-length), l[0], false)];
    yield offer("L", elbow);
    if (variants) yield offer("L", mirror(elbow));
  }
  if (order.length < 4) return;
  const fork = vertical ? "C" : "U";
  const arms = focus === fork && legLength > 1
    ? [[legLength, legLength], [legLength - 1, legLength - 1],
        [legLength - 1, legLength], [legLength, legLength - 1]]
    : [[legLength, legLength]];
  for (const [first, last] of arms) {
    const u = row(order.slice(0, -first - last), false);
    if (u.length < 2) continue;
    const horseshoe = [
      ...u,
      ...leg(order.slice(-first - last, -last), u[0], false),
      ...leg(order.slice(-last), u.at(-1)!, true),
    ];
    yield offer(fork, horseshoe);
    if (variants) yield offer(fork, mirror(horseshoe));
  }

  if (order.length < 6) return;
  const lengths = new Set([
    Math.floor(order.length / 2),
    Math.ceil(order.length / 3),
    Math.min(order.length - 3, Math.ceil(order.length / 2) + 1),
  ]);
  for (const spineLength of lengths) {
    if (spineLength < 3) continue;
    const armTotal = order.length - spineLength;
    for (const middle of new Set([Math.max(1, Math.floor(armTotal / 3)),
      ...(armTotal >= 6 ? [Math.max(1, Math.floor(armTotal / 5))] : []),
      ...(focus === "E" ? [Math.ceil(armTotal / 3)] : []),
    ])) {
      const first = Math.ceil((armTotal - middle) / 2);
      const last = armTotal - middle - first;
      const armLengths = [first, middle, last];
      for (const [spread, offset] of focus === "E"
        ? [[0, 0], [-1 / 3, 0], [0.5, 0], [0.75, 0], [0, -0.2], [0, 0.2]]
        : [[0, 0]]) {
        const e = threeBranches(order, spineLength, armLengths, spread, offset);
        if (!e) continue;
        yield offer("E", e);
        yield offer("E", mirror(e));
      }
    }
  }
}

export function areParallelRows(tables: Table[], groups: Assembly[]): boolean {
  if (groups.length !== 2) return false;
  const [a, b] = groups.map((group) => group.tableIds.flatMap((id) =>
    tables.filter((table) => table.id === id),
  ));
  if (a.length < 2 || b.length < 2) return false;
  const first = bounds(a), second = bounds(b);
  return (
    a.every((t) => t.y === a[0].y) && b.every((t) => t.y === b[0].y) &&
    Math.min(first.x + first.w, second.x + second.w) > Math.max(first.x, second.x) &&
    (first.y + first.h < second.y || second.y + second.h < first.y)
  ) || (
    a.every((t) => t.x === a[0].x) && b.every((t) => t.x === b[0].x) &&
    Math.min(first.y + first.h, second.y + second.h) > Math.max(first.y, second.y) &&
    (first.x + first.w < second.x || second.x + second.w < first.x)
  );
}

/** Pack untouched compositions as rigid units around new tables and chair footprints. */
function packBanquet(
  state: AppState,
  placed: Table[],
  groups: Assembly[],
  movable: Set<string>,
  preferAfter: number | undefined,
  deadline: number,
  accept: (tables: Table[]) => BanquetVariant | undefined,
  previewFloor?: number,
): BanquetVariant | undefined {
  const room = roomOf(state), obstacles = forbiddenAreas(room);
  const { clearance, guestPassage = 0, serviceAisle = 0 } = state.settings;
  const kept = new Set(placed.map((t) => t.id));
  const rest = state.tables.filter((t) => !kept.has(t.id));
  const occupied = new Set(groups.flatMap((group) => group.tableIds));
  const units = [
    ...groups.filter((group) => group.tableIds.every((id) => !kept.has(id)))
      .map((group) => rest.filter((t) => group.tableIds.includes(t.id))),
    ...rest.filter((t) => !occupied.has(t.id)).map((table) => [table]),
  ].sort((a, b) => {
    const first = bounds(a), second = bounds(b);
    return second.w * second.h - first.w * first.h;
  });
  const immovable = units.filter((unit) => unit.some((t) => !movable.has(t.id))).flat();
  if (immovable.some((table) => placed.some((item) => intersects(item, table)))) return;
  const allFixed = [...placed, ...immovable];
  const fixedSeats = configureSeating(allFixed, groups, room, clearance);
  const gap = previewFloor === undefined
    ? Math.max(clearance, Math.min(guestPassage, serviceAisle) / 2)
    : Math.min(previewFloor, guestPassage, serviceAisle) / 2;
  const padding = (rect: Rect) => envelope(rect, gap);
  const fixedBoxes = allFixed.flatMap((table) => [table, ...fixedSeats[table.id]]);
  const fixedPadded = fixedBoxes.map(padding);
  type Placement = { tables: Table[]; boxes: Rect[]; box: Rect; cost: number };
  const options: Placement[][] = [];
  for (const unit of units.filter((unit) => unit.every((t) => movable.has(t.id)))) {
    const original = bounds(unit);
    let oriented = unit.map((t) => ({ ...t, x: t.x - original.x, y: t.y - original.y }));
    const choices: Placement[] = [];
    const shapes = new Set<string>();
    for (let turn = 0; turn < 4; turn++, oriented = rotateShape(oriented)) {
      const signature = JSON.stringify(oriented.map(({ x, y, w, h }) => [x, y, w, h]));
      if (shapes.has(signature)) continue;
      shapes.add(signature);
      const localSeats = configureSeating(oriented, groups, undefined, clearance);
      const footprints = oriented.flatMap((t) => [t, ...localSeats[t.id]]);
      const box = bounds(footprints);
      const xs = anchors(room.w - box.w - box.x, [original.x, -box.x, gap - box.x,
        room.w - box.w - box.x, room.w - box.w - box.x - gap]);
      const ys = anchors(room.h - box.h - box.y, [original.y, -box.y, gap - box.y,
        room.h - box.h - box.y, room.h - box.h - box.y - gap,
        ...(preferAfter === undefined ? [] : [preferAfter, preferAfter - box.y])]);
      for (const x of xs) {
        if (Date.now() >= deadline) return;
        if (x + box.x < 0) continue;
        for (const y of ys) {
          if (y + box.y < 0) continue;
          const translated = footprints.map((r) => ({ ...r, x: r.x + x, y: r.y + y }));
          if (translated.some((r) => obstacles.some((o) => intersects(r, o)))) continue;
          const boxes = translated.map(padding);
          if (boxes.some((r) => fixedPadded.some((other) => intersects(r, other)))) continue;
          const penalty = preferAfter === undefined ? 0 : Math.max(0, preferAfter - y) * 20;
          choices.push({
            tables: oriented.map((t) => ({ ...t, x: t.x + x, y: t.y + y })),
            boxes,
            box: padding({ ...box, x: x + box.x, y: y + box.y }),
            cost: penalty + Math.abs(x - original.x) + Math.abs(y - original.y) + (turn ? 45 : 0),
          });
        }
      }
    }
    if (!choices.length) return;
    choices.sort((a, b) => a.cost - b.cost);
    options.push(choices.slice(0, 360));
  }
  options.sort((a, b) => a.length - b.length);
  let visits = 0;
  function pack(index: number, picked: Placement[]): BanquetVariant | undefined {
    if (++visits > 25000 || Date.now() >= deadline) return;
    if (index === options.length) {
      const byId = new Map([...allFixed, ...picked.flatMap((item) => item.tables)].map((t) => [t.id, t]));
      return accept(state.tables.map((t) => byId.get(t.id)!));
    }
    for (const choice of options[index]) {
      if (picked.some((other) => intersects(choice.box, other.box) &&
        choice.boxes.some((r) => other.boxes.some((rect) => intersects(r, rect))))) continue;
      const result = pack(index + 1, [...picked, choice]);
      if (result || Date.now() >= deadline || visits > 25000) return result;
    }
  }
  return pack(0, []);
}

/** Search straight separated rows and connected families against the full room. */
export function planBanquetVariants(
  state: AppState,
  booking: Booking,
  available: Set<string>,
  movable: Set<string>,
  deadline: number,
  accept: (variant: BanquetVariant) => boolean,
  completedFamilies: string[] = [],
  report?: JoinSearchReport,
  previewFloor?: number,
): BanquetVariant[] {
  const room = roomOf(state), obstacles = forbiddenAreas(room);
  const { clearance, guestPassage = 0, serviceAisle = 0 } = state.settings;
  const original = state.tables.filter((t) => available.has(t.id))
    .sort((a, b) => Number(booking.tables.includes(b.id)) - Number(booking.tables.includes(a.id)) ||
      joinedSeatUpperBound(b) - joinedSeatUpperBound(a));
  if (original.length < 4 || original.reduce((n, table) => n + joinedSeatUpperBound(table), 0) < booking.guests)
    return [];
  const results: BanquetVariant[] = [];
  const parallel = PARALLEL_BANQUET_SHAPE;
  const families = [...BANQUET_SHAPES, "Linea", "Blocco"]
    .filter((family) => !completedFamilies.includes(family) && !(booking.keepTogether && family === parallel));
  const seatDepth = Math.max(clearance, ...original.flatMap((t) => seatingSlots(t).map((seat) =>
    Math.max(t.x - seat.x, t.y - seat.y, seat.x + seat.w - t.x - t.w, seat.y + seat.h - t.y - t.h),
  )));
  const margin = Math.max(guestPassage, serviceAisle) + seatDepth;
  const partition = room.elements.filter((item) => item.kind === "column")
    .sort((a, b) => a.y - b.y)[0];
  const originalById = new Map(original.map((table) => [table.id, table]));
  function* placements(
    family: string,
    familyDeadline: number,
    countSeats: (capacity: number) => void,
  ): Generator<{ tables: Table[]; ids: string[][]; preferAfter?: number }> {
    const sizes = Array.from({ length: original.length - 3 }, (_, index) => index + 4);
    if (family === "E" && booking.tables.length >= 6) {
      sizes.sort((a, b) => Math.abs(a - booking.tables.length) - Math.abs(b - booking.tables.length));
    }
    const orientations = family === "E" && room.h > room.w ? [true, false] : [false, true];
    for (const size of sizes) {
      const order = original.slice(0, size);
      if (order.reduce((n, table) => n + joinedSeatUpperBound(table), 0) < booking.guests) continue;
      for (const vertical of orientations) {
        const shapes = family === parallel ? (function* () {
          const first = row(order.slice(0, Math.ceil(size / 2)), vertical), second = row(order.slice(Math.ceil(size / 2)), vertical);
          const box = bounds(first);
          for (const space of [2 * seatDepth + serviceAisle, 2 * seatDepth + serviceAisle + 25]) {
            const shift = (vertical ? box.w : box.h) + space;
            yield {
              tables: [...first, ...second.map((t) => ({ ...t, x: t.x + (vertical ? shift : 0), y: t.y + (vertical ? 0 : shift) }))],
              ids: [first.map((t) => t.id), second.map((t) => t.id)],
            };
          }
        })() : (function* () {
          for (const shape of joinShapes(order, vertical, true, family))
            if (shape.label === family) yield { tables: shape.tables, ids: [order.map((t) => t.id)] };
        })();
        for (const shape of shapes) {
          if (Date.now() >= familyDeadline) return;
          const box = bounds(shape.tables);
          if (box.w > room.w || box.h > room.h) continue;
          const templates = shape.ids.map((tableIds, i): Assembly => ({ id: String(i), tableIds, capacity: 0, label: "" }));
          const fitted = templates.map((group) => chooseAssemblySeating(
            shape.tables, templates, group.id, booking.guests, undefined, clearance,
          ));
          const capacity = fitted.reduce((sum, group) => sum + group.capacity, 0);
          countSeats(capacity);
          if (capacity < booking.guests) continue;
          const occupied = ["E", "C", "U"].includes(family) ? bounds([
            ...shape.tables, ...Object.values(configureSeating(shape.tables, fitted, undefined, clearance)).flat(),
          ]) : undefined;
          const passage = Math.max(guestPassage, serviceAisle);
          const maxX = room.w - box.w, maxY = room.h - box.h;
          const xs = anchors(maxX, [
            0, margin, room.w - box.w - margin,
            ...shape.tables.map((t) => originalById.get(t.id)!.x - t.x),
            ...obstacles.flatMap((o) => [o.x - box.w, o.x - box.w - seatDepth, o.x + o.w + seatDepth]),
            ...(occupied ? [passage - occupied.x, room.w - passage - occupied.x - occupied.w,
              ...obstacles.flatMap((o) => [o.x - passage - occupied.x - occupied.w, o.x + o.w + passage - occupied.x]),
            ] : []),
          ]);
          const ys = anchors(maxY, [
            0, margin, room.h - box.h - margin,
            ...shape.tables.map((t) => originalById.get(t.id)!.y - t.y),
            ...obstacles.flatMap((o) => [o.y - box.h, o.y - box.h - seatDepth, o.y + o.h + seatDepth]),
            ...(occupied ? [passage - occupied.y, room.h - passage - occupied.y - occupied.h,
              ...obstacles.flatMap((o) => [o.y - passage - occupied.y - occupied.h, o.y + o.h + passage - occupied.y]),
            ] : []),
          ]);
          const attempts = xs.flatMap((x) => ys.map((y) => ({ x, y })));
          const high = family === parallel && partition;
          attempts.sort((a, b) => high
            ? Number(b.y + box.h <= partition.y) - Number(a.y + box.h <= partition.y) ||
              Math.abs(a.y - margin) - Math.abs(b.y - margin) || Math.abs(a.x - 25) - Math.abs(b.x - 25)
            : Math.abs(a.x - order[0].x) + Math.abs(a.y - order[0].y) -
              Math.abs(b.x - order[0].x) - Math.abs(b.y - order[0].y));
          // Sample positions from different parts of the room before filling one
          // corner with small offsets. Within each part, prefer clearance behind chairs.
          function* acrossRoomSectors(extent: Rect) {
            const sectors = new Map<number, Array<{ attempt: (typeof attempts)[number]; deficit: number }>>();
            for (const attempt of attempts) {
              const { x, y } = attempt;
              const gap = Math.min(x + extent.x, y + extent.y,
                room.w - x - extent.x - extent.w, room.h - y - extent.y - extent.h);
              const col = Number(x > maxX / 2);
              const row = Math.min(2, Math.floor(y / Math.max(1, maxY) * 3));
              const key = row * 2 + col;
              const placements = sectors.get(key) ?? [];
              placements.push({ attempt, deficit: Math.max(0, passage - gap) });
              sectors.set(key, placements);
            }
            const positions = [...sectors.values()];
            for (const entries of positions) entries.sort((a, b) => a.deficit - b.deficit);
            for (const [index, nearby] of attempts.entries()) {
              yield nearby;
              for (const entries of positions) {
                const candidate = entries[index];
                if (candidate) yield candidate.attempt;
              }
            }
          }
          const ordered = occupied ? acrossRoomSectors(occupied) : attempts;
          const seen = new Set<(typeof attempts)[number]>();
          let offered = 0;
          for (const attempt of ordered) {
            if (Date.now() >= familyDeadline) return;
            if (seen.has(attempt)) continue;
            seen.add(attempt);
            const { x, y } = attempt;
            const tables = shape.tables.map((t) => ({ ...t, x: t.x + x, y: t.y + y }));
            if (tables.some((t) => !legalBox(t, t.seatProfile ? 0 : clearance, room, obstacles))) continue;
            yield { tables, ids: shape.ids, ...(high && y + box.h <= partition.y ? { preferAfter: partition.y + partition.h } : {}) };
            // Sample each contact pattern before spending the budget on offsets.
            if (++offered >= (occupied ? 16 : 8)) break;
          }
        }
      }
    }
  }
  for (const [index, family] of families.entries()) {
    if (Date.now() >= deadline) break;
    const now = Date.now();
    const priority = families.slice(index).filter((shape) => BANQUET_SHAPES.some((name) => name === shape)).length;
    const familyDeadline = now + (priority
      ? Math.floor((deadline - now) / priority)
      : Math.min(deadline - now, 200));
    let bestCapacity = 0;
    let bestPlacedCapacity = 0;
    let locallyFeasible = false;
    let narrowed: BanquetVariant | undefined;
    let closestCirculation: { assessment: CirculationAssessment; capacity: number } | undefined;
    const countSeats = (capacity: number) => { bestCapacity = Math.max(bestCapacity, capacity); };
    for (const placement of placements(family, familyDeadline, countSeats)) {
      if (Date.now() >= familyDeadline) break;
      const selected = new Set(placement.ids.flat());
      const external = state.assemblies.filter((group) => !group.tableIds.some((id) => selected.has(id)));
      let groups: Assembly[] = placement.ids.map((tableIds, i) => ({
        id: `join-${[...tableIds].sort().join("-")}`,
        tableIds,
        label: placement.ids.length > 1 ? `Tavolata ${i + 1}` : tableIds.join(" + "),
        capacity: 0,
      }));
      // Initial capacity only depends on the banquet and permanent room features.
      groups = groups.map((group) => chooseAssemblySeating(
        placement.tables, [...external, ...groups], group.id, booking.guests, room, clearance,
      ));
      if (validLayout(placement.tables, groups, clearance, room)) continue;
      const capacity = groups.reduce((sum, group) => sum + group.capacity, 0);
      bestPlacedCapacity = Math.max(bestPlacedCapacity, capacity);
      if (capacity < booking.guests) continue;
      if (guestPassage && serviceAisle) {
        const circulation = assessSearchCirculation(
          room, placement.tables, configureSeating(placement.tables, groups, room, clearance), guestPassage, serviceAisle,
          previewFloor,
        );
        if (circulation.error) {
          if (!closestCirculation || circulation.margin > closestCirculation.assessment.margin)
            closestCirculation = { assessment: circulation, capacity };
          continue;
        }
        locallyFeasible ||= !circulation.reducedPassages;
      } else {
        locallyFeasible = true;
      }
      const result = packBanquet(state, placement.tables, [...external, ...groups], movable, placement.preferAfter,
        Math.min(familyDeadline, Date.now() + 140), (tables) => {
          const candidate = verifyBanquetVariant(state, booking, tables, groups, family, previewFloor);
          if (candidate?.reducedPassages && narrowed &&
              (candidate.minimumPassage ?? 0) <= (narrowed.minimumPassage ?? 0)) return undefined;
          return candidate && accept(candidate) ? candidate : undefined;
        }, previewFloor);
      if (result) {
        if (result.reducedPassages) {
          narrowed = result;
          continue;
        }
        results.push(result);
        break;
      }
    }
    if (narrowed && !results.some(({ shape }) => shape === family)) results.push(narrowed);
    if (report && BANQUET_SHAPES.some((name) => family === name) && !results.some(({ shape }) => shape === family)) {
      let reason: string | undefined;
      if (locallyFeasible) {
        reason = "Una variante rispetta capienza e passaggi da sola. Il riassetto con gli altri tavoli è ancora da verificare.";
      } else if (closestCirculation) {
        const { assessment, capacity } = closestCirculation;
        reason = `Variante esaminata con ${capacity} sedute prima di ricollocare gli altri tavoli. ${assessment.error}`;
      } else if (bestPlacedCapacity > 0) {
        reason = `Nelle posizioni provate in pianta si contano fino a ${bestPlacedCapacity} sedute su ${booking.guests}.`;
      } else if (bestCapacity > 0 && bestCapacity < booking.guests) {
        reason = `Le composizioni esplorate raggiungono ${bestCapacity} posti su ${booking.guests} prima del posizionamento.`;
      }
      if (reason) (report.shapeDiagnostics ??= {})[family] = reason;
    }
  }
  return results;
}

export function planJoin(
  state: AppState,
  booking: Booking,
  available: Set<string>,
  movable: Set<string>,
  validate: (s: AppState) => string | null,
  maxCapacity = Infinity,
  report?: JoinSearchReport,
  variants?: JoinVariantSearch,
): JoinedLayout | null {
  const room = roomOf(state),
    obstacles = forbiddenAreas(room);
  const { clearance, guestPassage, serviceAisle } = state.settings;
  const rankCirculation = Boolean(guestPassage || serviceAisle);
  const useEffectiveSeats = state.tables.some((t) => t.seatProfile);
  const grouped = new Set(state.assemblies.flatMap((g) => g.tableIds));
  const units: Unit[] = [
    ...state.tables
      .filter((t) => !grouped.has(t.id) && available.has(t.id))
      .map((t) => ({ ids: [t.id], seats: joinedSeatUpperBound(t) })),
    ...state.assemblies
      .filter((g) => g.tableIds.every((id) => available.has(id)))
      .map((g) => ({
        ids: g.tableIds,
        seats: g.tableIds.reduce(
          (sum, id) =>
            sum + joinedSeatUpperBound(state.tables.find((t) => t.id === id)!),
          0,
        ),
      })),
  ];
  if (units.reduce((sum, u) => sum + u.seats, 0) < booking.guests) return null;
  const selections: Array<{ ids: string[]; capacity: number }> = [];
  // Bound subset exploration too: user-defined inventories may exceed 31 units.
  let subsetBudget = 30000;
  const subsetDeadline = Math.min(variants?.deadline ?? Infinity, Date.now() + 250);
  const suffix = units.map((_, i) =>
    units.slice(i).reduce((sum, u) => sum + u.seats, 0),
  );
  const maxExtensions = useEffectiveSeats
    ? Math.max(3, Math.ceil(booking.guests / 4))
    : 1;
  function collect(
    index: number,
    ids: string[],
    capacity: number,
    extensions = 0,
    include = true,
  ) {
    if (
      --subsetBudget < 0 ||
      Date.now() > subsetDeadline ||
      (!useEffectiveSeats && capacity > maxCapacity)
    )
      return;
    const sufficient = capacity >= booking.guests && ids.length >= 2;
    if (sufficient && include) selections.push({ ids, capacity });
    if (sufficient && extensions >= maxExtensions) return;
    if (
      index >= units.length ||
      capacity + (suffix[index] ?? 0) < booking.guests
    )
      return;
    collect(
      index + 1,
      [...ids, ...units[index].ids],
      capacity + units[index].seats,
      extensions + Number(sufficient),
    );
    collect(index + 1, ids, capacity, extensions, false);
  }
  collect(0, [], 0);
  if (report && (subsetBudget < 0 || Date.now() > subsetDeadline))
    report.exhausted = true;
  selections.sort(
    (a, b) =>
      a.capacity - b.capacity ||
      a.ids.length - b.ids.length ||
      a.ids.join().localeCompare(b.ids.join(), undefined, { numeric: true }),
  );
  const budget: SearchBudget = {
    remaining: 5000,
    repacks: 6,
    deadline: Math.min(variants?.deadline ?? Infinity, Date.now() + 1800),
  };
  let best: JoinedLayout | undefined;
  let bestCirculation: CirculationAssessment | undefined;
  let bestMoves = Infinity;
  let closestFailure = -Infinity;
  let audited = 0;
  let firstSuccess: number | undefined;
  const circulationBudgetUsed = () => audited >= 26 ||
    (firstSuccess !== undefined && audited > firstSuccess + 12);
  const auditsPerSelection = Math.floor(26 / Math.min(4, Math.max(1, selections.length)));
  for (const selection of selections) {
    if (budget.remaining <= 0 || Date.now() > budget.deadline) break;
    if (rankCirculation && circulationBudgetUsed()) break;
    const auditStart = audited;
    const ids = new Set(selection.ids),
      original = state.tables.filter((t) => ids.has(t.id));
    const absorbed = state.assemblies.filter((g) =>
      g.tableIds.some((id) => ids.has(id)),
    );
    const template: Assembly = {
      id: `join-${[...ids].sort().join("-")}`,
      tableIds: [...ids].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
      capacity: selection.capacity,
      label: [...ids]
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .join(" + "),
    };
    const remaining = state.assemblies.filter((g) => !absorbed.includes(g));
    const withBooking = (candidate: AppState): AppState => ({
      ...candidate,
      bookings: candidate.bookings.map((b) =>
        b.id === booking.id
          ? { ...b, tables: template.tableIds, status: "confirmed" }
          : b,
      ),
    });
    // The existing turns can rule out a grouping before placement. Check the
    // requested turn after placement, when its effective chairs are known.
    if (validate({ ...state, assemblies: [...remaining, template] })) continue;
    type Placement = { tables: Table[]; cost: number; blockers: number; shape: string };
    const comparePlacements = (a: Placement, b: Placement) => a.blockers - b.blockers || a.cost - b.cost;
    const byShape: Placement[][] = [];
    const others = state.tables.filter((t) => !ids.has(t.id)).map((table) => ({
      box: footprint(table, clearance),
      fixed: !movable.has(table.id),
    }));
    const originalById = new Map(original.map((table) => [table.id, table]));
    const perShape = rankCirculation || variants ? 5 : 160;
    const generationDeadline = Math.min(budget.deadline, Date.now() + 450);
    shapes: for (const vertical of [false, true]) {
      const ordered = [...original].sort(
        (a, b) =>
          (vertical ? a.y - b.y : a.x - b.x) ||
          a.id.localeCompare(b.id, undefined, { numeric: true }),
      );
      for (const reversed of [false, true]) {
        const order = reversed ? [...ordered].reverse() : ordered;
        for (const { tables: shape, label } of joinShapes(order, vertical, Boolean(variants))) {
          if (Date.now() > generationDeadline) {
            if (report) report.exhausted = true;
            break shapes;
          }
          if (useEffectiveSeats && chooseAssemblySeating(
            shape, [template], template.id, booking.guests, undefined, clearance,
          ).capacity < booking.guests)
            continue;
          const box = bounds(shape);
          if (box.w > room.w || box.h > room.h) continue;
          const xPrefs = shape.map((t) => originalById.get(t.id)!.x - t.x);
          const yPrefs = shape.map((t) => originalById.get(t.id)!.y - t.y);
          const candidates: Placement[] = [];
          const zonePenalty = booking.zone === "any"
            ? 0
            : shape.filter((t) => t.zone !== booking.zone).length * 100;
          byShape.push(candidates);
          for (const x of anchors(room.w - box.w, xPrefs)) {
            if (Date.now() > generationDeadline) {
              if (report) report.exhausted = true;
              break shapes;
            }
            for (const y of anchors(room.h - box.h, yPrefs)) {
              const tables = shape.map((t) => ({ ...t, x: t.x + x, y: t.y + y }));
              if (tables.some((t) => !legalBox(t, t.seatProfile ? 0 : clearance, room, obstacles)))
                continue;
              const boxes = tables.map((table) => footprint(table, clearance));
              const blocked = others.filter((other) => boxes.some((r) => intersects(r, other.box)));
              if (blocked.some((other) => other.fixed)) continue;
              const blockers = blocked.length;
              const cost = tables.reduce((sum, t) => {
                const old = originalById.get(t.id)!;
                return sum +
                  (changed(t, old) ? 1000 : 0) +
                  Math.abs(t.x - old.x) +
                  Math.abs(t.y - old.y) +
                  (t.rotation !== old.rotation ? 25 : 0);
              }, zonePenalty);
              candidates.push({ tables, cost, blockers, shape: label });
              if (candidates.length === perShape * 4) {
                candidates.sort(comparePlacements);
                candidates.length = perShape;
              }
            }
          }
        }
      }
    }
    for (const shape of byShape) {
      shape.sort(comparePlacements);
      if (shape.length > perShape) shape.length = perShape;
    }
    const choices = rankCirculation || variants
      ? Array.from({ length: perShape }, (_, index) => byShape.flatMap((shape) =>
          shape[index] ? [shape[index]] : [],
        ).sort(comparePlacements)).flat()
      : byShape.flat().sort(comparePlacements);
    for (const choice of choices) {
      if (rankCirculation && (
        circulationBudgetUsed() ||
        audited - auditStart >= auditsPerSelection
      )) break;
      if (--budget.remaining < 0 || Date.now() > budget.deadline) break;
      const localGroup = chooseAssemblySeating(
        choice.tables,
        [template],
        template.id,
        booking.guests,
        room,
        clearance,
      );
      if (localGroup.capacity < booking.guests) continue;
      const tables = clearSpace(
        state,
        choice.tables,
        [...remaining, localGroup],
        ids,
        movable,
        budget,
      );
      if (!tables) continue;
      const group = chooseAssemblySeating(
        tables,
        [...remaining, localGroup],
        template.id,
        booking.guests,
        room,
        clearance,
      );
      if (group.capacity < booking.guests || group.capacity > maxCapacity) continue;
      const assemblies = [...remaining, group];
      if (validLayout(tables, assemblies, clearance, room))
        continue;
      if (validate(withBooking({ ...state, tables, assemblies }))) continue;
      const affected = state.tables
        .filter(
          (t) =>
            ids.has(t.id) || changed(t, tables.find((n) => n.id === t.id)!),
        )
        .map((t) => t.id);
      const result = { tables, assemblies, group, affected, shape: choice.shape };
      if (!rankCirculation) {
        if (!variants || variants.offer(result)) return best ?? result;
        best ??= result;
        continue;
      }
      audited++;
      const circulation = assessSearchCirculation(
        room,
        tables,
        configureSeating(tables, assemblies, room, clearance),
        guestPassage ?? 0,
        serviceAisle ?? 0,
        variants?.previewFloor,
      );
      if (circulation.error) {
        if (report && circulation.margin > closestFailure) {
          report.circulationError = circulation.error;
          closestFailure = circulation.margin;
        }
        continue;
      }
      if (!circulation.reducedPassages) firstSuccess ??= audited;
      const measured = { ...result, ...proposalPassage(circulation) };
      if (variants?.offer(measured)) return best ?? measured;
      const moves = tables.filter((t, i) => changed(t, state.tables[i])).length;
      if (
        !bestCirculation ||
        circulation.margin > bestCirculation.margin ||
        (circulation.margin === bestCirculation.margin &&
          (circulation.serviceDistance < bestCirculation.serviceDistance ||
            (circulation.serviceDistance === bestCirculation.serviceDistance &&
              (moves < bestMoves ||
                (moves === bestMoves && group.capacity < best!.group.capacity)))))
      ) {
        best = measured;
        bestCirculation = circulation;
        bestMoves = moves;
      }
    }
  }
  if (
    report &&
    (budget.remaining <= 0 ||
      budget.repacks <= 0 ||
      (rankCirculation && circulationBudgetUsed()) ||
      Date.now() > budget.deadline)
  )
    report.exhausted = true;
  return best ?? null;
}

/** Refit complete table units in a changed room; protected units keep their exact position. */
export function planRoomTables(
  state: AppState,
  protectedIds: Set<string>,
  deadline = Date.now() + 2200,
): Table[] | null {
  const room = roomOf(state),
    obstacles = forbiddenAreas(room),
    clearance = state.settings.clearance;
  const grouped = new Set(state.assemblies.flatMap((g) => g.tableIds));
  const units = [
    ...state.assemblies.map((g) =>
      state.tables.filter((t) => g.tableIds.includes(t.id)),
    ),
    ...state.tables.filter((t) => !grouped.has(t.id)).map((t) => [t]),
  ];
  const fixedUnits = units.filter((ts) =>
      ts.some((t) => protectedIds.has(t.id)),
    ),
    fixed = fixedUnits.flat();
  const fixedGroups = state.assemblies.filter((g) =>
    g.tableIds.every((id) => fixed.some((t) => t.id === id)),
  );
  if (validLayout(fixed, fixedGroups, clearance, room)) return null;
  const moving = units
    .filter((ts) => !fixedUnits.includes(ts))
    .sort((a, b) => {
      const x = bounds(a),
        y = bounds(b);
      return y.w * y.h - x.w * x.h;
    });
  const choices: Table[][][] = [];
  for (const unit of moving) {
    const original = bounds(unit),
      candidates: Array<{ tables: Table[]; cost: number }> = [];
    for (const rotate of [false, true]) {
      if (rotate && original.w === original.h) continue;
      const shapes = unit.map((t) =>
        rotate
          ? {
              ...t,
              x: original.h - (t.y - original.y) - t.h,
              y: t.x - original.x,
              w: t.h,
              h: t.w,
              rotation: (t.rotation + 90) % 180,
            }
          : { ...t, x: t.x - original.x, y: t.y - original.y },
      );
      const box = bounds(shapes);
      const xs = anchors(room.w - box.w, [
        original.x,
        clearance,
        room.w - box.w - clearance,
        ...obstacles.flatMap((o) => [
          o.x + o.w + clearance,
          o.x - box.w - clearance,
        ]),
      ]);
      const ys = anchors(room.h - box.h, [
        original.y,
        clearance,
        room.h - box.h - clearance,
        ...obstacles.flatMap((o) => [
          o.y + o.h + clearance,
          o.y - box.h - clearance,
        ]),
      ]);
      for (const x of xs) {
        if (Date.now() > deadline) return null;
        for (const y of ys) {
          if (!legalBox({ ...box, x, y }, clearance, room, obstacles)) continue;
          const tables = shapes.map((t) => ({ ...t, x: t.x + x, y: t.y + y }));
          if (
            tables.some((t) =>
              fixed.some((f) =>
                intersects(envelope(t, clearance), envelope(f, clearance)),
              ),
            )
          )
            continue;
          candidates.push({
            tables,
            cost:
              Math.abs(x - original.x) +
              Math.abs(y - original.y) +
              (rotate ? 60 : 0),
          });
        }
      }
    }
    candidates.sort((a, b) => a.cost - b.cost);
    if (!candidates.length) return null;
    choices.push(candidates.slice(0, 512).map((c) => c.tables));
  }
  let budget = 2500;
  function place(index: number, placed: Table[]): Table[] | null {
    if (index === moving.length) return placed;
    if (--budget < 0 || Date.now() > deadline) return null;
    for (const tables of choices[index]) {
      if (
        tables.some((t) =>
          placed.some((p) =>
            intersects(envelope(t, clearance), envelope(p, clearance)),
          ),
        )
      )
        continue;
      const result = place(index + 1, [...placed, ...tables]);
      if (result) return result;
    }
    return null;
  }
  const packed = place(0, []);
  if (!packed) return null;
  const tables = state.tables.map(
    (t) => packed.find((p) => p.id === t.id) ?? t,
  );
  return validLayout(tables, state.assemblies, clearance, room) ? null : tables;
}
