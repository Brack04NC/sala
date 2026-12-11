import { assessCirculation, type CirculationAssessment } from "./circulation";
import {
  applyProposal,
  assignmentCapacity,
  bookingMinute,
  bookingServiceDate,
  resourceFree,
  splitAssignmentRows,
  stamp,
  tableState,
  validateBookings,
  validateProposalProtection,
} from "./engine";
import { chooseAssemblySeating, configureSeating, validLayout } from "./geometry";
import { selectServiceDate } from "./layouts";
import { roomOf } from "./room";
import type { AppState, Assembly, Booking, Proposal, Table } from "./types";

export interface AssemblyPlacement {
  id: string;
  x: number;
  y: number;
  rotation?: number;
}

export interface AssemblyDraft {
  revision: number;
  date: string;
  time: number;
  tableId: string;
  placements: AssemblyPlacement[];
  booking?: Booking;
  seating?: Assembly["seating"];
  seed?: Proposal;
  tables: Table[];
  assemblies: Assembly[];
  group?: Assembly;
  groups?: Assembly[];
  capacity: number;
  error: string | null;
  circulation?: CirculationAssessment;
}

function assertEditable(state: AppState, booking?: Booking) {
  if (!booking) return;
  const saved = state.bookings.find((b) => b.id === booking.id);
  if (
    !["pending", "confirmed", "arrived"].includes(booking.status) ||
    (saved && !["pending", "confirmed", "arrived"].includes(saved.status))
  )
    throw Error("Puoi preparare un allestimento per un servizio ancora da iniziare.");
  if (
    !booking.id ||
    !booking.name.trim() ||
    !Number.isInteger(booking.guests) ||
    booking.guests < 1 ||
    booking.guests > 100 ||
    !Number.isFinite(booking.duration) ||
    booking.duration < 15 ||
    booking.duration > 480 ||
    !Number.isFinite(booking.reset) ||
    booking.reset < 0 ||
    booking.reset > 120
  )
    throw Error("Compila i dati della prenotazione prima di preparare l’allestimento.");
  stamp(booking.date, booking.time);
}

function assemblyContext(
  state: AppState,
  date: string,
  time: number,
  booking?: Booking,
) {
  return selectServiceDate(
    state,
    booking ? bookingServiceDate(booking) : date,
    booking ? bookingMinute(booking) : time,
  );
}

function availableIds(context: AppState, booking?: Booking, allowLocked = false): string[] {
  const others = context.bookings.filter((b) => b.id !== booking?.id);
  const hall = { ...context, bookings: others };
  const date = context.layoutDate!;
  const time = context.layoutTime!;
  return hall.tables
    .filter(
      (t) =>
        (allowLocked || !t.locked) &&
        tableState(t.id, hall, date, time) === "free" &&
        (!booking ||
          resourceFree([t.id], booking, others, hall.assemblies, hall)),
    )
    .map((t) => t.id);
}

export function eligibleTableIds(
  state: AppState,
  date: string,
  time: number,
  booking?: Booking,
): string[] {
  assertEditable(state, booking);
  return availableIds(assemblyContext(state, date, time, booking), booking);
}

function atPlacement(table: Table, p: AssemblyPlacement): Table {
  const rotation = p.rotation ?? table.rotation;
  const rotate = Math.abs(rotation - table.rotation) % 180 === 90;
  return {
    ...table,
    x: p.x,
    y: p.y,
    w: rotate ? table.h : table.w,
    h: rotate ? table.w : table.h,
    rotation,
  };
}

function assignTables(
  state: AppState,
  tableIds: string[],
  booking?: Booking,
  splitSeating?: true,
) {
  if (!booking) return state.bookings;
  const b: Booking = {
    ...booking,
    name: booking.name.trim(),
    tables: [...tableIds],
    status: booking.status === "arrived" ? "arrived" : "confirmed",
    assignmentPaused: undefined,
    resizeFrom: undefined,
    issue: undefined,
  };
  if (splitSeating) b.splitSeating = true;
  else delete b.splitSeating;
  return state.bookings.some((other) => other.id === b.id)
    ? state.bookings.map((other) => other.id === b.id ? b : other)
    : [...state.bookings, b];
}

export function previewAssembly(
  state: AppState,
  date: string,
  time: number,
  tableId: string,
  placements: AssemblyPlacement[],
  booking?: Booking,
  seating?: Assembly["seating"],
  seed?: Proposal,
  checkCirculation = true,
): AssemblyDraft {
  assertEditable(state, booking);
  const context = assemblyContext(state, date, time, booking);
  const draft: AssemblyDraft = {
    revision: state.revision,
    date: context.layoutDate!,
    time: context.layoutTime!,
    tableId,
    placements: structuredClone(placements),
    booking: booking && structuredClone(booking),
    seed: seed && structuredClone(seed),
    seating: seating && structuredClone(seating),
    tables: context.tables,
    assemblies: context.assemblies,
    capacity: 0,
    error: null,
  };
  if (
    seed &&
    (seed.revision !== context.revision ||
      seed.serviceDate !== draft.date ||
      seed.viewTime !== draft.time)
  )
    return { ...draft, error: "La proposta non è aggiornata per questo servizio." };

  const sourceTables = seed?.tables ?? context.tables;
  const sourceGroups = seed?.assemblies ?? context.assemblies;
  const reflow = seed?.reflowBookingId !== undefined;
  if (seed && reflow) {
    if (seed.reflowBookingId !== booking?.id)
      return { ...draft, error: "La proposta si riferisce a un’altra prenotazione." };
    const error = validateProposalProtection(context, seed, draft.date, draft.time);
    if (error) return { ...draft, error };
  }
  const split = seed?.bookings.find((b) => b.id === booking?.id && b.splitSeating);
  if (split && booking?.keepTogether)
    return { ...draft, error: "Per il gruppo unito scegli una sola tavolata." };
  const rows = split && splitAssignmentRows(sourceGroups, split.tables);
  if (split && (
    !rows || !seed?.assigned.includes(split.id) || !split.tables.includes(tableId) ||
    placements.length > 0 || seating !== undefined
  ))
    return { ...draft, error: "Seleziona la proposta con entrambe le file complete." };
  const base = sourceGroups.find((g) => g.tableIds.includes(tableId));
  const members = split?.tables ?? [...(base?.tableIds ?? [tableId]), ...placements.map((p) => p.id)];
  const free = new Set(availableIds(context, booking));
  const locked = members.some((id) => context.tables.find((table) => table.id === id)?.locked);
  // A verified assignment may use a locked table, but cannot edit its composition.
  const fixedAssignment = locked && seed && booking &&
    seed.assigned.includes(booking.id) && !placements.length && seating === undefined;
  const available = fixedAssignment ? new Set(availableIds(context, booking, true)) : free;
  if (seed && (
    seed.tables.length !== context.tables.length ||
    context.tables.some((table) => {
      const next = seed.tables.find((candidate) => candidate.id === table.id);
      return !next ||
        ((table.locked || (!reflow && split && !free.has(table.id))) &&
          JSON.stringify(sourceGroups.find((g) => g.tableIds.includes(table.id))) !==
          JSON.stringify(context.assemblies.find((g) => g.tableIds.includes(table.id)))) ||
        (!reflow && !free.has(table.id) && (
          table.x !== next.x ||
          table.y !== next.y ||
          table.w !== next.w ||
          table.h !== next.h ||
          table.rotation !== next.rotation
        ));
    })
  ))
    return { ...draft, error: "La proposta sposterebbe un tavolo impegnato o bloccato." };
  if (
    new Set(members).size !== members.length ||
    members.some((id) => !available.has(id)) ||
    placements.some(
      (p) =>
        ![p.x, p.y, p.rotation ?? 0].every(Number.isFinite) ||
        (p.rotation !== undefined && p.rotation % 90 !== 0) ||
        sourceGroups.some((g) => g.tableIds.includes(p.id)),
    )
  )
    return { ...draft, error: "I tavoli scelti non sono disponibili per questa composizione." };
  const byId = new Map(placements.map((p) => [p.id, p]));
  const tables = sourceTables.map((t) => {
    const placement = byId.get(t.id);
    return placement ? atPlacement(t, placement) : t;
  });
  const room = roomOf(context);
  const { clearance, guestPassage, serviceAisle } = context.settings;
  const assess = (groups: Assembly[]) =>
    checkCirculation && (guestPassage || serviceAisle)
      ? assessCirculation(
          room,
          tables,
          configureSeating(tables, groups, room, clearance),
          guestPassage ?? 0,
          serviceAisle ?? 0,
        )
      : undefined;
  if (split && rows && booking) {
    const assigned = assignTables(context, members, booking, true);
    const next = { ...context, tables, assemblies: sourceGroups, bookings: assigned };
    const capacity = assignmentCapacity(next, members, true);
    const layoutError = validLayout(tables, sourceGroups, clearance, room);
    const circulation = !layoutError ? assess(sourceGroups) : undefined;
    return {
      ...draft,
      tables,
      assemblies: sourceGroups,
      groups: rows,
      capacity,
      circulation,
      error: layoutError || circulation?.error ||
        (capacity < booking.guests && "Le due file non offrono abbastanza posti utilizzabili con la corsia richiesta.") ||
        validateBookings(next, -Infinity),
    };
  }
  if (members.length === 1) {
    const table = tables.find((t) => t.id === tableId);
    const capacity = table
      ? configureSeating(tables, sourceGroups, room, clearance)[tableId]?.length ?? 0
      : 0;
    const layoutError = validLayout(tables, sourceGroups, clearance, room);
    const circulation = !layoutError ? assess(sourceGroups) : undefined;
    const assignmentError = booking && capacity >= booking.guests
      ? validateBookings(
          {
            ...context,
            tables,
            assemblies: sourceGroups,
            bookings: assignTables(context, [tableId], booking),
          },
          -Infinity,
        )
      : "Aggiungi almeno un altro tavolo.";
    return {
      ...draft,
      tables,
      assemblies: sourceGroups,
      capacity,
      circulation,
      error: layoutError || circulation?.error || assignmentError,
    };
  }

  const requestedSeating = seating ?? base?.seating;
  const group: Assembly = {
    id: base?.id ?? `join-${[...members].sort().join("-")}`,
    tableIds: members,
    label: base && placements.length === 0 ? base.label : members.join(" + "),
    capacity: 0,
    ...(requestedSeating && Object.keys(requestedSeating).length
      ? { seating: requestedSeating }
      : {}),
  };
  let groups = [...sourceGroups.filter((g) => g !== base), group];
  const manualSeats = seating === undefined
    ? undefined
    : configureSeating(tables, groups, room, clearance);
  const configured = fixedAssignment && base ? base : manualSeats
    ? { ...group, capacity: members.reduce((sum, id) => sum + (manualSeats[id]?.length ?? 0), 0) }
    : chooseAssemblySeating(tables, groups, group.id, booking?.guests ?? 1, room, clearance);
  groups = groups.map((g) => g === group ? configured : g);
  const layoutError = validLayout(tables, groups, clearance, room);
  const circulation = !layoutError ? assess(groups) : undefined;
  const assigned = assignTables(context, configured.tableIds, booking);
  const error =
    layoutError ||
    (configured.capacity < (booking?.guests ?? 1) &&
      `Capienza disponibile: ${configured.capacity} posti. Aggiungi un tavolo o cambia allestimento.`) ||
    circulation?.error ||
    validateBookings({ ...context, tables, assemblies: groups, bookings: assigned }, -Infinity);
  return {
    ...draft,
    tables,
    assemblies: groups,
    group: configured,
    capacity: configured.capacity,
    error,
    circulation,
  };
}

export function commitAssembly(
  state: AppState,
  draft: AssemblyDraft,
  date: string,
  time: number,
  booking = draft.booking,
): AppState {
  if (state.revision !== draft.revision)
    throw Error("La sala è cambiata. Ricalcola la composizione prima di confermare.");
  const checked = previewAssembly(
    state,
    date,
    time,
    draft.tableId,
    draft.placements,
    booking,
    draft.seating,
    draft.seed,
  );
  if (checked.date !== draft.date || checked.time !== draft.time)
    throw Error("La fascia è cambiata. Ricalcola la composizione prima di confermare.");
  if (checked.error) throw Error(checked.error);
  const context = assemblyContext(state, date, time, booking);
  const ids = checked.groups?.flatMap((group) => group.tableIds) ??
    checked.group?.tableIds ?? [checked.tableId];
  const available = checked.seed?.reflowBookingId ? context : {
    ...context,
    bookings: context.bookings.filter((b) => b.id !== booking?.id),
  };
  return applyProposal(available, {
    revision: context.revision,
    serviceDate: checked.date,
    viewTime: checked.time,
    tables: checked.tables,
    assemblies: checked.assemblies,
    bookings: assignTables(context, ids, booking, checked.groups ? true : undefined),
    operations: [],
    moved: [],
    assigned: booking ? [booking.id] : [],
    unresolved: [],
    ...(checked.seed?.reflowBookingId ? { reflowBookingId: checked.seed.reflowBookingId } : {}),
  });
}
