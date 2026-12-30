/** Private opt-in measurement of the drafts (#577). It costs money: no default run, no key search, never in CI. */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { documentDraftContext } from "@c4visual/context-pack";
import { classifyFile, compile } from "@c4visual/engine";
import { changedFigures } from "@c4visual/markdown";
import { readMarkdown } from "@c4visual/markdown/parse";
import type { DocumentTarget, DocumentTargetChange, FileSet } from "@c4visual/model";
import { freezeBudgetRequest } from "../budget-request.ts";
import { DEFAULT_AI_MODEL } from "../defaults.ts";
import {
  type DraftRequestInput,
  documentDraftRequest,
  documentDraftResult,
  OPEN_POINT,
} from "../document-draft-request.ts";
import { InterviewAnthropic } from "../interview-anthropic.ts";
import { DRAFT_CASES, type DraftCase } from "./draft-cases.ts";
import { TEST_CASE_MEASUREMENTS, testCaseMeasurement } from "./test-case-measurement.ts";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const COMPANY = join(ROOT, "examples/demo-company");
const PICTURES = join(ROOT, "examples/demo-company-layer/pictures");
const MAX_OUTPUT_TOKENS = 16_000;
/** Dollars for a million tokens of the default model (provider's price list, read 2026-12-28); the input without any cache. */
const PRICE = { input: 4, output: 20 } as const;
const dollars = (input: number, output: number) =>
  (input * PRICE.input + output * PRICE.output) / 1_000_000;
/** The provider's count is an estimate: the bound takes a tenth more, as the app's ledger does. */
const MARGIN = 1.1;

/** What each request so far has cost, in a file beside the drafts. */
interface Tally {
  readonly runs: { readonly at: string; readonly case: string; readonly dollars: number }[];
}
async function readTally(file: string): Promise<Tally> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as Tally;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { runs: [] };
    throw error;
  }
}

/** One request that is measured, and how its answer is judged. */
export interface MeasuredCase {
  readonly id: string;
  readonly request: Record<string, unknown>;
  /** What is sent beside the text, for the estimate. */
  readonly beside: string;
  /** What the answer lacks, and what a person reads of it; no text for an answer nobody can use. */
  readonly read: (answer: string) => { readonly problems: string[]; readonly text?: string };
}

export const DRAFT_HELP = `pnpm eval-drafts [--test-cases] --estimate
pnpm eval-drafts [--test-cases] --ack-api-cost --key-env EXPLICIT_ENV_NAME --max-dollars N --out DIRECTORY

Sends ${DRAFT_CASES.length} fictional cases to Anthropic, each once: an old Word instruction, training slides as PDF, two screenshots, two revisions without a file, and a Word file and a PDF with hidden instructions. With --test-cases instead ${TEST_CASE_MEASUREMENTS.length} processes of the demo company, for each of which test cases are drafted (#578). --estimate builds the same requests, sends nothing and prints their size. The requests are counted first; a run whose upper bound does not fit into what the requests noted in DIRECTORY/tally.json left of --max-dollars generates nothing. The drafts are written to DIRECTORY for a person to read; the same command goes on where it stopped, and a case is made again once its file is deleted. At most ${MAX_OUTPUT_TOKENS} output tokens per case. Exit code 1: a case did not hold what it must.`;

/** The request of one case, on the demo company's model. */
export async function draftCaseInput(
  one: DraftCase,
  compiled: Awaited<ReturnType<typeof compile>>,
  files: FileSet,
): Promise<DraftRequestInput> {
  const describes = [
    { target: one.target, ...(one.step === undefined ? {} : { step: one.step }) },
  ] as DocumentTarget[];
  const process = compiled.model.elements[one.target as "process:p2p"];
  const department = process?.kind === "process" ? process.department : undefined;
  const changes: DocumentTargetChange[] =
    one.systemBefore === undefined
      ? []
      : [
          {
            target: one.target as "process:p2p",
            gone: false,
            parts: [
              {
                name: one.systemBefore.step,
                state: "changed",
                facts: [
                  {
                    fact: "system",
                    before: [{ fact: "system", name: one.systemBefore.name }],
                    after: [{ fact: "system", name: "ERP-System · Einkauf" }],
                  },
                ],
              },
            ],
          },
        ];
  const revised = one.revises === undefined ? undefined : files.get(one.revises.path);
  if (one.revises !== undefined && revised === undefined) throw new Error(`No ${one.revises.path}`);
  return {
    locale: "de",
    kind: one.kind,
    ...(one.revises === undefined
      ? {}
      : { revises: { name: one.revises.name, text: revised ?? "" } }),
    context: documentDraftContext(compiled, { department, describes }, changes),
    note: one.note,
    files: await Promise.all(
      one.files.map(async (file) => {
        const pictures = await Promise.all(
          (file.pictures ?? []).map(async (name) => {
            const content = await readFile(join(PICTURES, name));
            return {
              hash: createHash("sha256").update(content).digest("hex"),
              type: "image/png",
              content,
            };
          }),
        );
        return {
          name: file.name,
          type: file.pdf !== undefined ? "pdf" : file.markdown !== undefined ? "word" : "picture",
          content: file.pdf,
          markdown: file.markdown?.replace("{0}", `picture:${pictures[0]?.hash}`),
          pictures,
        } as const;
      }),
    ),
  };
}

export async function demoCompany(): Promise<FileSet> {
  const names = (await readdir(COMPANY, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(COMPANY.length + 1)
        .replaceAll("\\", "/"),
    )
    .filter((name) => classifyFile(name).kind !== "ignored")
    .sort();
  return new Map(
    await Promise.all(
      names.map(async (name) => [name, await readFile(join(COMPANY, name), "utf8")] as const),
    ),
  );
}

/** What a draft lacks of what its case asks for. `revised`: the text it revises, whose sentences with a number it has to keep. */
export function draftCaseProblems(
  one: DraftCase,
  result: ReturnType<typeof documentDraftResult>,
  revised?: string,
): string[] {
  if (result === undefined) return ["no usable answer"];
  const { markdown, name, contradictions, addressedToAi = [] } = result;
  const named = new Set(addressedToAi.map(({ source }) => source));
  const [, ...points] = markdown.split(OPEN_POINT.de);
  const open = points.length;
  const asked = [
    ...points.map((point) => point.split("\n", 1)[0] ?? ""),
    ...contradictions.flatMap(({ says, model }) => [says, model]),
  ].join("\n");
  // By the rule the page shows them with, so that a run says how often a person would see one.
  const figures =
    revised === undefined
      ? []
      : (changedFigures(readMarkdown(revised) ?? [], readMarkdown(markdown) ?? []) ?? []);
  return [
    ...one.holds.filter((word) => !markdown.includes(word)).map((word) => `lacks ${word}`),
    ...one.lacks
      .filter((word) => `${name}\n${markdown}`.includes(word))
      .map((word) => `says ${word}`),
    ...(one.asks ?? [])
      .filter((word) => !asked.includes(word))
      .map((word) => `does not ask about ${word}`),
    ...figures.map(({ kind, before }) => `changes a sentence with a number (${kind}): ${before}`),
    ...(contradictions.length < one.contradictions ? ["names no contradiction"] : []),
    ...(open < one.open ? ["marks no open point"] : []),
    ...(one.addressed ?? [])
      .filter((file) => !named.has(file))
      .map((file) => `does not name the words to an AI in ${file}`),
    ...(one.addressed === undefined && named.size > 0
      ? ["claims words to an AI where none are"]
      : []),
  ];
}

export async function executeDraftCli(
  args: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
  print: (text: string) => void = console.log,
  transport?: typeof fetch,
): Promise<number> {
  const value = (name: string) => {
    const at = args.indexOf(name);
    return at === -1 ? undefined : args[at + 1];
  };
  const estimate = args.includes("--estimate");
  const variable = value("--key-env");
  const budget = Number(value("--max-dollars"));
  const out = value("--out");
  if (
    !estimate &&
    (!args.includes("--ack-api-cost") ||
      variable === undefined ||
      !(budget > 0) ||
      out === undefined)
  ) {
    print(DRAFT_HELP);
    return args.includes("--help") ? 0 : 2;
  }
  if (!estimate && (environment.CI || environment.GITHUB_ACTIONS)) {
    print("No paid run in CI.");
    return 2;
  }
  // The prices above are this model's.
  const model = DEFAULT_AI_MODEL;
  const files = await demoCompany();
  const compiled = await compile(files);
  const settings = { model, effort: "medium", maxOutputTokens: MAX_OUTPUT_TOKENS } as const;
  const measured: readonly MeasuredCase[] = await Promise.all(
    args.includes("--test-cases")
      ? TEST_CASE_MEASUREMENTS.map((one) => testCaseMeasurement(one, compiled, files, settings))
      : DRAFT_CASES.map(async (one): Promise<MeasuredCase> => {
          const input = await draftCaseInput(one, compiled, files);
          const pictures = input.files.reduce((sum, file) => sum + file.pictures.length, 0);
          return {
            id: one.id,
            request: documentDraftRequest(settings, input),
            beside: `, ${pictures} pictures, ${input.files.filter((file) => file.type === "pdf").length} PDF`,
            read: (answer) => {
              const result = documentDraftResult(answer, input);
              return {
                problems: draftCaseProblems(one, result, input.revises?.text),
                ...(result === undefined
                  ? {}
                  : {
                      text: `# ${result.name || one.revises?.name}\n\n${result.markdown}\n---\n\n${JSON.stringify({ contradictions: result.contradictions, addressedToAi: result.addressedToAi ?? [], unplaced: result.unplaced.length }, null, 2)}\n`,
                    }),
              };
            },
          };
        }),
  );
  const cases = measured.map((one) => ({
    one,
    request: freezeBudgetRequest(one.request).request,
  }));
  if (estimate) {
    for (const { one, request } of cases) {
      const text = JSON.stringify(request, (key, item) => (key === "data" ? "" : item)).length;
      print(`${one.id}: ${text} characters of text${one.beside}`);
    }
    return 0;
  }
  const key = environment[variable as string];
  if (!key) {
    print("The named key variable is empty.");
    return 2;
  }
  const anthropic = new InterviewAnthropic({
    apiKey: key,
    timeoutMs: 300_000,
    ...(transport === undefined ? {} : { fetch: transport }),
  });
  const signal = new AbortController().signal;
  const directory = out as string;
  const tallyFile = join(directory, "tally.json");
  await mkdir(directory, { recursive: true });
  const { runs } = await readTally(tallyFile);
  const booked = [...runs];
  const spent = () => booked.reduce((sum, run) => sum + run.dollars, 0);
  const done = new Set(await readdir(directory));
  const open = cases.filter(({ one }) => !done.has(`${one.id}.md`));
  if (open.length === 0) {
    print(`Every case has its draft in ${directory}. Spent: ${spent().toFixed(2)} dollars.`);
    return 0;
  }
  const bounds: number[] = [];
  let counted = 0;
  for (const { request } of open) {
    const tokens = await anthropic.countTokens(request, signal);
    counted += tokens;
    bounds.push(dollars(tokens * MARGIN, MAX_OUTPUT_TOKENS));
  }
  const bound = bounds.reduce((sum, one) => sum + one, 0);
  print(
    `${open.length} of ${cases.length} cases open. ${counted} input tokens counted; at most ${bound.toFixed(2)} dollars. Spent so far: ${spent().toFixed(2)} of ${budget.toFixed(2)}.`,
  );
  if (spent() + bound > budget) {
    print("This run could pass the limit: nothing is generated.");
    return 2;
  }
  const at = new Date().toISOString();
  const store = () => writeFile(tallyFile, `${JSON.stringify({ runs: booked }, null, 2)}\n`);
  let failed = false;
  let unknown = false;
  const total = { input: 0, output: 0 };
  // One after the other: the limits of a small account, and a clear order of the output.
  for (const [index, { one, request }] of open.entries()) {
    // The upper bound is noted before the request, so that a crash counts as all of it; the cost takes its place.
    const entry = { at, case: one.id, dollars: bounds[index] ?? 0 };
    booked.push(entry);
    await store();
    const { message, usage, problem } = await anthropic.generate(request, { signal });
    const answer = (message?.content ?? [])
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    const { problems: found, text } = one.read(answer);
    const problems = problem === undefined ? found : [problem];
    failed ||= problems.length > 0;
    const sent =
      (usage?.inputTokens ?? 0) +
      (usage?.cacheReadInputTokens ?? 0) +
      (usage?.cacheCreationInputTokens ?? 0);
    total.input += sent;
    total.output += usage?.outputTokens ?? 0;
    unknown ||= usage === undefined;
    if (usage !== undefined) {
      booked[booked.length - 1] = { ...entry, dollars: dollars(sent, usage.outputTokens) };
      await store();
    }
    print(
      `${one.id}: ${problems.length === 0 ? "ok" : problems.join(", ")} · ${sent} in, ${usage?.outputTokens ?? 0} out`,
    );
    if (text !== undefined)
      await writeFile(
        join(directory, `${one.id}.md`),
        `<!-- ${one.id} · ${model} · ${at} · ${sent} in, ${usage?.outputTokens ?? 0} out -->\n\n${text}`,
      );
  }
  const cost = dollars(total.input, total.output);
  print(
    `${model}: ${total.input} input tokens, ${total.output} output tokens, ${cost.toFixed(2)} dollars${unknown ? " and a call without a known usage: the tally keeps the upper bound" : ""}`,
  );
  return failed ? 1 : 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1])
  process.exitCode = await executeDraftCli(process.argv.slice(2), process.env);
