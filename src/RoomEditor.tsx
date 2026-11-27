import { useUnsavedChanges, confirmDiscard } from "./Modal";
import { createId } from "./id";
import { useEffect, useRef, useState } from "react";
import type {
  PointerEvent as ReactPointerEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  AppWindow,
  BrickWall,
  Check,
  Columns3,
  Copy,
  DoorOpen,
  Grid2X2,
  Maximize2,
  Minus,
  Move,
  Package,
  Plus,
  Redo2,
  RotateCw,
  Route,
  Save,
  Scan,
  Trash2,
  Undo2,
} from "lucide-react";
import type {
  AppState,
  RoomElement,
  RoomElementKind,
  RoomPlan,
  Table,
  WallSide,
} from "./types";
import { bounds, validLayout } from "./geometry";
import { protectedRoomTables, repositionRoomTables } from "./engine";
import {
  clamp,
  ELEMENT_NAMES,
  fitOpening,
  isOpening,
  metres,
  newRoomElement,
  resizeRoom,
  roomArea,
  roomOf,
  SIDE_NAMES,
  validateRoom,
} from "./room";
import { featureSelectionBox, RoomFeature, RoomSurface } from "./RoomDrawing";
import "./room-editor.css";

type Tool = RoomElementKind | "select";
type Draft = { room: RoomPlan; tables: Table[] };
const TOOLS = [
  { id: "select", name: "Seleziona", icon: Move },
  { id: "door", name: "Porta", icon: DoorOpen },
  { id: "window", name: "Finestra", icon: AppWindow },
  { id: "column", name: "Colonna", icon: Columns3 },
  { id: "wall", name: "Muretto", icon: BrickWall },
  { id: "fixed", name: "Oggetto fisso", icon: Package },
  { id: "passage", name: "Corridoio", icon: Route },
  { id: "freezone", name: "Zona libera", icon: Scan },
] as const;

function MeasureInput({
  label,
  value,
  min = 0,
  max = 50,
  onCommit,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onCommit: (v: number) => void;
}) {
  const [text, setText] = useState(String(value / 100));
  useEffect(() => setText(String(Number((value / 100).toFixed(2)))), [value]);
  const finish = () => {
    const n = Number(text.replace(",", "."));
    if (text.trim() && Number.isFinite(n) && n >= min && n <= max)
      onCommit(Math.round(n * 100));
    else setText(String(value / 100));
  };
  return (
    <label className="room-measure">
      <span>{label}</span>
      <div>
        <input
          type="number"
          step="0.05"
          min={min}
          max={max}
          aria-label={label}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        />
        <span>m</span>
      </div>
    </label>
  );
}

export function RoomEditor({
  state,
  date,
  time,
  onSave,
}: {
  state: AppState;
  date: string;
  time: number;
  onSave: (room: RoomPlan, tables: Table[]) => void;
}) {
  const base = JSON.stringify({ room: roomOf(state), tables: state.tables }),
    baseRef = useRef(base);
  const [draft, setDraft] = useState<Draft>(() => ({
    room: structuredClone(roomOf(state)),
    tables: structuredClone(state.tables),
  }));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [past, setPast] = useState<Draft[]>([]),
    [future, setFuture] = useState<Draft[]>([]),
    [tool, setTool] = useState<Tool>("select"),
    [selected, setSelected] = useState<string | null>(null);
  const [snap, setSnap] = useState(true),
    [showTables, setShowTables] = useState(true),
    [zoom, setZoom] = useState(1),
    [pan, setPan] = useState({ x: 0, y: 0 }),
    [preview, setPreview] = useState<RoomElement | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const previewRef = useRef<RoomElement | null>(null),
    svgRef = useRef<SVGSVGElement>(null);
  type Gesture = {
    pointerId: number;
    matrix: DOMMatrix;
    start: { x: number; y: number };
    original?: RoomElement;
    mode: "draw" | "move" | "resize" | "pan";
    room: RoomPlan;
    pan: { x: number; y: number };
    side?: WallSide;
  };
  const gesture = useRef<Gesture | null>(null);
  useEffect(() => {
    if (baseRef.current === base) return;
    if (JSON.stringify(draftRef.current) !== baseRef.current) {
      setMessage(
        "La sala è cambiata. La tua bozza è conservata: scartala per ripartire dai dati aggiornati.",
      );
      return;
    }
    baseRef.current = base;
    setDraft({
      room: structuredClone(roomOf(state)),
      tables: structuredClone(state.tables),
    });
    setPast([]);
    setFuture([]);
    setSelected(null);
    setMessage("");
    setPreview(null);
    previewRef.current = null;
    gesture.current = null;
  }, [base, state]);
  const commit = (next: Draft) => {
    if (JSON.stringify(next) === JSON.stringify(draftRef.current)) return;
    const previous = structuredClone(draftRef.current);
    setPast((p) => [...p.slice(-39), previous]);
    setFuture([]);
    draftRef.current = next;
    setDraft(next);
    setMessage("");
  };
  const changeRoom = (room: RoomPlan) => commit({ ...draftRef.current, room });
  const replaceElement = (e: RoomElement) =>
    changeRoom({
      ...draftRef.current.room,
      elements: draftRef.current.room.elements.map((o) =>
        o.id === e.id ? e : o,
      ),
    });
  const undo = () => {
    if (!past.length) return;
    const previous = past[past.length - 1],
      current = structuredClone(draftRef.current);
    setFuture((f) => [current, ...f].slice(0, 40));
    setPast((p) => p.slice(0, -1));
    draftRef.current = previous;
    setDraft(previous);
    setMessage("");
    setSelected(null);
  };
  const redo = () => {
    if (!future.length) return;
    const next = future[0],
      current = structuredClone(draftRef.current);
    setPast((p) => [...p, current].slice(-40));
    setFuture((f) => f.slice(1));
    draftRef.current = next;
    setDraft(next);
    setMessage("");
    setSelected(null);
  };
  const remove = (id: string) => {
    changeRoom({
      ...draftRef.current.room,
      elements: draftRef.current.room.elements.filter((e) => e.id !== id),
    });
    setSelected(null);
  };
  const add = (e: RoomElement) => {
    changeRoom({
      ...draftRef.current.room,
      elements: [...draftRef.current.room.elements, e],
    });
    setSelected(e.id);
    setTool("select");
  };
  const choose = (id: string) => {
    setSelected(id);
    setTool("select");
  };
  const current =
    preview?.id === selected
      ? preview
      : draft.room.elements.find((e) => e.id === selected);
  const visualRoom = preview
    ? {
        ...draft.room,
        elements: draft.room.elements.some((e) => e.id === preview.id)
          ? draft.room.elements.map((e) => (e.id === preview.id ? preview : e))
          : [...draft.room.elements, preview],
      }
    : draft.room;
  const definitionError = validateRoom(draft.room),
    layoutError = definitionError
      ? null
      : validLayout(
          draft.tables,
          state.assemblies,
          state.settings.clearance,
          draft.room,
        ),
    issue = definitionError || layoutError;
  const dirty = JSON.stringify(draft) !== baseRef.current;
  useUnsavedChanges("planimetria", dirty);
  const protectedIds = protectedRoomTables(state, date, time),
    movedCount = draft.tables.filter((t) => {
      const old = state.tables.find((o) => o.id === t.id);
      return (
        old &&
        (t.x !== old.x || t.y !== old.y || t.w !== old.w || t.h !== old.h)
      );
    }).length;
  const bw = draft.room.w + 200,
    bh = draft.room.h + 160,
    vw = bw / zoom,
    vh = bh / zoom,
    vx = -100 + (bw - vw) / 2 + pan.x,
    vy = -75 + (bh - vh) / 2 + pan.y;
  const snapped = (n: number) =>
    Math.round(n / (snap ? 25 : 1)) * (snap ? 25 : 1);
  const point = (e: ReactPointerEvent, matrix: DOMMatrix) => {
    const p = svgRef.current!.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    return p.matrixTransform(matrix);
  };
  const start = (
    e: ReactPointerEvent,
    element?: RoomElement,
    resize = false,
  ) => {
    if (e.button !== 0 || gesture.current) return;
    const m = svgRef.current?.getScreenCTM();
    if (!m) return;
    const matrix = m.inverse(),
      p = point(e, matrix);
    e.preventDefault();
    e.stopPropagation();
    setMessage("");
    if (element) {
      setSelected(element.id);
      setTool("select");
      gesture.current = {
        pointerId: e.pointerId,
        matrix,
        start: p,
        original: element,
        mode: resize ? "resize" : "move",
        room: draft.room,
        pan,
      };
    } else if (tool === "select") {
      setSelected(null);
      gesture.current = {
        pointerId: e.pointerId,
        matrix,
        start: p,
        mode: "pan",
        room: draft.room,
        pan,
      };
    } else {
      const side = (
        [
          ["north", p.y],
          ["east", draft.room.w - p.x],
          ["south", draft.room.h - p.y],
          ["west", p.x],
        ] as const
      )
        .slice()
        .sort((a, b) => a[1] - b[1])[0][0];
      const label = `${ELEMENT_NAMES[tool]} ${draft.room.elements.filter((o) => o.kind === tool).length + 1}`;
      const original = newRoomElement(tool, draft.room, createId(), label);
      gesture.current = {
        pointerId: e.pointerId,
        matrix,
        start: {
          x: clamp(snapped(p.x), 0, draft.room.w),
          y: clamp(snapped(p.y), 0, draft.room.h),
        },
        original,
        mode: "draw",
        room: draft.room,
        pan,
        side,
      };
    }
    svgRef.current?.setPointerCapture(e.pointerId);
  };
  const draftElement = (
    g: Gesture,
    p: { x: number; y: number },
  ): RoomElement => {
    const e = g.original!,
      room = g.room,
      dx = p.x - g.start.x,
      dy = p.y - g.start.y;
    if (isOpening(e)) {
      const side = g.mode === "draw" ? g.side! : e.side!,
        horizontal = side === "north" || side === "south";
      const length = horizontal ? e.w : e.h;
      if (g.mode === "move")
        return fitOpening(
          e,
          room,
          side,
          snapped((horizontal ? e.x : e.y) + (horizontal ? dx : dy)),
          length,
        );
      if (g.mode === "resize")
        return fitOpening(
          e,
          room,
          side,
          undefined,
          Math.max(25, snapped(length + (horizontal ? dx : dy))),
        );
      const a = horizontal ? g.start.x : g.start.y,
        b = clamp(
          snapped(horizontal ? p.x : p.y),
          0,
          horizontal ? room.w : room.h,
        );
      return fitOpening(
        e,
        room,
        side,
        Math.min(a, b),
        Math.abs(a - b) >= 25 ? Math.abs(a - b) : e.kind === "door" ? 100 : 150,
      );
    }
    if (g.mode === "move")
      return {
        ...e,
        x: clamp(snapped(e.x + dx), 0, Math.max(0, room.w - e.w)),
        y: clamp(snapped(e.y + dy), 0, Math.max(0, room.h - e.h)),
      };
    if (g.mode === "resize")
      return {
        ...e,
        w: clamp(snapped(e.w + dx), 25, room.w - e.x),
        h: clamp(snapped(e.h + dy), 25, room.h - e.y),
      };
    const x = clamp(snapped(p.x), 0, room.w),
      y = clamp(snapped(p.y), 0, room.h),
      wide = Math.abs(x - g.start.x),
      high = Math.abs(y - g.start.y);
    const dragged = Math.max(wide, high) >= 25,
      w = dragged ? Math.max(25, wide) : e.w,
      h = dragged ? Math.max(25, high) : e.h;
    return {
      ...e,
      x: clamp(Math.min(g.start.x, x), 0, room.w - w),
      y: clamp(Math.min(g.start.y, y), 0, room.h - h),
      w,
      h,
    };
  };
  const finish = (e: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (g.original) {
      const element = previewRef.current ?? draftElement(g, point(e, g.matrix));
      if (g.mode === "draw") add(element);
      else replaceElement(element);
    }
    gesture.current = null;
    previewRef.current = null;
    setPreview(null);
    if (svgRef.current?.hasPointerCapture(e.pointerId))
      svgRef.current.releasePointerCapture(e.pointerId);
  };
  const keyElement = (
    e: ReactKeyboardEvent,
    element: RoomElement,
    resize = false,
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(element.id);
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      remove(element.id);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key))
      return;
    e.preventDefault();
    const delta = e.shiftKey ? 100 : 25,
      dx = e.key === "ArrowLeft" ? -delta : e.key === "ArrowRight" ? delta : 0,
      dy = e.key === "ArrowUp" ? -delta : e.key === "ArrowDown" ? delta : 0;
    if (isOpening(element)) {
      const horizontal = element.side === "north" || element.side === "south";
      replaceElement(
        fitOpening(
          element,
          draft.room,
          element.side,
          resize ? undefined : horizontal ? element.x + dx : element.y + dy,
          resize
            ? Math.max(25, (horizontal ? element.w : element.h) + dx + dy)
            : undefined,
        ),
      );
    } else
      replaceElement(
        resize
          ? {
              ...element,
              w: clamp(element.w + dx, 25, draft.room.w - element.x),
              h: clamp(element.h + dy, 25, draft.room.h - element.y),
            }
          : {
              ...element,
              x: clamp(
                element.x + dx,
                0,
                Math.max(0, draft.room.w - element.w),
              ),
              y: clamp(
                element.y + dy,
                0,
                Math.max(0, draft.room.h - element.h),
              ),
            },
      );
  };
  const rearrange = () => {
    setBusy(true);
    setMessage("");
    setTimeout(() => {
      try {
        const tables = repositionRoomTables(
          { ...state, tables: draftRef.current.tables },
          draftRef.current.room,
          date,
          time,
        );
        commit({ ...draftRef.current, tables });
        setMessage(
          "Tavoli riposizionati nella bozza. Controlla la disposizione e salva la planimetria.",
        );
      } catch (e) {
        setMessage((e as Error).message);
      } finally {
        setBusy(false);
      }
    }, 0);
  };
  const save = () => {
    try {
      if (baseRef.current !== undefined && baseRef.current !== base)
        throw Error("La sala è cambiata. Scarta la bozza prima di salvare.");
      onSave(draft.room, draft.tables);
      baseRef.current = JSON.stringify(draft);
      setMessage(
        "Planimetria salvata: misure e vincoli sono attivi nella sala.",
      );
    } catch (e) {
      setMessage((e as Error).message);
    }
  };
  const selectedTool = TOOLS.find((t) => t.id === tool)!;
  return (
    <section
      className="room-editor panel"
      aria-label="Disegnatore della sala"
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest?.("input,textarea,select"))
          return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          e.shiftKey ? redo() : undo();
        }
      }}
    >
      <header className="room-editor-header">
        <div>
          <div className="eyebrow">PLANIMETRIA · VISTA DALL’ALTO</div>
          <h2>Disegna la tua sala.</h2>
          <p>Ogni misura al suo posto. Ogni passaggio libero.</p>
        </div>
        <span className={`room-draft-badge ${dirty ? "unsaved" : ""}`}>
          <i />
          {dirty ? "Bozza da salvare" : "Planimetria salvata"}
        </span>
      </header>
      <div className="room-dimensions">
        <MeasureInput
          label="Larghezza sala"
          value={draft.room.w}
          min={2}
          onCommit={(w) => {
            changeRoom(resizeRoom(draft.room, w, draft.room.h));
            setPan({ x: 0, y: 0 });
          }}
        />
        <MeasureInput
          label="Lunghezza sala"
          value={draft.room.h}
          min={2}
          onCommit={(h) => {
            changeRoom(resizeRoom(draft.room, draft.room.w, h));
            setPan({ x: 0, y: 0 });
          }}
        />
        <div className="room-area">
          <span>Superficie totale</span>
          <strong>
            {roomArea(draft.room)} <small>m²</small>
          </strong>
          <span>{draft.room.elements.length} elementi · griglia 25 cm</span>
        </div>
      </div>
      <div className="room-editor-layout">
        <div className="room-editor-workspace">
          <div
            className="room-tools"
            role="toolbar"
            aria-label="Strumenti disegno sala"
          >
            {TOOLS.map((t) => (
              <button
                key={t.id}
                className={tool === t.id ? "active" : ""}
                aria-pressed={tool === t.id}
                onClick={() => {
                  setTool(t.id);
                  setSelected(null);
                }}
              >
                <t.icon size={17} />
                <span>{t.name}</span>
              </button>
            ))}
          </div>
          <div className="room-drawing-hint">
            <span>
              <selectedTool.icon size={14} />
              {tool === "select"
                ? "Trascina gli elementi. Trascina lo sfondo per muovere la vista."
                : tool === "door" || tool === "window"
                  ? "Trascina lungo una parete, oppure clicca per inserire l’apertura."
                  : "Trascina sulla griglia per disegnare, oppure clicca per inserire."}
            </span>
            <label>
              <input
                type="checkbox"
                checked={snap}
                onChange={(e) => setSnap(e.target.checked)}
              />
              Aggancio 25 cm
            </label>
          </div>
          <div
            className={`room-editor-canvas ${tool !== "select" ? "drawing" : ""}`}
            style={{ aspectRatio: `${bw}/${bh}` }}
          >
            <svg
              ref={svgRef}
              viewBox={`${vx} ${vy} ${vw} ${vh}`}
              aria-label="Editor planimetria della sala, griglia da 25 centimetri"
              onPointerDown={(e) => start(e)}
              onPointerMove={(e) => {
                const g = gesture.current;
                if (!g || g.pointerId !== e.pointerId) return;
                const p = point(e, g.matrix);
                if (g.mode === "pan") {
                  setPan({
                    x: g.pan.x - (p.x - g.start.x),
                    y: g.pan.y - (p.y - g.start.y),
                  });
                  return;
                }
                const element = draftElement(g, p);
                previewRef.current = element;
                setPreview(element);
              }}
              onPointerUp={finish}
              onPointerCancel={() => {
                gesture.current = null;
                previewRef.current = null;
                setPreview(null);
              }}
              onLostPointerCapture={() => {
                gesture.current = null;
                previewRef.current = null;
                setPreview(null);
              }}
            >
              <RoomSurface room={draft.room} gridId="editor-room-grid" />
              {visualRoom.elements.map((element) => {
                const box = featureSelectionBox(element, draft.room),
                  isSelected =
                    element.id === selected || element.id === preview?.id;
                return (
                  <g
                    key={element.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Elemento ${element.label}`}
                    className={`room-edit-element ${isSelected ? "selected" : ""}`}
                    onPointerDown={(e) => {
                      if (tool === "select") start(e, element);
                    }}
                    onKeyDown={(e) => keyElement(e, element)}
                  >
                    <RoomFeature
                      element={element}
                      room={draft.room}
                      gridId="editor-room-grid"
                    />
                    <rect
                      className="room-element-hit"
                      x={box.x}
                      y={box.y}
                      width={Math.max(box.w, 20)}
                      height={Math.max(box.h, 20)}
                      fill="transparent"
                    />
                    {isSelected && (
                      <>
                        <rect
                          className="room-selection"
                          x={box.x - 5}
                          y={box.y - 5}
                          width={box.w + 10}
                          height={box.h + 10}
                          fill="none"
                          stroke="#356b47"
                          strokeWidth="3"
                          strokeDasharray="7 4"
                        />
                        <rect
                          className="room-resize-handle"
                          role="button"
                          tabIndex={0}
                          aria-label={`Ridimensiona ${element.label}`}
                          x={box.x + box.w - 9}
                          y={box.y + box.h - 9}
                          width="18"
                          height="18"
                          rx="3"
                          onPointerDown={(e) => start(e, element, true)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            keyElement(e, element, true);
                          }}
                        />
                      </>
                    )}
                  </g>
                );
              })}
              {showTables && (
                <g className="room-ghost-tables" pointerEvents="none">
                  {draft.tables.map((t) => (
                    <g key={t.id}>
                      <rect
                        x={t.x - state.settings.clearance}
                        y={t.y - state.settings.clearance}
                        width={t.w + 2 * state.settings.clearance}
                        height={t.h + 2 * state.settings.clearance}
                        rx="10"
                        fill="none"
                        stroke="#9da995"
                        strokeDasharray="4 4"
                        opacity=".5"
                      />
                      <rect
                        x={t.x}
                        y={t.y}
                        width={t.w}
                        height={t.h}
                        rx="7"
                        fill={protectedIds.has(t.id) ? "#dce2d5" : "#ffffff"}
                        stroke="#9ba88f"
                        strokeWidth="2"
                      />
                      <text
                        x={t.x + t.w / 2}
                        y={t.y + t.h / 2 + 4}
                        textAnchor="middle"
                        fontSize="16"
                        fill="#6f805f"
                      >
                        {t.id}
                        {protectedIds.has(t.id) ? " ·" : ""}
                      </text>
                    </g>
                  ))}
                </g>
              )}
            </svg>
            <div className="floor-controls">
              <button
                aria-label="Riduci zoom editor"
                onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
              >
                <Minus size={16} />
              </button>
              <span>{Math.round(zoom * 100)}%</span>
              <button
                aria-label="Aumenta zoom editor"
                onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
              >
                <Plus size={16} />
              </button>
              <i />
              <button
                aria-label="Centra editor"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                <Maximize2 size={16} />
              </button>
            </div>
            <span className="room-view-label">2D · DALL’ALTO</span>
          </div>
          <div className="room-canvas-footer">
            <label>
              <input
                type="checkbox"
                checked={showTables}
                onChange={(e) => setShowTables(e.target.checked)}
              />
              Mostra tavoli e sedute
            </label>
            <span>Frecce: 25 cm · Maiusc: 1 m · Canc: elimina</span>
          </div>
        </div>
        <aside
          className="room-properties"
          aria-label="Proprietà degli elementi della sala"
        >
          {current ? (
            <>
              <div className="room-properties-heading">
                <span>{ELEMENT_NAMES[current.kind]}</span>
                <h3>Le misure giuste.</h3>
              </div>
              <label className="room-name-field">
                Nome elemento
                <input
                  aria-label="Nome elemento"
                  maxLength={60}
                  value={current.label}
                  onChange={(e) =>
                    replaceElement({ ...current, label: e.target.value })
                  }
                />
              </label>
              {isOpening(current) ? (
                <>
                  <label className="room-name-field">
                    Parete
                    <select
                      aria-label="Parete apertura"
                      value={current.side}
                      onChange={(e) =>
                        replaceElement(
                          fitOpening(
                            current,
                            draft.room,
                            e.target.value as WallSide,
                          ),
                        )
                      }
                    >
                      {Object.entries(SIDE_NAMES).map(([side, label]) => (
                        <option key={side} value={side}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <MeasureInput
                    label="Distanza dall’angolo"
                    value={
                      current.side === "north" || current.side === "south"
                        ? current.x
                        : current.y
                    }
                    onCommit={(offset) =>
                      replaceElement(
                        fitOpening(current, draft.room, current.side, offset),
                      )
                    }
                  />
                  <MeasureInput
                    label="Larghezza apertura"
                    value={
                      current.side === "north" || current.side === "south"
                        ? current.w
                        : current.h
                    }
                    min={0.25}
                    onCommit={(length) =>
                      replaceElement(
                        fitOpening(
                          current,
                          draft.room,
                          current.side,
                          undefined,
                          length,
                        ),
                      )
                    }
                  />
                  {current.kind === "door" && (
                    <MeasureInput
                      label="Accesso da lasciare libero"
                      value={current.accessDepth ?? 100}
                      min={0.25}
                      onCommit={(accessDepth) =>
                        replaceElement({ ...current, accessDepth })
                      }
                    />
                  )}
                </>
              ) : (
                <div className="room-property-measures">
                  <MeasureInput
                    label="Posizione X"
                    value={current.x}
                    onCommit={(x) => replaceElement({ ...current, x })}
                  />
                  <MeasureInput
                    label="Posizione Y"
                    value={current.y}
                    onCommit={(y) => replaceElement({ ...current, y })}
                  />
                  <MeasureInput
                    label="Larghezza elemento"
                    value={current.w}
                    min={0.01}
                    onCommit={(w) => replaceElement({ ...current, w })}
                  />
                  <MeasureInput
                    label="Lunghezza elemento"
                    value={current.h}
                    min={0.01}
                    onCommit={(h) => replaceElement({ ...current, h })}
                  />
                </div>
              )}
              <div className="room-element-actions">
                {!isOpening(current) && (
                  <button
                    className="button secondary small"
                    onClick={() =>
                      replaceElement({ ...current, w: current.h, h: current.w })
                    }
                  >
                    <RotateCw size={14} />
                    Ruota
                  </button>
                )}
                <button
                  className="icon-button"
                  aria-label="Duplica elemento"
                  title="Duplica elemento"
                  onClick={() => {
                    let e: RoomElement = {
                      ...current,
                      id: createId(),
                      label: `${current.label} copia`,
                      x: current.x + 25,
                      y: current.y + 25,
                    };
                    if (isOpening(e))
                      e = fitOpening(
                        e,
                        draft.room,
                        e.side,
                        (current.side === "north" || current.side === "south"
                          ? current.x
                          : current.y) +
                          (current.side === "north" || current.side === "south"
                            ? current.w
                            : current.h) +
                          25,
                      );
                    add(e);
                  }}
                >
                  <Copy size={16} />
                </button>
                <button
                  className="icon-button danger"
                  aria-label="Elimina elemento"
                  title="Elimina elemento"
                  onClick={() => remove(current.id)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
              <div className="room-property-tip">
                {current.kind === "window"
                  ? "Le finestre si agganciano alla parete e restano visibili nella sala."
                  : current.kind === "door"
                    ? "La zona tratteggiata della porta resta libera per l’accesso. Modifica la profondità in metri."
                    : current.kind === "passage" || current.kind === "freezone"
                      ? "Quest’area resta libera: i tavoli e le sedute non potranno occuparla."
                      : "È un ingombro fisso: gli spostamenti e il calcolo dei tavoli lo rispettano."}
              </div>
            </>
          ) : (
            <>
              <div className="room-properties-heading">
                <span>IL TUO SPAZIO</span>
                <h3>Un elemento alla volta.</h3>
              </div>
              <p className="room-properties-intro">
                Scegli uno strumento e disegna sulla griglia. Per misure
                precise, seleziona un elemento.
              </p>
              <label className="room-name-field">
                Inserisci un elemento
                <select
                  aria-label="Tipo di nuovo elemento"
                  value={tool === "select" ? "column" : tool}
                  onChange={(e) => setTool(e.target.value as RoomElementKind)}
                >
                  {Object.entries(ELEMENT_NAMES).map(([kind, label]) => (
                    <option key={kind} value={kind}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="button secondary small wide"
                onClick={() => {
                  const kind = tool === "select" ? "column" : tool;
                  add(
                    newRoomElement(
                      kind,
                      draft.room,
                      createId(),
                      `${ELEMENT_NAMES[kind]} ${draft.room.elements.filter((e) => e.kind === kind).length + 1}`,
                    ),
                  );
                }}
              >
                <Plus size={15} />
                Inserisci al centro
              </button>
              <div className="room-property-tip">
                1 casella = 25 × 25 cm. Puoi inserire le misure precise in metri
                e disattivare l’aggancio alla griglia.
              </div>
            </>
          )}
          <div className="room-elements-title">
            <h4>Elementi della sala</h4>
            <span>{draft.room.elements.length}</span>
          </div>
          <div className="room-elements-list">
            {draft.room.elements.map((e) => {
              const Icon = TOOLS.find((t) => t.id === e.kind)!.icon;
              return (
                <button
                  key={e.id}
                  className={selected === e.id ? "active" : ""}
                  onClick={() => choose(e.id)}
                  aria-label={`Seleziona ${e.label}`}
                >
                  <Icon size={15} />
                  <span>
                    <strong>{e.label}</strong>
                    <small>
                      {metres(e.w)} × {metres(e.h)} m
                    </small>
                  </span>
                </button>
              );
            })}
            {!draft.room.elements.length && (
              <p>Nessun elemento. Inizia a disegnare la sala.</p>
            )}
          </div>
        </aside>
      </div>
      <div className="room-editor-review">
        <div
          className={`room-review-status ${issue ? "conflict" : "valid"}`}
          role="status"
        >
          {issue ? (
            <>
              <Scan size={18} />
              <div>
                <strong>Controlla la bozza</strong>
                <span>{issue}</span>
              </div>
            </>
          ) : (
            <>
              <Check size={18} />
              <div>
                <strong>Spazi verificati</strong>
                <span>
                  Confini, porte, ingombri, tavoli e sedute rispettati.
                  {movedCount > 0
                    ? ` ${movedCount} tavoli riposizionati nella bozza.`
                    : ""}
                </span>
              </div>
            </>
          )}
        </div>
        <button
          className="button secondary small"
          disabled={busy || !!definitionError}
          onClick={rearrange}
        >
          <Grid2X2 size={15} />
          {busy ? "Ricalcolo in corso…" : "Riposiziona tavoli liberi"}
        </button>
      </div>
      {message && (
        <div className="room-editor-message" role="status">
          {message}
        </div>
      )}
      <footer className="room-editor-footer">
        <div className="room-history">
          <button
            className="icon-button"
            aria-label="Annulla modifica planimetria"
            title="Annulla · Ctrl+Z"
            disabled={!past.length}
            onClick={undo}
          >
            <Undo2 size={17} />
          </button>
          <button
            className="icon-button"
            aria-label="Ripeti modifica planimetria"
            title="Ripeti · Ctrl+Maiusc+Z"
            disabled={!future.length}
            onClick={redo}
          >
            <Redo2 size={17} />
          </button>
          <button
            className="icon-button"
            aria-label="Svuota elementi della bozza"
            title="Svuota elementi della bozza"
            disabled={!draft.room.elements.length}
            onClick={() => {
              changeRoom({ ...draft.room, elements: [] });
              setSelected(null);
            }}
          >
            <Trash2 size={16} />
          </button>
          <span>
            {dirty
              ? "Le modifiche sono ancora in bozza."
              : "La planimetria è in uso nella sala."}
          </span>
        </div>
        <div>
          <button
            className="button secondary small"
            disabled={!dirty}
            onClick={() => {
              setDraft({
                room: structuredClone(roomOf(state)),
                tables: structuredClone(state.tables),
              });
              setPast([]);
              setFuture([]);
              setSelected(null);
              baseRef.current = base;
              setMessage("Modifiche scartate");
            }}
          >
            Scarta modifiche
          </button>
          <button
            className="button primary small"
            disabled={!dirty || !!issue || busy}
            onClick={save}
          >
            <Save size={16} />
            Salva planimetria
          </button>
        </div>
      </footer>
    </section>
  );
}
