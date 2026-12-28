import {
  DOCUMENT_FACT_KINDS,
  type DocumentFact,
  type DocumentTargetChange,
  describedTarget,
  type ModelDocument,
  replacePictures,
} from "@c4visual/model";
import { z } from "zod";
import type { McpCompiled } from "../context";
import { McpToolError } from "../errors";
import { appPage, documentKind, documentState, textState } from "../format/documents";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import {
  cursorArgument,
  DOCUMENT_TEXT_NOTE,
  defineTool,
  refArgument,
  refOf,
  type ToolCall,
} from "./tool";

/** The most characters of a text in one answer; a longer one comes in parts, cut at the end of a line. */
export const DOCUMENT_PART_LENGTH = 20_000;

/** The successful get_document result, also registered as its MCP output schema. */
export const GetDocumentOutputSchema = z.strictObject({
  ...out.refFields,
  document: out.key,
  kind: documentKind.optional(),
  department: out.key
    .optional()
    .describe("The department that owns it and approves its text; absent: IT, for the catalog."),
  state: documentState.describe(
    "approved: by the department that owns it (IT for a guide to a system); taken-over: in use, not approved by it; proposed: only a proposal has this text; elsewhere: kept in another system, at `url`; no-text: its file is missing or unreadable; unknown: this host has no records.",
  ),
  at: z.string().optional().describe("When the text was approved or taken over."),
  confirmedAt: z
    .string()
    .optional()
    .describe("When somebody last confirmed, after that, that the text still holds."),
  version: z
    .strictObject({ commit: z.string(), at: z.string() })
    .optional()
    .describe("The commit this text came with, and its date."),
  describes: z
    .array(
      z.strictObject({
        target: out.key,
        step: z.string().optional().describe("The step id; absent: the whole element."),
        changed: out.flag,
        page: appPage.describe("The process's page in the app, at the step."),
      }),
    )
    .describe(
      "The processes, steps, systems, modules and interfaces it describes. Empty: none, so nobody can tell whether the text is outdated.",
    ),
  changes: z
    .array(
      z.strictObject({
        target: out.key,
        step: z.string().optional(),
        gone: out.flag.describe("The element itself is no more."),
        parts: z.array(
          z.strictObject({
            step: z.string().optional(),
            name: z.string(),
            state: z.enum(["changed", "added", "gone"]),
            facts: z
              .array(
                z.strictObject({
                  fact: z.enum(DOCUMENT_FACT_KINDS),
                  before: z.array(z.string()),
                  after: z.array(z.string()),
                }),
              )
              .optional(),
          }),
        ),
      }),
    )
    .optional()
    .describe(
      "What is different since the text was approved, taken over or confirmed: per step (or for the element itself) the facts before and now, by name.",
    ),
  openReports: z
    .union([
      z.literal("unknown"),
      z.strictObject({ count: out.count, latest: z.string().optional() }),
    ])
    .optional()
    .describe(
      "Open reports of readers that something is wrong or missing in it, and the day of the last one; never their texts. Absent: this version (a snapshot, a commit) takes none.",
    ),
  page: appPage.describe(
    "Its page in the app, where a person reads it and, on main, a scenario or a proposal, reports a mistake.",
  ),
  url: z.string().optional().describe("Where it is kept, for `elsewhere`."),
  length: out.count.optional().describe("Characters of the whole text."),
  text: z
    .string()
    .optional()
    .describe("Markdown, from `cursor` on. A picture stands as its description: ![description]."),
  nextCursor: z.string().optional().describe("The text goes on: pass it as `cursor`."),
  names: out.names,
});

export type GetDocumentOutput = z.infer<typeof GetDocumentOutputSchema>;

export const getDocumentTool = defineTool({
  name: "get_document",
  title: "Get document",
  description: [
    "Returns the text of a document (a work instruction or a test case of a department, a guide to a system) and whether it can be relied on: approved or not, what of the steps and systems it describes has changed since, and how many reports of readers are open.",
    "`document` is a document key or id, e.g. 'document:einkauf.bestellen'. Find it at the step: get_process_journey names the documents of a process and its steps. For the documents of a step's system or module call get_element with that key, for those of a called process (`calls`) get_process_journey with it; by name, search_elements kinds=['document'].",
    `${DOCUMENT_TEXT_NOTE} Tell your user first, before any advice, when \`state\` is not \`approved\`, when there are \`changes\` and when \`openReports\` counts any or is unknown. You cannot report a mistake or a gap yourself: give your user \`page\`, where a person reports it.`,
    "Returns { ref, commit?, document, kind?, department?, state, at?, confirmedAt?, version?, describes, changes?, openReports?, page?, url?, length?, text?, nextCursor?, names }: state = see its schema; for elsewhere give your user the address `url`, for no-text list_diagnostics says why, a local folder knows neither state nor reports (unknown); a long text comes in parts, get the next one with `cursor`.",
    'Example: get_document {"document":"einkauf.bestellen"} -> {"document":"document:einkauf.bestellen","kind":"work_instruction","department":"org:einkauf","state":"approved","at":"2027-03-01T08:00:00.000Z","describes":[{"target":"process:p2p","step":"bestellen","changed":true}],"changes":[{"target":"process:p2p","step":"bestellen","parts":[{"step":"bestellen","name":"Bestellen","state":"changed","facts":[{"fact":"system","before":["Altes ERP"],"after":["ERP"]}]}]}],"openReports":{"count":0},"text":"# Bestellen\\n…",…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    document: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe("Document key or id, e.g. 'document:einkauf.bestellen' or 'einkauf.bestellen'."),
    cursor: cursorArgument,
  },
  output: GetDocumentOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const document = resolveElement(model, args.document, {
      namespaces: ["document"],
    }) as ModelDocument;
    const { ref, commit } = compiled;
    const { ctx } = call;
    const [record, text] = await Promise.all([
      commit === undefined ? undefined : ctx.documentRecord?.(ref, commit, document),
      readText(call, compiled, document),
    ]);
    const changes = record?.changes ?? [];
    const page = ctx.appPage?.(ref, document.key);
    const reports = record === undefined ? ("unknown" as const) : record.reports;
    const body = {
      document: document.key,
      ...(document.documentKind === undefined ? {} : { kind: document.documentKind }),
      ...(document.department === undefined ? {} : { department: document.department }),
      state: textState(document) ?? record?.state ?? ("unknown" as const),
      ...(record?.at === undefined ? {} : { at: record.at }),
      ...(record?.confirmedAt === undefined ? {} : { confirmedAt: record.confirmedAt }),
      ...(record?.version === undefined
        ? {}
        : { version: { commit: record.version.commit, at: record.version.at } }),
      describes: document.describes.flatMap((line) => {
        const element = describedTarget(model, document, line);
        if (element === undefined) return [];
        const { step } = line;
        const at =
          element.kind === "process" ? ctx.appPage?.(ref, element.key, line.step) : undefined;
        return [
          {
            target: element.key,
            ...(step === undefined ? {} : { step }),
            ...(changes.some((change) => change.target === element.key && change.step === step)
              ? { changed: true as const }
              : {}),
            ...(at === undefined ? {} : { page: at }),
          },
        ];
      }),
      ...(changes.length === 0 ? {} : { changes: changes.map(changeOutput) }),
      ...(reports === undefined ? {} : { openReports: reports }),
      ...(page === undefined ? {} : { page }),
      ...(document.url === undefined ? {} : { url: document.url }),
    };
    return {
      ...refOf(compiled),
      ...body,
      ...(text === undefined ? {} : partOf(text, document.content ?? "", args.cursor)),
      names: namesOf(model, body),
    };
  },
});

/** The text at the commit the model was compiled from, each picture as its description. */
async function readText(
  call: ToolCall,
  { ref, commit }: McpCompiled,
  document: ModelDocument,
): Promise<string | undefined> {
  if (document.file === undefined || document.content === undefined) return undefined;
  const file = await call.ctx.readFile(commit ?? ref, document.file);
  if (file === undefined || file.content === null) return undefined;
  return replacePictures(file.content, ({ alt, title }) => `![${alt}]${title}`);
}

/** The part of `text` a cursor names. It holds the text's content id, so parts of two versions are never put together. */
function partOf(text: string, content: string, cursor: string | undefined) {
  const id = content.slice(0, 12);
  let start = 0;
  if (cursor !== undefined) {
    const [of, offset = "", ...more] = cursor.split(".");
    start = /^[1-9][0-9]{0,8}$/.test(offset) ? Number(offset) : text.length;
    if (of !== id || more.length > 0 || start >= text.length) {
      throw new McpToolError("invalid_cursor", { key: "invalidCursorDocument" });
    }
  }
  const end = endOfPart(text, start);
  return {
    length: text.length,
    text: text.slice(start, end),
    ...(end < text.length ? { nextCursor: `${id}.${end}` } : {}),
  };
}

/** After the last line that fits, or inside a line longer than half a part, never inside a character. */
function endOfPart(text: string, start: number): number {
  const most = start + DOCUMENT_PART_LENGTH;
  if (most >= text.length) return text.length;
  const line = text.lastIndexOf("\n", most - 1) + 1;
  if (line > start + DOCUMENT_PART_LENGTH / 2) return line;
  const before = text.charCodeAt(most - 1);
  return before >= 0xd800 && before <= 0xdbff ? most - 1 : most;
}

function changeOutput({ target, step, gone, parts }: DocumentTargetChange) {
  return {
    target,
    ...(step === undefined ? {} : { step }),
    ...(gone ? { gone: true as const } : {}),
    parts: parts.map((part) => ({
      ...(part.step === undefined ? {} : { step: part.step }),
      name: part.name,
      state: part.state,
      ...(part.facts.length === 0
        ? {}
        : {
            facts: part.facts.map(({ fact, before, after }) => ({
              fact,
              before: before.map(factText),
              after: after.map(factText),
            })),
          }),
    })),
  };
}

/** The fact's name or value; one without either (done by hand) stands as its kind. */
const factText = ({ fact, name, key }: DocumentFact) => name ?? key ?? fact;
