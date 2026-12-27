import {
  CommitEditsResponse,
  EditPreview,
  type FileChanges,
  MergeProposalResponse,
  ProposalSummary,
} from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import { describe, expect, test, vi } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The document operations over the REST routes (ADR-0022 update 2026-12-27, ADR-0049, #562): a document and its
// text are one proposal or commit, a removed document takes its Markdown file along, a removal without the answer
// for its documents is refused, and proposals for different places merge one after the other.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
const startServer = useTestServer({ warm: true, compiles: true });

const LAGER = "departments/lager/lager.c4v";
const SCAN = "departments/lager/anleitungen/scan.md";
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [SCAN]: "# Scannen\n",
  [LAGER]: `department lager "Lager" {
  description "Rund um die Ware."

  role lagerist "Lagerist/in"

  process annehmen "Ware annehmen" {
    step scannen "Scannen" { role lagerist }
    step buchen "Buchen" { role lagerist }
  }

  document scan "Ware scannen" {
    kind work_instruction
    file "anleitungen/scan.md"
    describes annehmen step "scannen"
  }

  process versenden "Ware versenden" {
    step packen "Packen" { role lagerist }
  }
}
`,
  "departments/zoll/zoll.c4v": 'department zoll "Zoll" {\n  role zoellner "Zoll"\n}\n',
};
const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
  followRefs: true,
});

async function setup() {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const keyuser = await sessionFor(server, [{ role: "keyuser", department: "lager" }]);
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const post = async (cookie: string, url: string, payload: object) => {
    const response = await server.app.inject({ method: "POST", url, headers: { cookie }, payload });
    return { status: response.statusCode, body: response.json() };
  };
  const preview = (cookie: string, operations: EditOperation[], extraChanges?: FileChanges) =>
    post(cookie, "/api/v1/refs/main/edits/preview", {
      operations,
      ...(extraChanges === undefined ? {} : { extraChanges }),
    });
  const propose = (cookie: string, operations: EditOperation[], extraChanges?: FileChanges) =>
    post(cookie, "/api/v1/proposals", {
      source: "operations",
      title: "Dokumente",
      target: "main",
      base: commits[0],
      operations,
      ...(extraChanges === undefined ? {} : { extraChanges }),
    });
  const main = async () => (await workspace.resolve("main")) as string;
  const merge = async (proposal: ProposalSummary) => {
    const answer = await post(expert.cookie, `/api/v1/proposals/${proposal.number}/merge`, {
      expectedHead: proposal.head,
      expectedTargetHead: await main(),
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return MergeProposalResponse.parse(answer.body).commit;
  };
  const files = async () => {
    const at = await main();
    return { c4v: (await workspace.readFiles(at)).get(LAGER) ?? "", at };
  };
  return { server, workspace, keyuser, expert, preview, propose, merge, files, post, main };
}

const url = "https://dms.example/1";
const add = (
  name: string,
  process?: "annehmen" | "versenden",
  more: object = {},
): EditOperation => ({
  op: "addDocument",
  department: "org:lager",
  name,
  kind: "work_instruction",
  url,
  ...(process === undefined ? {} : { describes: [{ target: `process:${process}` }] }),
  ...more,
});

describe("documents over the edit routes", () => {
  test("a KeyUser proposes a document with its text as one change", async () => {
    const { keyuser, preview, propose, merge, workspace } = await setup();
    const file = "departments/lager/anleitungen/packen.md";
    const operation = add("Ware packen", "versenden", { url: undefined, file });
    const text = { upsert: [{ path: file, content: "# Packen\n" }], delete: [] };
    // Without its text the document would name a file that does not exist.
    const alone = await propose(keyuser.cookie, [operation]);
    expect([alone.status, alone.body.code]).toEqual([422, "compile_errors"]);
    const shown = EditPreview.parse((await preview(keyuser.cookie, [operation], text)).body);
    expect(shown.files).toEqual([
      { path: file, change: "added" },
      { path: LAGER, change: "modified" },
    ]);
    const proposed = await propose(keyuser.cookie, [operation], text);
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const merged = await merge(ProposalSummary.parse(proposed.body));
    expect((await workspace.readFiles(merged)).get(LAGER)).toContain("describes versenden\n");
    expect((await workspace.readFile(merged, file))?.toString()).toBe("# Packen\n");
  });

  test("a removed document takes its text along; a text that is written again is no new file", async () => {
    const { expert, preview, post, workspace } = await setup();
    const again = EditPreview.parse(
      (
        await preview(expert.cookie, [add("Neu")], {
          upsert: [{ path: SCAN, content: "# Neu\n" }],
          delete: [],
        })
      ).body,
    );
    expect(again.files).toContainEqual({ path: SCAN, change: "modified" });

    const operations: EditOperation[] = [{ op: "removeDocument", document: "document:lager.scan" }];
    const shown = EditPreview.parse((await preview(expert.cookie, operations)).body);
    expect(shown.files).toEqual([
      { path: SCAN, change: "deleted" },
      { path: LAGER, change: "modified" },
    ]);
    const committed = await post(expert.cookie, "/api/v1/refs/main/edits", {
      operations,
      expectedHead: shown.baseCommit,
      planHash: shown.planHash,
    });
    expect(committed.status, JSON.stringify(committed.body)).toBe(200);
    const { commit } = CommitEditsResponse.parse(committed.body);
    expect(await workspace.readFile(commit, SCAN)).toBeNull();
  });

  test("a text that changed meanwhile is never overwritten unasked (#568)", async () => {
    const { expert, keyuser, preview, propose, post, main } = await setup();
    const rename: EditOperation[] = [
      { op: "renameDocument", document: "document:lager.scan", name: "Ware einscannen" },
    ];
    const mine = { upsert: [{ path: SCAN, content: "# Mein Text\n" }], delete: [] };
    const shown = EditPreview.parse((await preview(expert.cookie, rename, mine)).body);
    const between = await post(expert.cookie, "/api/v1/refs/main/commits", {
      expectedParent: await main(),
      changes: { upsert: [{ path: SCAN, content: "# Deren Text\n" }], delete: [] },
      origin: "editor",
    });
    expect(between.status, JSON.stringify(between.body)).toBe(201);
    const committed = await post(expert.cookie, "/api/v1/refs/main/edits", {
      operations: rename,
      extraChanges: mine,
      expectedHead: shown.baseCommit,
      planHash: shown.planHash,
    });
    expect([committed.status, committed.body.code]).toEqual([409, "ref_changed"]);
    // `propose` names the version from before the other text.
    const proposed = await propose(keyuser.cookie, rename, mine);
    expect([proposed.status, proposed.body.code]).toEqual([409, "ref_changed"]);
    expect((await propose(keyuser.cookie, rename)).status).toBe(201);
  });

  test("a step or a process does not take a document along unasked", async () => {
    const { keyuser, preview, propose } = await setup();
    for (const operation of [
      { op: "removeStep", process: "process:annehmen", step: "scannen" },
      { op: "removeProcess", process: "process:annehmen" },
    ] as const) {
      for (const send of [preview, propose]) {
        const refused = await send(keyuser.cookie, [operation]);
        expect(refused).toMatchObject({
          status: 422,
          body: {
            code: "invalid_edit",
            details: {
              index: 0,
              reason: "documents_unanswered",
              params: { documents: ["document:lager.scan"] },
            },
          },
        });
      }
      const kept = await preview(keyuser.cookie, [
        { ...operation, keepDocuments: ["document:lager.scan"] },
      ]);
      const shown = EditPreview.parse(kept.body);
      expect(shown.names["document:lager.scan"]).toBe("Ware scannen");
      expect(shown.files.map(({ path }) => path)).not.toContain(SCAN);
    }
  });

  test("only the own department, and never the catalog", async () => {
    const { server, propose, keyuser } = await setup();
    const other = await sessionFor(server, [{ role: "keyuser", department: "zoll" }]);
    const guide: EditOperation = {
      op: "addDocument",
      name: "Neustart",
      kind: "system_guide",
      url,
      describes: [{ target: "element:erp" }],
    };
    for (const [cookie, operation] of [
      [other.cookie, add("Fremd", "annehmen")],
      [other.cookie, { op: "removeDocument", document: "document:lager.scan" }],
      [keyuser.cookie, guide],
    ] as const) {
      expect((await propose(cookie, [operation])).body).toMatchObject({ code: "forbidden" });
    }
  });

  test.each([
    ["the document of the last process first", [0, 1, 2]],
    ["the document of the department first", [2, 1, 0]],
  ] as const)("three proposals merge one after the other: %s", async (_, order) => {
    const { keyuser, propose, merge, files } = await setup();
    const proposals: ProposalSummary[] = [];
    for (const operation of [
      add("Versand", "versenden"),
      add("Annahme", "annehmen"),
      add("Hausordnung"),
    ]) {
      const answer = await propose(keyuser.cookie, [operation]);
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      proposals.push(ProposalSummary.parse(answer.body));
    }
    for (const index of order) await merge(proposals[index] as ProposalSummary);
    const names = [...(await files()).c4v.matchAll(/^ {2}(?:role|process|document) (\w+)/gm)];
    expect(names.map((match) => match[1])).toEqual([
      "hausordnung",
      "lagerist",
      "annehmen",
      "annahme",
      "scan",
      "versenden",
      "versand",
    ]);
  });
});
