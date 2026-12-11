import { useId } from "react";
import type { CirculationAssessment } from "./circulation";
import type { Rect, RoomElement, RoomPlan } from "./types";
import { doorAccess, isOpening, metres } from "./room";

export function RoomSurface({
  room,
  gridId,
  showGrid = true,
}: {
  room: RoomPlan;
  gridId: string;
  showGrid?: boolean;
}) {
  const { w, h } = room;
  return (
    <>
      <defs>
        <pattern
          id={gridId}
          width="25"
          height="25"
          patternUnits="userSpaceOnUse"
        >
          <path d="M25 0H0V25" fill="none" stroke="#dfe5d9" strokeWidth="1" />
        </pattern>
        <pattern
          id={`${gridId}-clear`}
          width="12"
          height="12"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line y2="12" stroke="#b7cbb2" strokeWidth="2" />
        </pattern>
      </defs>
      <g className="dimensions">
        <path d={`M0 -38H${w}M0 -48V-28M${w} -48V-28`} />
        <rect
          x={w / 2 - 70}
          y="-53"
          width="140"
          height="30"
          fill="#fafbf8"
          stroke="none"
        />
        <text x={w / 2} y="-31" textAnchor="middle">
          {metres(w)} m
        </text>
        <path d={`M-42 0V${h}M-52 0H-32M-52 ${h}H-32`} />
        <text
          transform={`translate(-54 ${h / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          {metres(h)} m
        </text>
      </g>
      <rect
        width={w}
        height={h}
        rx="3"
        fill="#f9faf6"
        stroke="#aebead"
        strokeWidth="8"
      />
      {showGrid && (
        <rect
          x="3"
          y="3"
          width={w - 6}
          height={h - 6}
          fill={`url(#${gridId})`}
        />
      )}
      <g transform={`translate(${w - 160} ${h + 50})`} className="scale-rule">
        <path d="M0 0H100M0 -5V5M100 -5V5" />
        <text x="50" y="23" textAnchor="middle">
          1 m
        </text>
      </g>
    </>
  );
}

export function RoomFeature({
  element: e,
  room,
  gridId,
}: {
  element: RoomElement;
  room: RoomPlan;
  gridId: string;
}) {
  const horizontal = e.side === "north" || e.side === "south",
    length = horizontal ? e.w : e.h;
  const openingLine =
    e.side === "north"
      ? `M${e.x} 0h${e.w}`
      : e.side === "south"
        ? `M${e.x} ${room.h}h${e.w}`
        : e.side === "west"
          ? `M0 ${e.y}v${e.h}`
          : `M${room.w} ${e.y}v${e.h}`;
  if (e.kind === "window")
    return (
      <g className="room-feature room-window">
        <title>{e.label}</title>
        <path d={openingLine} fill="none" stroke="#699ba4" strokeWidth="12" />
        <path d={openingLine} fill="none" stroke="#d6eced" strokeWidth="5" />
      </g>
    );
  if (e.kind === "door") {
    const access = doorAccess(e, room),
      leaf = Math.min(length, e.accessDepth ?? 100);
    const transform =
      e.side === "north"
        ? `translate(${e.x} 0)`
        : e.side === "south"
          ? `translate(${e.x + e.w} ${room.h}) rotate(180)`
          : e.side === "west"
            ? `translate(0 ${e.y + e.h}) rotate(-90)`
            : `translate(${room.w} ${e.y}) rotate(90)`;
    return (
      <g className="room-feature room-door">
        <title>
          {e.label} · accesso libero {metres(e.accessDepth ?? 100)} m
        </title>
        <rect
          x={access.x}
          y={access.y}
          width={access.w}
          height={access.h}
          fill="#e9d7b8"
          fillOpacity=".22"
          stroke="#bb9b68"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
        <path d={openingLine} stroke="#f9faf6" strokeWidth="13" />
        <g transform={transform} fill="none" stroke="#a48759" strokeWidth="2">
          <path d={`M0 0V${leaf}M${leaf} 0A${leaf} ${leaf} 0 0 1 0 ${leaf}`} />
        </g>
      </g>
    );
  }
  const free = e.kind === "passage" || e.kind === "freezone";
  const fills = {
    column: "#c3cebf",
    wall: "#9ba995",
    fixed: "#e0ddcf",
    passage: `url(#${gridId}-clear)`,
    freezone: "#dce9ee",
  };
  const strokes = {
    column: "#8fa28a",
    wall: "#7b9074",
    fixed: "#bcb9a5",
    passage: "#9db795",
    freezone: "#83a5b4",
  };
  const vertical = e.h > e.w * 2,
    space = vertical ? e.h : e.w;
  return (
    <g className={`room-feature room-${e.kind}`}>
      <title>{e.label}</title>
      <rect
        x={e.x}
        y={e.y}
        width={e.w}
        height={e.h}
        rx={e.kind === "wall" ? 1 : 4}
        fill={fills[e.kind]}
        fillOpacity={free ? 0.65 : 1}
        stroke={strokes[e.kind]}
        strokeWidth="2"
        strokeDasharray={free ? "7 4" : undefined}
      />
      {space >= 85 && (
        <text
          x={vertical ? 0 : e.x + e.w / 2}
          y={vertical ? 0 : e.y + e.h / 2 + 4}
          transform={
            vertical
              ? `translate(${e.x + e.w / 2} ${e.y + e.h / 2}) rotate(-90)`
              : undefined
          }
          textAnchor="middle"
          className="room-feature-label"
          fontSize={Math.min(
            14,
            Math.max(10, space / (Math.max(8, e.label.length) * 0.7)),
          )}
        >
          {e.label.toUpperCase()}
        </text>
      )}
    </g>
  );
}

export function LayoutSpace({ zone }: { zone: Rect }) {
  const hatch = useId();
  return (
    <g className="layout-usable-space" aria-hidden="true" pointerEvents="none">
      <defs>
        <pattern id={hatch} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line y2="12" stroke="#527b9c" strokeOpacity=".44" strokeWidth="2" />
        </pattern>
      </defs>
      <rect x={zone.x} y={zone.y} width={zone.w} height={zone.h} fill="#dbeaf3" fillOpacity=".76" />
      <rect
        x={zone.x} y={zone.y} width={zone.w} height={zone.h}
        fill={`url(#${hatch})`} stroke="#527b9c" strokeDasharray="4 3" vectorEffect="non-scaling-stroke"
      />
    </g>
  );
}

export function PassageMarkers({
  circulation,
  room,
}: {
  circulation: CirculationAssessment;
  room: RoomPlan;
}) {
  const { guestBottleneck, serviceBottleneck, bottleneck } = circulation;
  const markers = [
    { point: guestBottleneck, name: "Ospiti", color: "#176f65" },
    { point: serviceBottleneck, name: "Servizio", color: "#835719" },
    ...(!guestBottleneck && !serviceBottleneck ? [{ point: bottleneck, name: "Passaggio", color: "#a53d2a" }] : []),
  ].flatMap(({ point, ...marker }) => point ? [{ ...marker, point }] : []);
  if (!markers.length) return null;
  const [first, second] = markers;
  let labelRows: number[] | undefined;
  if (second && Math.abs(first.point.x - second.point.x) < 190 &&
      Math.abs(first.point.y - second.point.y) < 70) {
    const top = Math.min(first.point.y, second.point.y);
    const bottom = Math.max(first.point.y, second.point.y);
    labelRows = top >= 55 ? [top - 35, bottom + 35] : [bottom + 35, bottom + 68];
  }
  return (
    <g
      className="layout-passage-markers"
      pointerEvents="none"
      role="img"
      aria-label={markers.map(({ name, point }) =>
        `${name}, passaggio di ${point.width} centimetri, richiesti ${point.required}`,
      ).join(". ")}
    >
      {markers.map(({ point, name, color }, i) => {
        const narrow = point.width < point.required;
        const ink = narrow ? "#a53d2a" : color;
        const label = `${name} ${point.width} cm`;
        const width = label.length * 13 + 18;
        const x = Math.min(room.w - width / 2, Math.max(width / 2, point.x));
        const y = labelRows?.[i] ?? point.y + (point.y < 55 ? 35 : -35);
        return (
          <g key={name} data-below-limit={narrow || undefined}>
            <path d={`M${point.x},${point.y} L${x},${y}`} fill="none" stroke={ink} vectorEffect="non-scaling-stroke" />
            <circle cx={point.x} cy={point.y} r="7" fill="#fff" stroke={ink} strokeWidth="3" vectorEffect="non-scaling-stroke" />
            <rect x={x - width / 2} y={y - 14} width={width} height="28" rx="8" fill={narrow ? "#fff2ed" : "#fff"} stroke={ink} vectorEffect="non-scaling-stroke" />
            <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fill={ink} fontSize="22" fontWeight="650">
              {label}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export function featureSelectionBox(e: RoomElement, room: RoomPlan) {
  if (!isOpening(e)) return e;
  return e.side === "north"
    ? { ...e, y: -10, h: 30 }
    : e.side === "south"
      ? { ...e, y: room.h - 20, h: 30 }
      : e.side === "west"
        ? { ...e, x: -10, w: 30 }
        : { ...e, x: room.w - 20, w: 30 };
}
