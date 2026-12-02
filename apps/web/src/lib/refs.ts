import { CommitId, type RefKind, refKind } from "@c4visual/api-contract";

/** The ref `/` opens: the as-is state on `main`. */
export const DEFAULT_REF = "main";

/** The i18n key (namespace `ui`) naming a ref kind: `main` is the as-is state (Ist-Stand). */
export const REF_KIND_LABELS = {
  main: "ref.asIs",
  scenario: "ref.scenario",
  proposal: "ref.proposal",
  snapshot: "ref.snapshot",
  demo: "ref.demo",
} as const satisfies Record<RefKind, string>;

/** What the ref switcher shows for a ref: its kind, or `commit` for a commit id. */
export type RefDisplayKind = RefKind | "commit";

export function refDisplayKind(ref: string): RefDisplayKind | undefined {
  const kind = refKind(ref);
  if (kind !== undefined) return kind;
  return CommitId.safeParse(ref).success ? "commit" : undefined;
}

/**
 * Why a ref no write route takes is read-only in the editors: a commit id, the read-only demo
 * (`demo/*`, ADR-0035) or else a snapshot.
 */
export function fixedRefReason(ref: string): "commit" | "demo" | "snapshot" {
  if (refDisplayKind(ref) === "commit") return "commit";
  return refKind(ref) === "demo" ? "demo" : "snapshot";
}

/** A ref as shown in the switcher: commit ids are shortened to 7 characters, as git does. */
export function refDisplayName(ref: string): string {
  return refDisplayKind(ref) === "commit" ? shortCommit(ref) : ref;
}

/** A commit id as the UI shows it: its first 7 characters, as git does. */
export function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}
