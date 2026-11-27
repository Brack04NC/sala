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
  envelope,
  intersects,
  seatingCapacity,
  validLayout,
} from "./geometry";
import { forbiddenAreas, roomOf } from "./room";

interface JoinedLayout {
  tables: Table[];
  assemblies: Assembly[];
  group: Assembly;
  affected: string[];
}
interface Unit {
  ids: string[];
  seats: number;
}
interface SearchBudget {
  remaining: number;
  repacks: number;
  deadline: number;
}
const changed = (a: Table, b: Table) =>
  a.x !== b.x ||
  a.y !== b.y ||
  a.w !== b.w ||
  a.h !== b.h ||
  a.rotation !== b.rotation;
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
): { tables: Table[]; assemblies: Assembly[]; affected: string[] } | null {
  const room = roomOf(state),
    obstacles = forbiddenAreas(room);
  const ids = new Set(group.tableIds),
    assemblies = state.assemblies.filter((g) => g.id !== group.id);
  const fixed = state.tables.filter((t) => !ids.has(t.id) || t.locked);
  if (validLayout(fixed, assemblies, state.settings.clearance, room))
    return null;
  const moving = state.tables
    .filter((t) => ids.has(t.id) && !t.locked)
    .sort((a, b) => b.w * b.h - a.w * a.h || a.id.localeCompare(b.id));
  let budget = 1500;
  function park(index: number, placed: Table[]): Table[] | null {
    if (index === moving.length) return placed;
    if (--budget < 0) return null;
    const old = moving[index],
      candidates: Array<{ table: Table; cost: number }> = [];
    for (const rotate of [false, true]) {
      if (rotate && old.w === old.h) continue;
      const shape = rotate
        ? { ...old, w: old.h, h: old.w, rotation: (old.rotation + 90) % 180 }
        : old;
      for (const x of anchors(room.w - shape.w, [old.x]))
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
      ? planRoomTables({ ...state, assemblies }, protectedIds)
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
  const footprint = envelope(bounds(joined), state.settings.clearance);
  const rest = state.tables.filter((t) => !selected.has(t.id));
  const blockers = rest.filter((t) =>
    intersects(footprint, envelope(t, state.settings.clearance)),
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
export function planJoin(
  state: AppState,
  booking: Booking,
  available: Set<string>,
  movable: Set<string>,
  validate: (s: AppState) => string | null,
  maxCapacity = Infinity,
  report?: { exhausted: boolean },
): JoinedLayout | null {
  const room = roomOf(state),
    obstacles = forbiddenAreas(room);
  const grouped = new Set(state.assemblies.flatMap((g) => g.tableIds));
  const units: Unit[] = [
    ...state.tables
      .filter((t) => !grouped.has(t.id) && available.has(t.id))
      .map((t) => ({ ids: [t.id], seats: t.seats })),
    ...state.assemblies
      .filter((g) => g.tableIds.every((id) => available.has(id)))
      .map((g) => ({
        ids: g.tableIds,
        seats: g.tableIds.reduce(
          (sum, id) => sum + state.tables.find((t) => t.id === id)!.seats,
          0,
        ),
      })),
  ];
  if (units.reduce((sum, u) => sum + u.seats, 0) < booking.guests) return null;
  const selections: Array<{ ids: string[]; capacity: number }> = [];
  // Bound subset exploration too: user-defined inventories may exceed 31 units.
  let subsetBudget = 30000;
  const subsetDeadline = Date.now() + 250;
  const suffix = units.map((_, i) =>
    units.slice(i).reduce((sum, u) => sum + u.seats, 0),
  );
  function collect(index: number, ids: string[], capacity: number) {
    if (
      --subsetBudget < 0 ||
      Date.now() > subsetDeadline ||
      capacity > maxCapacity
    )
      return;
    if (capacity >= booking.guests && ids.length >= 2) {
      selections.push({ ids, capacity });
      return;
    }
    if (
      index >= units.length ||
      capacity + (suffix[index] ?? 0) < booking.guests
    )
      return;
    collect(
      index + 1,
      [...ids, ...units[index].ids],
      capacity + units[index].seats,
    );
    collect(index + 1, ids, capacity);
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
    deadline: Date.now() + 1800,
  };
  for (const selection of selections) {
    if (budget.remaining <= 0 || Date.now() > budget.deadline) break;
    const ids = new Set(selection.ids),
      original = state.tables.filter((t) => ids.has(t.id));
    const absorbed = state.assemblies.filter((g) =>
      g.tableIds.some((id) => ids.has(id)),
    );
    const group: Assembly = {
      id: `join-${[...ids].sort().join("-")}`,
      tableIds: [...ids].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
      capacity: selection.capacity,
      label: [...ids]
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .join(" + "),
    };
    const assemblies = [
      ...state.assemblies.filter((g) => !absorbed.includes(g)),
      group,
    ];
    const withBooking = (candidate: AppState): AppState => ({
      ...candidate,
      bookings: candidate.bookings.map((b) =>
        b.id === booking.id
          ? { ...b, tables: group.tableIds, status: "confirmed" }
          : b,
      ),
    });
    // Adding the assembly must preserve every confirmed booking, including future turns.
    if (validate(withBooking({ ...state, assemblies }))) continue;
    const choices: Array<{ tables: Table[]; cost: number; blockers: number }> =
      [];
    for (const vertical of [false, true]) {
      const ordered = [...original].sort(
        (a, b) =>
          (vertical ? a.y - b.y : a.x - b.x) ||
          a.id.localeCompare(b.id, undefined, { numeric: true }),
      );
      for (const reversed of [false, true]) {
        const order = reversed ? [...ordered].reverse() : ordered;
        let offset = 0;
        const shapes = order.map((t) => {
          const long = Math.max(t.w, t.h),
            short = Math.min(t.w, t.h);
          const p = {
            ...t,
            x: vertical ? 0 : offset,
            y: vertical ? offset : 0,
            w: vertical ? short : long,
            h: vertical ? long : short,
            rotation: vertical ? 90 : 0,
          };
          offset += long;
          return p;
        });
        const box = bounds(shapes);
        if (
          box.w + 2 * state.settings.clearance > room.w ||
          box.h + 2 * state.settings.clearance > room.h
        )
          continue;
        const xPrefs = shapes.map(
            (t) => original.find((o) => o.id === t.id)!.x - t.x,
          ),
          yPrefs = shapes.map(
            (t) => original.find((o) => o.id === t.id)!.y - t.y,
          );
        const fixed = state.tables.filter(
          (t) => !ids.has(t.id) && !movable.has(t.id),
        );
        for (const x of anchors(room.w - box.w, xPrefs))
          for (const y of anchors(room.h - box.h, yPrefs)) {
            if (
              !legalBox(
                { ...box, x, y },
                state.settings.clearance,
                room,
                obstacles,
              )
            )
              continue;
            const footprint = envelope(
              { ...box, x, y },
              state.settings.clearance,
            );
            if (
              fixed.some((t) =>
                intersects(footprint, envelope(t, state.settings.clearance)),
              )
            )
              continue;
            const tables = shapes.map((t) => ({
              ...t,
              x: t.x + x,
              y: t.y + y,
            }));
            const blockers = state.tables.filter(
              (t) =>
                !ids.has(t.id) &&
                intersects(footprint, envelope(t, state.settings.clearance)),
            ).length;
            const zonePenalty =
              booking.zone === "any"
                ? 0
                : tables.filter((t) => t.zone !== booking.zone).length * 100;
            const cost = tables.reduce((sum, t) => {
              const old = original.find((o) => o.id === t.id)!;
              return (
                sum +
                (changed(t, old) ? 1000 : 0) +
                Math.abs(t.x - old.x) +
                Math.abs(t.y - old.y) +
                (t.rotation !== old.rotation ? 25 : 0)
              );
            }, zonePenalty);
            choices.push({ tables, cost, blockers });
          }
      }
    }
    choices.sort((a, b) => a.blockers - b.blockers || a.cost - b.cost);
    for (const choice of choices) {
      if (--budget.remaining < 0 || Date.now() > budget.deadline) break;
      const tables = clearSpace(
        state,
        choice.tables,
        assemblies,
        ids,
        movable,
        budget,
      );
      if (!tables) continue;
      const actualCapacity = seatingCapacity(
        tables.filter((t) => ids.has(t.id)),
      );
      if (actualCapacity < booking.guests) continue;
      group.capacity = actualCapacity;
      if (validLayout(tables, assemblies, state.settings.clearance, room))
        continue;
      if (validate(withBooking({ ...state, tables, assemblies }))) continue;
      const affected = state.tables
        .filter(
          (t) =>
            ids.has(t.id) || changed(t, tables.find((n) => n.id === t.id)!),
        )
        .map((t) => t.id);
      return { tables, assemblies, group, affected };
    }
  }
  if (
    report &&
    (budget.remaining <= 0 ||
      budget.repacks <= 0 ||
      Date.now() > budget.deadline)
  )
    report.exhausted = true;
  return null;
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
