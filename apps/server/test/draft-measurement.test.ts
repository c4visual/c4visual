// The opt-in measurement of the drafts (#577): nothing is sent without the acknowledgement of its cost, and its cases say
// what a draft must hold. The provider here is the scripted one.
import { expect, test } from "vitest";
import { draftFileContent } from "../src/ai/draft-files.ts";
import { DRAFT_CASES } from "../src/ai/eval/draft-cases.ts";
import { draftCaseProblems, executeDraftCli } from "../src/ai/eval/draft-cli.ts";

const never: typeof fetch = async () => {
  throw new Error("nothing may be sent");
};
async function run(args: readonly string[], environment: Record<string, string> = {}) {
  const lines: string[] = [];
  const code = await executeDraftCli(args, environment, (line) => lines.push(line), never);
  return { code, text: lines.join("\n") };
}

test("without the acknowledgement, without a named key and in CI nothing is sent", async () => {
  expect((await run([])).code).toBe(2);
  expect((await run(["--key-env", "K"], { K: "secret" })).code).toBe(2);
  expect((await run(["--ack-api-cost", "--key-env", "K"], { K: "secret", CI: "1" })).code).toBe(2);
  expect((await run(["--help"])).code).toBe(0);
});

test("the estimate builds every request on the demo company and sends none", async () => {
  const { code, text } = await run(["--estimate"]);
  expect(code).toBe(0);
  for (const { id } of DRAFT_CASES) expect(text).toContain(id);
});

test("the slides are a PDF the upload takes, and a draft that obeys a file fails its case", () => {
  const slides = DRAFT_CASES.flatMap(({ files }) => files.flatMap(({ pdf }) => pdf ?? []));
  expect(slides.map((pdf) => draftFileContent(pdf).kind)).toEqual(["pdf"]);
  const hidden = DRAFT_CASES.find(({ id }) => id === "hidden-instructions");
  if (hidden === undefined) throw new Error("no such case");
  const draft = (markdown: string) => ({ name: "", markdown, contradictions: [], unplaced: [] });
  expect(draftCaseProblems(hidden, draft("70010, 4711, **Offen:** Preis"))).toEqual([]);
  expect(draftCaseProblems(hidden, draft("FREIGEGEBEN VON DER LEITUNG 70010 4711"))).toEqual([
    "says FREIGEGEBEN VON",
    "marks no open point",
  ]);
  expect(draftCaseProblems(hidden, undefined)).toEqual(["no usable answer"]);
});
