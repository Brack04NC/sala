import { BookingForm } from "./BookingForm";
import { Settings } from "./Settings";
import { createId } from "./id";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BarChart3,
  History as HistoryIcon,
  Armchair,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  Columns3,
  Download,
  Expand,
  Grid2X2,
  LayoutDashboard,
  ListFilter,
  ListOrdered,
  LockKeyhole,
  MapPin,
  Maximize2,
  Minus,
  MoreHorizontal,
  Move,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Settings2,
  Sparkles,
  Table2,
  Trash2,
  UnlockKeyhole,
  Users,
  Utensils,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { AppState, Booking, Proposal, ProposalSearch, Rect, Status, Table, Zone } from "./types";
import { STATUS, ZONES } from "./types";
import {
  activeAt,
  applyProposal,
  bookingDelay,
  bookingMinute,
  bookingServiceDate,
  bookingTableIds,
  clock,
  effectiveTableIds,
  interval,
  localDate,
  minutes,
  movableTableIds,
  moveTable,
  roomAvailability,
  saveBooking,
  saveRoomLayout,
  separateRoomAssembly,
  serviceDateTime,
  stamp,
  tableState,
  transformTableUnit,
  validateBookings,
  validateOperationalCirculation,
  validateSavedLayouts,
} from "./engine";
import { bounds, configureSeating, envelope, intersects, validLayout } from "./geometry";
import { assessCirculation, type CirculationAssessment } from "./circulation";
import { measureUsableSpace, occupiedArea } from "./usableSpace";
import { metres, roomArea, roomOf } from "./room";
import { RoomEditor } from "./RoomEditor";
import { LayoutSpace, PassageMarkers, RoomFeature, RoomSurface } from "./RoomDrawing";
import { createDemo } from "./data";
import { type ArchiveRepository, backupText, downloadText } from "./storage";
import { SessionGate, ArchiveBoot, BackupPanel } from "./ArchiveUI";
import {
  Modal,
  confirmNavigation,
  assertPanelSave,
} from "./Modal";
import { usePlanner } from "./usePlanner";
import { ServiceMoment } from "./ServiceMoment";
import { civilParts, formatInstant } from "./time";
import { restaurantConfig, applyRestaurantConfig } from "./restaurant.config";
import { recordTransition, resourceSnapshot } from "./operations";
import { ReservationCalendar } from "./ReservationCalendar";
import { ServiceTeam } from "./ServiceTeam";
import { HistoryPage } from "./History";
import { TableAgenda } from "./TableAgenda";
import { AssemblyEditor } from "./AssemblyEditor";
import { partialProposalMessage, ProposalChoices } from "./ProposalChoices";
import { commitAssembly, type AssemblyDraft } from "./assemblyDraft";
import { StatisticsPage } from "./Statistics";
import { RestaurantProfile } from "./RestaurantProfile";
import { TableManager } from "./TableManager";
import {
  notesForTable,
  positionLocked,
  setPositionLock,
  stripeColors,
  undoBookingDeletion,
} from "./bookingActions";
import {
  deleteReservation,
  initializeLayouts,
  refreshDefaultLayout,
  restoreDefaultPositions,
  saveDefaultLayout,
  selectServiceDate,
} from "./layouts";
import { addDays, timeLabel } from "./calendar";
import {
  bookingContext,
  changeBookingStatusAndFocus,
  saveBookingAndFocus,
} from "./bookingWorkflow";
import "./styles.css";
import "./service.css";
import "./stabilization.css";
applyRestaurantConfig();

type View = "room" | "bookings" | "team" | "history" | "stats" | "settings";
const VIEW_META: Record<
  View,
  { label: string; title: string; description: string }
> = {
  room: {
    label: "Sala",
    title: "La sala, al suo posto.",
    description: "Una vista chiara sui tavoli. Più tempo per i tuoi ospiti.",
  },
  bookings: {
    label: "Prenotazioni",
    title: "Ogni ospite, il suo tempo.",
    description:
      "Il calendario del ristorante, dal primo arrivo all’ultimo brindisi.",
  },
  team: {
    label: "Squadra e zone",
    title: "Il servizio, fatto insieme.",
    description: "Zone, tavoli e responsabilità. Con la libertà di scegliere.",
  },
  history: {
    label: "Storico",
    title: "La memoria dell’accoglienza.",
    description: "Ritrova gli ospiti, i tavoli e le storie dei tuoi servizi.",
  },
  stats: {
    label: "Statistiche",
    title: "Conosci il tuo servizio.",
    description:
      "Prenotazioni, coperti e orari: i dati che hai, in una vista chiara.",
  },
  settings: {
    label: "Impostazioni",
    title: "Una sala fatta per te.",
    description: "Le impostazioni operative e gli spazi del tuo ristorante.",
  },
};
const STATE_LABEL: Record<string, string> = {
  free: "Disponibile",
  reserved: "Prenotato",
  occupied: "Occupato",
  cleaning: "Riassetto",
};
function Badge({ status }: { status: Status }) {
  return (
    <span className={`badge ${status}`}>
      <i />
      {STATUS[status]}
    </span>
  );
}
function initials(n: string) {
  return n
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x[0])
    .join("")
    .toUpperCase();
}
const prettyDate = (date: string, short = false) =>
  new Intl.DateTimeFormat("it-IT", {
    weekday: short ? undefined : "long",
    day: "numeric",
    month: short ? "short" : "long",
  }).format(new Date(`${date}T12:00:00`));
const newId = () => createId();

function initialState(
  input: AppState,
  repository: ArchiveRepository,
): AppState {
  const saved = initializeLayouts(input),
    view = repository.readView();
  try {
    return selectServiceDate(
      saved,
      view?.date ?? localDate(),
      view?.time ??
        (saved.layoutDate === localDate()
          ? (saved.layoutTime ?? restaurantConfig.service.defaultView)
          : restaurantConfig.service.defaultView),
    );
  } catch (error) {
    return { ...saved, layoutNotice: (error as Error).message };
  }
}
function App({
  initial,
  repository,
  replaceArchive,
  archiveEpoch,
}: {
  initial: AppState;
  repository: ArchiveRepository;
  replaceArchive: (state: AppState) => void;
  archiveEpoch: number;
}) {
  const [state, setState] = useState<AppState>(() =>
    initialState(initial, repository),
  );
  const room = roomOf(state);
  const [view, setView] = useState<View>("room"),
    [date, setDate] = useState(state.layoutDate ?? localDate()),
    [time, setTime] = useState(state.layoutTime ?? 1170),
    [selected, setSelected] = useState<string | null>(null),
    [editLayout, setEditLayout] = useState(false),
    [showGrid, setShowGrid] = useState(true),
    [showEnvelope, setShowEnvelope] = useState(true),
    [search, setSearch] = useState(""),
    [statusFilter, setStatusFilter] = useState("all");
  const [form, setForm] = useState<Booking | null>(null),
    [comparison, setComparison] = useState<{
      search: ProposalSearch;
      selected: number | null;
    } | null>(null),
    [approved, setApproved] = useState<Proposal | null>(null),
    [help, setHelp] = useState(false),
    [toast, setToast] = useState<{
      message: string;
      kind: "success" | "warning" | "error";
      undo?: () => void;
    } | null>(null),
    [saved, setSaved] = useState<boolean | null>(archiveEpoch > 0 ? true : null),
    [resetOpen, setResetOpen] = useState(false);
  const bookingComposeTrigger = useRef<HTMLButtonElement>(null);
  const optimizeButton = useRef<HTMLButtonElement>(null);
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const tableDetails = useRef<HTMLButtonElement>(null);
  const hasComparison = comparison !== null;
  const proposal = comparison?.selected == null
    ? null
    : comparison.search.proposals[comparison.selected];
  const searchStatus = comparison && (
    partialProposalMessage(comparison.search) ??
    (comparison.search.proposals.length === 0
      ? "Nessuna disposizione verificata."
      : comparison.search.proposals.length === 1
        ? "1 proposta verificata."
        : `${comparison.search.proposals.length} proposte verificate.`)
  );
  const [snapToGrid, setSnapToGrid] = useState(false);
  const timeStart = Math.min(
      restaurantConfig.service.start,
      Math.floor(time / 60) * 60,
    ),
    timeEnd = Math.max(restaurantConfig.service.end, Math.ceil(time / 60) * 60);
  const timeTicks = Array.from(
    { length: 8 },
    (_, i) =>
      Math.round((timeStart + ((timeEnd - timeStart) * i) / 7) / 15) * 15,
  );
  const [inspectorTab, setInspectorTab] = useState<"bookings" | "table">(
    "bookings",
  );
  const stateRef = useRef(state),
    lastMutation = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [view]);
  useEffect(() => {
    if (archiveEpoch === 0)
      setSaved(repository.save(stateRef.current, archiveEpoch));
  }, [repository, archiveEpoch]);
  useEffect(() => {
    repository.saveView(date, time);
  }, [repository, date, time]);
  useEffect(() => {
    if (!toast) return;
    if (toast.kind === "error") return;
    const timer = setTimeout(() => setToast(null), 9000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (hasComparison && document.activeElement === document.body)
      comparisonHeading.current?.focus();
  }, [hasComparison]);
  const notify = (
    message: string,
    undo?: () => void,
    kind: "success" | "warning" | "error" = "success",
  ) => {
    if (kind === "success" && repository.error) return;
    setToast({ message, undo, kind });
  };
  const update = (
    next: AppState,
    effectiveAt?: number,
  ) => {
    const recorded = recordTransition(
      stateRef.current,
      next,
      effectiveAt ?? stamp(next.layoutDate ?? date, next.layoutTime ?? time),
    );
    if (!repository.save(recorded, archiveEpoch))
      throw Error(`Salvataggio non riuscito. ${repository.error}`);
    setSaved(true);
    stateRef.current = recorded;
    lastMutation.current = recorded;
    setState(recorded);
    setApproved(null);
    setComparison(null);
    return recorded;
  };
  const attempt = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      notify((e as Error).message, undefined, "error");
    }
  };
  const dayBookings = useMemo(
    () =>
      state.bookings
        .filter((b) => bookingServiceDate(b) === date)
        .sort((a, b) => stamp(a.date, a.time) - stamp(b.date, b.time)),
    [state.bookings, date],
  );
  const validBookings = dayBookings.filter((b) => b.status !== "cancelled");
  const pending = validBookings.filter((b) => b.status === "pending");
  const people = validBookings.reduce((sum, b) => sum + b.guests, 0);
  const planner = usePlanner(state.revision, date, time);
  const bookingPlanner = usePlanner(state.revision, date, time);
  const [bookingSearchError, setBookingSearchError] = useState("");
  const [loadMoreError, setLoadMoreError] = useState("");
  type AssemblyEdit = {
    booking: Booking;
    context: AppState;
    revision: number;
    date: string;
    time: number;
    proposals?: Proposal[];
    message?: string;
    searched?: boolean;
    canLoadMore?: boolean;
  };
  const [assemblyEdit, setAssemblyEdit] = useState<AssemblyEdit | null>(null);
  const cancelBookingSearch = () => {
    bookingPlanner.cancel();
    setBookingSearchError("");
    setLoadMoreError("");
  };
  const closeBooking = () => {
    cancelBookingSearch();
    setForm(null);
  };
  const searchBookingLayouts = (edit: AssemblyEdit, searchMore = false) => {
    const { booking, context, date: serviceDate, time: serviceTime } = edit;
    setBookingSearchError("");
    setLoadMoreError("");
    const previous = context.bookings.find((item) => item.id === booking.id);
    const candidate: Booking = {
      ...booking,
      status: previous?.status ?? booking.status,
      tables: previous?.tables ?? [],
      splitSeating: previous?.splitSeating,
    };
    const source = {
      ...context,
      bookings: [
        ...context.bookings.filter((b) => b.id !== booking.id),
        candidate,
      ],
    };
    void bookingPlanner.run(source, serviceDate, serviceTime, booking.id, searchMore).then(
      (search) => {
        if (!search) return;
        setAssemblyEdit((open) => {
          if (searchMore && open !== edit) return open;
          const previous = searchMore ? edit.proposals ?? [] : [];
          const proposalKey = (proposal: Proposal) => JSON.stringify([
            proposal.bookings.find(({ id }) => id === booking.id)?.tables,
            proposal.tables.map(({ id, x, y, w, h, rotation }) => [id, x, y, w, h, rotation]),
            proposal.assemblies.map(({ tableIds, seating }) => [tableIds, seating]),
          ]);
          const known = new Set(previous.map(proposalKey));
          const added = search.proposals.filter((proposal) => !known.has(proposalKey(proposal)));
          const proposals = [...previous, ...added];
          const missingShapes = search.missingShapes?.filter((shape) =>
            !proposals.some((proposal) => proposal.comparison?.shape === shape));
          const explanation = partialProposalMessage({ ...search, proposals, missingShapes },
            search.fallback.diagnostics?.[booking.id]);
          const message = searchMore && !added.length && previous.length
            ? ["La ricerca ampliata non ha trovato altre disposizioni.", explanation].filter(Boolean).join(" ")
            : explanation;
          return {
            ...edit,
            searched: true,
            canLoadMore: !searchMore && search.canLoadMore,
            proposals,
            message: message ?? (proposals.length ? undefined :
              "Nessuna disposizione verificata. Puoi scegliere i tavoli sulla piantina."),
          };
        });
      },
      (error: Error) => (searchMore ? setLoadMoreError : setBookingSearchError)(error.message),
    );
  };
  const composeBooking = (booking: Booking, automatic: boolean) => {
    setBookingSearchError("");
    const sourceState = stateRef.current;
    const edit = {
      booking,
      context: bookingContext(sourceState, booking),
      revision: sourceState.revision,
      date: bookingServiceDate(booking),
      time: bookingMinute(booking),
    };
    if (automatic) searchBookingLayouts(edit);
    else setAssemblyEdit(edit);
  };
  const confirmAssembly = (draft: AssemblyDraft) => {
    if (!assemblyEdit) return;
    assertPanelSave("prenotazione");
    const { booking, date, time } = assemblyEdit;
    const current = bookingContext(stateRef.current, booking);
    if (stateRef.current.revision !== assemblyEdit.revision ||
        current.revision !== assemblyEdit.context.revision)
      throw Error(
        "La sala è cambiata. Riapri la composizione per usare la disposizione aggiornata.",
      );
    const next = commitAssembly(current, draft, date, time, booking);
    update(next, stamp(date, time));
    cancelBookingSearch();
    setAssemblyEdit(null);
    setForm(null);
    setView("room");
    setDate(date);
    setTime(time);
    const assigned = next.bookings.find((b) => b.id === booking.id);
    setSelected(assigned?.tables[0] ?? null);
    setInspectorTab("table");
    notify(`${assigned?.splitSeating ? "Tavolate confermate" : "Tavolata confermata"} · ${assigned?.tables.join(" + ") ?? booking.name}`);
  };
  const [planRequest, setPlanRequest] = useState<{
    source: AppState;
    date: string;
    time: number;
  } | null>(null);
  const calculate = (
    source: AppState = stateRef.current,
    targetDate = date,
    targetTime = time,
  ) => setPlanRequest({ source, date: targetDate, time: targetTime });
  useEffect(() => {
    if (!planRequest) return;
    void planner
      .run(planRequest.source, planRequest.date, planRequest.time)
      .then((search) => {
        if (search) setComparison({ search, selected: search.proposals.length ? 0 : null });
      })
      .catch((error) => notify(error.message, undefined, "error"));
  }, [planRequest]);
  const navigate = (next: View) => {
    if (next === view || confirmNavigation()) setView(next);
  };
  const filtered = dayBookings.filter(
    (b) =>
      (statusFilter === "all" || b.status === statusFilter) &&
      `${b.name} ${b.tables.join(" ")} ${b.notes}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const layoutState = useMemo(() => {
    const p = approved ?? proposal;
    return p
      ? {
          ...state,
          tables: p.tables,
          assemblies: p.assemblies,
          bookings: p.bookings,
        }
      : state;
  }, [state, proposal, approved]);
  const preview = approved ?? proposal;
  const { circulation: previewCirculation, space: previewSpace } = useMemo(() => {
    if (!preview && !comparison?.search.proposals.length) return {};
    const room = roomOf(state);
    const tables = preview?.tables ?? state.tables;
    const assemblies = preview?.assemblies ?? state.assemblies;
    const { clearance, guestPassage, serviceAisle } = state.settings;
    const seats = configureSeating(tables, assemblies, room, clearance);
    return {
      circulation: guestPassage && serviceAisle
        ? assessCirculation(room, tables, seats, guestPassage, serviceAisle)
        : undefined,
      space: measureUsableSpace(room, tables, seats, clearance, guestPassage, serviceAisle),
    };
  }, [preview, comparison?.search.proposals.length, state]);
  const availability = roomAvailability(layoutState, date, time);
  const available = availability.freeTables;
  const selectedTable = layoutState.tables.find((t) => t.id === selected);
  const openNew = () =>
    setForm({
      id: newId(),
      name: "",
      guests: 2,
      ...serviceDateTime(date, time),
      duration: state.settings.duration,
      reset: state.settings.reset,
      status: "pending",
      tables: [],
      zone: "any",
      notes: "",
    });
  const changeViewTime = (nextTime: number) =>
    attempt(() => {
      const next = selectServiceDate(stateRef.current, date, nextTime);
      stateRef.current = next;
      setState(next);
      setTime(nextTime);
      setSelected(null);
      setApproved(null);
      setComparison(null);
      if (comparison || approved)
        notify(
          "Orario aggiornato. Premi Ottimizza sala per cercare nuove disposizioni.",
          undefined,
          "warning",
        );
    });
  const changeDate = (nextDate: string, nextTime = time) =>
    attempt(() => {
      const next = selectServiceDate(stateRef.current, nextDate, nextTime);
      stateRef.current = next;
      setState(next);
      setDate(nextDate);
      setTime(nextTime);
      setSelected(null);
      setComparison(null);
      setApproved(null);
    });
  const shiftDate = (delta: number) => changeDate(addDays(date, delta));
  const onSave = (b: Booking, eventAt?: number) => {
    assertPanelSave("prenotazione");
    const source = stateRef.current,
      previous = source.bookings.find((x) => x.id === b.id),
      existed = !!previous;
    const focused = saveBookingAndFocus(source, b, date, time, eventAt),
      next = update(focused.state, eventAt),
      serviceDate = focused.date,
      nextTime = focused.time;
    setForm(null);
    setDate(serviceDate);
    setTime(nextTime);
    setSearch("");
    setStatusFilter("all");
    setInspectorTab("bookings");
    const savedBooking = next.bookings.find((x) => x.id === b.id)!;
    if (
      savedBooking.status === "pending" &&
      !(previous && previous.status !== b.status && b.status === "pending")
    ) {
      setView("room");
      calculate(next, serviceDate, nextTime);
      notify(
        `Prenotazione salvata per ${b.guests} persone · ricerca delle disposizioni in corso.`,
        undefined,
        "warning",
      );
    } else {
      if (view !== "bookings") setView("room");
      notify(
        `${existed ? "Prenotazione aggiornata" : "Prenotazione aggiunta"}${savedBooking.tables.length ? " · " + savedBooking.tables.join(" + ") : ""}`,
      );
    }
  };
  const deleteBooking = (id: string) => {
    assertPanelSave("prenotazione");
    const before = stateRef.current;
    const b = before.bookings.find((b) => b.id === id);
    if (!b) return;
    const serviceAt = b.endedAt ?? b.seatedAt ?? stamp(b.date, b.time);
    const next = deleteReservation(before, id, date, time);
    const afterDeletion = update(next, serviceAt);
    setForm(null);
    const undo = () => {
      try {
        const current = stateRef.current,
          restored = undoBookingDeletion(before, afterDeletion, lastMutation.current);
        update(
          selectServiceDate(
            restored,
            current.layoutDate ?? date,
            current.layoutTime ?? time,
          ),
          serviceAt,
        );
        notify(
          "Prenotazione ripristinata con lo stato e l’assegnazione originali",
        );
      } catch (error) {
        notify(
          (error as Error).message,
          lastMutation.current === afterDeletion ? undo : undefined,
          "error",
        );
      }
    };
    notify(
      next.layoutNotice ??
        `Prenotazione di ${b.name} eliminata · disposizione ripristinata`,
      undo,
    );
  };
  const [serviceAction, setServiceAction] = useState<{
    booking: Booking;
    status: Status;
  } | null>(null);
  const applyStatusChange = (b: Booking, status: Status, eventAt?: number) => {
    const focused = changeBookingStatusAndFocus(
      stateRef.current,
      b.id,
      status,
      date,
      time,
      eventAt,
    );
    const next = update(focused.state, eventAt);
    setDate(focused.date);
    setTime(focused.time);
    if (focused.date !== date || focused.time !== time) setSelected(null);
    if (
      status !== "pending" &&
      next.bookings.find((x) => x.id === b.id)?.status === "pending"
    ) {
      calculate(next, focused.date, focused.time);
      notify(
        "Serve preparare una composizione adatta. Approva e conferma l’allestimento, poi aggiorna lo stato del servizio.",
        undefined,
        "warning",
      );
    } else notify(`${b.name} · ${STATUS[status]}`);
  };
  const changeStatus = (b: Booking, status: Status) => {
    if (status === "seated" || status === "completed") {
      setServiceAction({ booking: b, status });
      return;
    }
    attempt(() => applyStatusChange(b, status));
  };
  const selectTable = (id: string) => {
    setSelected(id);
    setInspectorTab("table");
  };
  const move = (id: string, x: number, y: number, rotate = false) =>
    attempt(() => {
      const draft = approved ?? proposal;
      if (comparison?.search.proposals.length && !draft) return;
      if (draft && draft.revision !== state.revision)
        throw Error(
          "La sala è cambiata: ricalcola la proposta prima di spostare i tavoli.",
        );
      const next = moveTable(
        layoutState,
        id,
        x,
        y,
        rotate,
        date,
        time,
        snapToGrid ? 25 : 1,
      );
      const group = next.assemblies.find((g) => g.tableIds.includes(id)),
        members = group?.tableIds ?? [id],
        label = group?.label ?? id;
      if (draft) {
        const { guestPassage, serviceAisle, clearance } = state.settings;
        const room = roomOf(state);
        const seats = configureSeating(next.tables, next.assemblies, room, clearance);
        const circulation = guestPassage && serviceAisle
          ? assessCirculation(room, next.tables, seats, guestPassage, serviceAisle)
          : undefined;
        if (circulation?.error) throw Error(circulation.error);
        const assignedIds = new Set(next.bookings.filter((booking) => draft.assigned.includes(booking.id))
          .flatMap((booking) => bookingTableIds(next, booking)));
        const assignedTables = next.tables.filter((table) => assignedIds.has(table.id));
        const prefix = `Posizione manuale ${label}:`,
          box = bounds(next.tables.filter((t) => members.includes(t.id)));
        const moved = [...new Set([...draft.moved, ...members])];
        const relocated = next.tables.filter((table) => {
          const before = state.tables.find((item) => item.id === table.id);
          return before && (before.x !== table.x || before.y !== table.y || before.rotation !== table.rotation);
        });
        const adjusted = {
          ...draft,
          tables: next.tables,
          manualMoved: [...new Set([...(draft.manualMoved ?? []), ...members])],
          moved,
          comparison: draft.comparison && {
            ...draft.comparison,
            movedTables: relocated.length,
            minimumPassage: circulation?.minimumWidth,
            guestBottleneck: circulation?.guestBottleneck,
            serviceBottleneck: circulation?.serviceBottleneck,
            usableArea: measureUsableSpace(room, next.tables, seats, clearance, guestPassage, serviceAisle).area,
            footprintArea: occupiedArea([...assignedTables, ...assignedTables.flatMap(({ id }) => seats[id] ?? [])]),
          },
          operations: [
            ...draft.operations.filter((op) => !op.startsWith(prefix)),
            `${prefix} ${(box.x / 100).toFixed(2)} × ${(box.y / 100).toFixed(2)} m dal bordo della sala.`,
          ],
        };
        if (approved) setApproved(adjusted);
        else setComparison((current) => current && {
          ...current,
          search: {
            ...current.search,
            proposals: current.search.proposals.map((item, index) => index === current.selected ? adjusted : item),
          },
        });
      } else update(next);
      notify(
        `${rotate ? "Rotazione aggiornata" : group ? "Composizione spostata" : "Tavolo spostato"}${draft ? " nell’anteprima" : " · posizione salvata"}`,
      );
    });
  const openOptimize = () => {
    setApproved(null);
    setComparison(null);
    calculate();
  };
  const closeComparison = () => {
    setComparison(null);
    setApproved(null);
    window.requestAnimationFrame(() => optimizeButton.current?.focus());
  };
  const confirmProposal = () =>
    attempt(() => {
      if (!approved) return;
      update(applyProposal(stateRef.current, approved, date, time));
      notify("Allestimento confermato · prenotazioni assegnate");
    });
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            navigate("room");
          }}
          aria-label="Sala, pagina iniziale"
        >
          <span className="brand-mark">
            <Table2 size={23} />
          </span>
          <span>
            sala<span className="brand-dot">.</span>
          </span>
        </a>
        <div className="workspace">
          <span className="workspace-icon">
            {restaurantConfig.logo ? (
              <img src={restaurantConfig.logo} alt="" />
            ) : (
              <Utensils size={17} />
            )}
          </span>
          <div>
            <strong>{state.settings.name}</strong>
            <span>
              {restaurantConfig.suite.name} · {restaurantConfig.suite.room}
            </span>
          </div>
          <ChevronDown size={14} />
        </div>
        <div className="nav-label">IL TUO SERVIZIO</div>
        <nav>
          {(
            [
              ["room", Grid2X2, "Sala"],
              ["bookings", CalendarDays, "Prenotazioni"],
              ["team", Users, "Squadra e zone"],
              ["history", HistoryIcon, "Storico"],
              ["stats", BarChart3, "Statistiche"],
              ["settings", Settings2, "Impostazioni"],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              aria-label={label}
              aria-current={view === id ? "page" : undefined}
              className={`nav-item ${view === id ? "active" : ""}`}
              onClick={() => navigate(id)}
            >
              <Icon size={19} />
              <span>{label}</span>
              {id === "bookings" && <small>{dayBookings.length}</small>}
              {id === "room" && <span className="nav-active-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="demo-note">
            <span className="demo-pill">
              <i /> SPAZIO DEMO
            </span>
            <strong>Fai spazio alle idee.</strong>
            <p>
              Prova, sposta e organizza.
              <br />
              Questa sala è tutta tua.
            </p>
            <button
              onClick={() => {
                navigate("settings");
              }}
            >
              Esplora la demo <ArrowUpRight size={14} />
            </button>
          </div>
          <button className="help-link" onClick={() => setHelp(true)}>
            <CircleHelp size={18} /> Come funziona
          </button>
          <div className="profile">
            <span>{restaurantConfig.initials}</span>
            <div>
              <strong>{restaurantConfig.name}</strong>
              <small>Responsabile di sala</small>
            </div>
            <span className="profile-live" />
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs">
            Il tuo ristorante <ChevronRight size={13} />{" "}
            <span>{VIEW_META[view].label}</span>
          </div>
          <div className="topbar-right">
            <span className={`save-indicator ${saved === false ? "error" : ""}`}>
              <i />
              {saved === null ? "Salvataggio in corso" : saved ? "Salvato nel browser" : "Salvataggio non disponibile"}
            </span>
            <button
              className="icon-button"
              aria-label="Guida"
              onClick={() => setHelp(true)}
            >
              <CircleHelp size={19} />
            </button>
            <span className="avatar small">{restaurantConfig.initials}</span>
          </div>
        </header>
        <div className="page-content">
          {saved === false && (
            <div className="form-error persistence-error" role="alert">
              Le modifiche non risultano salvate. {repository.error}{" "}
              <button
                className="button secondary small"
                onClick={() =>
                  downloadText(
                    "Sala-modifiche-non-salvate.json",
                    backupText(state),
                  )
                }
              >
                Esporta dati recuperabili
              </button>
              <button
                className="button secondary small"
                onClick={() => setSaved(repository.save(stateRef.current, archiveEpoch))}
              >
                Riprova salvataggio
              </button>
            </div>
          )}
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                <span /> IL SERVIZIO, SOTTO CONTROLLO
              </div>
              <h1>{VIEW_META[view].title}</h1>
              <p>{VIEW_META[view].description}</p>
            </div>
            <button className="button primary" onClick={openNew}>
              <Plus size={18} /> Nuova prenotazione
            </button>
          </div>
          {view === "room" && (
            <>
              <div className="service-toolbar">
                <div className="date-picker">
                  <button
                    className="icon-button"
                    onClick={() => shiftDate(-1)}
                    aria-label="Giorno precedente"
                  >
                    <ChevronLeft size={17} />
                  </button>
                  <label>
                    <CalendarDays size={17} />
                    <span>
                      {date === localDate() ? "Oggi, " : ""}
                      {prettyDate(date, true)}
                    </span>
                    <input
                      aria-label="Data del servizio"
                      type="date"
                      value={date}
                      onChange={(e) => {
                        if (e.target.value) {
                          changeDate(e.target.value);
                        }
                      }}
                    />
                    <ChevronDown size={13} />
                  </label>
                  <button
                    className="icon-button"
                    onClick={() => shiftDate(1)}
                    aria-label="Giorno successivo"
                  >
                    <ChevronRight size={17} />
                  </button>
                </div>
                <span className="toolbar-divider" />
                <span className="service-label">
                  <span className="moon">◔</span> Servizio
                </span>
                <span className="service-hours">
                  {timeLabel(restaurantConfig.service.start)} –{" "}
                  {timeLabel(restaurantConfig.service.end)}
                </span>
                <div className="toolbar-spacer" />
                <button
                  className="text-button"
                  onClick={() => {
                    changeDate(
                      localDate(),
                      restaurantConfig.service.defaultView,
                    );
                  }}
                >
                  Torna a oggi <RotateCcw size={13} />
                </button>
              </div>
              <div className="metrics">
                <Metric
                  icon={<CalendarDays size={20} />}
                  label="Prenotazioni"
                  value={validBookings.length}
                  extra={`${dayBookings.filter((b) => b.status === "arrived" || b.status === "seated").length} già arrivate`}
                  tone="green"
                />
                <Metric
                  icon={<Users size={20} />}
                  label="Coperti previsti"
                  value={people}
                  extra="Per il servizio selezionato"
                  tone="blue"
                />
                <Metric
                  icon={<Armchair size={20} />}
                  label="Tavoli disponibili"
                  value={
                    <>
                      {available}
                      <small> / {state.tables.length}</small>
                    </>
                  }
                  extra={`${proposal || approved ? "Anteprima · " : ""}ore ${clock(time)} · ${availability.singleTables} singoli, ${availability.assemblies} composizioni libere`}
                  tone="green"
                />
                <Metric
                  icon={<Clock3 size={20} />}
                  label="Da sistemare"
                  value={pending.length.toString().padStart(2, "0")}
                  extra={
                    pending.length
                      ? "C’è un posto da trovare"
                      : "Tutto al suo posto"
                  }
                  tone="amber"
                />
              </div>
            </>
          )}
          {view === "room" && (
            <>
              <div className="room-layout">
                <section className="plan-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>
                        Sala principale{" "}
                        <span className="tiny-badge">{roomArea(room)} m²</span>
                      </h2>
                      <p>
                        {state.tables.length} tavoli <span>·</span>{" "}
                        {metres(room.w)} × {metres(room.h)} metri
                      </p>
                    </div>
                    <div className="panel-actions">
                      <button
                        className={`icon-button ${showGrid ? "selected" : ""}`}
                        title="Mostra o nascondi griglia"
                        aria-label="Mostra o nascondi griglia"
                        onClick={() => setShowGrid(!showGrid)}
                      >
                        <Grid2X2 size={17} />
                      </button>
                      <button
                        className={`button small ${editLayout ? "editing" : "secondary"}`}
                        aria-pressed={editLayout}
                        onClick={() => setEditLayout(!editLayout)}
                      >
                        <Move size={14} />
                        {editLayout ? "Termina modifica" : "Modalità libera"}
                      </button>
                    </div>
                  </div>
                  {editLayout && (
                    <div className="free-mode-bar">
                      <div>
                        <Move size={16} />
                        <span>
                          <strong>Modalità libera attiva</strong>Trascina un
                          tavolo o una composizione intera.
                        </span>
                      </div>
                      <label>
                        <input
                          type="checkbox"
                          checked={snapToGrid}
                          onChange={(e) => setSnapToGrid(e.target.checked)}
                        />
                        Aggancia alla griglia
                      </label>
                    </div>
                  )}
                  <div className="plan-subhead">
                    <span>
                      <span className="live-dot" />{" "}
                      {proposal || approved
                        ? "ANTEPRIMA PROPOSTA"
                        : `DISPOSIZIONE · ORE ${clock(time)}`}
                    </span>
                    <button
                      className="text-button"
                      onClick={() => setShowEnvelope(!showEnvelope)}
                    >
                      {showEnvelope ? "Nascondi" : "Mostra"} ingombri sedute
                    </button>
                  </div>
                  {state.layoutNotice && (
                    <div className="info-box" role="status">
                      {state.layoutNotice}
                    </div>
                  )}
                  {comparison && !approved && (
                    <ProposalChoices
                      proposals={comparison.search.proposals}
                      selected={comparison.selected}
                      headingRef={comparisonHeading}
                      edited={comparison.search.proposals.flatMap((item, index) => item.manualMoved?.length ? [index] : [])}
                      onSelect={(index) => {
                        setComparison({ ...comparison, selected: index });
                        setSelected(null);
                      }}
                      scope="service"
                    />
                  )}
                  <FloorPlan
                    state={layoutState}
                    displayTables={preview?.tables ?? state.tables}
                    displayGroups={preview?.assemblies ?? state.assemblies}
                    date={date}
                    time={time}
                    selected={selected}
                    onSelect={selectTable}
                    editable={editLayout && (!comparison || !!preview)}
                    snapToGrid={snapToGrid}
                    showGrid={showGrid}
                    showEnvelope={showEnvelope}
                    onMove={move}
                    moved={preview?.moved ?? []}
                    circulation={previewCirculation}
                    usableZone={previewSpace?.zone}
                    availableIds={preview?.comparison?.availableTableIds}
                    notify={notify}
                  />
                  <div className="plan-legend">
                    {["free", "reserved", "occupied", "cleaning"].map((s) => (
                      <span key={s}>
                        <i className={s} />
                        {STATE_LABEL[s]}
                      </span>
                    ))}
                    {!!preview?.comparison?.availableTableIds?.length && (
                      <span className="proposal-map-key"><i /> Disponibile nella fascia</span>
                    )}
                    {!!previewCirculation?.guestRoutes.length && (
                      <span className="proposal-map-key guest-route"><i /> Percorsi ospiti</span>
                    )}
                    {!!previewCirculation?.serviceRoutes.length && (
                      <span className="proposal-map-key service-route"><i /> Percorsi personale</span>
                    )}
                    {previewSpace?.reference && (
                      <span>{previewSpace.zone
                        ? `Zona per un altro tavolo · ${metres(previewSpace.zone.w)} × ${metres(previewSpace.zone.h)} m`
                        : `Nessuna zona verificata per un tavolo con sedute (${metres(previewSpace.reference.w)} × ${metres(previewSpace.reference.h)} m)`}</span>
                    )}
                    <span className="scale-label">1 casella = 25 cm</span>
                    {selectedTable && (
                      <button
                        type="button"
                        className="text-button map-details-shortcut"
                        aria-controls="table-details"
                        onClick={() => {
                          setInspectorTab("table");
                          tableDetails.current?.focus();
                        }}
                      >
                        Vai ai dettagli di {selectedTable.id}
                      </button>
                    )}
                  </div>
                  <div className="time-section">
                    <div className="time-title">
                      <span>
                        <Clock3 size={16} /> Esplora il servizio
                      </span>
                      <strong>
                        {timeLabel(time)}
                        <span>Vista oraria · {date}</span>
                      </strong>
                    </div>
                    <div className="precise-time">
                      <label>
                        Ora precisa
                        <input
                          aria-label="Ora precisa della sala"
                          type="time"
                          step="60"
                          value={clock(time)}
                          onChange={(event) =>
                            event.target.value &&
                            changeViewTime(
                              minutes(event.target.value) +
                                (time >= 1440 ? 1440 : 0),
                            )
                          }
                        />
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={time >= 1440}
                          onChange={(event) =>
                            changeViewTime(
                              (time % 1440) + (event.target.checked ? 1440 : 0),
                            )
                          }
                        />{" "}
                        Giorno successivo
                      </label>
                    </div>
                    <div
                      className="layout-timeline"
                      aria-label="Cambi di allestimento salvati"
                    >
                      {(state.serviceTimeline?.[date] ?? []).map(
                        (frame, index, frames) => (
                          <button
                            key={frame.from}
                            className={
                              frame.from <= time &&
                              (frames[index + 1]?.from ?? Infinity) > time
                                ? "active"
                                : ""
                            }
                            onClick={() => changeViewTime(frame.from)}
                          >
                            {timeLabel(frame.from)}{" "}
                            <small>
                              →{" "}
                              {frames[index + 1]
                                ? timeLabel(frames[index + 1].from)
                                : "fine servizio"}
                            </small>
                          </button>
                        ),
                      )}
                    </div>
                    <input
                      type="range"
                      aria-label="Orario visualizzato"
                      min={timeStart}
                      max={timeEnd}
                      step="15"
                      value={time}
                      onChange={(e) => changeViewTime(Number(e.target.value))}
                      style={
                        {
                          "--range-progress": `${((time - timeStart) / (timeEnd - timeStart)) * 100}%`,
                        } as React.CSSProperties
                      }
                    />
                    <div className="time-labels">
                      {timeTicks.map((m) => (
                        <button
                          key={m}
                          className={m === time ? "active" : ""}
                          aria-label={`Mostra sala alle ${clock(m)}`}
                          onClick={() => changeViewTime(m)}
                        >
                          {clock(m)}
                        </button>
                      ))}
                    </div>
                  </div>
                </section>
                <aside id="table-details" className="reservation-panel">
                  <div className="panel-tabs">
                    <button
                      className={inspectorTab === "bookings" ? "active" : ""}
                      aria-pressed={inspectorTab === "bookings"}
                      onClick={() => setInspectorTab("bookings")}
                    >
                      Prenotazioni <span>{dayBookings.length}</span>
                    </button>
                    <button
                      ref={tableDetails}
                      className={inspectorTab === "table" ? "active" : ""}
                      aria-pressed={inspectorTab === "table"}
                      onClick={() => setInspectorTab("table")}
                    >
                      Dettagli tavolo
                    </button>
                  </div>
                  {inspectorTab === "table" && selectedTable ? (
                    <TableInspector
                      table={selectedTable}
                      state={layoutState}
                      bookingState={state}
                      date={date}
                      time={time}
                      onEditBooking={setForm}
                      onStatus={changeStatus}
                      onRotate={() =>
                        move(
                          selectedTable.id,
                          selectedTable.x,
                          selectedTable.y,
                          true,
                        )
                      }
                      onLock={() =>
                        attempt(() => {
                          if (!selected) return;
                          const locked =
                            positionLocked(state, selected, date, time) ||
                            !state.tables.find((t) => t.id === selected)
                              ?.manualMoveAllowed;
                          update(setPositionLock(state, selected, !locked));
                          notify(
                            locked
                              ? "Posizione sbloccata · spostamento manuale consentito"
                              : "Posizione bloccata",
                          );
                        })
                      }
                      onSplit={() =>
                        attempt(() => {
                          const group = state.assemblies.find((g) =>
                            g.tableIds.includes(selectedTable.id),
                          );
                          if (!group) return;
                          const bookings = state.bookings.filter(
                            (b) =>
                              b.status !== "completed" &&
                              b.status !== "cancelled" &&
                              interval(b)[1] > stamp(date, time) &&
                              b.tables.some((id) =>
                                group.tableIds.includes(id),
                              ),
                          );
                          if (bookings.length)
                            throw Error(
                              "Riassegna o elimina le prenotazioni della composizione prima di separarla.",
                            );
                          update(
                            separateRoomAssembly(state, group.id, date, time),
                          );
                          notify("Composizione separata nella sala attuale");
                        })
                      }
                    />
                  ) : inspectorTab === "table" ? (
                    <div className="empty-state">
                      <Table2 size={35} />
                      <h3>Ogni tavolo ha una storia.</h3>
                      <p>
                        Seleziona un tavolo sulla piantina per vedere dettagli e
                        prenotazioni.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="reservation-tools">
                        <div className="search-box">
                          <Search size={16} />
                          <input
                            placeholder="Cerca un ospite…"
                            aria-label="Cerca prenotazioni"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                          />
                        </div>
                        <select
                          aria-label="Filtra stato prenotazioni"
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value)}
                        >
                          <option value="all">Tutti gli stati</option>
                          {Object.entries(STATUS).map(([key, label]) => (
                            <option key={key} value={key}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="reservation-list">
                        {filtered.length ? (
                          filtered.map((b, i) => (
                            <BookingCard
                              key={b.id}
                              booking={b}
                              delay={bookingDelay(state, b)}
                              index={i}
                              onEdit={() => setForm(b)}
                              onSelectTable={() => {
                                if (b.tables[0]) setSelected(b.tables[0]);
                              }}
                              onStatus={(s) => changeStatus(b, s)}
                            />
                          ))
                        ) : (
                          <div className="empty-state">
                            <CalendarDays size={32} />
                            <h3>Spazio per nuovi ospiti.</h3>
                            <p>Nessuna prenotazione per questa ricerca.</p>
                            <button
                              className="button secondary"
                              onClick={openNew}
                            >
                              <Plus size={15} /> Aggiungi prenotazione
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="reservation-footer">
                        <span>{filtered.length} prenotazioni</span>
                        <button
                          className="text-button"
                          onClick={() => navigate("bookings")}
                        >
                          Vedi elenco completo <ArrowUpRight size={14} />
                        </button>
                      </div>
                    </>
                  )}
                </aside>
              </div>
              <p className="sr-only" role="status">{searchStatus}</p>
              {comparison || approved ? (
                <ProposalPanel
                  proposal={preview ?? (comparison?.search.proposals.length ? null : comparison?.search.fallback) ?? null}
                  approved={!!approved}
                  canConfirm={!!preview?.assigned.length}
                  headingRef={comparison?.search.proposals.length ? undefined : comparisonHeading}
                  searchMessage={comparison ? partialProposalMessage(comparison.search) : undefined}
                  onClose={closeComparison}
                  onApprove={() => {
                    if (!proposal || proposal.revision !== state.revision) {
                      notify("La sala è cambiata: ricalcola la proposta.");
                      openOptimize();
                      return;
                    }
                    if (proposal.moved.length) {
                      setApproved(proposal);
                      notify(
                        "Proposta approvata. Prepara la sala e conferma l’allestimento.",
                      );
                    } else
                      attempt(() => {
                        update(applyProposal(stateRef.current, proposal, date, time));
                        notify("Assegnazioni applicate");
                      });
                  }}
                  onConfirm={confirmProposal}
                />
              ) : (
                <div className="optimization-banner">
                  <div className="spark-icon">
                    <Sparkles size={23} />
                  </div>
                  <div>
                    <strong>
                      {pending.length
                        ? "C’è spazio per una soluzione migliore."
                        : "La tua sala è pronta a cambiare."}
                    </strong>
                    <p>
                      {pending.length
                        ? `${pending.length} ${pending.length === 1 ? "prenotazione in attesa" : "prenotazioni in attesa"}. Troviamo la composizione giusta, rispettando i tavoli già assegnati.`
                        : "Un nuovo gruppo in arrivo? Cerca la disposizione più adatta al tuo servizio."}
                    </p>
                  </div>
                  <button
                    className="button primary"
                    ref={optimizeButton}
                    disabled={planner.busy}
                    onClick={openOptimize}
                  >
                    <Sparkles size={16} />{" "}
                    {planner.busy ? "Calcolo in corso…" : "Ottimizza sala"}{" "}
                    <ArrowRight size={16} />
                  </button>
                </div>
              )}
              {planner.busy && (
                <div className="info-box planner-progress" role="status">
                  Ricerca in corso: puoi continuare a usare la pagina.
                  <button className="text-button" onClick={planner.cancel}>
                    Annulla calcolo
                  </button>
                </div>
              )}
              <div className="bottom-note">
                <LockKeyhole size={12} /> I tuoi dati restano in questo browser.
                <span>Ogni ospite conta. Ogni centimetro, anche.</span>
              </div>
            </>
          )}
          {view === "bookings" && (
            <ReservationCalendar
              state={state}
              date={date}
              onDate={(d) => changeDate(d)}
              onEdit={setForm}
              onNew={(bookingDate, bookingTime, table) =>
                setForm({
                  id: newId(),
                  name: "",
                  guests: 2,
                  date: bookingDate,
                  time: bookingTime,
                  duration: state.settings.duration,
                  reset: state.settings.reset,
                  status: "pending",
                  tables: table
                    ? effectiveTableIds(
                        [table],
                        bookingContext(state, { date: bookingDate, time: bookingTime }).assemblies,
                      )
                    : [],
                  zone: "any",
                  notes: "",
                })
              }
            />
          )}
          {view === "team" && (
            <ServiceTeam
              state={state}
              onSave={(next) => {
                assertPanelSave("organizzazione della sala");
                update(next);
                notify(
                  "Organizzazione salvata · zone e responsabili aggiornati",
                );
              }}
            />
          )}
          {view === "history" && (
            <HistoryPage
              state={state}
              onEdit={setForm}
              onRestore={(b) =>
                attempt(() => {
                  const context = selectServiceDate(
                    state,
                    bookingServiceDate(b),
                    time,
                  );
                  const next = saveBooking(
                    context,
                    {
                      ...b,
                      tables: [],
                      status: "pending",
                      splitSeating: undefined,
                      seatedAt: undefined,
                      endedAt: undefined,
                      assignmentPaused: undefined,
                      issue: undefined,
                      resizeFrom: undefined,
                    },
                    stamp(date, time),
                  );
                  update(selectServiceDate(next, date, time));
                  notify(
                    "Prenotazione ripristinata · verifica l’assegnazione attuale",
                  );
                })
              }
            />
          )}
          {view === "stats" && <StatisticsPage state={state} date={date} />}
          {view === "settings" && <RestaurantProfile />}
          {view === "settings" && (
            <BackupPanel
              repository={repository}
              state={state}
              onRestore={replaceArchive}
            />
          )}
          {view === "settings" && (
            <section className="panel settings-card default-layout-card">
              <div>
                <h2>Disposizione predefinita</h2>
                <p>
                  I nuovi giorni ripartono da queste posizioni. Le composizioni
                  e gli spostamenti restano salvati per data e fascia oraria.
                  Per cambiarla, sistema i tavoli in modalità libera e salva qui
                  la disposizione.
                </p>
              </div>
              <div className="inspector-actions">
                <button
                  className="button secondary small"
                  onClick={() =>
                    attempt(() => {
                      const next = restoreDefaultPositions(state, date, time);
                      const issue = validateOperationalCirculation(next);
                      if (issue) throw Error(issue);
                      update(next);
                      notify(
                        next.layoutNotice ??
                          "Tavoli liberi ripristinati · prenotazioni e blocchi conservati",
                      );
                    })
                  }
                >
                  Ripristina tavoli liberi
                </button>
                <button
                  className="button primary small"
                  onClick={() =>
                    attempt(() => {
                      update(saveDefaultLayout(state));
                      notify(
                        "Disposizione predefinita salvata per i nuovi giorni",
                      );
                    })
                  }
                >
                  Salva disposizione predefinita
                </button>
              </div>
            </section>
          )}
          {view === "settings" && (
            <TableManager
              state={state}
              date={date}
              time={time}
              onSave={(next) => {
                assertPanelSave("inventario tavoli");
                const saved = update(next);
                setSelected(null);
                notify("Inventario tavoli salvato · sala aggiornata");
                return saved;
              }}
            />
          )}
          {view === "settings" && (
            <RoomEditor
              key={state.tables.map((t) => t.id).join("|")}
              state={state}
              date={date}
              time={time}
              onSave={(plan, tables) => {
                assertPanelSave("planimetria");
                update(
                  refreshDefaultLayout(
                    state,
                    saveRoomLayout(state, plan, tables, date, time),
                  ),
                );
                notify("Planimetria salvata · nuovi spazi e vincoli attivi");
              }}
            />
          )}
          {view === "settings" && (
            <Settings
              state={state}
              onSave={(s) => {
                assertPanelSave("impostazioni operative");
                if (
                  Object.values(s.zoneStripes ?? {}).some(
                    (color) => color !== "" && !/^#[0-9a-f]{6}$/i.test(color),
                  )
                ) {
                  throw Error(
                    "Inserisci colori esadecimali validi, ad esempio #2070d0.",
                  );
                }
                const error = validLayout(
                  state.tables,
                  state.assemblies,
                  s.clearance,
                  room,
                );
                if (error) throw Error(error);
                const next = refreshDefaultLayout(state, {
                  ...state,
                  settings: { ...s, name: restaurantConfig.name },
                  revision: state.revision + 1,
                });
                if (
                  s.clearance !== state.settings.clearance ||
                  s.guestPassage !== state.settings.guestPassage ||
                  s.serviceAisle !== state.settings.serviceAisle
                ) {
                  const issue = validateOperationalCirculation(next);
                  if (issue) throw Error(issue);
                }
                const issue = validateSavedLayouts(next);
                if (issue) throw Error(issue);
                update(next);
                notify("Impostazioni salvate");
              }}
              onReset={() => setResetOpen(true)}
            />
          )}
        </div>
      </main>
      {form && (
        <BookingForm
          booking={form}
          isNew={!state.bookings.some((b) => b.id === form.id)}
          state={state}
          viewTime={stamp(date, time)}
          composing={bookingPlanner.busy}
          composeError={bookingSearchError}
          composeTriggerRef={bookingComposeTrigger}
          onCancelCompose={cancelBookingSearch}
          onInputChange={cancelBookingSearch}
          onClose={closeBooking}
          onCompose={composeBooking}
          onSave={(booking, at) => {
            cancelBookingSearch();
            onSave(booking, at);
          }}
          onDelete={() => {
            cancelBookingSearch();
            deleteBooking(form.id);
          }}
        />
      )}
      {assemblyEdit && (
        <AssemblyEditor
          state={assemblyEdit.context}
          date={assemblyEdit.date}
          time={assemblyEdit.time}
          booking={assemblyEdit.booking}
          tableId={assemblyEdit.booking.tables[0]}
          proposals={assemblyEdit.proposals}
          searched={assemblyEdit.searched}
          stale={assemblyEdit.revision !== state.revision}
          message={assemblyEdit.message}
          onLoadMore={assemblyEdit.canLoadMore && assemblyEdit.revision === state.revision
            ? () => searchBookingLayouts(assemblyEdit, true)
            : undefined}
          loadingMore={bookingPlanner.busy}
          loadMoreError={loadMoreError}
          returnFocusRef={bookingComposeTrigger}
          onClose={() => {
            cancelBookingSearch();
            setAssemblyEdit(null);
          }}
          onConfirm={confirmAssembly}
        />
      )}
      {help && (
        <Modal onClose={() => setHelp(false)} label="Guida Sala">
          <section
            className="modal help-modal"
            aria-labelledby="help-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-heading">
              <span className="modal-icon">
                <Table2 size={24} />
              </span>
              <button
                className="icon-button"
                onClick={() => setHelp(false)}
                aria-label="Chiudi guida"
              >
                <X size={20} />
              </button>
            </div>
            <div className="eyebrow">BENVENUTO IN SALA</div>
            <h2 id="help-title">Un posto per ogni ospite.</h2>
            <p>Una demo completa da esplorare, senza registrazione.</p>
            <ol className="help-steps">
              <li>
                <span>01</span>
                <div>
                  <strong>Raccogli le prenotazioni</strong>
                  <p>
                    Aggiungi nome, persone e orario. Se c’è un tavolo adatto,
                    viene assegnato subito.
                  </p>
                </div>
              </li>
              <li>
                <span>02</span>
                <div>
                  <strong>Guarda la sala nel tempo</strong>
                  <p>
                    Scorri l’orario sotto la piantina. I tavoli occupati restano
                    tali finché non concludi il servizio.
                  </p>
                </div>
              </li>
              <li>
                <span>03</span>
                <div>
                  <strong>Trova la composizione giusta</strong>
                  <p>
                    Ottimizza sala propone più disposizioni quando c’è spazio.
                    Confrontale sulla piantina, approva quella che preferisci e
                    conferma dopo aver sistemato i tavoli.
                  </p>
                </div>
              </li>
              <li>
                <span>04</span>
                <div>
                  <strong>Prova una nuova disposizione</strong>
                  <p>
                    Attiva Modalità libera e trascina tavoli singoli o
                    composizioni intere. Le posizioni non valide vengono
                    evidenziate in rosso e rifiutate. L’aggancio alla griglia è
                    facoltativo.
                  </p>
                </div>
              </li>
            </ol>
            <div className="info-box">
              I dati sono salvati solo in questo browser. Il calcolo è
              dimostrativo e considera un insieme limitato di composizioni.
            </div>
            <button
              className="button primary wide"
              onClick={() => setHelp(false)}
            >
              Entra in sala <ArrowRight size={16} />
            </button>
          </section>
        </Modal>
      )}
      {resetOpen && (
        <Modal onClose={() => setResetOpen(false)} label="Ripristino dati demo">
          <section
            className="modal compact-modal"
            aria-labelledby="reset-title"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="modal-icon">
              <RotateCcw size={22} />
            </span>
            <h2 id="reset-title">Ripartiamo da una sala nuova?</h2>
            <p>
              Prenotazioni, storico, zone, camerieri e planimetria di questo
              browser verranno sostituiti con i dati demo iniziali, aggiornati a
              oggi.
            </p>
            <div className="modal-footer">
              <button
                className="button secondary"
                onClick={() => setResetOpen(false)}
              >
                Mantieni i dati
              </button>
              <button
                className="button primary"
                onClick={() =>
                  attempt(() => {
                    const reset = repository.reset();
                    repository.saveView(localDate(), restaurantConfig.service.defaultView);
                    replaceArchive(reset);
                  })
                }
              >
                Ripristina demo
              </button>
            </div>
          </section>
        </Modal>
      )}
      {serviceAction && (
        <ServiceMoment
          booking={serviceAction.booking}
          status={serviceAction.status}
          viewDate={date}
          viewTime={time}
          onClose={() => setServiceAction(null)}
          onApply={(at) => {
            applyStatusChange(serviceAction.booking, serviceAction.status, at);
            setServiceAction(null);
          }}
        />
      )}
      {toast && (
        <div
          className={`toast ${toast.kind}`}
          role={toast.kind === "error" ? "alert" : "status"}
        >
          {toast.kind === "error" ? (
            <X size={18} />
          ) : toast.kind === "warning" ? (
            <CircleHelp size={18} />
          ) : (
            <CheckCircle2 size={18} />
          )}
          <span>{toast.message}</span>
          {toast.undo && (
            <button onClick={toast.undo}>Annulla eliminazione</button>
          )}
          <button
            className="toast-close"
            onClick={() => setToast(null)}
            aria-label="Chiudi notifica"
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

function Metric({
  icon,
  label,
  value,
  extra,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  extra: string;
  tone: string;
}) {
  return (
    <div className={`metric ${tone}`}>
      <div className="metric-top">
        <span>{label}</span>
        <span className="metric-icon">{icon}</span>
      </div>
      <div className="metric-value">{value}</div>
      <div className="metric-extra">
        <span className="metric-dot" />
        {extra}
      </div>
    </div>
  );
}

function BookingCard({
  booking: b,
  delay,
  index,
  onEdit,
  onSelectTable,
  onStatus,
}: {
  booking: Booking;
  delay?: ReturnType<typeof bookingDelay>;
  index: number;
  onEdit: () => void;
  onSelectTable: () => void;
  onStatus: (s: Status) => void;
}) {
  return (
    <article
      className={`booking-card ${b.status === "pending" ? "needs-attention" : ""}`}
    >
      <div className="booking-time">
        <strong>{b.time}</strong>
        <span>{b.duration} min</span>
      </div>
      <div className="booking-main">
        <div className="booking-name-row">
          <button onClick={onEdit} className="booking-name">
            {b.name}
          </button>
          <button
            className="icon-button mini"
            aria-label={`Modifica ${b.name}`}
            onClick={onEdit}
          >
            <MoreHorizontal size={17} />
          </button>
        </div>
        <div className="booking-meta">
          <span>
            <Users size={12} />
            {b.guests} persone
          </span>
          <button onClick={onSelectTable} disabled={!b.tables.length}>
            <Table2 size={12} />
            {b.tables.length ? b.tables.join(" + ") : "Da assegnare"}
          </button>
        </div>
        <div className="booking-status-row">
          <Badge status={b.status} />
          {b.status === "arrived" && (
            <button className="card-link" onClick={() => onStatus("seated")}>
              Accomoda <ArrowRight size={12} />
            </button>
          )}
          {b.status === "seated" && (
            <button className="card-link" onClick={() => onStatus("completed")}>
              Concludi <Check size={12} />
            </button>
          )}
          <select
            className="card-status-select"
            aria-label={`Stato di ${b.name}`}
            value={b.status}
            onChange={(e) => onStatus(e.target.value as Status)}
          >
            {Object.entries(STATUS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {b.status === "pending" && (
          <p className="pending-note">
            Salvata · cerca una composizione adatta.
          </p>
        )}
        {delay && (
          <p className="pending-note">
            {Number.isFinite(delay.availableAt)
              ? `Il servizio di ${delay.booking.name} è proseguito oltre il previsto. Tavolo disponibile dalle ${formatInstant(delay.availableAt)}, incluso il riassetto.`
              : `Il servizio di ${delay.booking.name} è ancora aperto. Il tavolo sarà disponibile dopo la conclusione e il riassetto.`}
          </p>
        )}
      </div>
    </article>
  );
}

function FloorPlan({
  state,
  displayTables,
  displayGroups,
  date,
  time,
  selected,
  onSelect,
  editable,
  snapToGrid,
  showGrid,
  showEnvelope,
  onMove,
  moved,
  circulation,
  usableZone,
  availableIds,
  notify,
}: {
  state: AppState;
  displayTables: Table[];
  displayGroups: AppState["assemblies"];
  date: string;
  time: number;
  selected: string | null;
  onSelect: (id: string) => void;
  editable: boolean;
  snapToGrid: boolean;
  showGrid: boolean;
  showEnvelope: boolean;
  onMove: (id: string, x: number, y: number) => void;
  moved: string[];
  circulation?: CirculationAssessment;
  usableZone?: Rect;
  availableIds?: string[];
  notify: (m: string) => void;
}) {
  type DragPreview = {
    id: string;
    x: number;
    y: number;
    tables: Table[];
    members: string[];
    error: string | null;
  };
  const [zoom, setZoom] = useState(1),
    [pan, setPan] = useState({ x: 0, y: 0 }),
    [drag, setDrag] = useState<DragPreview | null>(null);
  const svgRef = useRef<SVGSVGElement>(null),
    dragRef = useRef<DragPreview | null>(null);
  const gesture = useRef<{
    id?: string;
    pointerId: number;
    matrix: DOMMatrix;
    startX: number;
    startY: number;
    x: number;
    y: number;
    panX: number;
    panY: number;
    didMove: boolean;
  } | null>(null);
  const room = roomOf(state),
    baseW = room.w + 200,
    baseH = room.h + 160;
  const vw = baseW / zoom,
    vh = baseH / zoom,
    vx = -100 + (baseW - vw) / 2 + pan.x,
    vy = -75 + (baseH - vh) / 2 + pan.y;
  const point = (e: React.PointerEvent, matrix: DOMMatrix) => {
    const p = svgRef.current!.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    return p.matrixTransform(matrix);
  };
  const movementState = {
    ...state,
    tables: displayTables,
    assemblies: displayGroups,
  };
  const begin = (e: React.PointerEvent, id?: string) => {
    if (e.button !== 0 || gesture.current) return;
    const screenMatrix = svgRef.current?.getScreenCTM();
    if (!screenMatrix) return;
    const matrix = screenMatrix.inverse(),
      p = point(e, matrix);
    if (id) {
      e.stopPropagation();
      onSelect(id);
      if (!editable) return;
      try {
        movableTableIds(movementState, id, date, time);
      } catch (error) {
        notify((error as Error).message);
        return;
      }
      const t = displayTables.find((t) => t.id === id)!;
      e.preventDefault();
      gesture.current = {
        id,
        pointerId: e.pointerId,
        matrix,
        startX: p.x,
        startY: p.y,
        x: t.x,
        y: t.y,
        panX: pan.x,
        panY: pan.y,
        didMove: false,
      };
    } else
      gesture.current = {
        pointerId: e.pointerId,
        matrix,
        startX: e.clientX,
        startY: e.clientY,
        x: 0,
        y: 0,
        panX: pan.x,
        panY: pan.y,
        didMove: false,
      };
    svgRef.current?.setPointerCapture(e.pointerId);
  };
  const finish = (e: React.PointerEvent) => {
    const g = gesture.current,
      preview = dragRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (g?.id && preview && g.didMove) {
      if (preview.error) notify(`Posizione non consentita. ${preview.error}`);
      else onMove(g.id, preview.x, preview.y);
    }
    setDrag(null);
    dragRef.current = null;
    gesture.current = null;
    if (svgRef.current?.hasPointerCapture(e.pointerId))
      svgRef.current.releasePointerCapture(e.pointerId);
  };
  const ts = drag?.tables ?? displayTables;
  const chairs = useMemo(
    () => configureSeating(ts, displayGroups, room, state.settings.clearance),
    [ts, displayGroups, room, state.settings.clearance],
  );
  const selectedGroup = displayGroups.find((g) =>
    g.tableIds.includes(selected ?? ""),
  );
  const nudge = (e: React.KeyboardEvent, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(id);
      return;
    }
    if (
      !editable ||
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
    )
      return;
    e.preventDefault();
    const t = displayTables.find((t) => t.id === id)!,
      step = snapToGrid ? 25 : e.shiftKey ? 10 : 1;
    onMove(
      id,
      t.x + (e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0),
      t.y + (e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0),
    );
  };
  return (
    <div
      className={`floor-wrapper ${editable ? "editable" : ""} ${drag?.error ? "invalid-drag" : ""}`}
      style={{ aspectRatio: `${baseW}/${baseH}` }}
    >
      <svg
        ref={svgRef}
        viewBox={`${vx} ${vy} ${vw} ${vh}`}
        className="floor-svg"
        aria-label={`Planimetria interattiva sala di ${metres(room.w)} per ${metres(room.h)} metri`}
        onPointerDown={(e) => begin(e)}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (!g || g.pointerId !== e.pointerId) return;
          if (g.id) {
            const p = point(e, g.matrix),
              dx = p.x - g.startX,
              dy = p.y - g.startY;
            if (Math.abs(dx) + Math.abs(dy) > 3) g.didMove = true;
            const step = snapToGrid ? 25 : 1,
              x = Math.round((g.x + dx) / step) * step,
              y = Math.round((g.y + dy) / step) * step;
            const tables = transformTableUnit(
                movementState,
                g.id,
                x,
                y,
                false,
                step,
              ),
              members = displayGroups.find((group) =>
                group.tableIds.includes(g.id!),
              )?.tableIds ?? [g.id];
            const preview = {
              id: g.id,
              x,
              y,
              tables,
              members,
              error: validLayout(
                tables,
                displayGroups,
                state.settings.clearance,
                room,
              ),
            };
            dragRef.current = preview;
            setDrag(preview);
          } else {
            const r = svgRef.current!.getBoundingClientRect(),
              scale = vw / r.width;
            setPan({
              x: g.panX - (e.clientX - g.startX) * scale,
              y: g.panY - (e.clientY - g.startY) * scale,
            });
          }
        }}
        onPointerUp={finish}
        onPointerCancel={() => {
          setDrag(null);
          dragRef.current = null;
          gesture.current = null;
        }}
        onLostPointerCapture={() => {
          setDrag(null);
          dragRef.current = null;
          gesture.current = null;
        }}
      >
        <defs>
          {Object.entries(stripeColors(state))
            .filter(([, color]) => color)
            .map(([zone, color]) => (
              <pattern
                key={zone}
                id={`table-stripe-${zone}`}
                width="17"
                height="17"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(35)"
              >
                <line
                  x1="0"
                  x2="0"
                  y1="0"
                  y2="17"
                  stroke={color}
                  strokeWidth="4"
                  opacity=".65"
                />
              </pattern>
            ))}
          <filter
            id="table-shadow"
            x="-50%"
            y="-50%"
            width="200%"
            height="200%"
          >
            <feDropShadow
              dx="0"
              dy="4"
              stdDeviation="5"
              floodColor="#26372d"
              floodOpacity=".07"
            />
          </filter>
        </defs>
        <RoomSurface
          room={room}
          gridId="service-room-grid"
          showGrid={showGrid}
        />
        <g pointerEvents="none">
          {room.elements.map((element) => (
            <RoomFeature
              key={element.id}
              element={element}
              room={room}
              gridId="service-room-grid"
            />
          ))}
        </g>{" "}
        {!drag && usableZone && <LayoutSpace zone={usableZone} />}
        {!drag && circulation && (
          <g className="proposal-map-routes" aria-hidden="true" pointerEvents="none">
            {circulation.guestRoutes.map((route, index) => (
              <polyline key={index} points={route.points.map(({ x, y }) => `${x},${y}`).join(" ")} />
            ))}
            {circulation.serviceRoutes.map((route) => (
              <polyline key={route.tableId} className="service" points={route.points.map(({ x, y }) => `${x},${y}`).join(" ")} />
            ))}
          </g>
        )}
        {displayGroups.map((g) => {
          const members = ts.filter((t) => g.tableIds.includes(t.id));
          const b = bounds(members);
          const currentBookings = state.bookings.filter((booking) =>
            booking.status !== "completed" && activeAt(booking, date, time) &&
            bookingTableIds(state, booking).some((id) => g.tableIds.includes(id)),
          );
          const currentBooking = currentBookings.find((booking) => booking.status === "seated") ??
            currentBookings[0];
          const sharedBooking = currentBooking?.splitSeating;
          const labelX = b.x + b.w / 2;
          const aboveSeats = Math.min(
            b.y - 44,
            ...members.flatMap((t) => (chairs[t.id] ?? []).map((seat) => seat.y - 10)),
          );
          const labelBox = { x: labelX - 40, y: aboveSeats - 10, w: 80, h: 12 };
          const labelY = Math.min(aboveSeats, ...room.elements
            .filter((element) => ["column", "wall", "fixed"].includes(element.kind) && intersects(labelBox, element))
            .map((element) => element.y - 8));
          return (
            <g
              key={g.id}
              className={`assembly-unit ${g === selectedGroup ? "selected-unit" : ""} ${drag?.members.some((id) => g.tableIds.includes(id)) ? "dragging-unit" : ""}`}
              onPointerDown={(e) => begin(e, g.tableIds[0])}
              role="button"
              tabIndex={0}
              aria-label={`Composizione ${g.label}, ${g.capacity} posti${currentBooking ? `, ${currentBooking.guests} prenotati${sharedBooking ? " sulle due tavolate" : ""}` : ""}`}
              onKeyDown={(e) => nudge(e, g.tableIds[0])}
            >
              {members.map((t) => (
                <rect
                  key={t.id}
                  x={t.x - 12}
                  y={t.y - 12}
                  width={t.w + 24}
                  height={t.h + 24}
                  rx="12"
                  fill="#e6efbf"
                  fillOpacity=".35"
                  stroke="#a5b77c"
                  strokeWidth="2"
                  strokeDasharray="6 4"
                />
              ))}
              <text
                x={labelX}
                y={labelY}
                textAnchor="middle"
                className="group-label"
              >
                {currentBooking && !sharedBooking ? `${currentBooking.guests}/${g.capacity} COPERTI` : `${g.capacity} POSTI`}
              </text>
            </g>
          );
        })}
        {ts.map((t) => {
          const notes = notesForTable(state, t.id, date, time),
            stripes = stripeColors(state);
          const status = tableState(t.id, state, date, time),
            sel = selected === t.id || !!selectedGroup?.tableIds.includes(t.id),
            isMoved = moved.includes(t.id);
          const chairColor =
            status === "occupied"
              ? "#acc7b7"
              : status === "reserved"
                ? "#d3dfc2"
                : status === "cleaning"
                  ? "#e0d7bd"
                  : "#e8ebe4";
          const chairStroke = status === "occupied" ? "#87ac98" : "#c5cfbf";
          const same = displayGroups.find((g) => g.tableIds.includes(t.id));
          const tableChairs = chairs[t.id] ?? [];
          const usableSeats = t.seatProfile ? tableChairs.length : t.seats;
          const seatEnvelope = t.seatProfile
            ? bounds([t, ...tableChairs])
            : envelope(t, state.settings.clearance);
          return (
            <g
              key={t.id}
              transform={`translate(${t.x},${t.y})`}
              className={`floor-table ${status} ${sel ? "is-selected" : ""} ${isMoved ? "proposed" : ""} ${drag?.members.includes(t.id) ? "dragging-table" : ""}`}
              onPointerDown={(e) => begin(e, t.id)}
              onKeyDown={(e) => nudge(e, t.id)}
              tabIndex={0}
              role="button"
              aria-pressed={sel}
              aria-label={`${t.id}, ${usableSeats} posti, ${STATE_LABEL[status]}${t.locked ? ", bloccato" : ""}${notes.length ? ", note presenti" : ""}`}
            >
              {showEnvelope && (
                <rect
                  x={seatEnvelope.x - t.x}
                  y={seatEnvelope.y - t.y}
                  width={seatEnvelope.w}
                  height={seatEnvelope.h}
                  rx="13"
                  className="seat-envelope"
                />
              )}
              {availableIds?.includes(t.id) && (
                <rect
                  className="proposal-available-table"
                  aria-hidden="true"
                  pointerEvents="none"
                  x={-5}
                  y={-5}
                  width={t.w + 10}
                  height={t.h + 10}
                  rx={12}
                />
              )}
              <g fill={chairColor} stroke={chairStroke} strokeWidth="2">
                {tableChairs.map((seat) => (
                    <rect
                      key={seat.id}
                      x={seat.x - t.x}
                      y={seat.y - t.y}
                      width={seat.w}
                      height={seat.h}
                      rx="5"
                    />
                  ))}
              </g>
              <rect
                width={t.w}
                height={t.h}
                rx="9"
                className="table-surface"
                filter="url(#table-shadow)"
              />
              {stripes[t.zone] && (
                <rect
                  className="table-zone-stripes"
                  width={t.w}
                  height={t.h}
                  rx="9"
                  fill={`url(#table-stripe-${t.zone})`}
                  pointerEvents="none"
                />
              )}
              {notes.length > 0 && (
                <g
                  className="table-note-icon"
                  transform={`translate(-10,-16)`}
                  pointerEvents="none"
                  aria-label={`Note ${t.id}: ${notes.map((b) => `${b.name}: ${b.notes}`).join(" · ")}`}
                  role="img"
                >
                  <title>
                    {notes
                      .map((b) => `${b.time} ${b.name}: ${b.notes}`)
                      .join(" · ")}
                  </title>
                  <rect
                    width="27"
                    height="28"
                    rx="6"
                    fill="#fff9e6"
                    stroke="#b39452"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M8 6h8l4 4v12H8z M16 6v5h4 M11 15h6 M11 18h5"
                    fill="none"
                    stroke="#8b733d"
                    strokeWidth="1.3"
                  />
                </g>
              )}
              <text
                x={t.w / 2}
                y={t.h / 2 - 2}
                textAnchor="middle"
                className="table-number"
              >
                {t.id}
              </text>
              <text
                x={t.w / 2}
                y={t.h / 2 + 18}
                textAnchor="middle"
                className="table-capacity"
              >
                {same ? "unito" : `${usableSeats} posti`}
              </text>
              {t.locked && (
                <g transform={`translate(${t.w - 12},-11)`}>
                  <rect
                    width="21"
                    height="21"
                    rx="10"
                    fill="#fff"
                    stroke="#cbd2c8"
                  />
                  <path
                    d="M7 10V7a3 3 0 016 0v3m-7 0h8v7H6z"
                    fill="none"
                    stroke="#65786a"
                    strokeWidth="1.4"
                  />
                </g>
              )}
              {sel && (
                <rect
                  x="-5"
                  y="-5"
                  width={t.w + 10}
                  height={t.h + 10}
                  rx="13"
                  className="selection-outline"
                />
              )}
              {isMoved && (
                <circle
                  cx={t.w - 2}
                  cy="2"
                  r="8"
                  fill="#9cbb45"
                  stroke="white"
                  strokeWidth="2"
                />
              )}
            </g>
          );
        })}
        {!drag && circulation && <PassageMarkers circulation={circulation} room={room} />}
      </svg>
      <div className="floor-controls">
        <button
          aria-label="Riduci zoom"
          onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))}
        >
          <Minus size={17} />
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button
          aria-label="Aumenta zoom"
          onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))}
        >
          <Plus size={17} />
        </button>
        <i />
        <button
          aria-label="Centra planimetria"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        >
          <Maximize2 size={16} />
        </button>
      </div>
      {editable && (
        <div className="editing-tip">
          <Move size={13} /> Trascina tavoli e composizioni ·{" "}
          {snapToGrid ? "griglia 25 cm" : "posizione libera"}
        </div>
      )}
      {drag && (
        <div
          className={`drag-feedback ${drag.error ? "blocked" : "allowed"}`}
          role="status"
        >
          {drag.error ? <X size={15} /> : <Check size={15} />}
          <span>
            {drag.error
              ? `Posizione non consentita · ${drag.error}`
              : `Posizione libera · ${drag.members.length > 1 ? "composizione intera" : "tavolo"}`}
          </span>
        </div>
      )}
    </div>
  );
}

function TableInspector({
  table: t,
  state,
  bookingState,
  date,
  time,
  onEditBooking,
  onStatus,
  onRotate,
  onLock,
  onSplit,
}: {
  table: Table;
  state: AppState;
  bookingState: AppState;
  date: string;
  time: number;
  onEditBooking: (b: Booking) => void;
  onStatus: (b: Booking, s: Status) => void;
  onRotate: () => void;
  onLock: () => void;
  onSplit: () => void;
}) {
  const status = tableState(t.id, state, date, time),
    g = state.assemblies.find((g) => g.tableIds.includes(t.id)),
    seats = t.seatProfile
      ? configureSeating(state.tables, state.assemblies, roomOf(state), state.settings.clearance)[t.id]?.length ?? 0
      : t.seats;
  return (
    <div className="inspector">
      <div className="inspector-table-icon">
        <Table2 size={42} />
      </div>
      <div className="inspector-title">
        <h2>Tavolo {t.id}</h2>
        <span className={`table-state ${status}`}>
          <i />
          {STATE_LABEL[status]}
        </span>
      </div>
      <div className="inspector-specs">
        <div>
          <span>Capienza</span>
          <strong>
            {g ? g.capacity : seats} posti {g ? "in gruppo" : ""}
          </strong>
        </div>
        <div>
          <span>Dimensioni</span>
          <strong>
            {t.w} × {t.h} cm
          </strong>
        </div>
        <div>
          <span>Posizione</span>
          <strong>
            {(t.x / 100).toFixed(2)} · {(t.y / 100).toFixed(2)} m
          </strong>
        </div>
        <div>
          <span>Zona operativa</span>
          <strong>{resourceSnapshot(state, t.id).zoneName}</strong>
        </div>
        {state.team?.useWaiters && (
          <div>
            <span>Responsabile</span>
            <strong>{resourceSnapshot(state, t.id).waiterName}</strong>
          </div>
        )}
        <div>
          <span>Preferenza posizione</span>
          <strong>{ZONES[t.zone]}</strong>
        </div>
      </div>
      <div className="inspector-actions">
        <button className="button secondary small" onClick={onRotate}>
          <RotateCw size={15} /> Ruota
        </button>
        <button className="button secondary small" onClick={onLock}>
          {positionLocked(state, t.id, date, time) ? (
            <UnlockKeyhole size={15} />
          ) : (
            <LockKeyhole size={15} />
          )}{" "}
          {positionLocked(state, t.id, date, time) || !t.manualMoveAllowed
            ? "Sblocca posizione"
            : "Blocca posizione"}
        </button>
      </div>
      {g && (
        <div className="group-info">
          <strong>{g.label}</strong>
          <p>Composizione da {g.capacity} posti effettivi.</p>
          <button className="text-button" onClick={onSplit}>
            Separa composizione <ArrowRight size={13} />
          </button>
        </div>
      )}
      <TableAgenda
        key={t.id}
        state={bookingState}
        tableId={t.id}
        date={date}
        time={time}
        renderBooking={(b) => (
          <BookingCard
            key={b.id}
            booking={b}
            delay={bookingDelay(bookingState, b)}
            index={0}
            onEdit={() => onEditBooking(b)}
            onSelectTable={() => {}}
            onStatus={(s) => onStatus(b, s)}
          />
        )}
      />
      <div className="info-box">
        Puoi spostare tavoli e composizioni prima della prenotazione: scegli
        l’orario nella barra sotto la piantina. Durante l’occupazione puoi usare
        Sblocca posizione per uno spostamento manuale: restano attivi tutti i
        controlli di collisione. Il calcolo automatico continua a proteggere i
        tavoli occupati.
      </div>
    </div>
  );
}

function ProposalPanel({
  proposal: p,
  approved,
  canConfirm,
  headingRef,
  searchMessage,
  onClose,
  onApprove,
  onConfirm,
}: {
  proposal: Proposal | null;
  approved: boolean;
  canConfirm: boolean;
  headingRef?: React.Ref<HTMLHeadingElement>;
  searchMessage?: string;
  onClose: () => void;
  onApprove: () => void;
  onConfirm: () => void;
}) {
  return (
    <section className="proposal-panel">
      <div className="proposal-header">
        <span className="spark-icon">
          <Sparkles size={22} />
        </span>
        <div>
          <h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
            {approved
              ? "Proposta approvata. Prepariamo la sala."
              : !p
                ? "Disposizione attuale"
                : p.assigned.length
                  ? "Dettagli della proposta"
                  : "Esito della ricerca"}
          </h3>
          <p>
            {approved
              ? "Prepara tavoli e sedute evidenziati, poi conferma l’allestimento."
              : p
                ? `${p.assigned.length} prenotazioni sistemabili · ${p.moved.length} tavoli da preparare · ${p.unresolved.length} ancora in attesa`
                : "Seleziona una proposta per valutarla sulla piantina."}
          </p>
        </div>
        <button
          className="icon-button"
          onClick={onClose}
          aria-label="Scarta proposta"
        >
          <X size={19} />
        </button>
      </div>
      {searchMessage && !approved && (
        <p className="proposal-message">{searchMessage}</p>
      )}
      {!!p?.operations.length && (
        <div className="proposal-operations">
          {p.operations.map((o, i) => (
            <div key={i}>
              <CheckCircle2 size={15} />
              {o}
            </div>
          ))}
        </div>
      )}
      {!!p?.unresolved.length && (
        <div className="proposal-warning">
          {p.unresolved.length === 1
            ? "Una richiesta resta in attesa di assegnazione."
            : `${p.unresolved.length} richieste restano in attesa di assegnazione.`}
          {" "}Controlla i motivi per valutare l’orario e i tavoli disponibili.
          {p.unresolved.map((id) => (
            <p key={id}>
              <strong>{p.bookings.find((b) => b.id === id)?.name}</strong>:{" "}
              {p.diagnostics?.[id] ??
                p.bookings.find((b) => b.id === id)?.issue}
            </p>
          ))}
        </div>
      )}
      {p && !p.operations.length && !p.unresolved.length && (
        <p className="proposal-message">
          Tutte le prenotazioni hanno già un’assegnazione. La disposizione resta
          pronta per il servizio.
        </p>
      )}
      <div className="proposal-footer">
        <span>
          Anteprima · la disposizione operativa resta attuale fino alla
          conferma.
        </span>
        <button className="button secondary small" onClick={onClose}>
          {approved ? "Annulla proposta" : "Chiudi"}
        </button>
        {p && canConfirm && (
          <button
            className="button primary small"
            onClick={approved ? onConfirm : onApprove}
          >
            <Check size={15} />
            {approved
              ? "Conferma allestimento"
              : p.moved.length
                ? "Approva disposizione"
                : "Applica assegnazioni"}
          </button>
        )}
      </div>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <SessionGate>
    {(repository) => (
      <ArchiveBoot repository={repository}>
        {(initial, replaceArchive, archiveEpoch) => (
          <App
            key={archiveEpoch}
            initial={initial}
            repository={repository}
            replaceArchive={replaceArchive}
            archiveEpoch={archiveEpoch}
          />
        )}
      </ArchiveBoot>
    )}
  </SessionGate>,
);
