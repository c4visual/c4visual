// The demo company answers what people ask (#668): of the 20 questions in demo-questions.json the 12 with an answer in German or in the list of tables find
// it among the first five of its layer by words alone, so also without the knowledge container. The 8 with an English answer need the search by meaning; the
// README beside the questions has the numbers.
import { readFileSync } from "node:fs";
import { KnowledgeSearchResponse } from "@c4visual/api-contract";
import { beforeEach, describe, expect, test } from "vitest";
import { readDemoKnowledge } from "../src/demo/demo-knowledge.ts";
import { companyUpload, DEMO_DIR } from "./demo-company.ts";
import { demoKnowledgeWorld } from "./demo-knowledge-world.ts";
import { useTestServer } from "./helpers.ts";
import { knowledgeWorld } from "./knowledge-world.ts";

interface Question {
  readonly id: string;
  readonly question: string;
  readonly language: "de" | "en";
  readonly layer: "documents" | "pages" | "tables";
  /** Keys of documents, titles of pages or names of tables; one of them is enough. */
  readonly right: readonly string[];
  /** `everything`, or the system it is asked in. */
  readonly asked: string;
}

const startServer = useTestServer({ warm: true, compiles: true });
const { questions }: { readonly questions: readonly Question[] } = JSON.parse(
  readFileSync(
    new URL("../../../examples/knowledge-material/questions/demo-questions.json", import.meta.url),
    "utf8",
  ),
);
type World = Awaited<ReturnType<typeof knowledgeWorld>>;

async function ask({ call, viewer }: World, { question, asked }: Question) {
  const { json } = await call(viewer, "POST", "/api/v1/knowledge/search", {
    queries: [question],
    ...(asked === "everything" ? {} : { element: asked }),
  });
  const { documents, pages, tables } = KnowledgeSearchResponse.parse(json);
  return {
    documents: documents.hits.map(({ document }): string => document),
    pages: pages.hits.map(({ title }) => title),
    tables: tables.hits.map(({ table }) => table.name),
  };
}

type Answer = Awaited<ReturnType<typeof ask>>;

/** What the search answers to each of the questions. */
async function askAll(w: World, some: readonly Question[]): Promise<Map<Question, Answer>> {
  const answers = new Map<Question, Answer>();
  for (const one of some) answers.set(one, await ask(w, one));
  return answers;
}

/** The ids of the questions whose answer is not among the first hits of its layer. */
const notFound = (answers: ReadonlyMap<Question, Answer>, first = 5) =>
  [...answers].flatMap(([{ id, layer, right }, answer]) => {
    const found = answer[layer].slice(0, first);
    return right.some((one) => found.includes(one)) ? [] : [id];
  });

test("the five answered by a document of the company", async () => {
  // Of the company only the documents with a text: the search needs nothing else of it, and compiling the rest takes seconds.
  const paths = [...companyUpload.keys()];
  const holdsText = (path: string) =>
    paths.some((one) => one.endsWith(".md") && one.startsWith(path.replace("dokumente.c4v", "")));
  const files = [...companyUpload].filter(
    ([path]) => path.endsWith(".md") || (path.endsWith("/dokumente.c4v") && holdsText(path)),
  );
  const w = await knowledgeWorld(startServer, { files: Object.fromEntries(files) });
  const documents = questions.filter(({ layer }) => layer === "documents");
  expect(documents).toHaveLength(5);
  const answers = await askAll(w, documents);
  expect(notFound(answers)).toEqual([]);
  // Where the vendor says something else about it (below), the company's own document stands first.
  const [message] = documents;
  expect(message && answers.get(message)?.documents[0]).toBe("document:erp_fehlermeldungen");
});

describe("with the documentation from outside and the lists of tables", () => {
  let demo: Awaited<ReturnType<typeof readDemoKnowledge>>;
  let w: Awaited<ReturnType<typeof demoKnowledgeWorld>>;
  // The sources come in before the test, in the hook's own time.
  beforeEach(async () => {
    demo = await readDemoKnowledge(DEMO_DIR);
    w = await demoKnowledgeWorld(startServer, demo);
  });

  test("the 16 answered by the documentation from outside or the list of tables", async () => {
    expect(w.failed).toEqual([]);

    const byWords = questions.filter(
      ({ layer, language }) => layer !== "documents" && language === "de",
    );
    expect(byWords).toHaveLength(16);
    const answers = await askAll(w, byWords);
    expect(notFound(answers)).toEqual([]);
    // The manual has ten pages and the slides are eight: five of them would say little.
    const small = [...answers].filter(([{ asked }]) =>
      ["element:mes", "element:crm"].includes(asked),
    );
    expect(small).toHaveLength(9);
    expect(notFound(new Map(small), 1)).toEqual([]);
    // What the English questions ask for is there, for whoever measures them.
    const titles = new Set(demo.flatMap(({ pages = [] }) => pages.map(({ title }) => title)));
    const english = questions.filter(({ language }) => language === "en");
    expect(english.filter(({ right }) => !right.some((title) => titles.has(title)))).toEqual([]);
    // The number of a message finds the vendor's page in any language.
    const [message] = questions;
    expect(message && (await ask(w, message)).pages[0]).toMatch(/^EK-2140:/);
  });
});
