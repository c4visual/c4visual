// How long the list of what waits takes in a large install (#573): 500 documents, 50 open proposals for them and four scenarios, within one
// second once the versions have been looked at, with readers' reports in each of them, and the number at „Mein Bereich“ with it. It compiles and merges nothing.
import { randomUUID } from "node:crypto";
import { WaitingCountResponse, WaitingResponse } from "@c4visual/api-contract";
import { documentFacts, elementsOfKind } from "@c4visual/model";
import { expect, test, vi } from "vitest";
import {
  documentApprovals,
  documentFactRows,
  proposalDocumentChecks,
  readerReports,
} from "../src/db/schema.ts";
import { DocumentApprovals } from "../src/documents/approvals.ts";
import { ModelService } from "../src/model/model-service.ts";
import { ApprovalAnswers } from "../src/proposals/approval-answers.ts";
import { seedProposals, useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

const DOCUMENTS = 500;
const PROCESSES = 50;
const PROPOSALS = 50;
const SCENARIOS = 4;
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
    ...Array.from({ length: SCENARIOS }, (_, index) => ({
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
  const heads = await seedProposals(
    server,
    Array.from({ length: PROPOSALS }, (_, index) => ({
      number: index + 1,
      createdBy: userId,
      base: head,
      files: { [`departments/lager/d${index + 100}.md`]: `Neu ${index}.\n` },
    })),
  );
  // Who approves them stands in the database, as in every install that has had them for a while. Judging 50 new ones takes a quarter of a
  // second each, one after the other, and no list waits for it (document-approval-routes.test.ts).
  const { version } = (server.app.proposals as unknown as { approvals: { version: string } })
    .approvals;
  await server.db.insert(proposalDocumentChecks).values(
    heads.map((proposed, index) => ({
      number: index + 1,
      head: proposed,
      targetHead: head,
      version,
      department: "lager",
      checkedAt: new Date(),
    })),
  );
  const versions = [
    { ref: "main", commit: head },
    ...(await Promise.all(
      Array.from({ length: SCENARIOS }, async (_, index) => ({
        ref: `scenario/s${index}`,
        commit: (await workspace.resolve(`scenario/s${index}`)) as string,
      })),
    )),
  ];
  await server.db.insert(readerReports).values(
    versions.flatMap(({ ref, commit }) =>
      [1, 2].map((step) => ({
        id: randomUUID(),
        kind: "wrong" as const,
        text: "Die Maske heißt anders.",
        elementKey: "process:p1",
        step: `s${step}`,
        readRef: ref,
        ref,
        commit,
        department: "org:lager",
        day: "2026-12-27",
      })),
    ),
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

  const checks = vi.spyOn(ApprovalAnswers.prototype as unknown as { check(): unknown }, "check");
  const compiles = vi.spyOn(
    ModelService.prototype as unknown as { compiledAt(): unknown },
    "compiledAt",
  );
  // Nor does it load the model of any version once more.
  const loads = vi.spyOn(ModelService.prototype, "compiledAside");
  const { ms, body } = await ask("waiting?for=org:lager");
  const { entries, elsewhere } = WaitingResponse.parse(body);
  expect(entries.filter(({ kind }) => kind === "approval")).toHaveLength(PROPOSALS);
  expect(entries.filter(({ kind }) => kind === "changed")).toHaveLength(PROCESSES);
  // In each scenario the one text of its own waits for nobody: it is only counted.
  expect(elsewhere).toHaveLength(SCENARIOS);
  expect(elsewhere[0]).toEqual({ ref: "scenario/s0", proposals: 0, reports: 2, changed: 0 });
  const number = await ask("waiting/count");
  expect(WaitingCountResponse.parse(number.body).count).toBe(PROPOSALS + PROCESSES + 2);
  if (process.env.C4V_SEARCH_TIMES)
    console.info(`list: ${Math.round(ms)} ms, number: ${Math.round(number.ms)} ms`);
  expect(ms).toBeLessThan(LIMIT_MS);
  expect(number.ms).toBeLessThan(LIMIT_MS);
  expect(compiles).not.toHaveBeenCalled();
  expect(loads).not.toHaveBeenCalled();
  expect(checks).not.toHaveBeenCalled();
});
