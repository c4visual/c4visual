/**
 * The finding cards under a view (Main design "Auffälligkeiten", Capabilities design "Was
 * auffällt"): a white panel with an h2 and a grid of cards; each card is a link to the view that
 * shows its finding. Warning and hint cards take the finding card look of their severity, the
 * others the neutral `surface-subtle` one.
 */
import type { Severity } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import type { FindingTarget } from "./findings";
import { FINDING_CARD, SEVERITY_TEXT } from "./ui/panel";

export interface FindingCardData {
  /** Unique among the cards. */
  readonly id: string;
  readonly tone: Severity | "neutral";
  /** The uppercase category line ("MEDIENBRUCH"), in the severity's text colour. */
  readonly label?: string;
  readonly title: string;
  readonly meta?: string;
  /** Plex Mono for the title (Expert mode names elements by their DSL path). */
  readonly technical?: boolean;
  readonly target: FindingTarget;
}

const NEUTRAL_CARD = "border-border bg-surface-subtle";

export function FindingCards(props: {
  /** The section's accessible name and h2 text. */
  readonly title: string;
  /** After the title in `text-3` ("· 15 Warnungen, 11 Hinweise"). */
  readonly summary?: string;
  /** On the right of the header (a text link). */
  readonly action?: ReactNode;
  readonly cards: readonly FindingCardData[];
  /** A quiet line under the cards ("2 weitere …"). */
  readonly footer?: ReactNode;
  /** Shown instead of the grid when there are no cards. */
  readonly empty?: ReactNode;
  readonly currentRef: string;
  /**
   * The Main design's cards (260px wide and up, 14px titles) or the Capabilities design's (280px,
   * everything 13px). Default `landscape`.
   */
  readonly variant?: "landscape" | "capabilities";
}) {
  return (
    <section
      aria-label={props.title}
      className="rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-semibold text-base">
          {props.title}
          {props.summary !== undefined && (
            <span className="font-normal text-text-3"> · {props.summary}</span>
          )}
        </h2>
        {props.action !== undefined && <span className="ml-auto">{props.action}</span>}
      </div>
      {props.cards.length === 0 ? (
        <p className="text-sm text-text-3">{props.empty}</p>
      ) : (
        <ul
          className={cn(
            "m-0 grid list-none gap-3 p-0",
            props.variant === "capabilities"
              ? "grid-cols-[repeat(auto-fit,minmax(280px,1fr))]"
              : "grid-cols-[repeat(auto-fit,minmax(260px,1fr))]",
          )}
        >
          {props.cards.map((card) => (
            <li key={card.id} className="min-w-0">
              <FindingLink
                target={card.target}
                currentRef={props.currentRef}
                className={cn(
                  "block h-full rounded-lg border p-3.5 text-text no-underline hover:border-border-control",
                  card.tone === "neutral" ? NEUTRAL_CARD : FINDING_CARD[card.tone],
                )}
              >
                {card.label !== undefined && (
                  <span
                    className={cn(
                      "block font-semibold text-xs uppercase",
                      card.tone === "neutral" ? "text-text-muted" : SEVERITY_TEXT[card.tone],
                    )}
                  >
                    {card.label}
                  </span>
                )}
                <b
                  className={cn(
                    "block break-words",
                    props.variant === "capabilities" ? "text-[13px] leading-[19px]" : "text-sm",
                    card.technical === true && "font-mono font-semibold text-[13px]",
                  )}
                >
                  {card.title}
                </b>
                {card.meta !== undefined && (
                  <span className="block break-words text-[13px] text-text-3 leading-[19px]">
                    {card.meta}
                  </span>
                )}
              </FindingLink>
            </li>
          ))}
        </ul>
      )}
      {props.footer !== undefined && (
        <p className="mt-3 text-[13px] text-text-muted">{props.footer}</p>
      )}
    </section>
  );
}

/** A link to a finding's view at `currentRef`. */
export function FindingLink(props: {
  readonly target: FindingTarget;
  readonly currentRef: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { target, currentRef, className, children } = props;
  const params = { ref: currentRef };
  switch (target.view) {
    case "landscape":
      return (
        <Link to="/r/$ref/landscape" params={params} search={target.search} className={className}>
          {children}
        </Link>
      );
    case "process":
      return (
        <Link to="/r/$ref/process/$id" params={{ ...params, id: target.id }} className={className}>
          {children}
        </Link>
      );
    case "masterData":
      return target.id === undefined ? (
        <Link to="/r/$ref/masterdata/data-ownership" params={params} className={className}>
          {children}
        </Link>
      ) : (
        <Link
          to="/r/$ref/masterdata/$id"
          params={{ ...params, id: target.id }}
          className={className}
        >
          {children}
        </Link>
      );
    case "element":
      return (
        <Link to="/r/$ref/e/$key" params={{ ...params, key: target.key }} className={className}>
          {children}
        </Link>
      );
    case "capabilities":
      return (
        <Link to="/r/$ref/capabilities" params={params} className={className}>
          {children}
        </Link>
      );
    case "diagnostics":
      return (
        <Link to="/r/$ref/diagnostics" params={params} className={className}>
          {children}
        </Link>
      );
  }
}
