/**
 * The rules of the scenario and snapshot actions, without React: who sees them,
 * how a typed name becomes a ref slug, how the ref switcher groups the refs, where "Vergleichen"
 * leads, and what a refused write says; and what the scenario diff view compares.
 */
import {
  type CompareMode,
  hasRole,
  type RefInfo,
  type RefKind,
  refKind,
  type UserRole,
} from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";

/**
 * Experts and admins create scenarios and snapshots and archive scenarios (ADR-0008); Key-Users
 * and viewers see none of these actions. Presentation only: the server checks the role again.
 */
export function canManageRefs(role: UserRole | null | undefined): boolean {
  return role !== null && role !== undefined && hasRole(role, "expert");
}

/** At most this many characters of a slug, the rule of `RefSlug`. */
const SLUG_MAX = 64;

/** Letters Unicode does not decompose into a base letter and a mark, and the German umlauts. */
const TRANSLITERATIONS: Readonly<Record<string, string>> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  Ä: "ae",
  Ö: "oe",
  Ü: "ue",
  ß: "ss",
  ẞ: "ss",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  ø: "o",
  Ø: "o",
  ł: "l",
  Ł: "l",
  đ: "d",
  Đ: "d",
  þ: "th",
  Þ: "th",
};

/**
 * The slug a typed name gives (`RefSlug`: lowercase letters and digits in hyphen-separated words):
 * umlauts and `ß` are transliterated, other accents dropped, every run of other characters
 * becomes one `-` ("ERP-Ablösung 2028" → `erp-abloesung-2028`, "Rückblick Q3" → `rueckblick-q3`).
 * At most 64 characters, cut at a `-` in the second half where there is one. `""` for a name
 * without letters or digits.
 */
export function refSlugOf(name: string): string {
  const slug = [...name]
    .map((char) => TRANSLITERATIONS[char] ?? char)
    .join("")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "")
    .join("-");
  if (slug.length <= SLUG_MAX) return slug;
  const cut = slug.slice(0, SLUG_MAX);
  const hyphen = cut.lastIndexOf("-");
  return (hyphen >= SLUG_MAX / 2 ? cut.slice(0, hyphen) : cut).replace(/-+$/, "");
}

/**
 * The groups of the ref switcher, in the design's order (`ScenarioRefs`), then the read-only demo
 * beside real data (ADR-0035), last: it is no state of the company.
 */
export const REF_GROUPS = [
  "main",
  "scenario",
  "snapshot",
  "proposal",
  "demo",
] as const satisfies readonly RefKind[];

export type RefGroup = (typeof REF_GROUPS)[number];

/** The refs of `GET /api/v1/refs` per group, each in the API's order; empty groups left out. */
export function refGroups(
  refs: readonly RefInfo[],
): readonly { readonly kind: RefGroup; readonly refs: readonly RefInfo[] }[] {
  return REF_GROUPS.map((kind) => ({ kind, refs: refs.filter((ref) => ref.kind === kind) })).filter(
    (group) => group.refs.length > 0,
  );
}

/**
 * Where "Vergleichen" on a snapshot row leads (ScenarioRefs design): the landscape of the ref
 * shown, compared with the snapshot; on that snapshot itself, `main`'s landscape compared with it.
 */
export function compareTarget(
  currentRef: string,
  snapshot: string,
): { readonly ref: string; readonly compare: string } {
  return { ref: currentRef === snapshot ? "main" : currentRef, compare: snapshot };
}

/** What the ref shown is compared with: `GET /api/v1/compare`'s `base` and `mode`. */
export interface Comparison {
  readonly base: string;
  readonly mode: CompareMode;
}

/**
 * The comparison of the ref shown: a `compare` of the URL directly
 * ("Vergleichen mit", "Vergleichen" on a snapshot row); without one, a scenario from its branch
 * point off `main` (`fork`); any other ref has none. A ref compared with itself has none either.
 */
export function comparisonOf(ref: string, compare: string | undefined): Comparison | undefined {
  if (compare !== undefined && compare !== ref) return { base: compare, mode: "direct" };
  return refKind(ref) === "scenario" ? { base: "main", mode: "fork" } : undefined;
}

/** The picker's entry for the default, the branch point off `main` (no `compare` in the URL). */
export const FORK_CHOICE = "fork";

/** The groups of "Vergleichen mit" (Scenario design): MAIN, SNAPSHOTS, SZENARIEN. */
export interface CompareChoices {
  /** `FORK_CHOICE` on a scenario, then `main` (its head) on any ref but `main`. */
  readonly main: readonly string[];
  readonly snapshots: readonly RefInfo[];
  readonly scenarios: readonly RefInfo[];
}

/**
 * The entries of "Vergleichen mit" on `ref`: the branch point (scenarios only) and `main`'s head,
 * the snapshots and the scenarios in the API's order, never the ref shown itself.
 */
export function compareChoices(ref: string, refs: readonly RefInfo[]): CompareChoices {
  const others = refs.filter((info) => info.name !== ref);
  return {
    main: [
      ...(refKind(ref) === "scenario" ? [FORK_CHOICE] : []),
      ...(ref === "main" ? [] : ["main"]),
    ],
    snapshots: others.filter((info) => info.kind === "snapshot"),
    scenarios: others.filter((info) => info.kind === "scenario"),
  };
}

/** A snapshot is taken of the ref shown when that is `main` or a scenario (`SnapshotSource`). */
export function snapshotSource(currentRef: string): string | undefined {
  const kind = refKind(currentRef);
  return kind === "main" || kind === "scenario" ? currentRef : undefined;
}

/** The slug of `scenario/<slug>`, or `undefined` for any other ref. */
export function scenarioSlug(ref: string): string | undefined {
  return refKind(ref) === "scenario" ? ref.slice("scenario/".length) : undefined;
}

/** What the name field of a create dialog says: nothing, or why the name cannot be used. */
export type NameProblem = "empty" | "taken";

/** Checks a slug against the refs the switcher knows: empty, or `<prefix>/<slug>` exists. */
export function nameProblem(
  slug: string,
  prefix: "scenario" | "snapshot",
  refs: readonly RefInfo[],
): NameProblem | undefined {
  if (slug === "") return "empty";
  return refs.some((ref) => ref.name === `${prefix}/${slug}`) ? "taken" : undefined;
}

/**
 * Why a create or archive request failed, as the dialog says it: `taken` on the name field (a
 * `conflict` of create), or the key of a neutral note (`scenarios.errors.*`).
 */
export type WriteProblem =
  | { readonly kind: "taken" }
  | { readonly kind: "proposalsOpen"; readonly proposals: readonly number[] }
  | {
      readonly kind: "note";
      readonly key:
        | "notFound"
        | "moved"
        | "archiveConflict"
        | "busy"
        | "forbidden"
        | "unknown"
        | "archiveUnknown"
        | "failed";
    };

export function writeProblem(error: unknown, action: "create" | "archive"): WriteProblem {
  if (!(error instanceof ApiRequestError)) return { kind: "note", key: "failed" };
  switch (error.code) {
    case "conflict":
      return action === "create" ? { kind: "taken" } : { kind: "note", key: "archiveConflict" };
    case "proposal_open": {
      const details = error.details as { readonly proposals?: unknown } | undefined;
      const proposals = Array.isArray(details?.proposals)
        ? details.proposals.filter((value): value is number => typeof value === "number")
        : [];
      return { kind: "proposalsOpen", proposals };
    }
    case "ref_not_found":
      return { kind: "note", key: "notFound" };
    case "ref_changed":
      return { kind: "note", key: "moved" };
    // An archive that a git push to the scenario held past its wait: a retry helps.
    case "ref_busy":
      return { kind: "note", key: "busy" };
    case "forbidden":
      return { kind: "note", key: "forbidden" };
    case "outcome_unknown":
      return { kind: "note", key: action === "create" ? "unknown" : "archiveUnknown" };
    default:
      return { kind: "note", key: "failed" };
  }
}

/** A date as the snapshot rows show it: "30. Sept. 2026", "30 Sept 2026" (en-GB). */
export function snapshotDate(iso: string, language: string): string {
  return new Intl.DateTimeFormat(language === "en" ? "en-GB" : "de-DE", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

/** When a snapshot was taken: its tag's date, or for a tag without one its commit's. */
export function snapshotTakenAt(ref: RefInfo): string {
  return ref.snapshot?.createdAt ?? ref.committedAt;
}
