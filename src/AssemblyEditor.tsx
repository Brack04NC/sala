import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, RefObject } from "react";
import { Check, Plus, RotateCw, Trash2, TriangleAlert, Undo2, X } from "lucide-react";
import {
  eligibleTableIds,
  previewAssembly,
  type AssemblyDraft,
  type AssemblyPlacement,
} from "./assemblyDraft";
import { configureSeating, sharedEdge } from "./geometry";
import { assessCirculation, type CirculationAssessment } from "./circulation";
import { arrangementShape, assignmentCapacity, bookingTableIds, bookingUsesCurrentLayout, effectiveTableIds, overlaps } from "./engine";
import { Modal, confirmDiscard, useUnsavedChanges } from "./Modal";
import { ProposalChoices, type ProposalDraftSummary } from "./ProposalChoices";
import { LayoutSpace, PassageMarkers, RoomFeature, RoomSurface } from "./RoomDrawing";
import { metres, roomOf } from "./room";
import type { AppState, Booking, Proposal, Rect, Table, WallSide } from "./types";
import { measureUsableSpace, occupiedArea } from "./usableSpace";
import "./assembly-editor.css";

const sides: Record<WallSide, string> = {
  north: "Sopra",
  east: "A destra",
  south: "Sotto",
  west: "A sinistra",
};

type Layout = { seed: string; placements: AssemblyPlacement[]; useProposal: boolean };
type EditorDraft = { layout: Layout; history: Layout[] };
type Point = { x: number; y: number };
type Drag = {
  pointer: number;
  inverse: DOMMatrix;
  start: Point;
  offset: Point;
  table: Table;
  targets: Table[];
  next: AssemblyPlacement | null;
  frame: number | null;
};

function wrapRotation(degrees: number) {
  return ((degrees % 360) + 360) % 360;
}

function placedTable(table: Table, placement: AssemblyPlacement): Table {
  const rotation = placement.rotation ?? table.rotation;
  const turned = Math.abs(rotation - table.rotation) % 180 === 90;
  return {
    ...table,
    x: placement.x,
    y: placement.y,
    w: turned ? table.h : table.w,
    h: turned ? table.w : table.h,
    rotation,
  };
}

function movedTable(before: Table, after: Table): boolean {
  return before.x !== after.x || before.y !== after.y || before.w !== after.w ||
    before.h !== after.h || before.rotation !== after.rotation;
}

function assignmentImpacts(state: AppState, booking: Booking, proposal?: Proposal) {
  const previousTables = new Map(state.tables.map((table) => [table.id, table]));
  const positions = new Map(proposal?.tables.map((table) => [table.id, table]));
  const next = proposal ? { ...state, tables: proposal.tables, assemblies: proposal.assemblies } : state;
  return state.bookings.filter((other) => other.id !== booking.id && other.tables.length &&
    other.status !== "cancelled" && other.status !== "pending" && overlaps(other, booking))
    .map((other) => {
      const tableIds = bookingTableIds(state, other);
      const currentLayout = bookingUsesCurrentLayout(state, other);
      const movedIds = proposal && currentLayout ? tableIds.filter((id) => {
        const from = previousTables.get(id);
        const to = positions.get(id);
        return from && to && movedTable(from, to);
      }) : [];
      const before = currentLayout ? assignmentCapacity(state, tableIds, other.splitSeating) : undefined;
      const after = proposal && currentLayout ? assignmentCapacity(next, tableIds, other.splitSeating) : before;
      return { id: other.id, name: other.name, guests: other.guests, tableIds, movedIds, before, after };
    });
}

function OtherAssignments({ impacts }: { impacts: ReturnType<typeof assignmentImpacts> }) {
  if (!impacts.length) return null;
  return (
    <section className="assembly-other-bookings" aria-label="Altre prenotazioni sovrapposte">
      <h3>Altre prenotazioni sovrapposte</h3>
      <ul>
        {impacts.map(({ id, name, guests, tableIds, movedIds, before, after }) => (
          <li key={id}>
            <strong>{name} · {guests} {guests === 1 ? "ospite" : "ospiti"}</strong>
            <span>{tableIds.join(" + ")}</span>
            {!!movedIds.length && <span>Tavoli spostati · {movedIds.join(" + ")}</span>}
            {before !== after && <span>Posti utilizzabili · {before} → {after}</span>}
            {!movedIds.length && before === after && <span>Invariata</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function previewLayout({
  state, date, time, booking, layout, proposal, reference = false,
  placements = layout.placements, dragPlacement,
}: {
  state: AppState;
  date: string;
  time: number;
  booking: Booking;
  layout: Layout;
  proposal?: Proposal;
  reference?: boolean;
  placements?: AssemblyPlacement[];
  dragPlacement?: AssemblyPlacement | null;
}) {
  const suggestion = !reference && layout.useProposal ? proposal : undefined;
  const sourceTables = suggestion?.tables ?? state.tables;
  const sourceGroups = suggestion?.assemblies ?? state.assemblies;
  const assigned = (reference ? state.bookings : suggestion?.bookings)?.find((item) => item.id === booking.id);
  const splitGroups = assigned?.splitSeating
    ? sourceGroups.filter((group) => group.tableIds.every((id) => assigned.tables.includes(id)))
    : [];
  const originalGroup = sourceGroups.find((group) => group.tableIds.includes(layout.seed));
  const baseIds = reference || splitGroups.length
    ? effectiveTableIds(assigned?.tables ?? [], sourceGroups)
    : originalGroup?.tableIds ?? (layout.seed ? [layout.seed] : []);
  const ids = [...baseIds, ...layout.placements.map(({ id }) => id)];
  const tables = sourceTables.map((table) => {
    const placement = table.id === dragPlacement?.id
      ? dragPlacement
      : layout.placements.find(({ id }) => id === table.id);
    return placement ? placedTable(table, placement) : table;
  });
  let draft: AssemblyDraft | null = null;
  let checkError = "";
  if (!reference && layout.seed) {
    try {
      draft = previewAssembly(state, date, time, layout.seed, placements, booking, undefined, suggestion);
    } catch (reason) {
      checkError = reason instanceof Error ? reason.message : String(reason);
    }
  }
  const groups = draft && (!splitGroups.length || draft.groups) ? draft.assemblies : sourceGroups;
  const seats = configureSeating(tables, groups, roomOf(state), state.settings.clearance);
  const count = ids.reduce((sum, id) => sum + (seats[id]?.length ?? 0), 0);
  return { suggestion, sourceTables, sourceGroups, baseIds, ids, tables, draft, checkError, seats, count, splitGroups };
}

function belowMinimum(circulation?: CirculationAssessment) {
  return [circulation?.guestBottleneck, circulation?.serviceBottleneck, circulation?.bottleneck]
    .find((point) => point && point.width < point.required);
}

function summarizeDraft(
  preview: ReturnType<typeof previewLayout>,
  state: AppState,
  choices: string[],
  guests: number,
  checking: boolean,
  usableArea?: number,
): ProposalDraftSummary {
  const { tables, ids, seats, count, draft } = preview;
  const members = tables.filter(({ id }) => ids.includes(id));
  const circulation = checking ? undefined : draft?.circulation;
  const movedTables = tables.filter((table) => {
    const before = state.tables.find(({ id }) => id === table.id);
    return before && movedTable(before, table);
  }).length;
  return {
    tableIds: ids,
    comparison: {
      shape: members.length ? arrangementShape(members) : undefined,
      usableSeats: count,
      guests,
      movedTables,
      availableTables: choices.filter((id) => !ids.includes(id)).length,
      minimumPassage: circulation?.minimumWidth,
      guestBottleneck: circulation?.guestBottleneck,
      serviceBottleneck: circulation?.serviceBottleneck,
      reducedPassages: Boolean(belowMinimum(circulation)),
      footprintArea: members.length
        ? occupiedArea([...members, ...members.flatMap(({ id }) => seats[id] ?? [])])
        : undefined,
      usableArea,
    },
  };
}

function usableSpace(state: AppState, { tables, seats }: ReturnType<typeof previewLayout>) {
  const { clearance, guestPassage, serviceAisle } = state.settings;
  return measureUsableSpace(roomOf(state), tables, seats, clearance, guestPassage, serviceAisle);
}

function initialLayout(
  booking: Booking,
  choices: string[],
  tableId?: string,
  suggestion?: Proposal,
): Layout {
  const suggested = suggestion?.bookings.find((b) => b.id === booking.id);
  const suggestedTable = suggested?.tables[0];
  const seed = suggestedTable ?? [tableId, ...booking.tables].find(
    (id): id is string => !!id && choices.includes(id),
  ) ?? "";
  return { seed, placements: [], useProposal: !!suggestedTable };
}

function attach(table: Table, anchor: Table, side: WallSide, offset: number) {
  const horizontal = side === "north" || side === "south";
  const length = horizontal ? table.w : table.h;
  const edgeLength = horizontal ? anchor.w : anchor.h;
  const slide = Math.min(edgeLength - 1, Math.max(1 - length, Math.round(offset)));
  return {
    id: table.id,
    rotation: table.rotation,
    x:
      side === "west" ? anchor.x - table.w :
      side === "east" ? anchor.x + anchor.w : anchor.x + slide,
    y:
      side === "north" ? anchor.y - table.h :
      side === "south" ? anchor.y + anchor.h : anchor.y + slide,
  };
}

function nearestEdge(table: Table, targets: Table[]) {
  let nearest: AssemblyPlacement | null = null;
  let distance = 28;
  for (const target of targets) {
    for (const side of Object.keys(sides) as WallSide[]) {
      const placement = attach(
        table,
        target,
        side,
        side === "north" || side === "south" ? table.x - target.x : table.y - target.y,
      );
      const gap = Math.hypot(table.x - placement.x, table.y - placement.y);
      if (gap < distance) {
        nearest = placement;
        distance = gap;
      }
    }
  }
  return nearest ?? { id: table.id, x: table.x, y: table.y, rotation: table.rotation };
}

function tableType(table: Table) {
  const type =
    table.seatProfile === "square4"
      ? "Quadrato"
      : table.seatProfile === "rectangle6"
        ? "Rettangolare"
        : "Personalizzato";
  const dimensions = [table.w, table.h].sort((a, b) => b - a).join(" × ");
  return `${type} · ${table.seats} posti · ${dimensions} cm`;
}

const sameFootprint = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) < 0.1 && Math.abs(a.y - b.y) < 0.1 &&
  Math.abs(a.w - b.w) < 0.1 && Math.abs(a.h - b.h) < 0.1;

const areaFormat = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });

export function AssemblyEditor({
  state,
  booking,
  date,
  time,
  tableId,
  proposals = [],
  searched = false,
  stale = false,
  message,
  loadingMore = false,
  loadMoreError,
  onLoadMore,
  returnFocusRef,
  onConfirm,
  onClose,
}: {
  state: AppState;
  booking: Booking;
  date: string;
  time: number;
  tableId?: string;
  proposals?: Proposal[];
  searched?: boolean;
  stale?: boolean;
  message?: string;
  loadingMore?: boolean;
  loadMoreError?: string;
  onLoadMore?: () => void;
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  onConfirm: (draft: AssemblyDraft) => void;
  onClose: () => void;
}) {
  const availability = useMemo(
    () => {
      try {
        return { choices: eligibleTableIds(state, date, time, booking), error: "" };
      } catch (reason) {
        return { choices: [], error: reason instanceof Error ? reason.message : String(reason) };
      }
    },
    [state, date, time, booking],
  );
  const { choices } = availability;
  const [selectedProposal, setSelectedProposal] = useState<number | null>(
    proposals.length ? 0 : null,
  );
  const [manualFallback, setManualFallback] = useState(false);
  const reference = selectedProposal === null &&
    (proposals.length > 0 || (searched && !manualFallback));
  const selectedSeed = selectedProposal === null ? undefined : proposals[selectedProposal];
  const draftKey = selectedProposal ?? "manual";
  const [drafts, setDrafts] = useState<Record<string, EditorDraft>>({});
  const initial = useMemo((): EditorDraft => ({
    layout: initialLayout(booking, choices, tableId, selectedSeed), history: [],
  }), [booking, choices, tableId, selectedSeed]);
  const { layout, history } = drafts[draftKey] ?? initial;
  const [activeId, setActiveId] = useState("");
  const [anchorId, setAnchorId] = useState("");
  const [type, setType] = useState("");
  const [inventoryId, setInventoryId] = useState("");
  const [error, setError] = useState("");
  const [dragPlacement, setDragPlacement] = useState<AssemblyPlacement | null>(null);
  const [checkedDrag, setCheckedDrag] = useState<AssemblyPlacement | null>(null);
  const slider = useRef<AssemblyPlacement | null>(null);
  const gesture = useRef<Drag | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const searchHelpId = useId();
  const moreButton = useRef<HTMLButtonElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const requestedMore = useRef(false);
  const dirty = Object.values(drafts).some((d) => d.history.length > 0);
  useUnsavedChanges("prenotazione", dirty);
  useEffect(() => {
    if (!requestedMore.current || loadingMore) return;
    requestedMore.current = false;
    if (document.activeElement !== document.body && document.activeElement !== moreButton.current) return;
    (moreButton.current ?? resultsHeading.current ?? dialogHeading.current)?.focus({ preventScroll: true });
  }, [loadingMore, onLoadMore]);
  useEffect(() => () => {
    const frame = gesture.current?.frame;
    if (frame !== undefined && frame !== null) cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!dragPlacement) return;
    const timer = setTimeout(() => setCheckedDrag(dragPlacement), 110);
    return () => clearTimeout(timer);
  }, [dragPlacement]);

  const committedPreviews = useMemo(() => proposals.map((proposal, index) => {
    const entry = drafts[index];
    return entry?.history.length
      ? previewLayout({ state, date, time, booking, layout: entry.layout, proposal })
      : undefined;
  }), [state, date, time, booking, drafts, proposals]);
  const selectedDraft = selectedProposal === null ? undefined : committedPreviews[selectedProposal];
  const hasCheckedDrag = !!dragPlacement;
  const checkedPlacements = useMemo(
    () => hasCheckedDrag && checkedDrag
      ? layout.placements.map((p) => p.id === checkedDrag.id ? checkedDrag : p)
      : layout.placements,
    [hasCheckedDrag, checkedDrag, layout.placements],
  );
  const preview = useMemo(
    () => selectedDraft && !dragPlacement
      ? selectedDraft
      : previewLayout({
          state, date, time, booking, layout, proposal: selectedSeed,
          placements: checkedPlacements, dragPlacement, reference,
        }),
    [selectedDraft, state, date, time, booking, layout, selectedSeed, checkedPlacements, dragPlacement, reference],
  );
  const { suggestion, sourceTables, sourceGroups, baseIds, ids, tables, draft, checkError, seats, count } = preview;
  const splitRows = draft?.groups ?? preview.splitGroups;
  const splitRowByTable = new Map(splitRows.flatMap((group, index) => group.tableIds.map((id) => [id, index + 1] as const)));
  const currentLayout = useMemo(() => {
    if (!searched && !proposals.length) return undefined;
    const current = previewLayout({
      state, date, time, booking, layout: { seed: "", placements: [], useProposal: false }, reference: true,
    });
    const { guestPassage, serviceAisle } = state.settings;
    const circulation = guestPassage && serviceAisle
      ? assessCirculation(roomOf(state), current.tables, current.seats, guestPassage, serviceAisle)
      : undefined;
    const space = usableSpace(state, current);
    const members = current.tables.filter(({ id }) => current.ids.includes(id));
    return {
      circulation,
      space,
      summary: {
        shape: current.splitGroups.length ? "Tavolate separate" : members.length ? arrangementShape(members) : undefined,
        usableSeats: current.count,
        seatGroups: current.splitGroups.map((group) => ({
          tableIds: group.tableIds,
          capacity: group.tableIds.reduce((total, id) => total + (current.seats[id]?.length ?? 0), 0),
        })),
        minimumPassage: circulation?.minimumWidth,
        guestBottleneck: circulation?.guestBottleneck,
        serviceBottleneck: circulation?.serviceBottleneck,
        footprintArea: members.length
          ? occupiedArea([...members, ...members.flatMap(({ id }) => current.seats[id] ?? [])])
          : undefined,
        usableArea: space.area,
      },
    };
  }, [state, date, time, booking, searched, proposals.length]);
  const overlapReference = useMemo(() => assignmentImpacts(state, booking), [state, booking]);
  const proposalImpacts = useMemo(
    () => proposals.map((proposal) => assignmentImpacts(state, booking, proposal)),
    [state, booking, proposals],
  );
  const visibleImpacts = selectedProposal !== null && suggestion
    ? proposalImpacts[selectedProposal]
    : overlapReference;
  const movedOtherTables = new Set(visibleImpacts.flatMap(({ movedIds }) => movedIds));
  const active = tables.find((t) => t.id === activeId && layout.placements.some((p) => p.id === t.id))
    ?? tables.find((t) => t.id === layout.placements.at(-1)?.id);
  const anchors = tables.filter((t) => t.id !== active?.id && ids.includes(t.id));
  const touching = active && anchors.find((t) => sharedEdge(t, active));
  const anchor = anchors.find((t) => t.id === anchorId) ?? touching ?? anchors[0];
  const edge = active && anchor ? sharedEdge(anchor, active) : null;
  const horizontal = edge?.side === "north" || edge?.side === "south";
  const offset = active && anchor
    ? horizontal ? active.x - anchor.x : active.y - anchor.y
    : 0;

  const catalogue = new Map<string, Table[]>();
  for (const table of sourceTables) {
    if (
      !choices.includes(table.id) || ids.includes(table.id) ||
      (layout.seed && sourceGroups.some((g) => g.tableIds.includes(table.id)))
    ) continue;
    const label = tableType(table);
    const group = catalogue.get(label) ?? [];
    group.push(table);
    catalogue.set(label, group);
  }
  const pickedType = catalogue.has(type) ? type : catalogue.keys().next().value ?? "";
  const inventory = catalogue.get(pickedType) ?? [];
  const picked = inventory.find((t) => t.id === inventoryId) ?? inventory[0];
  const lockedBase = sourceTables.some(({ id, locked }) => locked && baseIds.includes(id));
  const room = roomOf(state);
  const baseline = useMemo(
    () => configureSeating(sourceTables, sourceGroups, room, state.settings.clearance),
    [sourceTables, sourceGroups, room, state.settings.clearance],
  );
  const originalCount = baseIds.reduce((sum, id) => sum + (baseline[id]?.length ?? 0), 0);
  const nominal = tables.filter((t) => ids.includes(t.id)).reduce((sum, t) => sum + t.seats, 0);
  const baseCount = baseIds.reduce((sum, id) => sum + (seats[id]?.length ?? 0), 0);
  const addedSeats = count - baseCount;
  const changedSeats = baseCount - originalCount;
  const referenceCirculation = reference ? currentLayout?.circulation : undefined;
  const strictCirculation = draft?.circulation ?? referenceCirculation;
  const reducedMetrics = !selectedDraft && suggestion?.comparison?.reducedPassages ? suggestion.comparison : undefined;
  const circulation = strictCirculation && reducedMetrics ? {
    ...strictCirculation,
    minimumWidth: reducedMetrics.minimumPassage ?? strictCirculation.minimumWidth,
    guestBottleneck: reducedMetrics.guestBottleneck ?? strictCirculation.guestBottleneck,
    serviceBottleneck: reducedMetrics.serviceBottleneck ?? strictCirculation.serviceBottleneck,
  } : strictCirculation;
  const freeTableIds = reference || selectedDraft ? choices : suggestion?.comparison?.availableTableIds;
  const setupOperations = suggestion?.moved.length ? suggestion.operations : [];
  const stalePreview = dragPlacement !== null && dragPlacement !== checkedDrag;
  const narrowPoint = stalePreview ? undefined : belowMinimum(circulation);
  const narrowProposal = !stalePreview && !reference && Boolean(narrowPoint || reducedMetrics);
  const space = useMemo(() => reference
    ? currentLayout?.space
    : !stalePreview && (draft || suggestion) ? usableSpace(state, preview) : undefined,
    [reference, currentLayout, stalePreview, draft, suggestion, state, preview]);
  const draftSummaries = useMemo(() => committedPreviews.map((entry, index) => {
    if (!entry) return undefined;
    return index === selectedProposal
      ? summarizeDraft(preview, state, choices, booking.guests, stalePreview, space?.area)
      : summarizeDraft(entry, state, choices, booking.guests, false, usableSpace(state, entry).area);
  }), [committedPreviews, selectedProposal, preview, state, choices, booking.guests, stalePreview, space]);
  const removedSeats = sourceTables.flatMap((table) =>
    (baseline[table.id] ?? []).filter((seat) =>
      !(seats[table.id] ?? []).some((current) => sameFootprint(seat, current)),
    ).map((seat) => ({ ...seat, key: `${table.id}-${seat.id}` })),
  );

  function change(next: Layout) {
    setDrafts((existing) => ({
      ...existing, [draftKey]: { layout: next, history: [...history.slice(-49), layout] },
    }));
    setError("");
  }
  function selectProposal(index: number | null) {
    if (gesture.current?.frame != null) cancelAnimationFrame(gesture.current.frame);
    gesture.current = null;
    slider.current = null;
    setDragPlacement(null);
    setCheckedDrag(null);
    setActiveId("");
    setAnchorId("");
    setError("");
    setSelectedProposal(index);
  }
  function changePlacement(placement: AssemblyPlacement) {
    change({
      ...layout,
      placements: layout.placements.map((p) =>
        p.id === placement.id ? placement : p,
      ),
    });
  }
  function add() {
    if (!picked || lockedBase || splitRows.length) return;
    if (!layout.seed) {
      change({ ...layout, seed: picked.id, placements: [] });
      return;
    }
    const target = active ?? tables.find((t) => t.id === layout.seed);
    if (!target) return;
    const preferred = attach(picked, target, "east", 0);
    const placements = [...layout.placements, preferred];
    change({ ...layout, placements });
    setAnchorId(target.id);
    setActiveId(picked.id);
  }
  function choose(id: string) {
    setActiveId(id);
    setAnchorId("");
  }
  function turn(table: Table) {
    const rotated = {
      ...table,
      w: table.h,
      h: table.w,
      rotation: wrapRotation(table.rotation + 90),
    };
    changePlacement(anchor && edge
      ? attach(rotated, anchor, edge.side, offset)
      : nearestEdge(rotated, anchors));
  }
  function slide(value: number) {
    if (!active || !anchor || !edge) return;
    const next = attach(active, anchor, edge.side, value);
    slider.current = next;
    setDragPlacement(next);
  }
  function finishSlide(commit = true) {
    if (!slider.current) return;
    if (commit) changePlacement(slider.current);
    slider.current = null;
    setDragPlacement(null);
    setCheckedDrag(null);
  }
  function eventPoint(event: PointerEvent<SVGElement>, inverse: DOMMatrix) {
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
  }
  function startDrag(event: PointerEvent<SVGGElement>, table: Table) {
    if (event.button !== 0 || gesture.current) return;
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return;
    const inverse = matrix.inverse();
    const p = eventPoint(event, inverse);
    event.preventDefault();
    choose(table.id);
    event.currentTarget.focus({ preventScroll: true });
    gesture.current = {
      pointer: event.pointerId,
      inverse,
      start: p,
      offset: { x: p.x - table.x, y: p.y - table.y },
      table,
      targets: tables.filter((t) => t.id !== table.id && ids.includes(t.id)),
      next: null,
      frame: null,
    };
    svg.current?.setPointerCapture(event.pointerId);
  }
  function drag(event: PointerEvent<SVGSVGElement>) {
    const activeGesture = gesture.current;
    if (!activeGesture || activeGesture.pointer !== event.pointerId) return;
    const p = eventPoint(event, activeGesture.inverse);
    if (!activeGesture.next && Math.hypot(p.x - activeGesture.start.x, p.y - activeGesture.start.y) < 3) return;
    activeGesture.next = nearestEdge({
      ...activeGesture.table,
      x: Math.round(p.x - activeGesture.offset.x),
      y: Math.round(p.y - activeGesture.offset.y),
    }, activeGesture.targets);
    if (activeGesture.frame === null) {
      activeGesture.frame = requestAnimationFrame(() => {
        activeGesture.frame = null;
        setDragPlacement(activeGesture.next);
      });
    }
  }
  function finish(event: PointerEvent<SVGSVGElement>, commit: boolean) {
    const activeGesture = gesture.current;
    if (!activeGesture || activeGesture.pointer !== event.pointerId) return;
    if (commit) drag(event);
    gesture.current = null;
    if (activeGesture.frame !== null) cancelAnimationFrame(activeGesture.frame);
    const next = activeGesture.next;
    if (commit && next && (next.x !== activeGesture.table.x || next.y !== activeGesture.table.y))
      changePlacement(next);
    setDragPlacement(null);
    setCheckedDrag(null);
  }
  function keyboard(event: KeyboardEvent<SVGGElement>, table: Table, movable: boolean) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!layout.seed) change({ ...layout, seed: table.id, placements: [] });
      else if (movable) choose(table.id);
    }
    if (!movable || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    choose(table.id);
    const targets = tables.filter((t) => t.id !== table.id && ids.includes(t.id));
    const contact = targets.map((target) => ({ target, edge: sharedEdge(target, table) })).find((item) => item.edge);
    const step = event.shiftKey ? 10 : 1;
    const dx = event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0;
    const dy = event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0;
    if (contact?.edge) {
      const side = contact.edge.side;
      const along = side === "north" || side === "south";
      if ((along && dx) || (!along && dy)) {
        changePlacement(attach(table, contact.target, side, along
          ? table.x - contact.target.x + dx
          : table.y - contact.target.y + dy));
        return;
      }
    }
    changePlacement({ id: table.id, x: table.x + dx, y: table.y + dy, rotation: table.rotation });
  }
  const close = () => {
    if (confirmDiscard(dirty)) onClose();
  };

  const groupSeats = count;
  const canConfirm = !reference && !stale && draft && !draft.error && !narrowProposal &&
    groupSeats >= booking.guests && !dragPlacement && !stalePreview;
  const minimum = circulation?.minimumWidth;
  const heading = reference ? "Disposizione attuale" : splitRows.length ? "Tavolate separate"
    : layout.seed ? "Componi i tavoli" : "Scegli il tavolo di partenza";
  const setupDetails = setupOperations.length > 0 && (
    <details className="assembly-setup-details">
      <summary>{selectedDraft ? "Allestimento di partenza" : "Allestimento proposto"}</summary>
      <ul>
        {setupOperations.map((operation) => <li key={operation}>{operation}</li>)}
      </ul>
    </details>
  );

  return (
    <Modal onClose={close} label="Componi i tavoli" returnFocusRef={returnFocusRef}>
      <section className="assembly-editor">
        <header className="assembly-editor-header">
          <div>
            <h2 ref={dialogHeading} tabIndex={-1}>{heading}</h2>
            <p>{booking.name || "Nuova prenotazione"} · {booking.guests} {booking.guests === 1 ? "ospite" : "ospiti"}</p>
          </div>
          <button type="button" className="icon-button" aria-label="Chiudi composizione" onClick={close}>
            <X size={20} />
          </button>
        </header>
        {proposals.length > 0 && (
          <ProposalChoices
            proposals={proposals}
            selected={selectedProposal}
            onSelect={selectProposal}
            draftSummaries={draftSummaries}
            referenceSummary={currentLayout?.summary}
            headingRef={resultsHeading}
            otherChanges={proposalImpacts.map((impacts) => ({
              total: impacts.length,
              changed: impacts.filter(({ movedIds, before, after }) => movedIds.length || before !== after).length,
            }))}
            scope="booking"
          />
        )}
        {(message || onLoadMore || loadMoreError) && (
          <div className="assembly-search-info">
            {(message || loadingMore) && (
              <p className="assembly-editor-message" role="status">
                {loadingMore ? "Ricerca di altre disposizioni in corso…" : message}
              </p>
            )}
            {onLoadMore && (
              <div className="assembly-load-more">
                <button
                  ref={moreButton}
                  type="button"
                  className="button secondary small"
                  aria-describedby={searchHelpId}
                  disabled={loadingMore || stale}
                  onClick={() => {
                    requestedMore.current = true;
                    onLoadMore();
                  }}
                >Carica altre disposizioni</button>
                <p id={searchHelpId} className="assembly-hint">Cerca anche con passaggi sotto i 20 cm.</p>
              </div>
            )}
            {loadMoreError && <p className="assembly-validation" role="alert">{loadMoreError}</p>}
          </div>
        )}
        {searched && proposals.length === 0 && (
          <button type="button" className="button secondary small assembly-search-fallback" onClick={() => {
            selectProposal(null);
            setManualFallback((manual) => !manual);
          }}>
            {reference ? "Componi manualmente" : "Vedi disposizione attuale"}
          </button>
        )}
        {stale && <p className="assembly-validation" role="alert">La sala è cambiata. Chiudi l’anteprima e cerca nuove disposizioni.</p>}
        {narrowProposal && (
          <p className="assembly-passage-warning" role="alert">
            <TriangleAlert size={18} aria-hidden="true" />
            <span>
              <strong>Passaggi sotto i minimi.</strong>{" "}
              {narrowPoint && `Il punto evidenziato misura ${narrowPoint.width} cm e ne richiede ${narrowPoint.required}. `}
              Allarga i passaggi per confermare la composizione.
            </span>
          </p>
        )}
        <div className="assembly-editor-body">
          <div className="assembly-editor-plan">
            <svg
              ref={svg}
              className="assembly-canvas"
              viewBox={`-85 -65 ${room.w + 150} ${room.h + 145}`}
              role="group"
              aria-label={`Planimetria della sala di ${metres(room.w)} per ${metres(room.h)} metri`}
              onPointerMove={drag}
              onPointerUp={(e) => finish(e, true)}
              onPointerCancel={(e) => finish(e, false)}
              onLostPointerCapture={(e) => finish(e, false)}
            >
              <RoomSurface room={room} gridId="assembly-editor-grid" />
              {room.elements.map((element) => (
                <RoomFeature key={element.id} element={element} room={room} gridId="assembly-editor-grid" />
              ))}
              {space?.zone && <LayoutSpace zone={space.zone} />}
              <g aria-hidden="true" className="assembly-routes">
                {!stalePreview && circulation?.guestRoutes.filter((r) => (reference && !ids.length) || ids.includes(r.tableId)).map((r, i) => (
                  <polyline key={`${r.tableId}-${i}`} points={r.points.map(({x, y}) => `${x},${y}`).join(" ")} />
                ))}
                {!stalePreview && circulation?.serviceRoutes.filter((r) => (reference && !ids.length) || ids.includes(r.tableId)).map((r, i) => (
                  <polyline key={`${r.tableId}-${i}`} className="service" points={r.points.map(({x, y}) => `${x},${y}`).join(" ")} />
                ))}
              </g>
              {tables.map((table) => {
                const base = baseIds.includes(table.id);
                const movable = !base && ids.includes(table.id);
                const selectable = !reference && !layout.seed && choices.includes(table.id);
                const available = !base && !movable && freeTableIds?.includes(table.id);
                const selected = table.id === active?.id;
                const splitRow = splitRowByTable.get(table.id);
                return (
                  <g
                    key={table.id}
                    className={`assembly-table${base ? " base" : ""}${movable ? " movable" : ""}${selectable ? " selectable" : ""}${selected ? " selected" : ""}${available ? " available" : ""}`}
                    data-seat-group={splitRow}
                    data-other-moved={movedOtherTables.has(table.id) || undefined}
                    role={selectable || movable ? "button" : undefined}
                    tabIndex={selectable || movable ? 0 : undefined}
                    aria-pressed={movable ? selected : undefined}
                    aria-label={selectable ? `Usa ${table.id} come base` : movable ? `Seleziona tavolo aggiunto ${table.id}` : undefined}
                    onPointerDown={(e) => { if (movable) startDrag(e, table); }}
                    onClick={() => { if (selectable) change({ ...layout, seed: table.id, placements: [] }); }}
                    onKeyDown={(e) => keyboard(e, table, movable)}
                  >
                    {available && <title>{table.id} · tavolo disponibile</title>}
                    <g aria-hidden="true">
                      {(seats[table.id] ?? []).map((s) => {
                        const changed = !(baseline[table.id] ?? []).some((old) => sameFootprint(old, s));
                        return <rect className={`assembly-chair${changed ? " changed" : ""}`} key={s.id}
                          x={s.x} y={s.y} width={s.w} height={s.h} rx="3" />;
                      })}
                    </g>
                    <rect
                      className="assembly-table-top"
                      x={table.x} y={table.y} width={table.w} height={table.h} rx="7"
                    />
                    <text
                      x={table.x + table.w / 2} y={table.y + table.h / 2}
                      textAnchor="middle" dominantBaseline="central"
                    >{table.id}</text>
                  </g>
                );
              })}
              <g aria-hidden="true" className="assembly-removed-chairs">
                {removedSeats.map((s) => (
                  <rect key={s.key} x={s.x} y={s.y} width={s.w} height={s.h} rx="3" />
                ))}
              </g>
              {active && anchor && edge && (
                <line
                  aria-hidden="true"
                  className="assembly-contact"
                  x1={horizontal ? edge.from : edge.side === "east" ? anchor.x + anchor.w : anchor.x}
                  x2={horizontal ? edge.to : edge.side === "east" ? anchor.x + anchor.w : anchor.x}
                  y1={horizontal ? edge.side === "south" ? anchor.y + anchor.h : anchor.y : edge.from}
                  y2={horizontal ? edge.side === "south" ? anchor.y + anchor.h : anchor.y : edge.to}
                />
              )}
              {!stalePreview && circulation && <PassageMarkers circulation={circulation} room={room} />}
            </svg>
            <div className="assembly-plan-legend">
              {splitRows.length ? splitRows.map((group, index) => (
                <span key={group.id}><i className="assembly-key-base" data-seat-group={index + 1} /> Tavolata {index + 1}</span>
              )) : <span><i className="assembly-key-base" /> Base</span>}
              {!reference && !splitRows.length && <span><i className="assembly-key-added" /> Tavolo aggiunto</span>}
              {!!freeTableIds?.some((id) => !ids.includes(id)) && <span><i className="assembly-key-available" /> Tavolo disponibile</span>}
              {!!movedOtherTables.size && <span><i className="assembly-key-other-moved" /> Tavolo spostato di un’altra prenotazione</span>}
              <span><i className="assembly-key-seat" /> Seduta</span>
              {removedSeats.length > 0 && (
                <>
                  <span><i className="assembly-key-changed" /> Seduta riposizionata</span>
                  <span><i className="assembly-key-removed" /> Ingombro precedente</span>
                </>
              )}
              {!!circulation?.guestRoutes.length && <span><i className="assembly-key-guest" /> Percorso ospiti</span>}
              {!!circulation?.serviceRoutes.length && <span><i className="assembly-key-service" /> Percorso di servizio</span>}
              {space?.zone && <span><i className="assembly-key-space" /> Zona utilizzabile</span>}
            </div>
          </div>
          {reference && !splitRows.length && (
            <aside className="assembly-editor-controls">
              <strong>Assegnazione attuale</strong>
              <p>{baseIds.length ? baseIds.join(" + ") : "Questa prenotazione non ha ancora un tavolo assegnato."}</p>
              <OtherAssignments impacts={visibleImpacts} />
            </aside>
          )}
          {!!splitRows.length && (
            <aside className="assembly-editor-controls">
              <section className="assembly-separated-rows" aria-label="Tavolate della prenotazione">
                <h3>Tavolate della prenotazione</h3>
                <ul>
                  {splitRows.map((group, index) => {
                    const capacity = group.tableIds.reduce((total, id) => total + (seats[id]?.length ?? 0), 0);
                    return <li key={group.id} data-seat-group={index + 1}>
                      <strong>Tavolata {index + 1} · {capacity} posti</strong>
                      <span>{group.tableIds.join(" + ")}</span>
                    </li>;
                  })}
                </ul>
              </section>
              {setupDetails}
              <OtherAssignments impacts={visibleImpacts} />
            </aside>
          )}
          {!reference && !splitRows.length && <aside className="assembly-editor-controls">
            {!lockedBase && <div className="assembly-inventory">
              <label>
                Tipologia tavolo
                <select value={pickedType} onChange={(e) => { setType(e.target.value); setInventoryId(""); }}>
                  {!catalogue.size && <option value="">Nessun tavolo disponibile</option>}
                  {[...catalogue].map(([label, ts]) => (
                    <option key={label} value={label}>{label} ({ts.length} {ts.length === 1 ? "disponibile" : "disponibili"})</option>
                  ))}
                </select>
              </label>
              <label>
                Tavolo fisico
                <select value={picked?.id ?? ""} onChange={(e) => setInventoryId(e.target.value)}>
                  {!inventory.length && <option value="">Nessun tavolo disponibile</option>}
                  {inventory.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}
                </select>
              </label>
              <button type="button" className="button secondary" onClick={add} disabled={!picked}>
                <Plus size={16} /> {layout.seed ? "Aggiungi tavolo" : "Usa come base"}
              </button>
            </div>}
            {baseIds.length > 0 && <p className="assembly-base-label">Base · {baseIds.join(" + ")}</p>}
            {setupDetails}
            {!!suggestion && <OtherAssignments impacts={visibleImpacts} />}
            {layout.seed && (
              <button
                type="button"
                className="button secondary assembly-restart"
                onClick={() => change({ seed: "", placements: [], useProposal: false })}
              >Scegli un altro tavolo di partenza</button>
            )}
            {active && (
              <div className="assembly-placement">
                <label>
                  Tavolo aggiunto
                  <select value={active.id} onChange={(e) => choose(e.target.value)}>
                    {layout.placements.map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
                  </select>
                </label>
                <label>
                  Aggancia al tavolo
                  <select value={anchor?.id ?? ""} onChange={(e) => setAnchorId(e.target.value)}>
                    {anchors.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}
                  </select>
                </label>
                <div className="assembly-edges" role="group" aria-label="Bordo di aggancio">
                  {(Object.entries(sides) as [WallSide, string][]).map(([side, label]) => (
                    <button
                      key={side}
                      type="button"
                      className="button secondary"
                      aria-pressed={edge?.side === side}
                      disabled={!anchor}
                      onClick={() => { if (anchor) changePlacement(attach(active, anchor, side, 0)); }}
                    >{label}</button>
                  ))}
                </div>
                {edge && anchor && (
                  <label>
                    Scorri lungo il bordo · {offset} cm
                    <input
                      type="range"
                      aria-label="Scostamento sul bordo in centimetri"
                      min={1 - (horizontal ? active.w : active.h)}
                      max={(horizontal ? anchor.w : anchor.h) - 1}
                      step={1}
                      value={offset}
                      onChange={(e) => slide(Number(e.target.value))}
                      onKeyUp={() => finishSlide()}
                      onPointerUp={() => finishSlide()}
                      onPointerCancel={() => finishSlide(false)}
                      onBlur={() => finishSlide()}
                    />
                  </label>
                )}
                <div className="assembly-tools">
                  <button type="button" className="button secondary" onClick={() => turn(active)}>
                    <RotateCw size={16} /> Ruota di 90°
                  </button>
                  <button type="button" className="button secondary" onClick={() => change({
                    ...layout,
                    placements: layout.placements.filter((p) => p.id !== active.id),
                  })}>
                    <Trash2 size={16} /> Rimuovi {active.id}
                  </button>
                </div>
                <p className="assembly-hint">Trascina il tavolo sulla piantina o scegli un bordo e regola lo scostamento.</p>
              </div>
            )}
          </aside>}
        </div>
        <div className="assembly-editor-summary" aria-live={dragPlacement ? "off" : "polite"}>
          <div className="assembly-summary-values">
            <span><strong>{groupSeats} / {booking.guests}</strong> posti utilizzabili</span>
            {layout.placements.length > 0 && (
              <>
                <span><strong>+{addedSeats}</strong> sui tavoli aggiunti</span>
                <span><strong>{changedSeats > 0 ? "+" : ""}{changedSeats}</strong> sulla base</span>
                {nominal > count && <span><strong>{nominal - count}</strong> non utilizzabili</span>}
              </>
            )}
            {!stalePreview && circulation?.guestBottleneck && (
              <span>Ospiti <strong>{circulation.guestBottleneck.width} cm</strong> (min. {circulation.guestBottleneck.required} cm)</span>
            )}
            {!stalePreview && circulation?.serviceBottleneck && (
              <span>Servizio <strong>{circulation.serviceBottleneck.width} cm</strong> (min. {circulation.serviceBottleneck.required} cm)</span>
            )}
            {!stalePreview && !circulation?.guestBottleneck && !circulation?.serviceBottleneck &&
              minimum !== undefined && Number.isFinite(minimum) && (
                <span><strong>{Math.round(minimum)} cm</strong> passaggio minimo
                  {circulation?.bottleneck && ` (min. ${circulation.bottleneck.required} cm)`}
                </span>
              )}
            {space && <span><strong>{areaFormat.format(space.area)} m²</strong> utilizzabili</span>}
          </div>
          {space?.zone && (
            <p className="assembly-hint">
              La zona evidenziata misura {metres(space.zone.w)} × {metres(space.zone.h)} m e può accogliere un altro tavolo con sedute.
            </p>
          )}
          {space?.reference && !space.zone && (
            <p className="assembly-hint">
              Nessuna zona verificata per un altro tavolo con sedute ({metres(space.reference.w)} × {metres(space.reference.h)} m).
            </p>
          )}
          {(availability.error || checkError) && (
            <p className="assembly-validation" role="alert">{availability.error || checkError}</p>
          )}
          {stalePreview && <p className="assembly-hint">Verifica dei passaggi…</p>}
          {referenceCirculation?.error && <p className="assembly-validation">{referenceCirculation.error}</p>}
          {draft?.error && !stalePreview && (!narrowProposal || draft.error !== circulation?.error) && (
            <p className="assembly-validation">{draft.error}</p>
          )}
          {draft && !draft.error && groupSeats < booking.guests && (
            <p className="assembly-hint">Mancano {booking.guests - groupSeats} posti. Puoi aggiungere altri tavoli.</p>
          )}
          {error && <p className="assembly-validation" role="alert">{error}</p>}
        </div>
        <footer className="assembly-editor-footer">
          <button
            type="button"
            className="button secondary"
            disabled={reference || !history.length || !!dragPlacement}
            onClick={() => {
              const previous = history.at(-1);
              if (!previous) return;
              setDrafts((existing) => ({
                ...existing, [draftKey]: { layout: previous, history: history.slice(0, -1) },
              }));
              setError("");
            }}
          ><Undo2 size={16} /> Annulla modifica</button>
          <div>
            <button type="button" className="button secondary" onClick={close}>Chiudi</button>
            <button
              type="button"
              className="button primary"
              disabled={!canConfirm}
              onClick={() => {
                if (!canConfirm) return;
                try {
                  onConfirm(draft);
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : String(reason));
                }
              }}
            ><Check size={16} /> Conferma composizione</button>
          </div>
        </footer>
      </section>
    </Modal>
  );
}
