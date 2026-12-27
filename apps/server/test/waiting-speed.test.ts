// How long the list of what waits takes in a large install (#573): 500 documents, 50 open proposals for them and ten scenarios, within one
// second once the versions have been looked at, and the number at „Mein Bereich“ with it. It compiles and merges nothing.
import { WaitingCountResponse, WaitingResponse } from "@c4visual/api-contract";
import { documentFacts, elementsOfKind } from "@c4visual/model";
import { expect, test, vi } from "vitest";
import { documentApprovals, documentFactRows } from "../src/db/schema.ts";
import { DocumentApprovals } from "../src/documents/approvals.ts";
import { ModelService } from "../src/model/model-service.ts";
import { seedProposals, useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

const DOCUMENTS = 500;
const PROCESSES = 50;
const PROPOSALS = 50;
const LIMIT_MS = 1000;
const startServer = useTestServer({ warm: true, compiles: true });
const ids = Array.from({ length: DOCUMENTS }, (_, index) => index);
const FILE = "departments/lager/lager.c4v";

/** 50 processes of 10 steps, a text for each step. */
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
  }
`,
  )
  .join("")}}
`;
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

test("the list and the number within one second", { timeout: 60_000 }, async () => {
  const { copy } = seeded();
  const { repoPath, workspace } = await copy({});
  const parent = (await workspace.resolve("main")) as string;
  await writeCommits(repoPath, [
    { ref: "main", parent, files: { [FILE]: lager("lvs") } },
    ...Array.from({ length: 10 }, (_, index) => ({
      ref: `scenario/s${index}`,
      parent,
      files: { "departments/lager/d1.md": `Text im Szenario ${index}.\n` },
    })),
  ]);
  const server = await startServer({
    config: { repoPath },
    deps: { workspace, documentApprovals: { settleMs: 0 } },
  });
  await server.app.ready();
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
  const { cookie, userId } = await sessionFor(server, [{ role: "keyuser", department: "lager" }]);
  const head = (await workspace.resolve("main")) as string;
  await seedProposals(
    server,
    Array.from({ length: PROPOSALS }, (_, index) => ({
      number: index + 1,
      createdBy: userId,
      base: head,
      files: { [`departments/lager/d${index + 100}.md`]: `Neu ${index}.\n` },
    })),
  );
  const ask = async (path: string) => {
    const started = performance.now();
    const answer = await server.app.inject({
      method: "GET",
      url: `/api/v1/refs/main/${path}`,
      headers: { cookie },
    });
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
    return { ms: performance.now() - started, body: answer.json() };
  };
  await expect
    .poll(async () => WaitingResponse.parse((await ask("waiting?for=org:lager")).body).complete, {
      timeout: 40_000,
      interval: 500,
    })
    .toBe(true);

  const compiles = vi.spyOn(
    ModelService.prototype as unknown as { compiledAt(): unknown },
    "compiledAt",
  );
  const { ms, body } = await ask("waiting?for=org:lager");
  const { entries, elsewhere } = WaitingResponse.parse(body);
  expect(entries.filter(({ kind }) => kind === "approval")).toHaveLength(PROPOSALS);
  expect(entries.filter(({ kind }) => kind === "changed")).toHaveLength(PROCESSES);
  // In each scenario the one text of its own waits for nobody: it is only counted.
  expect(elsewhere).toEqual([]);
  const number = await ask("waiting/count");
  expect(WaitingCountResponse.parse(number.body).count).toBe(PROPOSALS + PROCESSES);
  if (process.env.C4V_SEARCH_TIMES)
    console.info(`list: ${Math.round(ms)} ms, number: ${Math.round(number.ms)} ms`);
  expect(ms).toBeLessThan(LIMIT_MS);
  expect(number.ms).toBeLessThan(LIMIT_MS);
  expect(compiles).not.toHaveBeenCalled();
});
