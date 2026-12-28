import {
  CONTEXT_PACK_HEADER_ID,
  type ContextPack,
  contextPack,
  contextPackChunk,
  contextPackChunkJson,
  contextPackJson,
  contextPackMarkdown,
} from "@c4visual/context-pack";
import { type Locale, locales } from "@c4visual/i18n";
import type { CompanyModel } from "@c4visual/model";
import { z } from "zod";
import { McpToolError } from "../errors";
import { resolveElement } from "../search";
import * as out from "./output";
import { defineTool, refArgument, refOf } from "./tool";

/** The formats of the pack (ADR-0013 update 2026-11-28). */
const FORMATS = ["markdown", "json"] as const;

/** The successful get_context_pack result, also registered as its MCP output schema. */
export const GetContextPackOutputSchema = z.strictObject({
  ...out.refFields,
  locale: z.enum(locales).describe("The language of the pack's labels."),
  format: z.enum(FORMATS),
  chunk: z
    .string()
    .optional()
    .describe("The chunk's id ('header' or an element key), when one chunk was asked for."),
  text: z
    .string()
    .describe(
      "The pack, or the one chunk, in the format: the same bytes for the same commit and locale.",
    ),
});

export type GetContextPackOutput = z.infer<typeof GetContextPackOutputSchema>;

export const getContextPackTool = defineTool({
  name: "get_context_pack",
  title: "Get AI context pack",
  description: [
    "Returns the AI context pack: the company's business data model as one deterministic text, a header chunk (company, currency, fiscal year start, language, commit, the list of chunks) and one chunk per Stammdaten object, fact (transaction data with fields) and KPI, with their meaning, fields, code lists, grain, dimensions, definitions, data links and origins, and per fact and system that stores it a physical chunk for SQL: the dialect-quoted FROM, one LEFT JOIN line per role with the derived join predicate, the columns with their business meaning, the date columns and each KPI's aggregate expression and WHERE fragment (or 'not derivable'; without a SQL dialect the column pairs only); where there are documents, one chunk 'documents' with their names, kinds and places, no texts and no state (get_document has both). Load it into your context before writing reports, queries or explanations, so the agreed meaning is used instead of a guess. Only declared meaning, never data records, samples or counts.",
    "Without `chunk` it returns the whole pack; with `chunk` one chunk: 'header', an element key or id from the header's list (e.g. 'measure:nettoumsatz', 'data:kunde' or 'nettoumsatz') or a physical chunk's id 'physical:<fact key>@<system key>' (e.g. 'physical:data:rechnungsposition@element:erp'), or 'documents'. `format` is 'markdown' (default: a heading per chunk, keys in backticks) or 'json' (the chunks with id, kind, title, locale-independent data and their markdown). `locale` ('de' or 'en') sets the labels; names and declared texts stay as the files write them.",
    "Returns { ref, commit?, locale, format, chunk?, text }: text = the pack or the chunk in the format, byte-identical for the same commit and locale.",
    'Example: get_context_pack {"chunk":"nettoumsatz"} -> {"ref":"main","commit":"…","locale":"de","format":"markdown","chunk":"measure:nettoumsatz","text":"## Kennzahl: Nettoumsatz\\n\\n`measure:nettoumsatz`\\n\\n- **Definition:** Fakturierter Nettowert nach Gutschriften.\\n…"}',
  ].join("\n"),
  input: {
    ref: refArgument,
    chunk: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "One chunk instead of the whole pack: 'header', a Stammdaten, fact or KPI key or id, e.g. 'measure:nettoumsatz', or a physical chunk's id, e.g. 'physical:data:rechnungsposition@element:erp'.",
      ),
    format: z.enum(FORMATS).optional().describe("'markdown' (default) or 'json'."),
    locale: z
      .enum(locales)
      .optional()
      .describe("The language of the labels, 'de' or 'en'. Default: the user's language."),
  },
  output: GetContextPackOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model } = compiled.result;
    const locale = args.locale ?? call.ctx.locale;
    const format = args.format ?? "markdown";
    const pack = packOf(model, locale, compiled.commit);
    if (args.chunk === undefined) {
      const text = format === "json" ? contextPackJson(pack) : contextPackMarkdown(pack);
      return { ...refOf(compiled), locale, format, text };
    }
    const chunk = contextPackChunk(pack, chunkId(model, pack, args.chunk));
    // `chunkId` answers only ids the pack has.
    if (chunk === undefined) throw new Error(`no chunk ${args.chunk}`);
    const text = format === "json" ? contextPackChunkJson(chunk) : chunk.markdown;
    return { ...refOf(compiled), locale, format, chunk: chunk.id, text };
  },
});

/** The id of the chunk `reference` names: an id of the pack, or an element the pack has a chunk of. */
function chunkId(model: CompanyModel, pack: ContextPack, reference: string): string {
  if (reference === CONTEXT_PACK_HEADER_ID || contextPackChunk(pack, reference) !== undefined) {
    return reference;
  }
  const element = resolveElement(model, reference, {
    namespaces: ["data", "measure"],
    kinds: ["masterData", "transactionData", "measure"],
  });
  if (contextPackChunk(pack, element.key) === undefined) {
    throw new McpToolError("not_found", {
      key: "contextPackNoChunk",
      params: { key: element.key },
    });
  }
  return element.key;
}

const PACKS = new WeakMap<CompanyModel, Map<string, ContextPack>>();

/** The pack of a compiled model, built once per locale and commit (hosts cache compile results). */
function packOf(model: CompanyModel, locale: Locale, commit: string | undefined): ContextPack {
  let packs = PACKS.get(model);
  if (packs === undefined) {
    packs = new Map();
    PACKS.set(model, packs);
  }
  const key = `${locale} ${commit ?? ""}`;
  let pack = packs.get(key);
  if (pack === undefined) {
    pack = contextPack(model, { locale, ...(commit === undefined ? {} : { commit }) });
    packs.set(key, pack);
  }
  return pack;
}
