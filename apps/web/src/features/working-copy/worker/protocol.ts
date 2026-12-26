/**
 * Messages between the page and the working-copy worker. One worker holds one working copy: an
 * incremental compiler (`createCompiler` of `@c4visual/engine`) over the files the page loaded
 * plus its unsaved changes. Messages are plain data (structured clone).
 *
 * Versions are the page's: it numbers every `load`, `update` and `apply` (increasing), and a
 * `compiled` answer carries the version of the newest change it includes. Updates are debounced
 * and coalesced, so versions in between are never answered. Every `apply` is answered (`applied`,
 * `refused` or `error`), in order with the updates around it.
 *
 * The language server (`language-server.ts`) speaks JSON-RPC over the same channel;
 * `isJsonRpcMessage` tells its messages apart.
 */
import type { Audience } from "@c4visual/api-contract";
import type { DiagnosticTexts } from "@c4visual/diagnostic-text";
import type { DeclarationAt, HoverFactName } from "@c4visual/dsl/lsp";
import type { CompileResult } from "@c4visual/engine";
import {
  type Diagnostic,
  type DocumentList,
  type EditFailure,
  type EditOperation,
  type FileSet,
  isElementKey,
} from "@c4visual/model";

/**
 * A change of working-copy files, any kind (`.c4v`, `.bpmn`, `c4visual.json`, ignored files). The texts of
 * documents (`.md`, ADR-0049) never reach the worker: only their paths and content ids do.
 */
export interface WorkingCopyChange {
  /** New or changed files: workspace-relative POSIX path and content (the last entry wins). */
  readonly upsert?: readonly (readonly [path: string, content: string])[];
  /** Deleted files; unknown paths are skipped. A path must not be upserted in the same change. */
  readonly delete?: readonly string[];
  /** The whole list of documents as it is now; absent: the list did not change. */
  readonly documents?: DocumentList;
}

/**
 * The language server's texts in the UI locale (editor-language-client), sent by the page like the
 * diagnostic texts (`languageTexts(locale)`, `../language-texts.ts`): the hover's labels, the
 * labels of declaration keywords (`enums:elementKind`) and the reasons of a refused rename
 * (`ui:editor.rename.<reason>`, interpolated with the failure's params).
 */
export interface LanguageTexts {
  readonly hover: {
    readonly key: string;
    readonly owner: string;
    readonly file: string;
    /** The labels of a measure's, report's or field's facts (`HoverFactName` → label). */
    readonly facts: Readonly<Record<HoverFactName, string>>;
  };
  /** Declaration keyword (`system`, `masterData`, …) → its label (`IT-System`, `Stammdaten`). */
  readonly kinds: Readonly<Record<string, string>>;
  /**
   * `RenameFailureReason` → its template, plus `suggestion`, appended when the failure has a
   * `suggestion` param.
   */
  readonly rename: Readonly<Record<string, string>>;
  /** Quick fix (`QuickFix["fix"]` of `@c4visual/dsl/lsp`) → the template of its title. */
  readonly codeAction: Readonly<Record<string, string>>;
  /**
   * A declaration template's placeholder key (`@c4visual/dsl/templates`) → its words, which the
   * completion's snippets pre-select at their tab stops as the „Bausteine“ panel does.
   */
  readonly placeholders?: Readonly<Record<string, string>>;
}

/**
 * How messages are rendered: the UI locale's texts (`diagnosticTexts(locale)` of
 * `@c4visual/diagnostic-text`, sent by the page so the worker imports no resources) and the
 * audience's names (`diagnosticLabels`). `language`: the language server's texts; without them the
 * hover has no words, a refused rename says its reason code and a quick fix's title names it
 * without words.
 */
export interface RenderSettings {
  readonly texts: DiagnosticTexts;
  readonly audience: Audience;
  readonly language?: LanguageTexts;
}

/** Page → worker. */
export type WorkingCopyRequest =
  /** Replaces the working copy with `files` and `documents` and compiles it at once (no debounce). */
  | {
      readonly type: "load";
      readonly version: number;
      readonly files: FileSet;
      /** The documents with their content ids; absent when there are none. */
      readonly documents?: DocumentList;
      readonly render: RenderSettings;
    }
  /** Applies a change. Debounced; changes that arrive meanwhile are compiled together. */
  | { readonly type: "update"; readonly version: number; readonly change: WorkingCopyChange }
  /**
   * Applies edit operations (ADR-0022) to the working copy through `applyOperations` of
   * `@c4visual/engine`, all or nothing, after every load and update sent before it (a waiting
   * update is compiled first, without its debounce). `change` is written before the operations
   * plan and is part of the same step: the process editor's drawing as it is (its `.bpmn`), so a
   * step of a task drawn in this session lands at its place in the flow. Not debounced.
   */
  | {
      readonly type: "apply";
      readonly version: number;
      readonly operations: readonly EditOperation[];
      readonly change?: WorkingCopyChange;
    }
  /** New locale or audience: the last result is answered again with its messages re-rendered. */
  | { readonly type: "locale"; readonly render: RenderSettings };

/** A diagnostic of the result with its message in the UI locale (`diagnosticMessage`). */
export interface WorkingCopyDiagnostic extends Diagnostic {
  readonly message: string;
}

/**
 * Why a request failed: a change upserting and deleting one path, or a failed compile or apply (an
 * apply before any load, a planner bug).
 */
export type WorkingCopyErrorCode = "invalidChange" | "failed";

/** Worker → page. */
export type WorkingCopyResponse =
  /**
   * The compile result of the working copy as of `version`, deep-equal to `compile()` of its
   * files, and `result.diagnostics` in the same order with their rendered messages.
   */
  | {
      readonly type: "compiled";
      readonly version: number;
      readonly result: CompileResult;
      readonly diagnostics: readonly WorkingCopyDiagnostic[];
    }
  /**
   * The `apply` of `version` applied: the files it wrote into the working copy (new or changed,
   * `change` included) and those it deleted, the working copy's compile as in `compiled` (the
   * answer stands for a `compiled` of `version`), and the findings the operations added or
   * removed (`introduced`, `resolved` of `applyOperations`).
   */
  | {
      readonly type: "applied";
      readonly version: number;
      readonly files: FileSet;
      readonly deleted: readonly string[];
      readonly result: CompileResult;
      readonly diagnostics: readonly WorkingCopyDiagnostic[];
      readonly introduced: readonly Diagnostic[];
      readonly resolved: readonly Diagnostic[];
    }
  /** A planner refused an operation of the `apply` of `version`: the working copy is as before. */
  | { readonly type: "refused"; readonly version: number; readonly failure: EditFailure }
  /** The request of `version` was not applied; the working copy is as before it. */
  | {
      readonly type: "error";
      readonly version: number;
      readonly code: WorkingCopyErrorCode;
      readonly message: string;
    };

/** How long the worker waits after an update for the next one before it compiles (ms). */
export const UPDATE_DEBOUNCE_MS = 150;

/**
 * The language server's notification after every compile (`c4v/compiled`, editor-language-worker):
 * what a `compiled` answer carries, for the language client (live preview, diagnostics panel).
 */
export const COMPILED_NOTIFICATION = "c4v/compiled";

/** The params of `c4v/compiled`: the `compiled` answer without its `type`. */
export type CompiledParams = Omit<Extract<WorkingCopyResponse, { type: "compiled" }>, "type">;

/**
 * The language server's request for the keyed declaration at a position (`c4v/declarationAt`,
 * `DECLARATION_AT_REQUEST` of `@c4visual/dsl/lsp`; editor-live-preview): LSP
 * `TextDocumentPositionParams` → `DeclarationAt | null`. Spelled out here, so the editor's chunk
 * does not load the dsl for it (`test/editor-preview-rules.test.ts` compares both).
 */
export const DECLARATION_AT_REQUEST = "c4v/declarationAt";

export type { DeclarationAt };

/**
 * Whether an answer to `c4v/declarationAt` is a declaration: a valid model key, a keyword and a
 * range. Anything else counts as none: Langium's `createRequestHandler` returns a
 * cancelled request's `ResponseError` instead of throwing it, which would reach the page as a
 * result. The dsl's handler throws it, so the server answers a cancellation or
 * failure as a JSON-RPC error; this guard stays as defense in depth, as the VS Code extension's
 * `declarationKey`.
 */
export function isDeclarationAt(value: unknown): value is DeclarationAt {
  if (typeof value !== "object" || value === null) return false;
  const { key, kind, range } = value as { key?: unknown; kind?: unknown; range?: unknown };
  if (!isElementKey(key) || typeof kind !== "string") return false;
  if (typeof range !== "object" || range === null) return false;
  const { start, end } = range as { start?: unknown; end?: unknown };
  return typeof start === "object" && start !== null && typeof end === "object" && end !== null;
}

/**
 * Whether a message between the page and the worker belongs to the language server's JSON-RPC
 * connection (`jsonrpc: "2.0"`) rather than to the working-copy protocol, whose messages never
 * carry that field. Both share the worker's one message channel.
 */
export function isJsonRpcMessage(data: unknown): boolean {
  return (
    typeof data === "object" && data !== null && (data as { jsonrpc?: unknown }).jsonrpc === "2.0"
  );
}
