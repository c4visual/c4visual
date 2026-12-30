/**
 * The documents of an element as get_process_journey and get_element name them (ADR-0049, ADR-0013 update 2026-12-28): each
 * once, with how its text stands in the version that was read. The state comes from the host's records; a host
 * without records answers `unknown`.
 */
import {
  type CompanyModel,
  DOCUMENT_KINDS,
  type DocumentKey,
  documentsByElement,
  type ModelDocument,
  type ModelElement,
} from "@c4visual/model";
import { z } from "zod";
import type { McpCompiled, McpDocumentStanding } from "../context";
import * as out from "../tools/output";
import type { ToolCall } from "../tools/tool";

/** `McpDocumentState`, and what stands in its place where there is no text here or no record. */
export const documentState = z.enum([
  "approved",
  "taken-over",
  "proposed",
  "elsewhere",
  "no-text",
  "unknown",
]);

export const documentKind = z.enum(DOCUMENT_KINDS);

/** Beside an approval that nobody gave (ADR-0049, update 2026-12-30). */
export const demoApproval = out.flag.describe(
  "The approval came with the demo company (Beispielunternehmen): no person gave it, so say that when you name it.",
);

/** The address of a page of the app. */
export const appPage = z.string().optional();

export const DocumentsOutputSchema = z
  .array(
    z.strictObject({
      document: out.key.describe("Pass it to get_document for the text."),
      kind: documentKind.optional(),
      steps: z
        .array(z.string())
        .optional()
        .describe("Ids of the steps it describes; absent: the element as a whole."),
      whole: out.flag.describe("Beside `steps`: it describes the whole process too."),
      state: documentState.describe(
        "approved: by its department; every other state is something to tell your user (get_document explains them).",
      ),
      changed: out.flag.describe("Something it describes has changed since (get_document: what)."),
      demo: demoApproval,
      url: z.string().optional().describe("Where it is kept, for `elsewhere`."),
      page: appPage.describe("Its page in the app, where a person reads it and reports a mistake."),
    }),
  )
  .optional();

export type DocumentsOutput = NonNullable<z.infer<typeof DocumentsOutputSchema>>;

interface Described {
  readonly document: ModelDocument;
  readonly steps: readonly string[];
  readonly whole: boolean;
}

/** The documents of `element`, by key, with the steps each describes; a document stands for itself. */
function describing(model: CompanyModel, element: ModelElement): Described[] {
  if (element.kind === "document") return [{ document: element, steps: [], whole: true }];
  const lines = Map.groupBy(documentsByElement(model)[element.key] ?? [], (line) => line.document);
  return [...lines].map(([key, found]) => ({
    document: model.elements[key] as ModelDocument,
    steps: found.flatMap(({ step }) => step ?? []),
    whole: found.some(({ step }) => step === undefined),
  }));
}

/** How the texts of `documents` stand, from the host's records; it is not asked where none has a text. */
export async function statesOf(
  { ctx }: ToolCall,
  { ref, commit }: McpCompiled,
  documents: readonly ModelDocument[],
  tool: string,
): Promise<ReadonlyMap<DocumentKey, McpDocumentStanding> | undefined> {
  if (commit === undefined || documents.every(({ content }) => content === undefined))
    return undefined;
  try {
    return await ctx.documentStates?.(ref, commit);
  } catch (error) {
    ctx.onError?.(error, tool);
    return undefined;
  }
}

export const standingOutput = (document: ModelDocument, standing?: McpDocumentStanding) => ({
  state: textState(document) ?? standing?.state ?? ("unknown" as const),
  ...(standing?.changed === true ? { changed: true as const } : {}),
  ...(standing?.demo === true ? { demo: true as const } : {}),
});

/**
 * The documents of `element`, or `undefined` without any: then nothing is asked of the host and the answer does not grow. Records that
 * cannot be read make the state `unknown` and are logged: they never cost the rest of an answer that needs none of them.
 */
export async function documentsOutput(
  call: ToolCall,
  compiled: McpCompiled,
  element: ModelElement,
  tool: string,
): Promise<DocumentsOutput | undefined> {
  const { ctx } = call;
  const { ref } = compiled;
  const found = describing(compiled.result.model, element);
  if (found.length === 0) return undefined;
  const states = await statesOf(
    call,
    compiled,
    found.map(({ document }) => document),
    tool,
  );
  return found.map(({ document, steps, whole }) => {
    const standing = states?.get(document.key);
    const page = ctx.appPage?.(ref, document.key);
    return {
      document: document.key,
      ...(document.documentKind === undefined ? {} : { kind: document.documentKind }),
      ...(steps.length === 0 ? {} : { steps: [...steps] }),
      ...(steps.length > 0 && whole ? { whole: true as const } : {}),
      ...standingOutput(document, standing),
      ...(document.url === undefined ? {} : { url: document.url }),
      ...(page === undefined ? {} : { page }),
    };
  });
}

/** What the model alone says about a document without a text here; `undefined` for one with a text. */
export function textState(document: ModelDocument): "elsewhere" | "no-text" | undefined {
  if (document.content !== undefined) return undefined;
  return document.url === undefined ? "no-text" : "elsewhere";
}
