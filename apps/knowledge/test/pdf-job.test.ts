// What the program makes of the parts of a PDF file (#661): the server's addresses in the pages, batches of a sensible size, and no trust in
// what the reading process says.
import type { KnowledgePictureAnswer, PdfBatch, PdfPage } from "@c4visual/api-contract";
import { expect, test } from "vitest";
import type { JobContext } from "../src/jobs/job";
import { pdfParts } from "../src/jobs/pdf";

const NAME = "a".repeat(64);
const HASH = "b".repeat(64);

function job(answer: KnowledgePictureAnswer = { hash: HASH }) {
  const batches: PdfBatch[] = [];
  const pictures: string[] = [];
  const context: JobContext = {
    next: 1,
    signal: new AbortController().signal,
    input: () => Promise.reject(new Error("not here")),
    nextStep: () => Promise.reject(new Error("not here")),
    picture: async (bytes) => {
      pictures.push(Buffer.from(bytes).toString());
      return answer;
    },
    batch: async (batch) => void batches.push(batch as PdfBatch),
  };
  return { part: pdfParts(context), batches, pictures };
}

const page = (number: number, text: string, more: Partial<PdfPage> = {}) => ({
  page: { ...{ number, chapter: null, title: null, tables: 0, lost: [] }, text, ...more },
});
const png = Buffer.from("a picture").toString("base64");

test("a picture goes to the server first, and its page names it by the server's address", async () => {
  const { part, batches, pictures } = job();
  await part({ picture: NAME, png });
  await part(page(1, `Davor\n\n![](picture:${NAME})\n\nDanach`));
  await part({ total: 1 });
  expect(pictures).toEqual(["a picture"]);
  expect(batches).toEqual([
    { pages: [page(1, `Davor\n\n![](picture:${HASH})\n\nDanach`).page] },
    { total: 1 },
  ]);
});

test("a picture the server does not keep leaves the page, which says so", async () => {
  const { part, batches } = job({ lost: "dimensions" });
  await part({ picture: NAME, png });
  const other = "c".repeat(64);
  await part(page(1, `Davor\n\n![](picture:${NAME})\n\nDanach\n\n![](picture:${other})`));
  await part({ total: 1 });
  expect(batches[0]).toEqual({
    pages: [
      {
        ...page(1, "Davor\n\nDanach").page,
        lost: [
          { code: "picture-too-large", count: 1 },
          { code: "picture-missing", count: 1 },
        ],
      },
    ],
  });
});

test("pages go in batches by number and by size, and what a file was refused for goes alone", async () => {
  const many = job();
  for (let number = 1; number <= 120; number++) await many.part(page(number, "kurz"));
  await many.part({ total: 120 });
  const sizes = (batches: readonly PdfBatch[]) =>
    batches.map((batch) => ("pages" in batch ? batch.pages.length : batch));
  expect(sizes(many.batches)).toEqual([50, 50, 20, { total: 120 }]);
  const long = job();
  for (let number = 1; number <= 3; number++) await long.part(page(number, "x".repeat(700_000)));
  await long.part({ total: 3 });
  expect(sizes(long.batches)).toEqual([1, 1, 1, { total: 3 }]);
  const refused = job();
  await refused.part({ problem: "restricted" });
  expect(refused.batches).toEqual([{ problem: "restricted" }]);
});

test.each([
  ["an unknown field", { ...page(1, "x"), more: 1 }],
  ["a page beyond the limit", page(5001, "x")],
  ["a reason nobody knows", { problem: "because" }],
  ["a picture without a proper name", { picture: "../x", png }],
  ["nothing at all", null],
])("%s from the reading process ends the job", async (_, value) => {
  const { part, batches } = job();
  await expect(part(value)).rejects.toMatchObject({ reason: "error" });
  expect(batches).toEqual([]);
});
