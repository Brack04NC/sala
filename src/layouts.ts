import type { AppState, Assembly, ServiceLayout, Table } from "./types";
import {
  activeAt,
  bookingMinute as importBookingMinute,
  bookingServiceDate,
  bookingTableIds,
  bookingUsesCurrentLayout,
  effectiveTableIds,
  interval,
  localDate,
  stamp,
  validateBookings,
  validateOperationalCirculation,
} from "./engine";
import { validLayout } from "./geometry";
import { planRoomTables } from "./planner";
import { roomOf } from "./room";
import { layoutAt, sameServiceLayout, saveTimedLayout } from "./timeline";
import { legacyLayoutMinute, migrateServiceTimeline } from "./migrateTimeline";
import { civilParts } from "./time";
import { restaurantConfig } from "./restaurant.config";

export const captureLayout = (s: AppState): ServiceLayout => ({
  room: structuredClone(roomOf(s)),
  inventory: s.tables.map(({ locked, manualMoveAllowed, ...t }) => ({
    ...structuredClone(t),
    locked: false,
  })),
  ...(s.layoutManualMoveIds?.length
    ? { manualMoveIds: s.layoutManualMoveIds }
    : {}),
  positions: s.tables.map(({ id, x, y, rotation }) => ({ id, x, y, rotation })),
  assemblies: structuredClone(s.assemblies),
  ...(s.layoutFrom === undefined ? {} : { layoutFrom: s.layoutFrom }),
});
export function tablesForLayout(
  s: Pick<AppState, "tables">,
  layout: ServiceLayout,
): Table[] {
  const positions = new Map(layout.positions.map((pose) => [pose.id, pose]));
  const inventory = new Map(layout.inventory?.map((table) => [table.id, table]));
  return s.tables.map((t) => {
    const p = positions.get(t.id);
    if (!p) return { ...t };
    const stored = inventory.get(t.id);
    // The planner can swap sides without changing rotation. A saved footprint
    // restores that orientation without reviving an obsolete table size.
    const sameFootprint =
      stored &&
      ((stored.w === t.w && stored.h === t.h) ||
        (stored.w === t.h && stored.h === t.w));
    const rotated = Math.abs(t.rotation - p.rotation) % 180 === 90;
    return {
      ...t,
      x: p.x,
      y: p.y,
      rotation: p.rotation,
      w: sameFootprint ? stored.w : rotated ? t.h : t.w,
      h: sameFootprint ? stored.h : rotated ? t.w : t.h,
    };
  });
}
const geometryError = (s: AppState) =>
  validLayout(s.tables, s.assemblies, s.settings.clearance, roomOf(s));
const existingGroups = (s: AppState, groups: Assembly[]) =>
  groups.filter((g) =>
    g.tableIds.every((id) => s.tables.some((t) => t.id === id)),
  );
export function rememberServiceLayout(
  s: AppState,
  baseline?: ServiceLayout,
): AppState {
  return saveServiceLayout(s, captureLayout(s), baseline);
}
function saveServiceLayout(
  s: AppState,
  layout: ServiceLayout,
  baseline?: ServiceLayout,
): AppState {
  if (!s.layoutDate) return s;
  return {
    ...s,
    serviceLayouts: { ...s.serviceLayouts, [s.layoutDate]: layout },
    serviceTimeline:
      s.serviceTimeline && s.layoutTime === undefined
        ? { ...s.serviceTimeline, [s.layoutDate]: [{ ...layout, from: 0 }] }
        : saveTimedLayout(s, layout, baseline),
  };
}

/** Apply a release's actual movements to the physical snapshot for that turn. */
function releaseSnapshot(
  stored: ServiceLayout & { inventory: Table[] },
  before: ServiceLayout,
  after: ServiceLayout,
): ServiceLayout & { inventory: Table[] } {
  const oldPositions = new Map(before.positions.map((p) => [p.id, p]));
  const oldInventory = new Map(
    before.inventory?.map((table) => [table.id, table]),
  );
  const newInventory = new Map(
    after.inventory?.map((table) => [table.id, table]),
  );
  const moved = new Map(
    after.positions
      .filter((p) => {
        const old = oldPositions.get(p.id);
        const oldTable = oldInventory.get(p.id);
        const newTable = newInventory.get(p.id);
        return (
          old &&
          (p.x !== old.x ||
            p.y !== old.y ||
            p.rotation !== old.rotation ||
            oldTable?.w !== newTable?.w ||
            oldTable?.h !== newTable?.h)
        );
      })
      .map((p) => [p.id, p]),
  );
  const retained = new Set(after.assemblies.map((g) => g.id));
  const released = new Set(
    before.assemblies.filter((g) => !retained.has(g.id)).map((g) => g.id),
  );
  return {
    room: stored.room,
    manualMoveIds: stored.manualMoveIds,
    layoutFrom: stored.layoutFrom,
    positions: stored.positions.map((p) => moved.get(p.id) ?? p),
    inventory: tablesForLayout({ tables: stored.inventory }, {
      ...after,
      positions: [...moved.values()],
    }),
    assemblies: stored.assemblies.filter((g) => !released.has(g.id)),
  };
}
/** Migrate the saved room without replacing custom furniture with demo coordinates. */
function initializeLayoutsBase(state: AppState, date = localDate()): AppState {
  if (state.defaultLayout && state.layoutDate && state.serviceLayouts) {
    if (state.serviceTimeline) return state;
    const frames = {
      ...state.serviceLayouts,
      [state.layoutDate]: captureLayout(state),
    };
    return {
      ...state,
      layoutTime:
        state.layoutTime ??
        legacyLayoutMinute(state.layoutDate, frames[state.layoutDate]),
      serviceTimeline: migrateServiceTimeline(state, frames),
    };
  }
  let base: AppState = { ...state, assemblies: [] };
  const originals = new Map<
    string,
    { x: number; y: number; rotation: number }
  >();
  for (const event of state.history ?? []) {
    const t = event.tableBefore ?? event.tableAfter;
    if (t && !originals.has(t.id)) originals.set(t.id, t);
  }
  const positions = state.tables.map((t) => ({
    id: t.id,
    ...(originals.get(t.id) ?? { x: t.x, y: t.y, rotation: t.rotation }),
  }));
  base = {
    ...base,
    tables: tablesForLayout(state, { positions, assemblies: [] }),
  };
  if (geometryError(base)) {
    const packed = planRoomTables(base, new Set());
    if (packed) base = { ...base, tables: packed };
    else base = state;
  }
  const mostFrequent = [
    ...new Set(state.bookings.map(bookingServiceDate)),
  ].sort(
    (a, b) =>
      state.bookings.filter((x) => bookingServiceDate(x) === b).length -
      state.bookings.filter((x) => bookingServiceDate(x) === a).length,
  )[0];
  const from =
    state.layoutFrom === undefined ? undefined : new Date(state.layoutFrom);
  const inferred = from
    ? bookingServiceDate({ date: localDate(from), time: civilParts(from).time })
    : (mostFrequent ?? date);
  const layoutDate = state.layoutDate ?? inferred;
  const serviceLayouts = {
    ...state.serviceLayouts,
    [layoutDate]: captureLayout(state),
  };
  // Old saves used one room for all dates. Preserve groups explicitly referenced
  // by those dates before introducing independent layouts.
  for (const b of state.bookings)
    if (b.tables.length > 1 && !serviceLayouts[bookingServiceDate(b)])
      serviceLayouts[bookingServiceDate(b)] = captureLayout(state);
  return {
    ...state,
    defaultLayout: state.defaultLayout ?? captureLayout(base),
    layoutDate,
    layoutTime: state.layoutTime ?? restaurantConfig.service.defaultView,
    serviceLayouts,
    serviceTimeline: Object.fromEntries(
      Object.entries(serviceLayouts).map(([date, layout]) => [
        date,
        [{ ...structuredClone(layout), from: 0 }],
      ]),
    ),
  };
}
function fixedIds(s: AppState, date: string, time: number): Set<string> {
  const ids = new Set(s.tables.filter((t) => t.locked).map((t) => t.id));
  for (const b of s.bookings)
    if (activeAt(b, date, time) && ["seated", "completed"].includes(b.status))
      bookingTableIds(s, b).forEach((id) => ids.add(id));
  return new Set(effectiveTableIds([...ids], s.assemblies));
}
/** Try original places first; then repack complete units, never moving hard locks. */
function restore(
  s: AppState,
  date: string,
  time: number,
  hard: Set<string>,
): AppState {
  const bookings = s.bookings.filter(
    (b) =>
      b.tables.length &&
      b.status !== "cancelled" &&
      b.status !== "pending" &&
      (bookingUsesCurrentLayout(s, b) || activeAt(b, date, time)),
  );
  const soft = new Set(bookings.flatMap((b) => bookingTableIds(s, b)));
  const needed = s.assemblies.filter(
    (g) =>
      g.tableIds.some((id) => hard.has(id)) ||
      bookings.some(
        (b) =>
          b.tables.length > 1 && b.tables.some((id) => g.tableIds.includes(id)),
      ),
  );
  const grouped = new Set(needed.flatMap((g) => g.tableIds));
  const preferred = tablesForLayout(s, s.defaultLayout!);
  const tables = s.tables.map((t) =>
    hard.has(t.id) || soft.has(t.id) || grouped.has(t.id)
      ? t
      : preferred.find((p) => p.id === t.id)!,
  );
  const candidate: AppState = {
    ...s,
    tables,
    assemblies: needed,
    layoutNotice: undefined,
  };
  const valid = (c: AppState) =>
    !geometryError(c) && !validateOperationalCirculation(c) &&
    !validateBookings(c, stamp(date, time));
  const baseline = captureLayout(s);
  const stored = layoutAt(s, date, time);
  const save = (next: AppState) => {
    if (!valid(next)) return null;
    const live = captureLayout(next);
    if (sameServiceLayout(baseline, live)) return next;
    if (!stored?.inventory || !stored.room)
      return saveServiceLayout(next, live, baseline);
    const snapshot = releaseSnapshot(
      { ...stored, inventory: stored.inventory, room: stored.room },
      baseline,
      live,
    );
    if (validLayout(snapshot.inventory, snapshot.assemblies, s.settings.clearance, stored.room))
      return null;
    return saveServiceLayout(next, snapshot, stored);
  };
  const preferredResult = save(candidate);
  if (preferredResult) return preferredResult;
  // First preserve confirmed resources in place. If necessary they may move as
  // rigid units, while their identities and assignments remain unchanged.
  for (const protectedIds of [new Set([...hard, ...soft]), hard]) {
    const packed = planRoomTables(candidate, protectedIds);
    const result = packed && save({ ...candidate, tables: packed });
    if (result) return result;
  }
  return {
    ...s,
    layoutNotice:
      "Ripristino parziale: non è stata trovata una disposizione valida con gli ingombri e i blocchi attuali. È conservato l’ultimo allestimento sicuro. Libera spazio o sblocca i tavoli e riprova.",
  };
}
export function restoreDefaultPositions(
  state: AppState,
  date: string,
  time: number,
): AppState {
  const s = selectServiceDate(state, date, time);
  return {
    ...restore(s, date, time, fixedIds(s, date, time)),
    revision: s.revision + 1,
  };
}
export function selectServiceDate(
  state: AppState,
  date: string,
  time: number,
): AppState {
  let s = initializeLayouts(state, date);
  if (s.layoutDate === date && s.layoutTime === time) return s;
  const old = s,
    stored = layoutAt(s, date, time);
  const sameTurn =
    s.layoutDate === date &&
    s.layoutTime !== undefined &&
    stored === layoutAt(s, date, s.layoutTime);
  if (sameTurn) {
    const next = {
      ...s,
      layoutTime: time,
      layoutNotice: undefined,
      layoutManualMoveIds:
        stored && "from" in stored && stored.from === time
          ? stored.manualMoveIds
          : undefined,
      revision: state.revision + 1,
    };
    const error =
      geometryError(next) || validateBookings(next, stamp(date, time));
    if (error) throw Error(error);
    return next;
  }
  // Browsing a previously saved turn restores its geometry exactly. Locks do
  // not retroactively replace a different earlier turn with the latest layout.
  const savedTurn = s.layoutDate === date && s.layoutTime !== undefined && stored;
  const hard = savedTurn ? new Set<string>() : fixedIds(s, date, time);
  const layout = stored ?? s.defaultLayout!;
  s = {
    ...s,
    tables: tablesForLayout(s, layout),
    assemblies: existingGroups(s, layout.assemblies),
    layoutDate: date,
    layoutTime: time,
    layoutFrom: layout.layoutFrom,
    layoutManualMoveIds:
      "from" in layout && layout.from === time
        ? layout.manualMoveIds
        : undefined,
    layoutNotice: undefined,
  };
  if (hard.size) {
    const carried = old.assemblies.filter((g) =>
      g.tableIds.some((id) => hard.has(id)),
    );
    // A physically locked composition cannot be torn apart to load another date.
    const overlap = s.assemblies.find(
      (g) =>
        g.tableIds.some((id) => hard.has(id)) &&
        !carried.some((c) => g.tableIds.every((id) => c.tableIds.includes(id))),
    );
    if (overlap)
      throw Error(
        "La disposizione del giorno richiede una composizione diversa da un tavolo occupato o bloccato. Concludi il servizio o sblocca la posizione prima di cambiare giorno.",
      );
    s = {
      ...s,
      tables: s.tables.map((t) =>
        hard.has(t.id) ? old.tables.find((o) => o.id === t.id)! : t,
      ),
      assemblies: [
        ...s.assemblies.filter((g) => !g.tableIds.some((id) => hard.has(id))),
        ...carried,
      ],
    };
  }
  if (geometryError(s)) {
    const packed = planRoomTables(s, hard);
    if (!packed)
      throw Error(
        "Non è stata trovata una disposizione sicura per questo giorno con i blocchi e gli ingombri attuali. La sala resta sul servizio precedente.",
      );
    s = {
      ...s,
      tables: packed,
      layoutNotice:
        "Disposizione adattata agli ingombri e ai tavoli occupati o bloccati.",
    };
  }
  const error = validateBookings(s, stamp(date, time));
  if (error) throw Error(error);
  return { ...s, revision: state.revision + 1 };
}
/** Clean every planned frame that depended on a released reservation, not just the visible turn. */
export function restoreReleasedLayouts(
  state: AppState,
  booking: import("./types").Booking,
  date: string,
  time: number,
): AppState {
  const service = bookingServiceDate(booking);
  if (["completed", "seated"].includes(booking.status))
    return selectServiceDate(state, date, time);
  let next = state;
  const frames = structuredClone(next.serviceTimeline?.[service] ?? []);
  const from = importBookingMinute(booking),
    end = interval(booking)[1];
  const times = [
    ...new Set([
      from,
      ...frames
        .filter(
          (f, i) =>
            stamp(service, f.from) < end &&
            (frames[i + 1]?.from ?? Infinity) > from,
        )
        .map((f) => f.from),
    ]),
  ].sort((a, b) => a - b);
  // Never rewrite snapshots of services that have actually been concluded.
  const closed = next.bookings.filter(
    (b) => bookingServiceDate(b) === service && b.status === "completed",
  );
  const notices: string[] = [];
  for (const minute of times) {
    if (
      closed.some(
        (b) =>
          interval(b)[0] <= stamp(service, minute) &&
          interval(b)[1] > stamp(service, minute),
      )
    )
      continue;
    const context = selectServiceDate(next, service, minute);
    next = restoreDefaultPositions(context, service, minute);
    if (next.layoutNotice) notices.push(next.layoutNotice);
  }
  next = selectServiceDate(next, date, time);
  return {
    ...next,
    layoutNotice: notices.length
      ? [...new Set(notices)].join(" ")
      : next.layoutNotice,
  };
}
export function deleteReservation(
  state: AppState,
  id: string,
  date: string,
  time: number,
): AppState {
  const current = selectServiceDate(state, date, time),
    booking = current.bookings.find((b) => b.id === id);
  if (!booking) return current;
  return restoreReleasedLayouts(
    { ...current, bookings: current.bookings.filter((b) => b.id !== id) },
    booking,
    date,
    time,
  );
}
export function saveDefaultLayout(state: AppState): AppState {
  const error = geometryError(state) || validateOperationalCirculation(state);
  if (error) throw Error(error);
  return {
    ...initializeLayouts(state),
    defaultLayout: captureLayout(state),
    revision: state.revision + 1,
  };
}
/** Inventory and room edits also validate the reusable default against new sizes. */
export function refreshDefaultLayout(
  previous: AppState,
  next: AppState,
): AppState {
  if (!previous.defaultLayout) return next;
  const layout = {
    ...previous.defaultLayout,
    assemblies: existingGroups(next, previous.defaultLayout.assemblies),
  };
  let candidate = {
    ...next,
    tables: tablesForLayout(next, layout),
    assemblies: layout.assemblies,
  };
  if (geometryError(candidate)) {
    const packed = planRoomTables(candidate, new Set());
    if (!packed)
      throw Error(
        "La modifica non lascia spazio per la disposizione predefinita. Separa le composizioni o modifica la sala prima di salvare.",
      );
    candidate = { ...candidate, tables: packed };
  }
  const circulationError = validateOperationalCirculation(candidate);
  if (circulationError) throw Error(`Disposizione predefinita: ${circulationError}`);
  return { ...next, defaultLayout: captureLayout(candidate) };
}

/** Freeze legacy furniture on first upgrade, before any later inventory edit. */
export function initializeLayouts(
  state: AppState,
  date = localDate(),
): AppState {
  const s = initializeLayoutsBase(state, date);
  const freeze = (
    layout: ServiceLayout,
    serviceDate?: string,
    minute = 0,
  ): ServiceLayout => {
    if (layout.inventory && layout.room) return layout;
    const at = serviceDate ? stamp(serviceDate, minute) : Infinity;
    const inventory = layout.positions.flatMap((p) => {
      const current = [...s.tables, ...(s.retiredTables ?? [])].find(
        (t) => t.id === p.id,
      );
      if (!current) return [];
      const evidence = (s.history ?? [])
        .flatMap((event) => [
          ...(event.tableBefore
            ? [{ at: event.effectiveAt, value: event.tableBefore }]
            : []),
          ...(event.tableAfter
            ? [{ at: event.effectiveAt, value: event.tableAfter }]
            : []),
        ])
        .filter((e) => e.value.id === p.id)
        .sort((a, b) => a.at - b.at);
      const previous =
        [...evidence].reverse().find((e) => e.at <= at)?.value ??
        evidence[0]?.value;
      const source = previous
        ? {
            ...current,
            w: previous.w,
            h: previous.h,
            seats: previous.seats,
            rotation: previous.rotation,
          }
        : current;
      const rotate = Math.abs(source.rotation - p.rotation) % 180 === 90;
      return [
        {
          ...source,
          ...p,
          w: rotate ? source.h : source.w,
          h: rotate ? source.w : source.h,
          locked: false,
          manualMoveAllowed: undefined,
        },
      ];
    });
    return {
      ...layout,
      inventory: layout.inventory ?? inventory,
      room: layout.room ?? structuredClone(roomOf(s)),
    };
  };
  return {
    ...s,
    defaultLayout: s.defaultLayout ? freeze(s.defaultLayout) : undefined,
    serviceLayouts: Object.fromEntries(
      Object.entries(s.serviceLayouts ?? {}).map(([date, layout]) => [
        date,
        freeze(layout, date),
      ]),
    ),
    serviceTimeline: Object.fromEntries(
      Object.entries(s.serviceTimeline ?? {}).map(([date, frames]) => [
        date,
        frames.map((f) => ({ ...freeze(f, date, f.from), from: f.from })),
      ]),
    ),
  };
}
