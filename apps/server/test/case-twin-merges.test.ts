// Real Git and API cases: independently portable heads must not merge into twins.
import { ProposalSummary } from "@c4visual/api-contract";
import { expect, test, vi } from "vitest";
import { auditEvents, proposalEvents, proposals } from "../src/db/schema.ts";
import { refsOf, useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
const startServer = useTestServer({ warm: true, compiles: true });
/** The only file of its folder: a side that deletes it empties the folder. */
const FOLDER_FILE = "catalog/teile/a.c4v";
const seeded = useSeededRepository([
  {
    ref: "main",
    parent: null,
    author: { name: "Expert", email: "expert@example.invalid" },
    files: {
      "c4visual.json": WORKSPACE_CONFIG,
      "catalog/organization.c4v": 'company demo "Demo" {}\n',
      [FOLDER_FILE]: 'masterData teil "Teilestamm" {\n  key "Teilenummer"\n}\n',
    },
  },
]);
const legacy = useSeededRepository(
  [
    {
      ref: "main",
      parent: null,
      author: { name: "Expert", email: "expert@example.invalid" },
      files: {
        "c4visual.json": WORKSPACE_CONFIG,
        "catalog/organization.c4v": 'company demo "Demo" {}\n',
        "catalog/Legacy.c4v": "// upper legacy\n",
        "catalog/legacy.c4v": "// lower legacy\n",
      },
    },
  ],
  { caseSensitivePaths: true },
);
const CHANNELS = ["proposal merge", "proposal refresh", "scenario refresh"] as const;
type Channel = (typeof CHANNELS)[number];

async function split(
  channel: Channel,
  left: string,
  right: string,
  withLegacy = false,
  withConflict = false,
  /** Files the left side also deletes. */
  leftDeletes: readonly string[] = [],
) {
  const source = withLegacy ? legacy() : seeded();
  const { workspace, repoPath } = await source.copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const { cookie } = await sessionFor(server, [{ role: "expert" }]);
  const base = source.commits[0] as string;
  if (withLegacy) {
    // fast-import must retain both actual tree entries, not collapse them on a Windows host.
    const before = await workspace.readFiles(base);
    expect(before.get("catalog/Legacy.c4v")).toBe("// upper legacy\n");
    expect(before.get("catalog/legacy.c4v")).toBe("// lower legacy\n");
  }
  const send = (url: string, payload: object) =>
    server.app.inject({ method: "POST", url, headers: { cookie }, payload });
  const changes = (path: string, deletes: readonly string[] = []) => ({
    upsert: [
      { path, content: `// ${path}\n` },
      ...(withConflict
        ? [{ path: "catalog/organization.c4v", content: `company demo "${path}" {}\n` }]
        : []),
    ],
    delete: deletes,
  });
  let own: string;
  let number: number | undefined;
  let expectedHead: string;
  if (channel === "scenario refresh") {
    const made = await send("/api/v1/scenarios", { name: "future", from: "main" });
    expect(made.statusCode, made.body).toBe(201);
    own = "scenario/future";
    const written = await send("/api/v1/refs/scenario%2Ffuture/commits", {
      expectedParent: base,
      origin: "editor",
      changes: changes(left, leftDeletes),
    });
    expect(written.statusCode, written.body).toBe(201);
    expectedHead = (await workspace.resolve(own)) as string;
  } else {
    const made = await send("/api/v1/proposals", {
      title: "Portable paths",
      target: "main",
      baseCommit: base,
      origin: "editor",
      changes: changes(left, leftDeletes),
    });
    expect(made.statusCode, made.body).toBe(201);
    const proposal = ProposalSummary.parse(made.json());
    number = proposal.number;
    own = proposal.ref;
    expectedHead = proposal.head;
  }
  const written = await send("/api/v1/refs/main/commits", {
    expectedParent: base,
    origin: "editor",
    changes: changes(right),
  });
  expect(written.statusCode, written.body).toBe(201);
  const target = (await workspace.resolve("main")) as string;
  const apply = (resolutions?: readonly { path: string; content: string }[]) => {
    const extra = resolutions === undefined ? {} : { resolutions };
    return channel === "scenario refresh"
      ? send("/api/v1/scenarios/future/refresh", {
          expectedHead,
          expectedMainHead: target,
          ...extra,
        })
      : send(`/api/v1/proposals/${number}/${channel === "proposal merge" ? "merge" : "refresh"}`, {
          expectedHead,
          expectedTargetHead: target,
          ...extra,
        });
  };
  const snapshot = async () => ({
    refs: await refsOf(repoPath),
    proposals: await server.db.select().from(proposals),
    events: await server.db.select().from(proposalEvents),
    audit: await server.db.select().from(auditEvents),
  });
  return { server, workspace, own, apply, snapshot };
}

test.each(CHANNELS)(
  "%s refuses a new filename twin without changing refs, proposal history or audit",
  async (channel) => {
    const fixture = await split(channel, "catalog/Foo.c4v", "catalog/foo.c4v");
    const before = await fixture.snapshot();
    const answer = await fixture.apply();
    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json()).toMatchObject({
      code: "invalid_changes",
      details: { reason: "unsafe-path" },
    });
    expect([answer.json().details.path, answer.json().details.twin].sort()).toEqual(
      ["catalog/Foo.c4v", "catalog/foo.c4v"].sort(),
    );
    expect(await fixture.snapshot()).toEqual(before);
  },
);

test.each(CHANNELS)(
  "%s refuses a new folder twin even with different leaf names",
  async (channel) => {
    const fixture = await split(channel, "catalog/Reports/a.c4v", "catalog/reports/b.c4v");
    const before = await fixture.snapshot();
    const answer = await fixture.apply();
    expect(answer.statusCode, answer.body).toBe(422);
    expect([answer.json().details.path, answer.json().details.twin].sort()).toEqual(
      ["catalog/Reports/a.c4v", "catalog/reports/b.c4v"].sort(),
    );
    expect(await fixture.snapshot()).toEqual(before);
  },
);

test.each(CHANNELS)(
  "%s refuses a folder twin of a folder its own side emptied for the other spelling",
  async (channel) => {
    // The new file shares no text with the deleted one, so git sees a delete and an add, no
    // rename (a renamed folder is a conflict of git's own), and merges both spellings cleanly.
    const fixture = await split(
      channel,
      "catalog/Teile/b.c4v",
      "catalog/teile/neu.c4v",
      false,
      false,
      [FOLDER_FILE],
    );
    const before = await fixture.snapshot();
    const answer = await fixture.apply();
    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json()).toMatchObject({
      code: "invalid_changes",
      details: { reason: "unsafe-path" },
    });
    expect([answer.json().details.path, answer.json().details.twin].sort()).toEqual(
      ["catalog/Teile/b.c4v", "catalog/teile/neu.c4v"].sort(),
    );
    expect(await fixture.snapshot()).toEqual(before);
  },
);

test.each(CHANNELS)(
  "%s preserves untouched legacy twins while merging unrelated additions",
  async (channel) => {
    const fixture = await split(channel, "catalog/proposed.c4v", "catalog/target.c4v", true);
    const answer = await fixture.apply();
    expect(answer.statusCode, answer.body).toBe(200);
    const ref = channel === "proposal merge" ? "main" : fixture.own;
    const files = await fixture.workspace.readFiles(ref);
    expect(files.get("catalog/Legacy.c4v")).toBe("// upper legacy\n");
    expect(files.get("catalog/legacy.c4v")).toBe("// lower legacy\n");
    expect(files.has("catalog/proposed.c4v") && files.has("catalog/target.c4v")).toBe(true);
  },
);

test.each(CHANNELS)("%s does not let old twins conceal a new collision", async (channel) => {
  const fixture = await split(channel, "catalog/New.c4v", "catalog/new.c4v", true);
  const before = await fixture.snapshot();
  const answer = await fixture.apply();
  expect(answer.statusCode, answer.body).toBe(422);
  expect([answer.json().details.path, answer.json().details.twin].sort()).toEqual(
    ["catalog/New.c4v", "catalog/new.c4v"].sort(),
  );
  expect(await fixture.snapshot()).toEqual(before);
});

test.each(["proposal refresh", "scenario refresh"] as const)(
  "%s cannot bypass the path guard by resolving another conflict",
  async (channel) => {
    const fixture = await split(channel, "catalog/Foo.c4v", "catalog/foo.c4v", false, true);
    const before = await fixture.snapshot();
    const answer = await fixture.apply([
      { path: "catalog/organization.c4v", content: 'company demo "Resolved" {}\n' },
    ]);
    expect(answer.statusCode, answer.body).toBe(422);
    expect(answer.json()).toMatchObject({
      code: "invalid_changes",
      details: { reason: "unsafe-path" },
    });
    expect([answer.json().details.path, answer.json().details.twin].sort()).toEqual(
      ["catalog/Foo.c4v", "catalog/foo.c4v"].sort(),
    );
    expect(await fixture.snapshot()).toEqual(before);
  },
);
