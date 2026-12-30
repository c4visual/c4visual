import { execFileSync } from "node:child_process";
import { REPEAT_HEADER } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Each thing that is created with one request, sent twice at once and once more later, as a browser does it when the
// connection breaks (#961): with the same id it comes in once, and every answer is the first one's.

const SYSTEMS = "catalog/systems.c4v";
const system = (name: string) => `system erp "${name}" {\n  category erp\n  owner it\n}\n`;
const department = (id: string, role = "Chef") =>
  `department ${id} "${id}" {\n  role chef "${role}" {}\n}\n`;
const FILES = {
  "c4visual.json": WORKSPACE_CONFIG,
  [SYSTEMS]: system("ERP"),
  ...Object.fromEntries(
    ["ab", "cd", "ef", "gh"].map((id) => [`departments/${id}/${id}.c4v`, department(id)]),
  ),
  "departments/it/it.c4v":
    'department it "IT" {\n  role admin "Admin" {}\n  process bestellen "Bestellen" {\n    owner admin\n  }\n}\n',
};
const seeded = useSeededRepository([
  { ref: "main", parent: null, files: FILES },
  { ref: "scenario/soll", parent: 0, files: { ...FILES, [SYSTEMS]: system("ERP neu") } },
]);
const startServer = useTestServer({ warm: true, compiles: true });

async function world() {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const { cookie } = await sessionFor(server, [{ role: "admin" }]);
  let ids = 0;
  const send = async (url: string, payload: object, id?: string) => {
    const answer = await server.app.inject({
      method: "POST",
      url: `/api/v1${url}`,
      headers: { cookie, ...(id === undefined ? {} : { [REPEAT_HEADER]: id }) },
      payload,
    });
    return { status: answer.statusCode, body: answer.json() };
  };
  return {
    repoPath,
    get: async (url: string) =>
      (await server.app.inject({ url: `/api/v1${url}`, headers: { cookie } })).json(),
    head: async (ref: string) => (await workspace.resolve(ref)) as string,
    send,
    /** Sends it three times under one id; the one answer all of them got. */
    thrice: async (url: string, payload: object) => {
      const id = `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
      const both = await Promise.all([send(url, payload, id), send(url, payload, id)]);
      const all = [...both, await send(url, payload, id)];
      expect(all[0]?.status, `${url}: ${JSON.stringify(all[0]?.body)}`).toBeLessThan(300);
      expect(all[1]).toEqual(all[0]);
      expect(all[2]).toEqual(all[0]);
      return all[0]?.body;
    },
  };
}
/** A change of the department `id`, on its own file. */
const changeOf = (id: string) => ({
  origin: "editor",
  changes: {
    upsert: [{ path: `departments/${id}/${id}.c4v`, content: department(id, "Leitung") }],
    delete: [],
  },
});
const change = (name: string) => ({
  origin: "editor",
  changes: { upsert: [{ path: SYSTEMS, content: system(name) }], delete: [] },
});

describe("the same request again creates nothing twice", () => {
  test("a proposal, a comment on it and a further commit", async () => {
    const { thrice, get, head, send } = await world();
    const main = { target: "main", baseCommit: await head("main") };
    const made = await thrice("/proposals", { title: "A", ...main, ...change("A") });
    await thrice(`/proposals/${made.number}/comments`, { body: "Frage" });
    const further = await thrice(`/proposals/${made.number}/commits`, {
      expectedHead: made.head,
      ...change("B"),
    });
    expect(further.head).toBe(await head(`proposal/${made.number}`));
    expect((await get("/proposals")).proposals).toHaveLength(1);
    expect((await get(`/proposals/${made.number}/comments`)).comments).toHaveLength(1);
    // A program without an id: as before.
    await send("/proposals", { title: "A", ...main, ...change("A") });
    expect((await get("/proposals")).proposals).toHaveLength(2);
  });

  test("„create and merge“ leaves no second proposal open", async () => {
    const { thrice, get, head } = await world();
    const base = { target: "main", baseCommit: await head("main") };
    await thrice("/proposals/create-and-merge", { title: "A", ...base, ...change("A") });
    const { proposals } = await get("/proposals");
    expect(proposals.map((one: { status: string }) => one.status)).toEqual(["merged"]);
  });

  test("one's own commit is no change of somebody else", async () => {
    const { thrice, head } = await world();
    const saved = await thrice("/refs/main/commits", {
      expectedParent: await head("main"),
      ...change("A"),
    });
    expect(saved.commit).toBe(await head("main"));
  });

  test("an upload, taken over and as a proposal: it is not gone for the second request", async () => {
    const { thrice, send, get, head } = await world();
    const stage = async (name: string) => {
      const files = [{ path: SYSTEMS, content: system(name) }];
      return (await send("/refs/main/uploads", { kind: "files", files })).body.id as string;
    };
    await thrice(`/refs/main/uploads/${await stage("A")}/propose`, { title: "A" });
    expect((await get("/proposals")).proposals).toHaveLength(1);
    const { commit } = await thrice(`/refs/main/uploads/${await stage("B")}/commit`, {});
    expect(commit).toBe(await head("main"));
  });

  test("a comment on a process and its reply", async () => {
    const { thrice, get } = await world();
    const comment = { process: "process:bestellen", body: "Frage" };
    const { id } = await thrice("/process-comments", comment);
    await thrice(`/process-comments/${id}/replies`, { body: "Antwort" });
    const { comments } = await get("/process-comments?process=process:bestellen");
    expect(comments).toHaveLength(1);
    expect(comments[0].replies).toHaveLength(1);
  });

  test("a scenario, its proposal, a snapshot, a profile, a mapping, an import and a source", async () => {
    const { thrice, get, head } = await world();
    await thrice("/scenarios", { name: "neu", from: "main" });
    await thrice("/scenarios/soll/proposals", {
      title: "Soll",
      expectedHead: await head("scenario/soll"),
    });
    await thrice("/snapshots", { name: "ist", ref: "main" });
    await thrice("/admin/colour-profiles", { name: "Neu", colours: {} });
    await thrice("/admin/role-mappings", { group: "g", role: "viewer", department: null });
    await thrice("/word-imports", {});
    await thrice("/knowledge/sources", {
      ...{ ref: "main", element: "element:erp", name: "Hilfe", kind: "files", publisher: "vendor" },
      ...{ version: null, language: null, licence: null, rightsHolder: null },
      ...{ responsible: null, ended: false },
    });
    expect((await get("/knowledge/sources?ref=main&element=element:erp")).sources).toHaveLength(1);
  });

  /** Four proposals, each on a department of its own. */
  async function proposals() {
    const all = await world();
    const target = { target: "main", baseCommit: await all.head("main") };
    const made = [];
    for (const id of ["ab", "cd", "ef", "gh"])
      made.push((await all.send("/proposals", { title: id, ...target, ...changeOf(id) })).body);
    return { ...all, made };
  }
  /** How many commits `ref` has that `than` has not. */
  const more = (repoPath: string, ref: string, than: string) =>
    Number(
      execFileSync("git", ["-C", repoPath, "rev-list", "--count", `${than}..${ref}`]).toString(),
    );

  test("a proposal: merged and refreshed", async () => {
    const { thrice, head, made, repoPath } = await proposals();
    const [merged, refreshed] = made;
    const before = await head("main");
    const { commit } = await thrice(`/proposals/${merged.number}/merge`, {
      expectedHead: merged.head,
      expectedTargetHead: before,
    });
    expect(commit).toBe(await head("main"));
    // The change and its merge commit.
    expect(more(repoPath, commit, before)).toBe(2);
    const { proposal } = await thrice(`/proposals/${refreshed.number}/refresh`, {
      expectedHead: refreshed.head,
      expectedTargetHead: commit,
    });
    // One merge commit, whose other side is `main`.
    expect(more(repoPath, proposal.head, commit)).toBe(2);
  });

  test("a proposal: declined, withdrawn, and a merged one taken back", async () => {
    const { thrice, send, get, head, made } = await proposals();
    const [merged, declined, withdrawn] = made;
    await thrice(`/proposals/${declined.number}/decline`, { reason: "Nein" });
    await thrice(`/proposals/${withdrawn.number}/withdraw`, {});
    const heads = { expectedHead: merged.head, expectedTargetHead: await head("main") };
    const { commit } = (await send(`/proposals/${merged.number}/merge`, heads)).body;
    await thrice(`/proposals/${merged.number}/counter-change`, {
      title: "Zurück",
      expectedTargetHead: commit,
    });
    const states = (await get("/proposals")).proposals.map(
      (one: { number: number; status: string }) => `${one.number} ${one.status}`,
    );
    expect(states).toEqual(["5 open", "4 open", "3 withdrawn", "2 declined", "1 merged"]);
  });

  test("the same without an id: the second merge and the second refresh are refused, as before", async () => {
    const { send, head, made, repoPath } = await proposals();
    const [merged, refreshed] = made;
    const before = await head("main");
    const twice = async (url: string, body: object) => {
      const both = await Promise.all([send(url, body), send(url, body)]);
      return both.map((one) => (one.status < 300 ? "done" : one.body.code)).sort();
    };
    expect(
      await twice(`/proposals/${merged.number}/merge`, {
        expectedHead: merged.head,
        expectedTargetHead: before,
      }),
    ).toEqual(["done", "proposal_not_open"]);
    const main = await head("main");
    expect(more(repoPath, main, before)).toBe(2);
    expect(
      await twice(`/proposals/${refreshed.number}/refresh`, {
        expectedHead: refreshed.head,
        expectedTargetHead: main,
      }),
    ).toEqual(["done", "proposal_changed"]);
    expect(more(repoPath, await head(`proposal/${refreshed.number}`), main)).toBe(2);
  });

  test("a scenario: refreshed, its proposal follows it, archived and restored", async () => {
    const { thrice, send, head, repoPath } = await world();
    const saved = await send("/refs/main/commits", {
      expectedParent: await head("main"),
      ...changeOf("ab"),
    });
    const main = saved.body.commit as string;
    const refreshed = await thrice("/scenarios/soll/refresh", {
      expectedHead: await head("scenario/soll"),
      expectedMainHead: main,
    });
    expect(await head("scenario/soll")).toBe(refreshed.commit);
    expect(more(repoPath, refreshed.commit, main)).toBe(2);
    const proposal = (
      await send("/scenarios/soll/proposals", { title: "Soll", expectedHead: refreshed.commit })
    ).body;
    await send("/refs/scenario%2Fsoll/commits", {
      expectedParent: refreshed.commit,
      ...changeOf("cd"),
    });
    const followed = await thrice("/scenarios/soll/proposal/follow", {
      expectedHead: await head("scenario/soll"),
      expectedProposalHead: proposal.head,
    });
    expect(followed.head).toBe(await head("scenario/soll"));
    await send("/scenarios", { name: "alt", from: "main" });
    const { archiveRef, commit } = await thrice("/scenarios/alt/archive", {});
    await thrice("/scenarios/alt/restore", { archiveRef, expectedCommit: commit });
    expect(await head("scenario/alt")).toBe(commit);
  });
});
