import { useId, useRef, type KeyboardEvent } from "react";
import type { Proposal } from "./types";
import "./proposal-choices.css";

const number = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });

export function ProposalChoices({
  proposals,
  selected,
  onSelect,
  referenceLabel = "Disposizione attuale",
  scope,
  edited,
}: {
  proposals: Proposal[];
  selected: number | null;
  onSelect: (index: number | null) => void;
  referenceLabel?: string;
  scope: "booking" | "service";
  edited?: number[];
}) {
  const heading = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const active = selected === null ? 0 : selected + 1;
  if (!proposals.length) return null;

  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const size = proposals.length + 1;
    let next: number;
    switch (event.key) {
      case "ArrowUp":
      case "ArrowLeft":
        next = (index - 1 + size) % size;
        break;
      case "ArrowDown":
      case "ArrowRight":
        next = (index + 1) % size;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = size - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    onSelect(next ? next - 1 : null);
    buttons.current[next]?.focus();
  };

  return (
    <div className="proposal-choices">
      <h3 id={heading}>{proposals.length > 1 ? "Confronta le disposizioni" : "Confronta con la disposizione attuale"}</h3>
      <div className="proposal-choices-grid" role="radiogroup" aria-labelledby={heading}>
        {[null, ...proposals].map((proposal, index) => {
          const metrics = proposal?.comparison;
          const title = proposal
            ? `Proposta ${index}${metrics?.shape ? ` · ${metrics.shape}` : ""}`
            : referenceLabel;
          return (
            <button
              key={index}
              ref={(node) => { buttons.current[index] = node; }}
              type="button"
              role="radio"
              aria-checked={active === index}
              aria-label={title}
              aria-describedby={proposal ? `${heading}-details-${index}` : undefined}
              tabIndex={active === index ? 0 : -1}
              onClick={() => onSelect(index ? index - 1 : null)}
              onKeyDown={(event) => navigate(event, index)}
            >
              <span className="proposal-choice-title">{title}</span>
              {proposal && (
                <span className="proposal-choice-details" id={`${heading}-details-${index}`}>
                  {edited?.includes(index - 1)
                    ? <strong>Bozza modificata</strong>
                    : metrics?.benefit && <strong>{metrics.benefit}</strong>}
                  {scope === "service" && (
                    <span>{proposal.assigned.length} {proposal.assigned.length === 1 ? "assegnata" : "assegnate"} · {proposal.unresolved.length} in attesa</span>
                  )}
                  {proposal.bookings.filter((booking) => proposal.assigned.includes(booking.id))
                    .slice(0, scope === "booking" ? 1 : 2)
                    .map((booking) => (
                      <span key={booking.id}>
                        {scope === "service" ? `${booking.name} · ` : ""}
                        {booking.tables.join(" + ")}
                      </span>
                    ))}
                  {metrics && (
                    <>
                      <span>{metrics.usableSeats} posti per {metrics.guests} ospiti</span>
                      <span>{metrics.movedTables} da spostare · {metrics.availableTables} tavoli liberi</span>
                      {metrics.minimumPassage != null && <span>Passaggio minimo {number.format(metrics.minimumPassage)} cm</span>}
                      {metrics.footprintArea != null && <span>Ingombro {number.format(metrics.footprintArea)} m²</span>}
                    </>
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
