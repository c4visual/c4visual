import { type LangiumDocument, URI } from "langium";
import { referenceParams, replaceIndices, textDocumentPositionParams } from "langium/test";
import { createWorkspaceSession, workspaceDocumentUri, workspaceFilePath } from "../src/index.js";
import {
  type C4visualLspContext,
  type C4visualLspServicesResult,
  type C4visualRenameEdit,
  createC4visualLspServices,
} from "../src/lsp/index.js";

interface Range {
  readonly start: { readonly line: number; readonly character: number };
  readonly end: { readonly line: number; readonly character: number };
}

/** A workspace on fresh LSP services, loaded through a workspace session. */
export interface LspWorkspace {
  readonly services: C4visualLspServicesResult;
  /** Go to definition at the `n`-th `<|>` of `file`: each target as `file:line text`. */
  definition(file: string, n?: number): Promise<string[]>;
  /** The origin ranges of the definition links at the `n`-th `<|>` of `file`, as their text. */
  origins(file: string, n?: number): Promise<string[]>;
  /** Find references at the `n`-th `<|>` of `file`, as `file:line text`, in result order. */
  references(file: string, n?: number, includeDeclaration?: boolean): Promise<string[]>;
  /** The completion items at the `n`-th `<|>` of `file`, in result order. */
  completion(file: string, n?: number): Promise<CompletionItem[]>;
  /** The hover Markdown at the `n`-th `<|>` of `file`, `undefined` without a hover. */
  hover(file: string, n?: number): Promise<string | undefined>;
  /** prepareRename at the `n`-th `<|>` of `file`: the range's text, or what it threw. */
  prepareRename(file: string, n?: number): Promise<string | unknown>;
  /** Rename at the `n`-th `<|>` of `file` to `newName`: the edit, or what it threw. */
  rename(file: string, newName: string, n?: number): Promise<C4visualRenameEdit | unknown>;
  /** Replaces (or adds) `file` with a marked text, through the workspace session. */
  write(file: string, marked: string): Promise<void>;
  /** Deletes `file`, through the workspace session. */
  remove(file: string): Promise<void>;
}

type CompletionList = Awaited<
  ReturnType<
    NonNullable<C4visualLspServicesResult["C4visual"]["lsp"]["CompletionProvider"]>["getCompletion"]
  >
>;

/** A `CompletionItem` of the language server protocol. */
export type CompletionItem = NonNullable<CompletionList>["items"][number];

/**
 * Loads `files` (workspace path → text with langium/test `<|>` markers, which are removed) into a
 * workspace session on `createC4visualLspServices()`, and asks the LSP providers at the markers.
 */
export async function lspWorkspace(
  files: Readonly<Record<string, string>>,
  context: C4visualLspContext = {},
): Promise<LspWorkspace> {
  const services = createC4visualLspServices(context);
  const texts = new Map<string, string>();
  const markers = new Map<string, number[]>();
  for (const [file, marked] of Object.entries(files)) {
    const { output, indices } = replaceIndices({ text: marked });
    texts.set(file, output);
    markers.set(file, indices);
  }
  const session = createWorkspaceSession({ shared: services.shared });
  await session.load(texts);
  const lsp = services.C4visual.lsp;

  const document = (file: string): LangiumDocument => {
    const found = services.shared.workspace.LangiumDocuments.getDocument(
      workspaceDocumentUri(file),
    );
    if (found === undefined) throw new Error(`no document ${file}`);
    return found;
  };
  const offset = (file: string, n: number): number => {
    const found = markers.get(file)?.[n];
    if (found === undefined) throw new Error(`no marker ${n} in ${file}`);
    return found;
  };
  const locate = (uri: string, range: Range): string => {
    const file = workspaceFilePath(URI.parse(uri)) ?? uri;
    const text = document(file).textDocument.getText(range);
    return `${file}:${range.start.line + 1} ${text}`;
  };
  const links = async (file: string, n: number) =>
    (await lsp.DefinitionProvider?.getDefinition(
      document(file),
      textDocumentPositionParams(document(file), offset(file, n)),
    )) ?? [];

  return {
    services,
    async definition(file, n = 0) {
      return (await links(file, n)).map((link) =>
        locate(link.targetUri, link.targetSelectionRange),
      );
    },
    async origins(file, n = 0) {
      return (await links(file, n)).map((link) =>
        link.originSelectionRange === undefined
          ? "(none)"
          : document(file).textDocument.getText(link.originSelectionRange),
      );
    },
    async references(file, n = 0, includeDeclaration = false) {
      const locations =
        (await lsp.ReferencesProvider?.findReferences(
          document(file),
          referenceParams(document(file), offset(file, n), includeDeclaration),
        )) ?? [];
      return locations.map((location) => locate(location.uri, location.range));
    },
    async completion(file, n = 0) {
      const list = await lsp.CompletionProvider?.getCompletion(
        document(file),
        textDocumentPositionParams(document(file), offset(file, n)),
      );
      return list?.items ?? [];
    },
    async hover(file, n = 0) {
      const hover = await lsp.HoverProvider?.getHoverContent(
        document(file),
        textDocumentPositionParams(document(file), offset(file, n)),
      );
      const contents = hover?.contents;
      return contents !== undefined && typeof contents === "object" && "value" in contents
        ? contents.value
        : undefined;
    },
    async prepareRename(file, n = 0) {
      try {
        const range = await lsp.RenameProvider?.prepareRename(
          document(file),
          textDocumentPositionParams(document(file), offset(file, n)),
        );
        return range === undefined ? undefined : document(file).textDocument.getText(range);
      } catch (error) {
        return error;
      }
    },
    async rename(file, newName, n = 0) {
      try {
        const position = textDocumentPositionParams(document(file), offset(file, n));
        return await lsp.RenameProvider?.rename(document(file), { ...position, newName });
      } catch (error) {
        return error;
      }
    },
    async write(file, marked) {
      const { output, indices } = replaceIndices({ text: marked });
      markers.set(file, indices);
      await session.update({ upsert: [[file, output]] });
    },
    async remove(file) {
      markers.delete(file);
      await session.update({ delete: [file] });
    },
  };
}
