import type {
  AppState,
  Rect,
  RoomElement,
  RoomElementKind,
  RoomPlan,
  WallSide,
} from "./types";

export const ROOM_GRID = 25;
export const ELEMENT_NAMES: Record<RoomElementKind, string> = {
  door: "Porta",
  window: "Finestra",
  column: "Colonna",
  wall: "Muretto",
  fixed: "Oggetto fisso",
  passage: "Corridoio / passaggio",
  freezone: "Zona libera",
};
export const SIDE_NAMES: Record<WallSide, string> = {
  north: "Parete in alto",
  east: "Parete a destra",
  south: "Parete in basso",
  west: "Parete a sinistra",
};
export const DEFAULT_ROOM: RoomPlan = {
  w: 1000,
  h: 800,
  elements: [
    { id: "bar", kind: "fixed", label: "Bancone", x: 350, y: 0, w: 300, h: 85 },
    {
      id: "column-1",
      kind: "column",
      label: "Colonna 1",
      x: 425,
      y: 350,
      w: 25,
      h: 40,
    },
    {
      id: "column-2",
      kind: "column",
      label: "Colonna 2",
      x: 550,
      y: 570,
      w: 25,
      h: 40,
    },
    {
      id: "passage",
      kind: "passage",
      label: "Passaggio libero",
      x: 450,
      y: 100,
      w: 100,
      h: 700,
    },
    {
      id: "entry",
      kind: "door",
      label: "Ingresso",
      side: "south",
      x: 450,
      y: 775,
      w: 100,
      h: 25,
      accessDepth: 100,
    },
    {
      id: "window-1",
      kind: "window",
      label: "Finestra 1",
      side: "west",
      x: 0,
      y: 115,
      w: 25,
      h: 220,
    },
    {
      id: "window-2",
      kind: "window",
      label: "Finestra 2",
      side: "west",
      x: 0,
      y: 515,
      w: 25,
      h: 220,
    },
    {
      id: "window-3",
      kind: "window",
      label: "Finestra 3",
      side: "east",
      x: 975,
      y: 115,
      w: 25,
      h: 220,
    },
    {
      id: "window-4",
      kind: "window",
      label: "Finestra 4",
      side: "east",
      x: 975,
      y: 515,
      w: 25,
      h: 220,
    },
  ],
};
export const createDefaultRoom = (): RoomPlan => structuredClone(DEFAULT_ROOM);
export const roomOf = (s: Pick<AppState, "room">): RoomPlan =>
  s.room ?? DEFAULT_ROOM;
export const metres = (cm: number) =>
  new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 }).format(cm / 100);
export const roomArea = (room: RoomPlan) =>
  new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 }).format(
    (room.w * room.h) / 10000,
  );
export const isOpening = (e: RoomElement) =>
  e.kind === "door" || e.kind === "window";
export const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));

export function doorAccess(e: RoomElement, room: RoomPlan): Rect {
  const d = e.accessDepth ?? 100;
  switch (e.side) {
    case "north":
      return { x: e.x, y: 0, w: e.w, h: d };
    case "east":
      return { x: room.w - d, y: e.y, w: d, h: e.h };
    case "west":
      return { x: 0, y: e.y, w: d, h: e.h };
    default:
      return { x: e.x, y: room.h - d, w: e.w, h: d };
  }
}
export function forbiddenAreas(
  room: RoomPlan,
): Array<Rect & { label: string }> {
  return room.elements
    .filter((e) => e.kind !== "window")
    .map((e) => ({
      ...e,
      ...(e.kind === "door" ? doorAccess(e, room) : {}),
      label: e.kind === "door" ? `Accesso porta ${e.label}` : e.label,
    }));
}
export function fitOpening(
  e: RoomElement,
  room: RoomPlan,
  side = e.side ?? "north",
  offset?: number,
  length?: number,
): RoomElement {
  const horizontal = side === "north" || side === "south",
    limit = horizontal ? room.w : room.h;
  const oldHorizontal = e.side === "north" || e.side === "south";
  const span = clamp(length ?? (oldHorizontal ? e.w : e.h), 25, limit),
    start = clamp(offset ?? (oldHorizontal ? e.x : e.y), 0, limit - span);
  return {
    ...e,
    side,
    x: horizontal ? start : side === "west" ? 0 : room.w - 25,
    y: horizontal ? (side === "north" ? 0 : room.h - 25) : start,
    w: horizontal ? span : 25,
    h: horizontal ? 25 : span,
    ...(e.kind === "door"
      ? {
          accessDepth: clamp(
            e.accessDepth ?? 100,
            25,
            horizontal ? room.h : room.w,
          ),
        }
      : {}),
  };
}
export function resizeRoom(room: RoomPlan, w: number, h: number): RoomPlan {
  const next = { ...room, w, h };
  return {
    ...next,
    elements: room.elements.map((e) =>
      isOpening(e) ? fitOpening(e, next) : e,
    ),
  };
}
export function newRoomElement(
  kind: RoomElementKind,
  room: RoomPlan,
  id: string,
  label?: string,
): RoomElement {
  const sizes: Record<RoomElementKind, [number, number]> = {
    door: [100, 25],
    window: [150, 25],
    column: [50, 50],
    wall: [200, 25],
    fixed: [150, 75],
    passage: [100, 200],
    freezone: [200, 150],
  };
  const [w, h] = sizes[kind],
    e: RoomElement = {
      id,
      kind,
      label: label ?? ELEMENT_NAMES[kind],
      x: Math.round((room.w - w) / 50) * 25,
      y: Math.round((room.h - h) / 50) * 25,
      w,
      h,
    };
  return isOpening(e)
    ? fitOpening(
        { ...e, side: "north", accessDepth: kind === "door" ? 100 : undefined },
        room,
        "north",
        e.x,
        w,
      )
    : e;
}
export function validateRoom(room: RoomPlan): string | null {
  if (
    !room ||
    ![room.w, room.h].every((n) => Number.isFinite(n) && n >= 200 && n <= 5000)
  )
    return "Larghezza e lunghezza della sala devono essere comprese tra 2 e 50 metri.";
  if (!Array.isArray(room.elements))
    return "La planimetria non contiene un elenco di elementi valido.";
  const ids = new Set<string>();
  for (const e of room.elements) {
    if (!e.id || ids.has(e.id))
      return "Ogni elemento deve avere un identificativo diverso.";
    ids.add(e.id);
    if (!Object.hasOwn(ELEMENT_NAMES, e.kind) || !e.label?.trim())
      return "Assegna un nome e un tipo a ogni elemento.";
    if (![e.x, e.y, e.w, e.h].every(Number.isFinite) || e.w < 1 || e.h < 1)
      return `${e.label}: inserisci misure positive.`;
    if (
      e.x < 0 ||
      e.y < 0 ||
      e.x + e.w > room.w + 0.01 ||
      e.y + e.h > room.h + 0.01
    )
      return `${e.label}: l’elemento esce dai confini della sala.`;
    if (isOpening(e)) {
      if (!e.side || !Object.hasOwn(SIDE_NAMES, e.side))
        return `${e.label}: scegli la parete.`;
      const horizontal = e.side === "north" || e.side === "south",
        length = horizontal ? e.w : e.h;
      const anchored =
        e.side === "north"
          ? e.y === 0
          : e.side === "south"
            ? Math.abs(e.y + e.h - room.h) < 0.01
            : e.side === "west"
              ? e.x === 0
              : Math.abs(e.x + e.w - room.w) < 0.01;
      if (!anchored || length < 25)
        return `${e.label}: l’apertura deve essere sulla parete e larga almeno 25 cm.`;
      if (
        e.kind === "door" &&
        (!Number.isFinite(e.accessDepth ?? 100) ||
          (e.accessDepth ?? 100) < 25 ||
          (e.accessDepth ?? 100) > (horizontal ? room.h : room.w))
      )
        return `${e.label}: controlla la profondità di accesso da lasciare libera.`;
      const start = horizontal ? e.x : e.y;
      if (
        room.elements.some(
          (o) =>
            o.id !== e.id &&
            isOpening(o) &&
            o.side === e.side &&
            start < (horizontal ? o.x + o.w : o.y + o.h) - 0.01 &&
            start + length > (horizontal ? o.x : o.y) + 0.01,
        )
      )
        return `${e.label}: due aperture sulla stessa parete si sovrappongono.`;
    }
  }
  const fixed = room.elements.filter(
    (e) => e.kind === "column" || e.kind === "wall" || e.kind === "fixed",
  );
  for (const e of room.elements.filter(
    (e) => e.kind === "door" || e.kind === "passage" || e.kind === "freezone",
  )) {
    const a = e.kind === "door" ? doorAccess(e, room) : e;
    const blocker = fixed.find(
      (b) =>
        a.x < b.x + b.w - 0.01 &&
        a.x + a.w > b.x + 0.01 &&
        a.y < b.y + b.h - 0.01 &&
        a.y + a.h > b.y + 0.01,
    );
    if (blocker)
      return `${e.label}: l’area da lasciare libera è occupata da ${blocker.label.toLowerCase()}.`;
  }
  return null;
}
