import {
  type DiagnosticCode,
  type DocumentKey,
  type ElementKey,
  isDocumentPath,
  isElementKey,
  isSafeRelativePath,
  MAX_PATH_LENGTH,
  type OrgKey,
  SEVERITIES,
} from "@c4visual/model";
import { z } from "zod";

// Naming: contract-owned shapes are a PascalCase schema plus a type of the same name
// (`CommitId`). Schemas for types owned by `@c4visual/model` end in `Schema` and export no type,
// so they never clash with the model's names (`ElementKeySchema` validates a model `ElementKey`).

/** Full lowercase hexadecimal commit id: SHA-1 (40) or SHA-256 (64), as `packages/workspace`. */
export const CommitId = z
  .string()
  .regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "Expected a full lowercase commit id");

export type CommitId = z.infer<typeof CommitId>;

/** ISO 8601 date and time in UTC, e.g. `2026-11-04T18:40:53.000Z`. */
export const IsoDateTime = z.iso.datetime();

/**
 * The kinds of refs ([ADR-0004](../../../docs/adr/0004-app-managed-git-repository.md)). `demo`
 * ([ADR-0035](../../../docs/adr/0035-read-only-demo-refs.md)) names the read-only demo company
 * beside real data, `refs/demo/<slug>`: neither a branch nor a tag, so no write path, push or
 * mirror reaches it.
 */
export const REF_KINDS = ["main", "scenario", "proposal", "snapshot", "demo"] as const;

export type RefKind = (typeof REF_KINDS)[number];

export const RefKind = z.enum(REF_KINDS);

/** Lowercase letters and digits in hyphen-separated words: `erp-2027`, `ist-2026-q4`, `42`. */
const SLUG = "[a-z0-9]+(?:-[a-z0-9]+)*";
const SLUG_MAX = 64;
const REF_NAME = new RegExp(`^(?:main|(scenario|proposal|snapshot|demo)/(${SLUG}))$`);

/**
 * The kind of a short ref name, or `undefined` if the name is not one the app manages:
 * `main`, branches `scenario/<slug>` and `proposal/<id>`, tags `snapshot/<slug>`, and the
 * read-only demo refs `demo/<slug>` (`refs/demo/<slug>`, ADR-0035).
 */
export function refKind(name: string): RefKind | undefined {
  if (name.length > SLUG_MAX + "scenario/".length) return undefined;
  const match = REF_NAME.exec(name);
  if (match === null) return undefined;
  const [, kind, slug] = match;
  if (kind === undefined) return "main";
  if (slug === undefined || slug.length > SLUG_MAX) return undefined;
  return kind as RefKind;
}

/**
 * The slug of a scenario or snapshot name (`ist-2026-q4` of `snapshot/ist-2026-q4`): lowercase
 * letters and digits in hyphen-separated words, at most 64 characters, the rule of `refKind`.
 */
export const RefSlug = z
  .string()
  .max(SLUG_MAX)
  .regex(
    new RegExp(`^${SLUG}$`),
    "Expected lowercase letters and digits in hyphen-separated words",
  );

export type RefSlug = z.infer<typeof RefSlug>;

/**
 * Short ref name: `main`, `scenario/erp-2027`, `proposal/42`, `snapshot/ist-2026-q4` or
 * `demo/main`. Only `snapshot/*` is a tag; `demo/*` is the ref `refs/demo/*` (ADR-0035); the
 * others are branches. Short names are unambiguous because the prefixes don't overlap.
 */
export const RefName = z
  .string()
  .refine(
    (value) => refKind(value) !== undefined,
    "Expected a ref name such as main or scenario/x",
  );

export type RefName = z.infer<typeof RefName>;

/**
 * The `:ref` path segment of the read routes: a ref name or a full commit id. A commit id gives
 * immutable, cacheable URLs; a ref name follows the ref as it moves. URL-encode it
 * (`scenario%2Ferp-2027`); `routeUrl` does.
 */
export const RefOrCommit = z.union([RefName, CommitId]);

export type RefOrCommit = z.infer<typeof RefOrCommit>;

/**
 * Refs an upload may commit to: `main` and `scenario/<slug>` (not tags, not proposals, not
 * the read-only demo refs).
 */
export const WritableRef = RefName.refine((value) => {
  const kind = refKind(value);
  return kind === "main" || kind === "scenario";
}, "Uploads commit to main or a scenario branch");

export type WritableRef = z.infer<typeof WritableRef>;

/** A model element key `<namespace>:<path>`, e.g. `element:erp.pps`. */
export const ElementKeySchema = z.custom<ElementKey>(
  (value) => isElementKey(value),
  "Expected an element key <namespace>:<path>",
);

/** An `org:` key; departments are identified by theirs (`org:einkauf`). */
export const OrgKeySchema = z.custom<OrgKey>(
  (value) => isElementKey(value, "org"),
  "Expected an org key such as org:einkauf",
);

export const SeveritySchema = z.enum(SEVERITIES);

/** `C4V-<AREA>-<NNN>` (spec §15). */
export const DiagnosticCodeSchema = z.custom<DiagnosticCode>(
  (value) => typeof value === "string" && /^C4V-[A-Z]+-[0-9]{3}$/.test(value),
  "Expected a diagnostic code such as C4V-MD-001",
);

/**
 * A record of at most `max` entries, counted before any entry is read: zod checks a record's
 * size only after it has parsed every entry, so a long record would cost one issue per entry.
 * Anything that is no plain object passes on to the record, which refuses it with its own message.
 */
export function boundedRecord<Output extends Record<string, unknown>, Input>(
  record: z.ZodType<Output, Input>,
  max: number,
  message: string,
) {
  return z
    .custom<Input>((value) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return true;
      let count = 0;
      for (const _key in value) if (++count > max) return false;
      return true;
    }, message)
    .pipe(record);
}

/**
 * A query parameter that may repeat (`?code=a&code=b`, any one value matches). Accepts one value
 * or an array, as query-string parsers produce, and parses to an array.
 */
export function queryList<T extends z.ZodType<string>>(item: T) {
  return z
    .union([item, z.array(item).min(1)])
    .transform((value) => (Array.isArray(value) ? value : [value]) as z.output<T>[]);
}

// The path rules live once in `@c4visual/model`; re-exported for the contract's users.
export { isSafeRelativePath, MAX_PATH_LENGTH };

const IDENTIFIER = "[A-Za-z_][A-Za-z0-9_]*";
const WORKSPACE_FILE = new RegExp(
  `^(?:c4visual\\.json|catalog/(?:[^/]+/)*[^/]+\\.c4v|departments/${IDENTIFIER}/(?:[^/]+/)*[^/]+\\.(?:c4v|bpmn))$`,
);

/**
 * True for a safe path that belongs to the workspace layout (spec §3): `c4visual.json`,
 * `catalog/**\/*.c4v`, `departments/<id>/**\/*.c4v`, `departments/<id>/**\/*.bpmn` and the texts of
 * documents (`isDocumentPath` of `@c4visual/model`: `.md` below either folder, spec 1.6). Other files
 * (a README in the root, images) are ignored by the compiler and are not committed from uploads.
 */
export function isWorkspaceFilePath(path: string): boolean {
  return isSafeRelativePath(path) && (WORKSPACE_FILE.test(path) || isDocumentPath(path));
}

/**
 * The path of a file the repository holds already: any path a git tree can hold, relative and without
 * an empty, `.` or `..` segment. Wider than `SafeRelativePath`: an adopted repository may hold the text of
 * a document with a name the app would never write (a `:`), and an answer that names it must still parse.
 * Never for a path a request writes.
 */
export const ExistingPath = z
  .string()
  .refine(
    (path) => path.split("/").every((segment) => !["", ".", ".."].includes(segment)),
    "Expected a relative path without empty, . or .. segments",
  );

/** A path for uploads: see `isSafeRelativePath` (`@c4visual/model`). */
export const SafeRelativePath = z
  .string()
  .refine(isSafeRelativePath, "Expected a relative POSIX path without . or .. segments");

/** A `document:` key (`document:einkauf.bestellen`, in the catalog `document:edi_stoerungen`). */
export const DocumentKeySchema = z.custom<DocumentKey>(
  (value) => isElementKey(value, "document"),
  "Expected a document key such as document:einkauf.bestellen",
);
