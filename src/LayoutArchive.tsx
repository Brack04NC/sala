import { useState } from "react";
import type { AppState } from "./types";
import { timeLabel } from "./calendar";
import { roomOf, metres } from "./room";
import { RoomFeature, RoomSurface } from "./RoomDrawing";

export function LayoutArchive({ state }: { state: AppState }) {
  const dates = Object.keys(state.serviceTimeline ?? {})
    .sort()
    .reverse();
  const [selectedDate, setDate] = useState(""),
    [selectedIndex, setIndex] = useState(0);
  const date = dates.includes(selectedDate) ? selectedDate : dates[0] ?? "";
  const frames = state.serviceTimeline?.[date] ?? [],
    index = date === selectedDate && frames[selectedIndex] ? selectedIndex : 0,
    frame = frames[index],
    room = frame?.room ?? roomOf(state);
  return (
    <details className="layout-archive">
      <summary>Consulta le istantanee degli allestimenti</summary>
      <p>
        Vista storica in sola lettura. I nuovi allestimenti conservano misure
        dei tavoli e planimetria; per le versioni precedenti, la migrazione
        conserva le evidenze disponibili al primo aggiornamento.
      </p>
      <div className="precise-time">
        <label>
          Data salvata
          <select
            aria-label="Data istantanea allestimento"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setIndex(0);
            }}
          >
            {dates.map((date) => (
              <option key={date}>{date}</option>
            ))}
          </select>
        </label>
        <label>
          Fascia
          <select
            aria-label="Fascia istantanea allestimento"
            value={index}
            onChange={(e) => {
              setDate(date);
              setIndex(Number(e.target.value));
            }}
          >
            {frames.map((f, i) => (
              <option key={f.from} value={i}>
                {timeLabel(f.from)} →{" "}
                {frames[i + 1]
                  ? timeLabel(frames[i + 1].from)
                  : "fine servizio"}
              </option>
            ))}
          </select>
        </label>
      </div>
      {frame?.inventory ? (
        <div className="historical-plan">
          <svg
            role="img"
            aria-label={`Allestimento storico ${date}, ${timeLabel(frame.from)}; sala ${metres(room.w)} per ${metres(room.h)} metri`}
            viewBox={`-80 -70 ${room.w + 160} ${room.h + 140}`}
          >
            <RoomSurface room={room} gridId="historical-layout-grid" />
            {room.elements.map((e) => (
              <RoomFeature
                key={e.id}
                element={e}
                room={room}
                gridId="historical-layout-grid"
              />
            ))}
            {frame.inventory.map((t) => (
              <g key={t.id}>
                <rect
                  x={t.x}
                  y={t.y}
                  width={t.w}
                  height={t.h}
                  fill="#e0eacd"
                  stroke="#527651"
                  rx="8"
                />
                <text
                  x={t.x + t.w / 2}
                  y={t.y + t.h / 2 - 2}
                  textAnchor="middle"
                  fontSize="16"
                >
                  {t.id}
                </text>
                <text
                  x={t.x + t.w / 2}
                  y={t.y + t.h / 2 + 18}
                  textAnchor="middle"
                  fontSize="11"
                >
                  {t.seats} posti
                </text>
              </g>
            ))}
          </svg>
          <p>
            {frame.inventory.length} tavoli · {frame.assemblies.length}{" "}
            composizioni · nessuna modifica alla sala corrente.
          </p>
        </div>
      ) : (
        <p>
          Non è disponibile un inventario storico completo per questa fascia.
          Nessuna misura è stata ricostruita arbitrariamente.
        </p>
      )}
    </details>
  );
}
