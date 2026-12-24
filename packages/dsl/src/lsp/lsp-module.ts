import { type DeepPartial, DocumentState, EmptyFileSystem, inject, type Module } from "langium";
import {
  createDefaultModule,
  createDefaultSharedModule,
  DefaultDocumentUpdateHandler,
  type DefaultSharedModuleContext,
  type LangiumServices,
  type LangiumSharedServices,
  type ServiceRequirements,
  startLanguageServer,
} from "langium/lsp";
import type { FileSystemWatcher } from "vscode-languageserver";
import { type C4visualAddedServices, C4visualModule } from "../c4visual-module.js";
import { C4visualGeneratedModule, C4visualGeneratedSharedModule } from "../generated/module.js";
import { C4visualSharedModule } from "../incremental-build.js";
import type { PlaceholderText } from "../templates.js";
import { C4visualCodeActionProvider, type CodeActionTitle, quickFixTitle } from "./code-actions.js";
import { C4visualCompletionProvider } from "./completion.js";
import { addDeclarationAtHandler } from "./declaration-at.js";
import { C4visualDefinitionProvider } from "./definition-provider.js";
import { C4visualDocumentSymbolProvider, C4visualNodeKindProvider } from "./document-symbols.js";
import { C4visualHoverProvider, type HoverFormatter, hoverMarkdown } from "./hover.js";
import { C4visualReferences } from "./references.js";
import {
  C4visualRenameProvider,
  type RenameRefusal,
  RenameRefusedError,
  type UnreadableFile,
} from "./rename-provider.js";
import { C4visualSemanticTokenProvider } from "./semantic-tokens.js";
import {
  createDiagnosticsPublisher,
  type DiagnosticMessage,
  type PublishWorkspaceDiagnostics,
} from "./workspace-diagnostics.js";

/** The language services with the LSP features. */
export type C4visualLspServices = LangiumServices & C4visualAddedServices;

/** What the language server runs on. Every field is optional. */
export interface C4visualLspContext {
  /** The client connection (`vscode-languageserver/browser` in a worker). */
  readonly connection?: DefaultSharedModuleContext["connection"];
  /** Default: no file system (`EmptyFileSystem`); the workspace session supplies the texts. */
  readonly fileSystemProvider?: DefaultSharedModuleContext["fileSystemProvider"];
  /** Renders a finding's message for `publishWorkspaceDiagnostics`. Default: its code. */
  readonly diagnosticMessage?: DiagnosticMessage;
  /**
   * Renders the hover of a declaration, also the documentation of its completion items, e.g.
   * `hoverMarkdown(info, labels)` with i18n labels in the UI language. Default: `hoverMarkdown`
   * without labels (dsl has no texts).
   */
  readonly formatHover?: HoverFormatter;
  /**
   * Builds the error a refused rename or prepareRename throws, e.g. a `ResponseError` of
   * vscode-languageserver with the reason in the UI language. Default: `RenameRefusedError`.
   */
  readonly renameRefusal?: RenameRefusal;
  /**
   * Names a `.c4v` file the host could not read (the VS Code extension: not UTF-8). While there is
   * one, a rename is refused (`file_unreadable`) and the quick fixes that edit other files are not
   * offered, since the file's references would be left behind. Default: none.
   */
  readonly unreadableFile?: UnreadableFile;
  /**
   * Renders the title of a quick fix (promote or map a local element, a reference's suggestion),
   * e.g. with `packages/i18n` in the UI language. Default: `quickFixTitle`, without words.
   */
  readonly codeActionTitle?: CodeActionTitle;
  /**
   * The text of a declaration template's placeholder (`@c4visual/dsl/templates`), the words
   * the completion's snippets pre-select at their tab stops, e.g. `packages/i18n`'s in the UI
   * language. Default: none, empty tab stops (dsl has no texts).
   */
  readonly placeholderText?: PlaceholderText;
  /**
   * The file watchers the server registers when the client allows it (`workspace/
   * didChangeWatchedFiles` with dynamic registration). Default: Langium's, every file in every
   * open folder. `[]` registers none, for a client that watches the files itself (the VS Code
   * extension's watchers under its checkout root).
   */
  readonly fileWatchers?: readonly FileSystemWatcher[];
}

export interface C4visualLspServicesResult {
  /** Shared services: pass them to `createWorkspaceSession({ shared })` and the engine's compiler. */
  readonly shared: LangiumSharedServices;
  readonly C4visual: C4visualLspServices;
  /**
   * Sends the engine's findings to the client (`textDocument/publishDiagnostics`), see
   * `createDiagnosticsPublisher`. Langium's validation is off, so these and the host's own errors
   * are the only diagnostics.
   */
  readonly publishWorkspaceDiagnostics: PublishWorkspaceDiagnostics;
}

/**
 * The LSP services of the `.c4v` language: go to definition, references and highlights per
 * dot-path segment, an outline with display names and declaration kinds, completion of the
 * accepted kinds (spec §16) with display names, a hover with a declaration's facts rendered by
 * `formatHover`, rename as a key-aware refactoring (root CLAUDE.md invariant 3: only the renamed
 * segment of a dot path changes, refusals built by `renameRefusal`), quick fixes for local
 * elements and reference suggestions titled by `codeActionTitle` (targeted text edits, invariant
 * 4), semantic tokens by role (`C4visualSemanticTokenProvider`) and Langium's folding. No
 * formatter (formatting is an explicit command, never a side
 * effect).
 */
export function c4visualLspModule(
  formatHover: HoverFormatter = (info) => hoverMarkdown(info),
  renameRefusal: RenameRefusal = (failure) => new RenameRefusedError(failure),
  codeActionTitle: CodeActionTitle = quickFixTitle,
  placeholderText: PlaceholderText = () => "",
  unreadableFile: UnreadableFile = () => undefined,
): Module<C4visualLspServices, DeepPartial<LangiumServices>> {
  return {
    references: {
      References: (services) => new C4visualReferences(services),
    },
    lsp: {
      CodeActionProvider: (services) =>
        new C4visualCodeActionProvider(services, codeActionTitle, unreadableFile),
      CompletionProvider: (services) =>
        new C4visualCompletionProvider(services, formatHover, placeholderText),
      DefinitionProvider: (services) => new C4visualDefinitionProvider(services),
      DocumentSymbolProvider: (services) => new C4visualDocumentSymbolProvider(services),
      HoverProvider: (services) => new C4visualHoverProvider(services, formatHover),
      RenameProvider: (services) =>
        new C4visualRenameProvider(services, renameRefusal, unreadableFile),
      SemanticTokenProvider: (services) => new C4visualSemanticTokenProvider(services),
    },
  };
}

/** `c4visualLspModule()` with the default hover formatter. */
export const C4visualLspModule = c4visualLspModule();

/** Shared LSP services: the outline's symbol kinds. */
export const C4visualSharedLspModule: Module<
  LangiumSharedServices,
  DeepPartial<LangiumSharedServices>
> = {
  lsp: {
    NodeKindProvider: () => new C4visualNodeKindProvider(),
  },
};

/** Langium's document update handler with the given file watchers instead of every file. */
class C4visualDocumentUpdateHandler extends DefaultDocumentUpdateHandler {
  private readonly watchers: readonly FileSystemWatcher[];

  constructor(services: LangiumSharedServices, watchers: readonly FileSystemWatcher[]) {
    super(services);
    this.watchers = watchers;
  }

  protected override getWatchers(): FileSystemWatcher[] {
    return [...this.watchers];
  }
}

/** The shared module that registers `watchers` (`fileWatchers`); nothing changes without them. */
function fileWatchersModule(
  watchers: readonly FileSystemWatcher[] | undefined,
): Module<LangiumSharedServices, DeepPartial<LangiumSharedServices>> {
  if (watchers === undefined) return {};
  return {
    lsp: {
      DocumentUpdateHandler: (services) => new C4visualDocumentUpdateHandler(services, watchers),
    },
  };
}

/**
 * Creates the language server services on shared services that a workspace session can run on
 * (`createWorkspaceSession({ shared })`, `C4visualSharedModule` included). Langium's validation is
 * off for every build, the initial workspace build included: the engine reports the findings
 * (syntax, linking and every rule), and `publishWorkspaceDiagnostics` sends them. Isomorphic: no
 * Node APIs, so it runs in a browser worker.
 */
export function createC4visualLspServices(
  context: C4visualLspContext = {},
): C4visualLspServicesResult {
  const shared = inject(
    createDefaultSharedModule({
      fileSystemProvider: context.fileSystemProvider ?? EmptyFileSystem.fileSystemProvider,
      ...(context.connection === undefined ? {} : { connection: context.connection }),
    }),
    C4visualGeneratedSharedModule,
    C4visualSharedModule,
    C4visualSharedLspModule,
    fileWatchersModule(context.fileWatchers),
  );
  const C4visual = inject(
    createDefaultModule({ shared }),
    C4visualGeneratedModule,
    C4visualModule,
    c4visualLspModule(
      context.formatHover,
      context.renameRefusal,
      context.codeActionTitle,
      context.placeholderText,
      context.unreadableFile,
    ),
  );
  shared.ServiceRegistry.register(C4visual);
  shared.workspace.DocumentBuilder.updateBuildOptions = { validation: false };
  shared.workspace.WorkspaceManager.initialBuildOptions = { validation: false };
  const message = context.diagnosticMessage ?? ((diagnostic) => diagnostic.code);
  return {
    shared,
    C4visual,
    publishWorkspaceDiagnostics: createDiagnosticsPublisher(() => shared.lsp.Connection, message),
  };
}

/**
 * Request handlers that wait for a document state. Langium's code actions wait for `Validated`,
 * which no document reaches with validation off, so they wait for `IndexedReferences` instead
 * (the quick fixes plan on linked documents).
 */
export const C4VISUAL_SERVICE_REQUIREMENTS: Partial<ServiceRequirements> = {
  CodeActionProvider: DocumentState.IndexedReferences,
};

/**
 * Starts the language server on the services' connection (`createC4visualLspServices({
 * connection })`): document sync, the request handlers (also `c4v/declarationAt`) and
 * `initialize`.
 */
export function startC4visualLanguageServer(shared: LangiumSharedServices): void {
  addDeclarationAtHandler(shared);
  startLanguageServer(shared, C4VISUAL_SERVICE_REQUIREMENTS);
}
