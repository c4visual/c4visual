// What the program makes of the parts of a file (#661): the server's addresses in the pages, batches of a sensible size, and no trust in
// what the reading process says.
import type {
  DocumentBatch,
  DocumentPageInput,
  KnowledgePictureAnswer,
} from "@c4visual/api-contract";
import { expect, test } from "vitest";
import { documentParts } from "../src/jobs/document";
import type { JobContext } from "../src/jobs/job";

const NAME = "a".repeat(64);
const HASH = "b".repeat(64);

function job(answer: KnowledgePictureAnswer = { hash: HASH }) {
  const batches: DocumentBatch[] = [];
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
    batch: async (batch) => void batches.push(batch as DocumentBatch),
  };
  return { part: documentParts(context), batches, pictures };
}

const page = (number: number, text: string, more: object = {}) => ({
  page: {
    ...{ number, kind: "page", below: null, title: null, tables: 0, lost: [] },
    text,
    ...more,
  },
});
const data = Buffer.from("a picture").toString("base64");

test("a picture goes to the server first, and its page names it by the server's address", async () => {
  const { part, batches, pictures } = job();
  await part({ picture: NAME, data });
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
  await part({ picture: NAME, data });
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
  const sizes = (batches: readonly DocumentBatch[]) =>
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
  ["a page beyond the limit", page(400_001, "x")],
  ["a page of a zip without its path", page(1, "x", { kind: "entry" })],
  ["a reason nobody knows", { problem: "because" }],
  ["a picture without a proper name", { picture: "../x", data }],
  ["nothing at all", null],
])("%s from the reading process ends the job", async (_, value) => {
  const { part, batches } = job();
  await expect(part(value)).rejects.toMatchObject({ reason: "error" });
  expect(batches).toEqual([]);
});

test("what is missing somewhere in the file goes with its first pages, and a picture keeps its text", async () => {
  const { part, batches } = job();
  await part({ lost: [{ code: "footnote", count: 2 }] });
  await part({ picture: NAME, data });
  for (let number = 1; number <= 51; number++)
    await part(page(number, number === 1 ? `Vor ![Maske \\[1\\]](picture:${NAME}) nach` : "x"));
  await part({ total: 51 });
  expect(batches[0]).toMatchObject({ lost: [{ code: "footnote", count: 2 }] });
  expect(batches[1]).not.toHaveProperty("lost");
  expect(batches[0]).toMatchObject({
    pages: expect.arrayContaining([
      expect.objectContaining({ text: `Vor ![Maske \\[1\\]](picture:${HASH}) nach` }),
    ]),
  });
});
