/**
 * "Auffälligkeiten" under the company landscape (Main design): the ref's findings as cards, each
 * with a category label and a link to the view that shows it. No React, so the rules are tested
 * on their own; `finding-cards.tsx` draws them.
 *
 * Following the Main design: its four cards are the example's Medienbruch, Stammdaten, OT and
 * capability gap findings, while the header counts every finding ("17 Warnungen, 13 Hinweise"
 * with the example's KPIs, reports and data links, its storage and load checks and its value
 * stream). The shadow-IT review items (C4V-LOC-*, the tab "Lokale Elemente" of Prüfung) and the
 * manual interfaces (C4V-IF-002) have KPI tiles of their own and get no card; "Alle Diagnosen"
 * leads to every finding. The KPI findings (C4V-KPI-*, spec 1.1) get no card either: their place
 * is the KPI catalogue of "Kennzahlen". Nor do
 * the findings of the physical schemas (C4V-SRC-*, spec 1.2): their place is the data-source
 * views and the table pages. Nor do the documents' (C4V-DOC-*, spec 1.6): a company without work
 * instructions has one per process of its value streams, which would push every other card out.
 */
import type { CompanyModel, Diagnostic, ElementKey } from "@c4visual/model";
import { type Audience, previewTarget } from "@c4visual/views";
import { dslPath } from "./names";
import type { ViewTarget } from "./view-frame";

/** Codes the cards leave to the KPI tiles and the review queue. */
const NO_CARD: ReadonlySet<string> = new Set(["C4V-LOC-001", "C4V-LOC-002", "C4V-IF-002"]);

/**
 * Code areas the cards leave to their own pages: the measures' findings (`C4V-KPI-*`), the physical
 * schemas' (`C4V-SRC-*`) and the documents' (`C4V-DOC-*`).
 */
// The value-stream findings (spec 1.3) belong to the process map, not to the landscape's cards.
const NO_CARD_AREAS: ReadonlySet<string> = new Set(["DOC", "KPI", "SRC", "VS"]);

/** The most cards the landscape shows; "Alle Diagnosen" lists the rest. */
export const MAX_FINDING_CARDS = 8;

/** The category label of a card (`explore.findings.category.<category>`). */
export const FINDING_CATEGORIES = [
  "medienbruch",
  "process",
  "masterData",
  "ot",
  "gap",
  "capability",
  "interface",
  "local",
  "system",
  "org",
  "model",
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

const AREA_CATEGORIES: Readonly<Record<string, FindingCategory>> = {
  PR: "process",
  MD: "masterData",
  OT: "ot",
  CAP: "capability",
  IF: "interface",
  LOC: "local",
  SYS: "system",
  ORG: "org",
};

/** By the code's area (`C4V-<AREA>-<NNN>`); the Medienbruch and the capability gap by name. */
export function findingCategory(code: string): FindingCategory {
  if (code === "C4V-PR-003") return "medienbruch";
  if (code === "C4V-CAP-001") return "gap";
  const area = code.split("-")[1] ?? "";
  return AREA_CATEGORIES[area] ?? "model";
}

const SEVERITY_RANK = { error: 0, warning: 1, info: 2 } as const;

export interface LandscapeFindings {
  /** The findings that get a card: errors first, then warnings, then hints, at most `limit`. */
  readonly cards: readonly Diagnostic[];
  /** Findings that would get a card but exceed the limit. */
  readonly hidden: number;
}

/**
 * The findings of the cards, in the diagnostics' order within each severity. Those about capabilities lead to their map, so they get no card while
 * that area is switched off (ADR-0055); "Alle Diagnosen" lists them.
 */
export function landscapeFindings(
  diagnostics: readonly Diagnostic[],
  {
    limit = MAX_FINDING_CARDS,
    capabilities = true,
  }: { limit?: number; capabilities?: boolean } = {},
): LandscapeFindings {
  const eligible = diagnostics
    .map((diagnostic, index) => ({ diagnostic, index }))
    .filter(
      ({ diagnostic }) =>
        !NO_CARD.has(diagnostic.code) &&
        !NO_CARD_AREAS.has(diagnostic.code.split("-")[1] ?? "") &&
        (capabilities || !diagnostic.code.startsWith("C4V-CAP-")),
    )
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.diagnostic.severity] - SEVERITY_RANK[b.diagnostic.severity] ||
        a.index - b.index,
    )
    .map(({ diagnostic }) => diagnostic);
  return { cards: eligible.slice(0, limit), hidden: Math.max(0, eligible.length - limit) };
}

/** Where a card leads: a view or element page, the capability map, or the diagnostics list. */
export type FindingTarget =
  ViewTarget | { readonly view: "capabilities" } | { readonly view: "diagnostics" };

/**
 * The view of a finding's target, as the editor's live preview picks it (`previewTarget` of
 * `@c4visual/views`): a system or interface its system context (L2), a department or site its
 * L1, a process its journey, Stammdaten their map, a capability the capability map; an element
 * the company landscape shows (actors, zones, assets) its element page. A finding without a target
 * in the model (a file or syntax error) leads to the diagnostics list.
 */
export function findingTarget(
  model: CompanyModel,
  diagnostic: Diagnostic,
  options: { readonly audience: Audience; readonly ref: string },
): FindingTarget {
  const key = diagnostic.target;
  const target = key === undefined ? undefined : previewTarget(model, key, options);
  if (key === undefined || target === undefined) return { view: "diagnostics" };
  const focus: ElementKey = target.focus ?? key;
  switch (target.view) {
    case "systemContext":
      return { view: "landscape", search: { level: "L2", focus } };
    case "landscape":
      return { view: "landscape", search: { level: "L1", focus } };
    case "journey":
      return { view: "process", id: dslPath(focus) };
    case "masterData":
      return { view: "masterData", id: dslPath(focus) };
    case "masterDataAll":
      return { view: "masterData" };
    case "capabilities":
      return { view: "capabilities" };
    case "company":
      return { view: "element", key };
  }
}
