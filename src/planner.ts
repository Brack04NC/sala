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
  validLayout,
} from "./geometry";
import { assessCirculation, type CirculationAssessment } from "./circulation";
import { forbiddenAreas, roomOf } from "./room";

export interface JoinedLayout {
  tables: Table[];
  assemblies: Assembly[];
  group: Assembly;
  affected: string[];
  shape?: string;
  minimumPassage?: number;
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
  circulationError?: string;
  configurationError?: string;
}
interface JoinVariantSearch {
  deadline: number;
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

function threeBranches(order: Table[], spineLength: number, shortMiddle: boolean) {
  const spine = row(order.slice(0, spineLength), false);
  const span = bounds(spine).w;
  const remaining = order.length - spineLength;
  const middle = Math.max(1, Math.floor(remaining / (shortMiddle ? 5 : 3)));
  const first = Math.ceil((remaining - middle) / 2);
  const arms = [
    order.slice(spineLength, spineLength + first),
    order.slice(spineLength + first, spineLength + first + middle),
    order.slice(spineLength + first + middle),
  ].map((arm) => arm.map((table) => alongAxis(table, true)));
  const widths = arms.map((arm) => Math.max(...arm.map((table) => table.w)));
  const gap = (span - widths.reduce((total, width) => total + width, 0)) / 2;
  if (gap <= 0) return null;
  let left = 0;
  const branches = arms.flatMap((arm, index) => {
    const width = widths[index];
    const center = left + width / 2;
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

function* joinShapes(order: Table[], vertical: boolean, variants: boolean) {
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
  const l = row(order.slice(0, -legLength), false);
  const elbow = [...l, ...leg(order.slice(-legLength), l[0], false)];
  yield offer("L", elbow);
  if (variants) yield offer("L", mirror(elbow));
  if (order.length < 4) return;
  const u = row(order.slice(0, -2 * legLength), false);
  if (u.length >= 2) {
    const horseshoe = [
      ...u,
      ...leg(order.slice(-2 * legLength, -legLength), u[0], false),
      ...leg(order.slice(-legLength), u.at(-1)!, true),
    ];
    yield offer("U", horseshoe);
    if (variants) yield offer("U", mirror(horseshoe));
  }

  if (order.length < 6) return;
  const lengths = new Set([
    Math.floor(order.length / 2),
    Math.ceil(order.length / 3),
    Math.min(order.length - 3, Math.ceil(order.length / 2) + 1),
  ]);
  for (const spineLength of lengths) {
    if (spineLength < 3) continue;
    for (const shortMiddle of order.length - spineLength >= 6 ? [false, true] : [false]) {
      const e = threeBranches(order, spineLength, shortMiddle);
      if (!e) continue;
      yield offer("E", e);
      yield offer("E", mirror(e));
    }
  }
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
      const circulation = assessCirculation(
        room,
        tables,
        configureSeating(tables, assemblies, room, clearance),
        guestPassage ?? 0,
        serviceAisle ?? 0,
      );
      if (circulation.error) {
        if (report && circulation.margin > closestFailure) {
          report.circulationError = circulation.error;
          closestFailure = circulation.margin;
        }
        continue;
      }
      firstSuccess ??= audited;
      const measured = { ...result, minimumPassage: circulation.minimumWidth };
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
