// Quick fixes (packages/dsl CLAUDE.md "Later"): a local
// element offers "promote" (C4V-LOC-001) and "map" onto the catalog element C4V-LOC-002 names; a
// reference finding with a `suggestion` (C4V-REF-001/002/003, "did you mean") offers it. The
// local actions are the review queue's planners (`promoteLocal`, `mapLocal`), so every action is
// targeted text edits (root CLAUDE.md invariant 4), never a reformatted file.

import type {
  ElementKey,
  MapLocal,
  ProcessKey,
  PromoteLocal,
  RemoveProcess,
  RenamedKeys,
} from "@c4visual/model";
import { AstUtils, GrammarUtils, isReference, type LangiumDocument, type Reference } from "langium";
import type { CodeActionProvider } from "langium/lsp";
import type {
  CodeAction,
  CodeActionParams,
  Diagnostic,
  InitializeParams,
  WorkspaceEdit as LspWorkspaceEdit,
  Range,
  TextDocumentEdit,
} from "vscode-languageserver";
import { isEditFailure } from "../edit/failure.js";
import { planKeepingDocuments } from "../edit/keep-documents.js";
import { planOperation } from "../edit/plan-operation.js";
import type { WorkspaceEdit } from "../edit/text-edit.js";
import * as ast from "../generated/ast.js";
import { resolveRelativePath } from "../model-builder.js";
import { elementKeyOf } from "../names.js";
import { workspaceDocumentUri, workspaceFilePath } from "../workspace-session.js";
import { linkedDocuments } from "./linked-documents.js";
import type { C4visualLspServices } from "./lsp-module.js";
import type { UnreadableFile } from "./rename-provider.js";
import { DIAGNOSTIC_SOURCE } from "./workspace-diagnostics.js";

/** What a quick fix does; its title comes from `CodeActionTitle`. */
export type QuickFix =
  /** `promoteLocal` of the local element `local` (C4V-LOC-001), into the file for its kind. */
  | { readonly fix: "promoteLocal"; readonly local: ElementKey }
  /** `mapLocal` of `local` onto the catalog element `target` (C4V-LOC-002's `catalogElement`). */
  | { readonly fix: "mapLocal"; readonly local: ElementKey; readonly target: ElementKey }
  /** The reference `reference` as written becomes the finding's `suggestion`. */
  | { readonly fix: "replaceReference"; readonly reference: string; readonly suggestion: string }
  /**
   * `removeProcess` of the process whose header the cursor is on (a refactoring, #264): with the
   * own department's references and its `.bpmn` file.
   */
  | { readonly fix: "removeProcess"; readonly process: ProcessKey };

/** The kinds of quick fix (`QuickFix["fix"]`). */
export const QUICK_FIXES: readonly QuickFix["fix"][] = [
  "mapLocal",
  "promoteLocal",
  "replaceReference",
  "removeProcess",
];

/**
 * Renders the title of a quick fix, e.g. with `packages/i18n` in the UI language. dsl has no
 * texts: the default (`quickFixTitle`) names the fix and its keys without words.
 */
export type CodeActionTitle = (fix: QuickFix) => string;

/** The default title: the fix with its keys or texts (`mapLocal element:a.x → element:x`). */
export function quickFixTitle(fix: QuickFix): string {
  switch (fix.fix) {
    case "promoteLocal":
      return `promoteLocal ${fix.local}`;
    case "mapLocal":
      return `mapLocal ${fix.local} → ${fix.target}`;
    case "replaceReference":
      return `${fix.reference} → ${fix.suggestion}`;
    case "removeProcess":
      return `removeProcess ${fix.process}`;
  }
}

/**
 * The edit of a quick fix: an LSP `WorkspaceEdit` (`changes` by document URI `c4visual:/<path>`,
 * or `documentChanges` when it creates a file) plus, for a promote, the keys it renames
 * (ADR-0022), which the editor records for the save gate like a rename's. A map's
 * `{ local → target }` is no rename a save may carry (`renamedKeysProblem`: the target existed
 * before), so it has none.
 */
export type QuickFixEdit = LspWorkspaceEdit & { readonly renamedKeys?: RenamedKeys };

/** A quick fix as the language server answers it (`kind` `quickfix`). */
export type C4visualCodeAction = CodeAction & { readonly edit: QuickFixEdit };

/** The LSP code action kind of every quick fix. */
const QUICK_FIX_KIND = "quickfix";
/** The LSP code action kind of the refactorings (`removeProcess`). */
const REFACTOR_KIND = "refactor";

const PROMOTE = "C4V-LOC-001";
const MAP = "C4V-LOC-002";
/** Reference findings whose `suggestion` is a reference text valid at the finding's place. */
const REFERENCE_FIXES: ReadonlySet<string> = new Set(["C4V-REF-001", "C4V-REF-002", "C4V-REF-003"]);

/** The finding's params (`data.params` of `toLspDiagnostic`), or none. */
function paramsOf(diagnostic: Diagnostic): Readonly<Record<string, unknown>> {
  const data: unknown = diagnostic.data;
  if (typeof data !== "object" || data === null || !("params" in data)) return {};
  const params: unknown = data.params;
  return typeof params === "object" && params !== null
    ? (params as Readonly<Record<string, unknown>>)
    : {};
}

function stringParam(params: Readonly<Record<string, unknown>>, name: string): string | undefined {
  const value = params[name];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function sameRange(a: Range, b: Range): boolean {
  return (
    a.start.line === b.start.line &&
    a.start.character === b.start.character &&
    a.end.line === b.end.line &&
    a.end.character === b.end.character
  );
}

/** The reference of `document` whose text is exactly `range`, or `undefined`. */
function referenceAt(document: LangiumDocument, range: Range): Reference | undefined {
  for (const node of AstUtils.streamAst(document.parseResult.value)) {
    for (const { reference } of AstUtils.streamReferences(node)) {
      const at = reference.$refNode?.range;
      if (isReference(reference) && at !== undefined && sameRange(at, range)) return reference;
    }
  }
  return undefined;
}

/** Whether the client asked for quick fixes (`context.only` absent, `""` or `quickfix`). */
function wantsQuickFixes(params: CodeActionParams): boolean {
  const only = params.context.only;
  return only === undefined || only.some((kind) => kind === "" || kind === QUICK_FIX_KIND);
}

/** Whether the client asked for refactorings (`context.only` absent, `""` or `refactor…`). */
function wantsRefactorings(params: CodeActionParams): boolean {
  const only = params.context.only;
  return (
    only === undefined ||
    only.some(
      (kind) => kind === "" || kind === REFACTOR_KIND || kind.startsWith(`${REFACTOR_KIND}.`),
    )
  );
}

/**
 * The process of `document` whose header (`process <id> "<name>" {`) holds `range`'s start,
 * or `undefined`.
 */
function processAt(document: LangiumDocument, range: Range): ast.Process | undefined {
  const offset = document.textDocument.offsetAt(range.start);
  for (const node of AstUtils.streamAst(document.parseResult.value)) {
    const cst = node.$cstNode;
    if (!ast.isProcess(node) || cst === undefined || offset < cst.offset || offset >= cst.end)
      continue;
    const open = GrammarUtils.findNodeForKeyword(cst, "{");
    if (open !== undefined && offset < open.end) return node;
  }
  return undefined;
}

/**
 * The quick fixes of the findings the client sends (`context.diagnostics`, those of the range
 * asked about, as published by `publishWorkspaceDiagnostics`):
 *
 * - **C4V-LOC-001** (a local element): promote it to the catalog (`promoteLocal` with its
 *   defaults: the local id, the catalog file for its kind; spec §14 step 6).
 * - **C4V-LOC-002** (a local that looks like a catalog element): map it onto that element
 *   (`mapLocal`, target = the finding's `catalogElement`; spec §14 step 7).
 * - **C4V-REF-001, C4V-REF-002, C4V-REF-003** with a `suggestion` ("did you mean"): the reference
 *   whose text is the finding's range becomes the suggestion, one edit in this file; the
 *   preferred fix (`isPreferred`).
 *
 * Every action is planned on the current linked documents when asked, so it is offered only when
 * its plan succeeds: a refused promote or map (`id_taken`, `depends_on_local`, a file with a
 * syntax error, a finding older than the text, …) offers nothing; the review queue explains such
 * refusals. A promote, a map and a process's deletion edit other files too, so none is offered
 * while `unreadableFile` names a file. A promote that creates a catalog file is offered only to a
 * client that accepts file creation (`workspace.workspaceEdit.documentChanges` and `resourceOperations` `create`). Each
 * fix once, in the order of the findings; titles from `title`.
 */
export class C4visualCodeActionProvider implements CodeActionProvider {
  readonly #services: C4visualLspServices;
  readonly #title: CodeActionTitle;
  readonly #unreadableFile: UnreadableFile;
  /** Whether the client can create files in a workspace edit (from `initialize`). */
  #createsFiles = false;
  /** Whether the client can delete files in a workspace edit (from `initialize`). */
  #deletesFiles = false;

  constructor(
    services: C4visualLspServices,
    title: CodeActionTitle,
    unreadableFile: UnreadableFile = () => undefined,
  ) {
    this.#services = services;
    this.#title = title;
    this.#unreadableFile = unreadableFile;
    services.shared.lsp.LanguageServer.onInitialize((params: InitializeParams) => {
      const edit = params.capabilities.workspace?.workspaceEdit;
      this.#createsFiles =
        edit?.documentChanges === true && (edit.resourceOperations ?? []).includes("create");
      this.#deletesFiles =
        edit?.documentChanges === true && (edit.resourceOperations ?? []).includes("delete");
    });
  }

  getCodeActions(document: LangiumDocument, params: CodeActionParams): C4visualCodeAction[] {
    const file = workspaceFilePath(document.uri);
    if (file === undefined) return [];
    const refactorings = wantsRefactorings(params)
      ? this.#refactorings(document, file, params.range)
      : [];
    if (!wantsQuickFixes(params)) return refactorings;
    const actions: C4visualCodeAction[] = [];
    const seen = new Set<string>();
    let linked: ReturnType<typeof linkedDocuments> | undefined;
    const workspace = () => {
      linked ??= linkedDocuments(this.#services);
      return linked;
    };
    for (const diagnostic of params.context.diagnostics) {
      if (diagnostic.source !== DIAGNOSTIC_SOURCE || typeof diagnostic.code !== "string") continue;
      const found = this.#fixOf(document, diagnostic, workspace);
      if (found === undefined) continue;
      const key = JSON.stringify(found.fix);
      if (seen.has(key)) continue;
      seen.add(key);
      actions.push({
        title: this.#title(found.fix),
        kind: QUICK_FIX_KIND,
        diagnostics: [diagnostic],
        ...(found.fix.fix === "replaceReference" ? { isPreferred: true } : {}),
        edit: found.edit,
      });
    }
    return [...actions, ...refactorings];
  }

  /**
   * „Prozess löschen“ on a process's header line (#264): `removeProcess` with the own
   * department's references (`removeReferences`), and, for a client that deletes files, the
   * `.bpmn` file the process names when no other process names it (`ignoreIfNotExists`: the
   * language server sees only `.c4v` files). A document that describes nothing else stays for the department
   * (`planKeepingDocuments`): there is no dialog here to ask in. Offered only when the plan succeeds.
   */
  #refactorings(document: LangiumDocument, file: string, range: Range): C4visualCodeAction[] {
    if (this.#unreadableFile() !== undefined) return [];
    const node = processAt(document, range);
    if (node === undefined) return [];
    const process = elementKeyOf(node) as ProcessKey | undefined;
    if (process === undefined) return [];
    const bpmn = node.statements.find(ast.isBpmnStatement);
    // After error recovery a `bpmn` statement can lack its path (#303), as the builder guards it.
    const path: string | undefined = bpmn?.value;
    const workspacePaths =
      this.#deletesFiles && typeof path === "string"
        ? new Set([resolveRelativePath(file, path)])
        : undefined;
    const operation: RemoveProcess = { op: "removeProcess", process, removeReferences: true };
    const { plan } = planKeepingDocuments(
      linkedDocuments(this.#services),
      operation,
      workspacePaths === undefined ? {} : { workspacePaths },
    );
    if (isEditFailure(plan)) return [];
    const edit = lspWorkspaceEdit(plan, this.#createsFiles, this.#deletesFiles);
    if (edit === undefined) return [];
    const fix: QuickFix = { fix: "removeProcess", process };
    return [{ title: this.#title(fix), kind: REFACTOR_KIND, edit }];
  }

  #fixOf(
    document: LangiumDocument,
    diagnostic: Diagnostic,
    workspace: () => ReturnType<typeof linkedDocuments>,
  ): { readonly fix: QuickFix; readonly edit: QuickFixEdit } | undefined {
    const params = paramsOf(diagnostic);
    const code = diagnostic.code;
    if (code === PROMOTE) {
      const local = stringParam(params, "element") as PromoteLocal["local"] | undefined;
      if (local === undefined) return undefined;
      const edit = this.#planned(workspace(), { op: "promoteLocal", local }, true);
      return edit === undefined ? undefined : { fix: { fix: "promoteLocal", local }, edit };
    }
    if (code === MAP) {
      const local = stringParam(params, "element") as MapLocal["local"] | undefined;
      const target = stringParam(params, "catalogElement") as MapLocal["target"] | undefined;
      if (local === undefined || target === undefined) return undefined;
      const edit = this.#planned(workspace(), { op: "mapLocal", local, target }, false);
      return edit === undefined ? undefined : { fix: { fix: "mapLocal", local, target }, edit };
    }
    if (typeof code === "string" && REFERENCE_FIXES.has(code)) {
      const suggestion = stringParam(params, "suggestion");
      const reference = referenceAt(document, diagnostic.range);
      if (suggestion === undefined || reference === undefined) return undefined;
      const written = reference.$refText;
      const expected = stringParam(params, "reference");
      if (written === suggestion || (expected !== undefined && expected !== written)) {
        return undefined;
      }
      const range = reference.$refNode?.range ?? diagnostic.range;
      return {
        fix: { fix: "replaceReference", reference: written, suggestion },
        edit: { changes: { [document.uri.toString()]: [{ range, newText: suggestion }] } },
      };
    }
    return undefined;
  }

  /**
   * The LSP edit of a successful plan, `undefined` for a refusal, an edit the client lacks or a
   * workspace with an unreadable file.
   */
  #planned(
    linked: ReturnType<typeof linkedDocuments>,
    operation: PromoteLocal | MapLocal,
    withRenamedKeys: boolean,
  ): QuickFixEdit | undefined {
    if (this.#unreadableFile() !== undefined) return undefined;
    const plan = planOperation(linked, operation);
    if (isEditFailure(plan)) return undefined;
    const edit = lspWorkspaceEdit(plan, this.#createsFiles);
    if (edit === undefined) return undefined;
    return withRenamedKeys && Object.keys(plan.renamedKeys).length > 0
      ? { ...edit, renamedKeys: plan.renamedKeys }
      : edit;
  }
}

/**
 * A plan as an LSP `WorkspaceEdit`: `changes` by URI when it only edits files; with files to
 * create or delete, `documentChanges` (each `CreateFile`, then an edit that writes its text, then
 * the edits of the other files, unversioned, then each `DeleteFile` with `ignoreIfNotExists`),
 * or `undefined` when the client cannot create (delete) files.
 */
export function lspWorkspaceEdit(
  plan: WorkspaceEdit,
  createsFiles: boolean,
  deletesFiles = false,
): LspWorkspaceEdit | undefined {
  if (plan.deletes.length > 0 && !deletesFiles) return undefined;
  const uriOf = (file: string) => workspaceDocumentUri(file).toString();
  if (plan.creates.length === 0 && plan.deletes.length === 0) {
    const changes: NonNullable<LspWorkspaceEdit["changes"]> = {};
    for (const { file, edits } of plan.files) {
      changes[uriOf(file)] = edits.map(({ range, newText }) => ({ range, newText }));
    }
    return { changes };
  }
  if (plan.creates.length > 0 && !createsFiles) return undefined;
  const start = { line: 0, character: 0 };
  const documentChanges: NonNullable<LspWorkspaceEdit["documentChanges"]> = [];
  const textEdit = (uri: string, edits: TextDocumentEdit["edits"]): TextDocumentEdit => ({
    textDocument: { uri, version: null },
    edits,
  });
  for (const { file, text } of plan.creates) {
    const uri = uriOf(file);
    documentChanges.push(
      { kind: "create", uri },
      textEdit(uri, [{ range: { start, end: start }, newText: text }]),
    );
  }
  for (const { file, edits } of plan.files) {
    documentChanges.push(
      textEdit(
        uriOf(file),
        edits.map(({ range, newText }) => ({ range, newText })),
      ),
    );
  }
  for (const file of plan.deletes) {
    documentChanges.push({
      kind: "delete",
      uri: uriOf(file),
      options: { ignoreIfNotExists: true },
    });
  }
  return { documentChanges };
}
