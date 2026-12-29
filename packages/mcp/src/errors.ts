import { getResources, type Locale, type ResourceKey } from "@c4visual/i18n";
import type { DiagnosticOutput } from "./format/diagnostics";

/**
 * Tool errors: a tool result with `isError: true` and the JSON text
 * `{"error":{"code":"…","message":"…",…}}`. Codes are stable; never rename or reuse one, add new
 * ones at the end. Messages are user-facing texts (invariant 9): the
 * `mcp.errors` section of `ui.json` in `packages/i18n`, rendered in the `ctx` locale like the
 * successful results.
 */
export const MCP_ERROR_CODES = [
  /** `ctx.authorize` denied the call. Nothing was read. */
  "forbidden",
  /** The `ref` does not exist (see `list_refs`). */
  "unknown_ref",
  /**
   * No element has the given key or id (`candidates`: similar keys), no workspace file the given
   * path (`get_file`; `candidates`: files of the same name elsewhere), or there is no proposal
   * with the given number that the caller may read (`get_proposal`, `propose_change`).
   */
  "not_found",
  /** A bare id matches elements in several namespaces. `candidates` holds their keys. */
  "ambiguous_key",
  /** The element exists but has the wrong kind for this tool. */
  "wrong_kind",
  /** `cursor` is not one this tool returned. */
  "invalid_cursor",
  /**
   * A `validate_dsl` or `get_file` path is not a safe relative workspace path, or a
   * `validate_dsl` path is listed twice.
   */
  "invalid_path",
  /**
   * The `validate_dsl` files are too large together, a `get_file` file is above 1 MB, or the text of
   * a document is above `MAX_DOCUMENT_BYTES`.
   */
  "too_large",
  /** The host failed unexpectedly (passed to `ctx.onError`). */
  "internal_error",
  /**
   * A `propose_change` edit cannot be applied: its `find` text does not occur exactly once in the
   * file, two edits of one file overlap, or the file's text cannot be read (a document that is not
   * UTF-8 or too large). Nothing was proposed.
   */
  "edit_failed",
  /**
   * The `propose_change` change introduces findings of severity `error` (errors the ref already
   * has don't block, ADR-0021). `diagnostics` lists them. Nothing was proposed.
   */
  "compile_errors",
  /** The `propose_change` change leaves every file as it is. Nothing was proposed. */
  "no_changes",
  /**
   * The ref moved while `propose_change` read and checked the change (with `proposal`: the
   * proposal's head moved), or a file of `changes` differs between the call's `base` and the ref
   * (with `proposal`: the proposal's head is no longer `base`). The message names the
   * changed files. Nothing was proposed: read them again and call it again.
   */
  "ref_changed",
  /**
   * The proposal `propose_change` was asked to add to (`proposal`) is merged, declined or
   * withdrawn: closed proposals take no commits. Nothing was proposed; open a new one.
   */
  "proposal_closed",
  /**
   * `propose_change` replaces an existing file with `content`, or deletes one, without `base`:
   * without the commit the client read, the tool cannot tell a collaborator's later change
   * from one the client means to undo. The message names the files. Nothing was proposed.
   */
  "base_required",
  /** An explicit interview-only fallback call on the ordinary server transport. */
  "invalid_edit",
  /**
   * A `propose_change` file's text is not valid Unicode (a lone surrogate, which UTF-8 would store
   * as U+FFFD; `checkFileChanges` reason `not-unicode`). The message names the file. Nothing
   * was proposed. Also a `get_file` text of a document that is not UTF-8.
   */
  "invalid_content",
  /**
   * `compare_refs` in mode `fork` on two refs without a common history: there is no
   * branch point to compare from. Compare them with mode `direct`.
   */
  "unrelated_histories",
  /** The company does not open a knowledge source to AI clients (ADR-0053 §6). The message names it. */
  "knowledge_not_for_ai",
  /** Too many searches at once, or one that takes too long. Nothing is wrong with the call: try again in a moment. */
  "busy",
] as const;

export type McpErrorCode = (typeof MCP_ERROR_CODES)[number];

/** The keys of the `mcp.errors` section of `ui.json`, without the `mcp.errors.` prefix. */
type McpErrorTextKey = WithoutPrefix<ResourceKey<"ui">>;

type WithoutPrefix<K> = K extends `mcp.errors.${infer Rest}` ? Rest : never;

/** Keys with `_one` / `_other` variants (i18next plural suffixes), without the suffix. */
type McpErrorCountKey = PluralBase<McpErrorTextKey>;

type PluralBase<K> = K extends `${infer Base}_one` ? Base : never;

/**
 * Values of a message's params. A list (paths, keys) is rendered as its items in the locale's
 * quotation marks, joined with `", "`.
 */
export type McpMessageParams = Readonly<Record<string, string | number | readonly string[]>>;

/**
 * The text of a tool error: a key of `ui:mcp.errors` with its params, rendered in the `ctx` locale
 * when the error becomes a tool result. With `count` the key names a `_one` / `_other` pair (enough
 * for German and English) and `{{count}}` is the number.
 */
export type McpMessage = (
  | {
      readonly key: Exclude<McpErrorTextKey, `${string}_one` | `${string}_other`>;
      readonly params?: McpMessageParams;
    }
  | {
      readonly key: McpErrorCountKey;
      readonly count: number;
      readonly params?: McpMessageParams;
    }
) & {
  /** Sentences with the reasons, after this one and in their order. */
  readonly because?: readonly McpMessage[];
};

const QUOTES: Readonly<Record<Locale, readonly [string, string]>> = {
  de: ["„", "“"],
  en: ['"', '"'],
};

/** The text of `message` in `locale`; a key missing in the resources renders as the key. */
export function renderMcpMessage(message: McpMessage, locale: Locale): string {
  const [open, close] = QUOTES[locale];
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(message.params ?? {})) {
    values[name] =
      typeof value === "string" || typeof value === "number"
        ? String(value)
        : value.map((item) => `${open}${item}${close}`).join(", ");
  }
  let key: string = message.key;
  if ("count" in message) {
    key = `${message.key}_${message.count === 1 ? "one" : "other"}`;
    values.count = String(message.count);
  }
  const template = lookup(getResources(locale, "ui").mcp.errors, key) ?? `mcp.errors.${key}`;
  const text = template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? (values[name] as string) : placeholder,
  );
  return [text, ...(message.because ?? []).map((next) => renderMcpMessage(next, locale))].join(" ");
}

function lookup(tree: unknown, key: string): string | undefined {
  let node = tree;
  for (const segment of key.split(".")) {
    node =
      typeof node === "object" && node !== null && Object.hasOwn(node, segment)
        ? (node as Record<string, unknown>)[segment]
        : undefined;
  }
  return typeof node === "string" ? node : undefined;
}

/**
 * A tool failure with a stable code, turned into an error result by the tool runner, which renders
 * `text` in the `ctx` locale. `message` (for logs and tests) is the English text. `candidates` are
 * keys or paths to try instead; `diagnostics` the findings behind `compile_errors`.
 */
export class McpToolError extends Error {
  readonly code: McpErrorCode;
  readonly text: McpMessage;
  readonly candidates: readonly string[] | undefined;
  readonly diagnostics: readonly DiagnosticOutput[] | undefined;

  constructor(
    code: McpErrorCode,
    text: McpMessage,
    candidates?: readonly string[],
    diagnostics?: readonly DiagnosticOutput[],
  ) {
    super(renderMcpMessage(text, "en"));
    this.name = "McpToolError";
    this.code = code;
    this.text = text;
    this.candidates = candidates;
    this.diagnostics = diagnostics;
  }
}
