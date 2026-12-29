// The demo company answers what people ask (#668): of the 20 questions in demo-questions.json the 12 with an answer in German or in the list of tables find
// it among the first five of its layer by words alone, so also without the knowledge container. The 8 with an English answer need the search by meaning; the
// README beside the questions has the numbers.
import { readFileSync } from "node:fs";
import { KnowledgeSearchResponse } from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { expect, test } from "vitest";
import { loadDemoKnowledge, readDemoKnowledge } from "../src/demo/demo-knowledge.ts";
import { KnowledgeSourceService } from "../src/knowledge/sources.ts";
import { companyUpload, DEMO_DIR } from "./demo-company.ts";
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

/** The ids of the questions whose answer is not among the first five of its layer. */
async function notFound(w: World, some: readonly Question[]) {
  const missed: string[] = [];
  for (const one of some) {
    const found = (await ask(w, one))[one.layer].slice(0, 5);
    if (!one.right.some((right) => found.includes(right))) missed.push(one.id);
  }
  return missed;
}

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
  expect(await notFound(w, documents)).toEqual([]);
  // Where the vendor says something else about it (below), the company's own document stands first.
  const [message] = documents;
  expect(message && (await ask(w, message)).documents[0]).toBe("document:erp_fehlermeldungen");
});

test("the seven answered by the vendor's German wiki or the list of tables", async () => {
  const w = await knowledgeWorld(startServer, { limits: { dictionaryColumns: 5000 } });
  const model = { elements: { "element:erp": { kind: "system" } } } as unknown as CompanyModel;
  const sources = new KnowledgeSourceService({
    ...{ db: w.server.db, recordAudit: async () => {}, model: async () => model },
    ...{ hasRef: async () => true, pictures: { drop: async () => {} } as never },
  });
  const principal = { userId: w.expert.userId, role: "admin", tokenId: null } as never;
  const log = { info: () => {}, error: (failed: object) => expect(failed).toBeUndefined() };
  const demo = await readDemoKnowledge(DEMO_DIR);
  await loadDemoKnowledge({ sources, entrance: w.entrance }, principal, demo, log as never);

  const byWords = questions.filter(
    ({ layer, language }) => layer !== "documents" && language === "de",
  );
  expect(byWords).toHaveLength(7);
  expect(await notFound(w, byWords)).toEqual([]);
  // What the English questions ask for is there, for whoever measures them.
  const titles = new Set(demo.flatMap(({ pages = [] }) => pages.map(({ title }) => title)));
  const english = questions.filter(({ language }) => language === "en");
  expect(english.filter(({ right }) => !right.some((title) => titles.has(title)))).toEqual([]);
  // The number of a message finds the vendor's page in any language.
  const [message] = questions;
  expect(message && (await ask(w, message)).pages[0]).toMatch(/^EK-2140:/);
});
