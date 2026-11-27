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
import type { AppState, Booking, Proposal, Status, Table, Zone } from "./types";
import { STATUS, ZONES } from "./types";
import {
  activeAt,
  applyProposal,
  bookingDelay,
  bookingServiceDate,
  bookingTableIds,
  clock,
  effectiveTableIds,
  findAssignment,
  interval,
  localDate,
  minutes,
  moveTable,
  optimize,
  options,
  resourceFree,
  roomAvailability,
  saveBooking,
  saveRoomLayout,
  separateRoomAssembly,
  serviceDateTime,
  stamp,
  tableState,
  transformTableUnit,
  validateBookings,
  validateSavedLayouts,
} from "./engine";
import { bounds, intersects, seatingSlots, validLayout } from "./geometry";
import { metres, roomArea, roomOf } from "./room";
import { RoomEditor } from "./RoomEditor";
import { RoomFeature, RoomSurface } from "./RoomDrawing";
import { createDemo } from "./data";
import { type ArchiveRepository, backupText, downloadText } from "./storage";
import { SessionGate, ArchiveBoot, BackupPanel } from "./ArchiveUI";
import {
  Modal,
  confirmNavigation,
  confirmDiscard,
  useUnsavedChanges,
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
import { StatisticsPage } from "./Statistics";
import { RestaurantProfile } from "./RestaurantProfile";
import { TableManager } from "./TableManager";
import {
  bookingDetailsLocked,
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
import { changeBookingStatusAndFocus, saveBookingAndFocus } from "./bookingWorkflow";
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
}: {
  initial: AppState;
  repository: ArchiveRepository;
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
    [proposal, setProposal] = useState<Proposal | null>(null),
    [approved, setApproved] = useState<Proposal | null>(null),
    [help, setHelp] = useState(false),
    [toast, setToast] = useState<{
      message: string;
      kind: "success" | "warning" | "error";
      undo?: () => void;
    } | null>(null),
    [saved, setSaved] = useState(false),
    [resetOpen, setResetOpen] = useState(false);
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
    setSaved(repository.save(stateRef.current));
  }, [repository]);
  useEffect(() => {
    repository.saveView(date, time);
  }, [repository, date, time]);
  useEffect(() => {
    if (!toast) return;
    if (toast.kind === "error") return;
    const timer = setTimeout(() => setToast(null), 9000);
    return () => clearTimeout(timer);
  }, [toast]);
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
    { requirePersistence = false } = {},
  ) => {
    const recorded = recordTransition(
      stateRef.current,
      next,
      effectiveAt ?? stamp(next.layoutDate ?? date, next.layoutTime ?? time),
    );
    const persisted = repository.save(recorded);
    if (!persisted && requirePersistence)
      throw Error(`Salvataggio non riuscito. ${repository.error}`);
    setSaved(persisted);
    stateRef.current = recorded;
    lastMutation.current = recorded;
    setState(recorded);
    if (!persisted)
      notify(
        `Modifiche non salvate: ${repository.error}. Esporta subito un backup.`,
        undefined,
        "error",
      );
    setApproved(null);
    setProposal(null);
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
      .then((plan) => {
        if (plan) setProposal(plan);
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
      setProposal(null);
      if (proposal || approved)
        notify(
          "Orario aggiornato · disposizione della fascia caricata. Premi Ottimizza per una nuova proposta.",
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
      setProposal(null);
      setApproved(null);
    });
  const shiftDate = (delta: number) => changeDate(addDays(date, delta));
  const onSave = (b: Booking, eventAt?: number) => {
    assertPanelSave("prenotazione");
    const source = stateRef.current,
      previous = source.bookings.find((x) => x.id === b.id),
      existed = !!previous;
    const focused = saveBookingAndFocus(source, b, date, time, eventAt),
      next = update(focused.state, eventAt, { requirePersistence: true }),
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
        `Prenotazione salvata per ${b.guests} persone · calcolo della proposta in corso.`,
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
    const afterDeletion = update(next, serviceAt, { requirePersistence: true });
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
          { requirePersistence: true },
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
    const next = update(focused.state, eventAt, { requirePersistence: true });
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
        const prefix = `Posizione manuale ${label}:`,
          box = bounds(next.tables.filter((t) => members.includes(t.id)));
        const adjusted = {
          ...draft,
          tables: next.tables,
          manualMoved: [...new Set([...(draft.manualMoved ?? []), ...members])],
          moved: [...new Set([...draft.moved, ...members])],
          operations: [
            ...draft.operations.filter((op) => !op.startsWith(prefix)),
            `${prefix} ${(box.x / 100).toFixed(2)} × ${(box.y / 100).toFixed(2)} m dal bordo della sala.`,
          ],
        };
        if (approved) setApproved(adjusted);
        else setProposal(adjusted);
      } else update(next);
      notify(
        `${rotate ? "Rotazione aggiornata" : group ? "Composizione spostata" : "Tavolo spostato"}${draft ? " nell’anteprima" : " · posizione salvata"}`,
      );
    });
  const openOptimize = () => {
    setApproved(null);
    calculate();
  };
  const confirmProposal = () =>
    attempt(() => {
      if (!approved) return;
      update(applyProposal(state, approved, date, time));
      setApproved(null);
      setProposal(null);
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
            <span className={`save-indicator ${saved ? "" : "error"}`}>
              <i />
              {saved ? "Salvato nel browser" : "Salvataggio non disponibile"}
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
          {!saved && (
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
                onClick={() => setSaved(repository.save(stateRef.current))}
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
                  <FloorPlan
                    state={layoutState}
                    displayTables={
                      (approved ?? proposal)?.tables ?? state.tables
                    }
                    displayGroups={
                      (approved ?? proposal)?.assemblies ?? state.assemblies
                    }
                    date={date}
                    time={time}
                    selected={selected}
                    onSelect={selectTable}
                    editable={editLayout}
                    snapToGrid={snapToGrid}
                    showGrid={showGrid}
                    showEnvelope={showEnvelope}
                    onMove={move}
                    moved={(approved ?? proposal)?.moved ?? []}
                    notify={notify}
                  />
                  <div className="plan-legend">
                    {["free", "reserved", "occupied", "cleaning"].map((s) => (
                      <span key={s}>
                        <i className={s} />
                        {STATE_LABEL[s]}
                      </span>
                    ))}
                    <span className="scale-label">1 casella = 25 cm</span>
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
                <aside className="reservation-panel">
                  <div className="panel-tabs">
                    <button
                      className={inspectorTab === "bookings" ? "active" : ""}
                      onClick={() => setInspectorTab("bookings")}
                    >
                      Prenotazioni <span>{dayBookings.length}</span>
                    </button>
                    <button
                      className={inspectorTab === "table" ? "active" : ""}
                      onClick={() => setInspectorTab("table")}
                    >
                      Dettagli tavolo
                    </button>
                  </div>
                  {inspectorTab === "table" && selectedTable ? (
                    <TableInspector
                      table={selectedTable}
                      state={layoutState}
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
              {proposal || approved ? (
                <ProposalPanel
                  proposal={(approved ?? proposal)!}
                  approved={!!approved}
                  pending={pending.length}
                  onClose={() => {
                    setProposal(null);
                    setApproved(null);
                  }}
                  onApprove={() => {
                    if (proposal?.revision !== state.revision) {
                      notify("La sala è cambiata: ricalcola la proposta.");
                      calculate();
                      return;
                    }
                    if (proposal?.moved.length) {
                      setApproved(proposal);
                      setProposal(null);
                      notify(
                        "Proposta approvata. Sistema i tavoli e conferma l’allestimento.",
                      );
                    } else
                      attempt(() => {
                        update(applyProposal(state, proposal!, date, time));
                        setProposal(null);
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
                    ? effectiveTableIds([table], state.assemblies)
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
                    { ...structuredClone(b), tables: [], status: "pending" },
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
              onRestore={() => window.location.reload()}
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
                const saved = update(next, undefined, { requirePersistence: true });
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
          onClose={() => setForm(null)}
          onSave={onSave}
          onDelete={() => deleteBooking(form.id)}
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
                    Ottimizza sala combina e riposiziona i tavoli disponibili in
                    base al numero di persone. Approva la proposta e conferma
                    dopo aver sistemato i tavoli.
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
                    const reset = selectServiceDate(
                      initializeLayouts(repository.reset()),
                      localDate(),
                      restaurantConfig.service.defaultView,
                    );
                    stateRef.current = reset;
                    lastMutation.current = reset;
                    setState(reset);
                    setDate(localDate());
                    setTime(1170);
                    setSelected(null);
                    setProposal(null);
                    setApproved(null);
                    setResetOpen(false);
                    setSearch("");
                    setStatusFilter("all");
                    notify("Dati demo ripristinati");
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
      const t = displayTables.find((t) => t.id === id)!;
      try {
        moveTable(movementState, id, t.x, t.y, false, date, time, 1);
      } catch (error) {
        notify((error as Error).message);
        return;
      }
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
        {displayGroups.map((g) => {
          const b = bounds(ts.filter((t) => g.tableIds.includes(t.id)));
          return (
            <g
              key={g.id}
              className={`assembly-unit ${g === selectedGroup ? "selected-unit" : ""} ${drag?.members.some((id) => g.tableIds.includes(id)) ? "dragging-unit" : ""}`}
              onPointerDown={(e) => begin(e, g.tableIds[0])}
              role="button"
              tabIndex={0}
              aria-label={`Composizione ${g.label}, ${g.capacity} posti`}
              onKeyDown={(e) => nudge(e, g.tableIds[0])}
            >
              <rect
                x={b.x - 35}
                y={b.y - 35}
                width={b.w + 70}
                height={b.h + 70}
                rx="12"
                fill="#e6efbf"
                fillOpacity=".35"
                stroke="#a5b77c"
                strokeWidth="2"
                strokeDasharray="6 4"
              />
              <text
                x={b.x + b.w / 2}
                y={b.y - 44}
                textAnchor="middle"
                className="group-label"
              >
                {g.capacity} POSTI · COMPOSIZIONE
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
          const horizontal = t.w >= t.h;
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
          const adjacent = (side: string) =>
            same &&
            ts.some(
              (o) =>
                o.id !== t.id &&
                same.tableIds.includes(o.id) &&
                ((side === "left" &&
                  Math.abs(o.x + o.w - t.x) < 1 &&
                  o.y === t.y) ||
                  (side === "right" &&
                    Math.abs(t.x + t.w - o.x) < 1 &&
                    o.y === t.y) ||
                  (side === "top" &&
                    Math.abs(o.y + o.h - t.y) < 1 &&
                    o.x === t.x) ||
                  (side === "bottom" &&
                    Math.abs(t.y + t.h - o.y) < 1 &&
                    o.x === t.x)),
            );
          return (
            <g
              key={t.id}
              transform={`translate(${t.x},${t.y})`}
              className={`floor-table ${status} ${sel ? "is-selected" : ""} ${isMoved ? "proposed" : ""} ${drag?.members.includes(t.id) ? "dragging-table" : ""}`}
              onPointerDown={(e) => begin(e, t.id)}
              onKeyDown={(e) => nudge(e, t.id)}
              tabIndex={0}
              role="button"
              aria-label={`${t.id}, ${t.seats} posti, ${STATE_LABEL[status]}${t.locked ? ", bloccato" : ""}${notes.length ? ", note presenti" : ""}`}
            >
              {showEnvelope && (
                <rect
                  x={-state.settings.clearance}
                  y={-state.settings.clearance}
                  width={t.w + state.settings.clearance * 2}
                  height={t.h + state.settings.clearance * 2}
                  rx="13"
                  className="seat-envelope"
                />
              )}
              <g fill={chairColor} stroke={chairStroke} strokeWidth="2">
                {seatingSlots(t)
                  .filter(
                    (seat) =>
                      !same ||
                      !ts.some(
                        (other) =>
                          other.id !== t.id &&
                          same.tableIds.includes(other.id) &&
                          intersects(seat, other),
                      ),
                  )
                  .map((seat, index) => (
                    <rect
                      key={index}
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
                {same ? "unito" : `${t.seats} posti`}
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
  date: string;
  time: number;
  onEditBooking: (b: Booking) => void;
  onStatus: (b: Booking, s: Status) => void;
  onRotate: () => void;
  onLock: () => void;
  onSplit: () => void;
}) {
  const bs = state.bookings
    .filter(
      (b) =>
        bookingTableIds(state, b).includes(t.id) &&
        (bookingServiceDate(b) === date || activeAt(b, date, time)),
    )
    .sort((a, b) => stamp(a.date, a.time) - stamp(b.date, b.time));
  const status = tableState(t.id, state, date, time),
    g = state.assemblies.find((g) => g.tableIds.includes(t.id));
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
            {g ? g.capacity : t.seats} posti {g ? "in gruppo" : ""}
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
      <h3 className="inspector-subtitle">
        Prenotazioni e servizi attivi <span>{bs.length}</span>
      </h3>
      {bs.some(
        (b) =>
          b.status === "seated" &&
          bookingServiceDate(b) !== date &&
          activeAt(b, date, time),
      ) && (
        <div className="info-box">
          È ancora aperto un servizio del giorno precedente. Concludilo quando
          gli ospiti lasciano il tavolo.
        </div>
      )}
      {bs.length ? (
        bs.map((b) => (
          <BookingCard
            key={b.id}
            booking={b}
            delay={bookingDelay(state, b)}
            index={0}
            onEdit={() => onEditBooking(b)}
            onSelectTable={() => {}}
            onStatus={(s) => onStatus(b, s)}
          />
        ))
      ) : (
        <p className="muted">Nessuna prenotazione su questo tavolo.</p>
      )}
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
  pending,
  onClose,
  onApprove,
  onConfirm,
}: {
  proposal: Proposal;
  approved: boolean;
  pending: number;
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
          <h3>
            {approved
              ? "Proposta approvata. Prepariamo la sala."
              : p.assigned.length
                ? "Una nuova disposizione, pronta da valutare."
                : "La sala è stata verificata."}
          </h3>
          <p>
            {approved
              ? "Sistema fisicamente i tavoli evidenziati, poi conferma l’allestimento."
              : `${p.assigned.length} prenotazioni sistemabili · ${p.moved.length} tavoli da unire o spostare · ${p.unresolved.length} ancora in attesa`}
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
      {p.operations.length > 0 && (
        <div className="proposal-operations">
          {p.operations.map((o, i) => (
            <div key={i}>
              <CheckCircle2 size={15} />
              {o}
            </div>
          ))}
        </div>
      )}
      {p.unresolved.length > 0 && (
        <div className="proposal-warning">
          Per {p.unresolved.length} richieste non è stata trovata una
          combinazione disponibile. Modifica l’orario o verifica le risorse; la
          ricerca verifica ingombri, passaggi, sedute e tavoli occupati o
          bloccati. La prenotazione resta salvata.
          {p.unresolved.map((id) => (
            <p key={id}>
              <strong>{p.bookings.find((b) => b.id === id)?.name}</strong>:{" "}
              {p.diagnostics?.[id] ??
                p.bookings.find((b) => b.id === id)?.issue}
            </p>
          ))}
        </div>
      )}
      {!p.operations.length && !p.unresolved.length && (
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
        {p.assigned.length > 0 && (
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
        {(initial) => <App initial={initial} repository={repository} />}
      </ArchiveBoot>
    )}
  </SessionGate>,
);
