import { compareStrings } from "@c4visual/model";
import { z } from "zod";
import {
  CommitId,
  IsoDateTime,
  REF_KINDS,
  RefKind,
  RefName,
  RefOrCommit,
  refKind,
} from "./primitives";
import { ProposalNumber, ProposalTitle } from "./proposals";

/**
 * A snapshot's annotated tag (ADR-0004): when and by whom it was taken, and its note. No
 * PostgreSQL metadata: all of it is read from the tag object in git.
 */
export const SnapshotTagInfo = z.object({
  /** The tagger's date: when the snapshot was taken. */
  createdAt: IsoDateTime,
  /** The tagger's name, the user who took it (the commit author rule, `displayName`). */
  createdBy: z.string(),
  /** The note given when it was taken; `null` without one. */
  note: z.string().nullable(),
});

export type SnapshotTagInfo = z.infer<typeof SnapshotTagInfo>;

/** A branch, tag or read-only demo ref (`refs/demo/*`, ADR-0035) the app manages. */
export const RefInfo = z
  .object({
    /** Short name, the `:ref` of the per-ref routes (URL-encoded). */
    name: RefName,
    /**
     * Derived from the name; `snapshot` is the only tag kind, `demo` the read-only demo refs
     * below `refs/demo/` (ADR-0035).
     */
    kind: RefKind,
    /** The commit the ref points to (for tags: the tagged commit). */
    commit: CommitId,
    /** Committer date of `commit`. */
    committedAt: IsoDateTime,
    /**
     * Author name of `commit`, who set the ref there, for "Stand geändert" ("Sabine Krüger hat
     * main um 10:42 auf … gesetzt"): the signed-in user for a commit the app wrote (the
     * commit author rule, `displayName`), the name the client wrote for a pushed one (ADR-0024).
     */
    author: z.string(),
    /**
     * Proposal refs only: the number and title of the open proposal on that branch, for the ref
     * switcher (`#<n> · <title>`). Left out for other kinds and for a proposal branch the server
     * has not registered.
     */
    proposal: z.object({ number: ProposalNumber, title: ProposalTitle }).optional(),
    /**
     * Snapshot refs only: date, author and note of the annotated tag, for the ref switcher. Left
     * out for a lightweight tag (one not taken by the app, which has no tagger).
     */
    snapshot: SnapshotTagInfo.optional(),
  })
  .refine((ref) => refKind(ref.name) === ref.kind, {
    message: "kind does not match the ref name",
    path: ["kind"],
  })
  .refine((ref) => ref.proposal === undefined || ref.kind === "proposal", {
    message: "only proposal refs carry a proposal",
    path: ["proposal"],
  })
  .refine((ref) => ref.snapshot === undefined || ref.kind === "snapshot", {
    message: "only snapshot refs carry snapshot details",
    path: ["snapshot"],
  });

export type RefInfo = z.infer<typeof RefInfo>;

/**
 * Answer of `GET /api/v1/refs`: every managed ref, sorted with `compareRefs`. Refs whose names are
 * not managed (see `refKind`) are left out. Empty for a repository without commits.
 */
export const RefsResponse = z.object({
  refs: z.array(RefInfo),
});

export type RefsResponse = z.infer<typeof RefsResponse>;

/**
 * Ref order: by kind, numeric proposal number (without precision loss), otherwise by name.
 */
export function compareRefs(a: Pick<RefInfo, "name">, b: Pick<RefInfo, "name">): number {
  const kindOrder = rank(a.name) - rank(b.name);
  if (kindOrder !== 0) return kindOrder;
  if (a.name.startsWith("proposal/") && b.name.startsWith("proposal/")) {
    const aNumber = /^proposal\/([1-9]\d*)$/.exec(a.name)?.[1];
    const bNumber = /^proposal\/([1-9]\d*)$/.exec(b.name)?.[1];
    if (aNumber !== undefined && bNumber !== undefined) {
      const digits = aNumber.length - bNumber.length;
      if (digits !== 0) return digits;
    } else if ((aNumber === undefined) !== (bNumber === undefined)) {
      return aNumber === undefined ? 1 : -1;
    }
  }
  return compareStrings(a.name, b.name);
}

function rank(name: string): number {
  const kind = refKind(name);
  return kind === undefined ? REF_KINDS.length : REF_KINDS.indexOf(kind);
}

/** Path params of the per-ref read routes. */
export const RefParams = z.strictObject({
  ref: RefOrCommit,
});

export type RefParams = z.infer<typeof RefParams>;
