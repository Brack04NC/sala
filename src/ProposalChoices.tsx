import { useId, useRef, type KeyboardEvent, type Ref } from "react";
import type { Proposal, ProposalComparison, ProposalSearch } from "./types";
import "./proposal-choices.css";

const number = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });

export type ProposalDraftSummary = {
  tableIds: string[];
  comparison: ProposalComparison;
};

type LayoutMetrics = Pick<ProposalComparison,
  "minimumPassage" | "guestBottleneck" | "serviceBottleneck" | "footprintArea" | "usableArea">;
type ReferenceSummary = Pick<ProposalComparison, "shape" | "usableSeats" | "seatGroups"> & LayoutMetrics;

function LayoutMetrics({ metrics }: { metrics: LayoutMetrics }) {
  const { guestBottleneck, serviceBottleneck, minimumPassage, footprintArea, usableArea } = metrics;
  const passages = [
    { name: "Passaggio ospiti", point: guestBottleneck },
    { name: "Corsia di servizio", point: serviceBottleneck },
  ];
  return (
    <>
      {passages.map(({ name, point }) => point && (
        <span key={name} className={point.width < point.required ? "proposal-passage-warning" : undefined}>
          {name} {number.format(point.width)} cm
          {point.width < point.required && ` (min. ${number.format(point.required)} cm)`}
        </span>
      ))}
      {!guestBottleneck && !serviceBottleneck && minimumPassage != null && (
        <span>Passaggio minimo {number.format(minimumPassage)} cm</span>
      )}
      {footprintArea != null && <span>Tavoli e sedute {number.format(footprintArea)} m²</span>}
      {usableArea != null && <span>Spazio utilizzabile {number.format(usableArea)} m²</span>}
    </>
  );
}

export function partialProposalMessage(
  { proposals, exhausted, missingShapes, shapeDiagnostics }: ProposalSearch,
  emptyDiagnostic?: string,
): string | undefined {
  const count = proposals.length;
  const reduced = proposals.filter((proposal) => proposal.comparison?.reducedPassages).length;
  const verified = count - reduced;
  const verifiedLabel = `${verified} ${verified === 1 ? "proposta verificata" : "proposte verificate"}`;
  const search = exhausted && (count
    ? `${verifiedLabel} · ricerca parziale.`
    : "Nessuna disposizione verificata prima del limite di ricerca.");
  const reducedLabel = reduced && `${reduced} ${reduced === 1 ? "variante" : "varianti"} con passaggi sotto i minimi.`;
  const families = !!missingShapes?.length && `Nessuna variante verificata per ${missingShapes.map((shape) => `«${shape}»`).join(", ")}.`;
  const notes = missingShapes?.flatMap((shape) => {
    const note = shapeDiagnostics?.[shape];
    return note ? [`«${shape}» · ${note}`] : [];
  }) ?? [];
  const summary = !count && emptyDiagnostic ? emptyDiagnostic : search;
  return [summary, reducedLabel, families, ...notes].filter(Boolean).join(" ") || undefined;
}

export function ProposalChoices({
  proposals,
  selected,
  onSelect,
  referenceLabel = "Disposizione attuale",
  scope,
  edited,
  draftSummaries,
  referenceSummary,
  otherChanges,
  headingRef,
}: {
  proposals: Proposal[];
  selected: number | null;
  onSelect: (index: number | null) => void;
  referenceLabel?: string;
  scope: "booking" | "service";
  edited?: number[];
  draftSummaries?: ReadonlyArray<ProposalDraftSummary | undefined>;
  referenceSummary?: ReferenceSummary;
  otherChanges?: ReadonlyArray<{ changed: number; total: number }>;
  headingRef?: Ref<HTMLHeadingElement>;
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
      <h3 id={heading} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
        {proposals.length > 1 ? "Confronta le disposizioni" : "Confronta con la disposizione attuale"}
      </h3>
      <div className="proposal-choices-grid" role="radiogroup" aria-labelledby={heading} data-expanded={proposals.length > 4 || undefined}>
        {[null, ...proposals].map((proposal, index) => {
          const draft = draftSummaries?.[index - 1];
          const metrics = draft?.comparison ?? proposal?.comparison;
          const seatGroups = proposal ? metrics?.seatGroups : referenceSummary?.seatGroups;
          const changes = otherChanges?.[index - 1];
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
              aria-describedby={proposal || referenceSummary ? `${heading}-details-${index}` : undefined}
              tabIndex={active === index ? 0 : -1}
              onClick={() => onSelect(index ? index - 1 : null)}
              onKeyDown={(event) => navigate(event, index)}
            >
              <span className="proposal-choice-title">{title}</span>
              {!proposal && referenceSummary && (
                <span className="proposal-choice-details" id={`${heading}-details-${index}`}>
                  {referenceSummary.shape && <span>{referenceSummary.shape} · {referenceSummary.usableSeats} posti</span>}
                  {!!seatGroups?.length && <span>{seatGroups.map(({ capacity }) => capacity).join(" + ")} posti</span>}
                  <LayoutMetrics metrics={referenceSummary} />
                </span>
              )}
              {proposal && (
                <span className="proposal-choice-details" id={`${heading}-details-${index}`}>
                  {draft || edited?.includes(index - 1)
                    ? <strong>Bozza modificata</strong>
                    : metrics?.benefit && <strong>{metrics.benefit}</strong>}
                  {metrics?.reducedPassages && <strong className="proposal-passage-warning">Passaggi sotto i minimi</strong>}
                  {scope === "service" && (
                    <span>{proposal.assigned.length} {proposal.assigned.length === 1 ? "assegnata" : "assegnate"} · {proposal.unresolved.length} in attesa</span>
                  )}
                  {scope === "booking" && !!seatGroups?.length ? (
                    <span>{seatGroups.length} tavolate · {seatGroups.map(({ capacity }) => capacity).join(" + ")} posti</span>
                  ) : draft ? (
                    draft.tableIds.length > 0 && <span>{draft.tableIds.join(" + ")}</span>
                  ) : proposal.bookings.filter((booking) => proposal.assigned.includes(booking.id))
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
                      <span>
                        {metrics.movedTables} da spostare · {metrics.availableTables} {metrics.availableTables === 1 ? "tavolo libero" : "tavoli liberi"}
                      </span>
                      <LayoutMetrics metrics={metrics} />
                    </>
                  )}
                  {!!changes?.total && (
                    <span>{changes.changed ? `${changes.changed} di ${changes.total} altre prenotazioni interessate` : "Altre prenotazioni invariate"}</span>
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
