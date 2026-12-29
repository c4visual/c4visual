// How long the marks of a version with 500 documents take (#571): within one second once the version is compiled, over
// REST, with an approval and facts for each and steps that changed. The page „Anleitungen“ asks for them beside its list. And the list of the documents a change touches (#574), within the same time.
import { AffectedDocumentsResponse, DocumentStatesResponse } from "@c4visual/api-contract";
import { documentFacts, elementsOfKind } from "@c4visual/model";
import { expect, test, vi } from "vitest";
import { documentApprovals, documentFactRows } from "../src/db/schema.ts";
import { DocumentApprovals } from "../src/documents/approvals.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

const DOCUMENTS = 500;
const PROCESSES = 50;
const LIMIT_MS = 1000;
const startServer = useTestServer({ warm: true, compiles: true });
const ids = Array.from({ length: DOCUMENTS }, (_, index) => index);

/** 50 processes of 10 steps, a text for each step; every tenth is about its whole process as well. */
const lager = (system: string) => `department lager "Lager" {
  role lagerist "Lagerist/in"
${Array.from(
  { length: PROCESSES },
  (_, process) => `  process p${process} "Prozess ${process}" {
${Array.from(
  { length: 10 },
  (_, step) =>
    `    step s${step} "Schritt ${step}" { role lagerist  system ${step === 3 ? system : "erp"} }\n`,
).join("")}  }
`,
).join("")}${ids
  .map(
    (id) => `  document d${id} "Text ${id}" {
    kind work_instruction
    file "d${id}.md"
    describes p${id % PROCESSES} step "s${Math.floor(id / PROCESSES)}"
${id % 10 === 0 ? `    describes p${id % PROCESSES}\n` : ""}  }
`,
  )
  .join("")}}
`;
const FILE = "departments/lager/lager.c4v";
const seeded = useSeededRepository([
  {
    ref: "main",
    parent: null,
    files: {
      "c4visual.json": WORKSPACE_CONFIG,
      "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
      "catalog/systems.c4v":
        'system erp "ERP" {\n  category erp\n}\nsystem lvs "LVS" {\n  category wms\n}\n',
      [FILE]: lager("erp"),
      ...Object.fromEntries(ids.map((id) => [`departments/lager/d${id}.md`, `Text ${id}.\n`])),
    },
  },
]);

// The sweep would look up each of the 500 texts in git: the records are written here at once.
vi.spyOn(DocumentApprovals.prototype, "sweepAtStart").mockResolvedValue();

test("the marks of 500 documents within one second", { timeout: 30_000 }, async () => {
  const { copy } = seeded();
  const { repoPath, workspace } = await copy({});
  const server = await startServer({
    config: { repoPath },
    deps: { workspace, documentApprovals: { settleMs: 0 } },
  });
  await server.app.ready();
  const parent = (await workspace.resolve("main")) as string;
  const { model, stepSequences } = await server.app.models.compiledCommit(parent);
  const texts = elementsOfKind(model, "document").map((document) => ({
    document: document.key,
    content: document.content as string,
    commit: parent,
    fromCommit: false,
    facts: documentFacts(model, stepSequences, document),
  }));
  await server.db.insert(documentApprovals).values(
    texts.map(({ facts: _, ...text }) => ({
      ...text,
      state: "approved" as const,
      at: new Date(0),
    })),
  );
  await server.db.insert(documentFactRows).values(
    texts.flatMap(({ facts, ...text }) =>
      facts.map(({ target, step, parts }) => ({
        ...text,
        target,
        step: step ?? "",
        added: false,
        parts: parts.map((part) => ({ ...part, changed: false })),
      })),
    ),
  );
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  const ask = async (path: string, of = "/api/v1/refs/main") => {
    const started = performance.now();
    const answer = await server.app.inject({
      method: "GET",
      url: `${of}/${path}`,
      headers: { cookie },
    });
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
    return { ms: performance.now() - started, body: answer.json() };
  };
  await ask("model", `/api/v1/refs/${parent}`);
  const times: { readonly states: number[]; readonly affected: number[] } = {
    states: [],
    affected: [],
  };
  // The median of three, each on a version of its own: an answer is kept for its version. The first one reads the history as well,
  // so it has a limit of its own, twice as long: a single look can meet a busy machine.
  let head = parent;
  for (let round = 0; round < 3; round++) {
    const files = { [FILE]: `${lager("lvs")}// ${round}\n` };
    [head = ""] = await writeCommits(repoPath, [{ ref: "main", parent: head, files }]);
    await ask("model");
    const { ms, body } = await ask("documents/states");
    const { documents } = DocumentStatesResponse.parse(body);
    expect(documents).toHaveLength(DOCUMENTS);
    // The step of its own (50), and the whole process of every tenth (50), of which 5 are both.
    expect(documents.filter(({ changed }) => changed)).toHaveLength(95);
    times.states.push(ms);

    // „Betroffene Dokumente“ (#574): the same ones, from the two versions with their reasons. `before` is compiled already.
    const list = await ask(`documents?base=${parent}&head=main&mode=direct`, "/api/v1/compare");
    const affected = AffectedDocumentsResponse.parse(list.body);
    expect(affected.documents.filter(({ state }) => state === "not-revised")).toHaveLength(95);
    expect(affected.processes).toHaveLength(PROCESSES);
    times.affected.push(list.ms);
  }
  for (const [name, all] of Object.entries(times)) {
    const median = [...all].sort((a, b) => a - b)[1] as number;
    if (process.env.C4V_SEARCH_TIMES) console.info(`${name}: ${all.map(Math.round).join(", ")} ms`);
    expect(median, name).toBeLessThan(LIMIT_MS);
    expect(all[0], `the first ${name}`).toBeLessThan(2 * LIMIT_MS);
  }
});
