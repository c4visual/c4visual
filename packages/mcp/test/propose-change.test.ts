import { type McpProposeRequest, type McpProposeResult, READ_TOOL_NAMES } from "@c4visual/mcp";
import { MAX_DOCUMENT_BYTES } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  compiledExample,
  connect,
  createdProposal,
  EXAMPLE_FILES,
  exampleContext,
  MAIN_COMMIT,
  PROPOSAL_COMMIT,
  PROPOSAL_STORE,
  WORKSPACE_FILES,
} from "./helpers";

// propose_change: checks a change against the ref (paths, edits, the "no new errors" gate
// of ADR-0021) and hands it to the host's `propose`, which creates a proposal. It never writes.

// The example (`main`) is compiled once for the file before the first test: a test
// pays only for the compile of its own change.
beforeAll(async () => {
  await compiledExample();
});

const EINKAUF = "departments/einkauf/einkauf.c4v";
const EINKAUF_TEXT = EXAMPLE_FILES.get(EINKAUF) as string;
const TITLE = "Einkauf: ein Einkäufer mehr";

/** A fake host with `propose`, and a session on it. */
async function proposeHost(options: Parameters<typeof exampleContext>[0] = {}) {
  const ctx = exampleContext({ propose: createdProposal, ...options });
  const session = await connect(ctx);
  return { ctx, session };
}

async function propose(args: Record<string, unknown>, options = {}) {
  const { ctx, session } = await proposeHost(options);
  const outcome = await session.call("propose_change", { title: TITLE, ...args });
  await session.close();
  return { ctx, outcome };
}

describe("a change becomes a proposal", () => {
  test("an edit replaces exactly the found text and keeps the rest byte for byte", async () => {
    const { ctx, outcome } = await propose({
      description: "Neue Kollegin ab Januar.",
      changes: [{ path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] }],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json).toEqual({
      ref: "main",
      commit: PROPOSAL_COMMIT,
      proposal: {
        number: 42,
        ref: "proposal/42",
        url: "https://c4visual.example.com/proposals/42",
      },
      files: [{ path: EINKAUF, change: "updated" }],
      counts: { error: 0, warning: 15, info: 13 },
      resolved: 0,
    });
    const at = EINKAUF_TEXT.indexOf("count 4");
    expect(ctx.proposals).toEqual([
      {
        ref: "main",
        baseCommit: MAIN_COMMIT,
        title: TITLE,
        description: "Neue Kollegin ab Januar.",
        changes: {
          upsert: [
            {
              path: EINKAUF,
              content: `${EINKAUF_TEXT.slice(0, at)}count 5${EINKAUF_TEXT.slice(at + 7)}`,
            },
          ],
          delete: [],
        },
      },
    ]);
    // Checked against the ref before the host was asked; nothing else was written.
    expect(ctx.compiledRefs).toEqual([
      `file:main:${EINKAUF}`,
      "main",
      "overlay:main",
      "propose:main",
    ]);
  });

  test("several edits of one file are placed on the file as it is", async () => {
    const { ctx, outcome } = await propose({
      changes: [
        {
          path: EINKAUF,
          edits: [
            { find: "count 4", replace: "count 5" },
            {
              find: 'department einkauf "Einkauf"',
              replace: 'department einkauf "Einkauf und Beschaffung"',
            },
          ],
        },
      ],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    const content = ctx.proposals[0]?.changes.upsert[0]?.content;
    expect(content).toBe(
      EINKAUF_TEXT.replace('"Einkauf" {', '"Einkauf und Beschaffung" {').replace(
        "count 4",
        "count 5",
      ),
    );
  });

  test("content replaces a whole file and reports the warnings the change introduces", async () => {
    const content = EINKAUF_TEXT.replace(
      "  role einkaeufer",
      '  local system preisliste "Preisliste.xlsx" {\n    category spreadsheet\n  }\n\n  role einkaeufer',
    );
    const { ctx, outcome } = await propose({
      base: MAIN_COMMIT,
      changes: [{ path: EINKAUF, content }],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.files).toEqual([{ path: EINKAUF, change: "updated" }]);
    expect(outcome.json.counts.warning).toBeGreaterThan(6);
    expect(outcome.json.warnings.map((d: { code: string }) => d.code)).toContain("C4V-LOC-001");
    expect(outcome.json.warnings[0]).toMatchObject({ severity: "warning", file: EINKAUF });
    expect(ctx.proposals[0]?.changes).toEqual({ upsert: [{ path: EINKAUF, content }], delete: [] });
  });

  test("a new file is created", async () => {
    const path = "departments/einkauf/notizen.c4v";
    const { ctx, outcome } = await propose({
      ref: "main",
      changes: [{ path, content: "// Notizen des Einkaufs\n" }],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.files).toEqual([{ path, change: "created" }]);
    expect(ctx.proposals[0]?.changes).toEqual({
      upsert: [{ path, content: "// Notizen des Einkaufs\n" }],
      delete: [],
    });
    expect(ctx.proposals[0]).not.toHaveProperty("description");
  });

  test("a delete plus a create moves a file", async () => {
    const moved = "departments/einkauf/einkauf-neu.c4v";
    const { ctx, outcome } = await propose({
      base: MAIN_COMMIT,
      changes: [
        { path: EINKAUF, delete: true },
        { path: moved, content: EINKAUF_TEXT },
      ],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.files).toEqual([
      { path: EINKAUF, change: "deleted" },
      { path: moved, change: "created" },
    ]);
    // A move alone introduces nothing: the file's findings move with it (as the server's gate).
    expect(outcome.json).not.toHaveProperty("warnings");
    expect(outcome.json.resolved).toBe(0);
    expect(ctx.proposals[0]?.changes).toEqual({
      upsert: [{ path: moved, content: EINKAUF_TEXT }],
      delete: [EINKAUF],
    });
  });

  test("a file deleted from the ref between the read and the compile answers not_found with its path", async () => {
    const { ctx, outcome } = await propose(
      { base: MAIN_COMMIT, changes: [{ path: EINKAUF, delete: true }] },
      { goneBeforeCompile: [EINKAUF] },
    );
    expect(outcome.isError).toBe(true);
    expect(outcome.json.error).toEqual({
      code: "not_found",
      message: `Ref "main" has no workspace file "${EINKAUF}" to delete; pass \`content\` to create it, or call list_files for the paths.`,
    });
    // The read saw the file, the compile refused its delete; nothing was proposed or logged.
    expect(ctx.compiledRefs).toEqual(
      expect.arrayContaining([`file:main:${EINKAUF}`, "overlay:main"]),
    );
    expect(ctx.proposals).toEqual([]);
    expect(ctx.errors).toEqual([]);
  });

  test("the deletes are compiled: removing a referenced file gives compile_errors", async () => {
    const { ctx, outcome } = await propose({
      base: MAIN_COMMIT,
      changes: [{ path: EINKAUF, delete: true }],
    });
    expect(outcome.isError).toBe(true);
    expect(outcome.json.error.code).toBe("compile_errors");
    expect(outcome.json.error.diagnostics.map((d: { code: string }) => d.code)).toContain(
      "C4V-REF-001",
    );
    expect(ctx.proposals).toEqual([]);
  });

  test("unchanged files are left out of the change set (an unchanged `content` needs no base)", async () => {
    const { ctx, outcome } = await propose({
      changes: [
        { path: "catalog/systems.c4v", content: EXAMPLE_FILES.get("catalog/systems.c4v") },
        { path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] },
      ],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.files).toEqual([{ path: EINKAUF, change: "updated" }]);
    expect(ctx.proposals[0]?.changes.upsert.map((file) => file.path)).toEqual([EINKAUF]);
  });
});

describe("refused changes create nothing", () => {
  async function refused(args: Record<string, unknown>, options = {}) {
    const { ctx, outcome } = await propose(args, options);
    expect(outcome.isError, outcome.text).toBe(true);
    expect(ctx.proposals).toEqual([]);
    return { ctx, error: outcome.json.error };
  }

  test("a find text that does not occur", async () => {
    const { error } = await refused({
      changes: [{ path: EINKAUF, edits: [{ find: "count 99", replace: "count 5" }] }],
    });
    expect(error).toEqual({
      code: "edit_failed",
      message: `Edit 1 of "${EINKAUF}": the find text does not occur in the file. Copy it from get_file exactly, with its spaces and line breaks.`,
    });
  });

  test("a find text that occurs more than once", async () => {
    const { error } = await refused({
      changes: [
        {
          path: EINKAUF,
          edits: [
            { find: "count 4", replace: "count 5" },
            { find: "local ", replace: "" },
          ],
        },
      ],
    });
    expect(error.code).toBe("edit_failed");
    expect(error.message).toMatch(
      /^Edit 2 of ".*": the find text occurs 2 times; add surrounding text/,
    );
  });

  test("overlapping edits", async () => {
    const { error } = await refused({
      changes: [
        {
          path: EINKAUF,
          edits: [
            { find: 'role einkaeufer "Eink', replace: 'role einkauf "Eink' },
            { find: "count 4", replace: "count 5" },
            { find: 'einkaeufer "Einkäufer/in"', replace: 'einkaeufer "Einkauf"' },
          ],
        },
      ],
    });
    expect(error.code).toBe("edit_failed");
    expect(error.message).toBe(`Edits 1 and 3 of "${EINKAUF}" overlap; merge them into one edit.`);
  });

  test("an edit or delete of a file the ref does not have", async () => {
    const path = "departments/einkauf/fehlt.c4v";
    const edit = await refused({ changes: [{ path, edits: [{ find: "a", replace: "b" }] }] });
    expect(edit.error.code).toBe("not_found");
    const deleted = await refused({ changes: [{ path, delete: true }] });
    expect(deleted.error.code).toBe("not_found");
    expect(deleted.ctx.compiledRefs).not.toContain("overlay:main");
  });

  test("no_changes when every file stays as it is", async () => {
    const { ctx, error } = await refused({
      changes: [
        { path: EINKAUF, content: EINKAUF_TEXT },
        {
          path: EINKAUF.replace("einkauf/einkauf", "it/it"),
          edits: [{ find: "department", replace: "department" }],
        },
      ],
    });
    expect(error.code).toBe("no_changes");
    expect(ctx.compiledRefs).not.toContain("overlay:main");
  });

  test("a text with a lone surrogate answers invalid_content, not invalid_path", async () => {
    const path = "departments/einkauf/neu.c4v";
    // What a client's JSON `"…\ud800"` escape becomes: half a surrogate pair, which UTF-8 cannot store.
    const content = JSON.parse('"department einkauf {}\\n\\ud800"') as string;
    expect(content.isWellFormed()).toBe(false);
    const { ctx, error } = await refused({ changes: [{ path, content }] });
    expect(error).toEqual({
      code: "invalid_content",
      message: `Not valid Unicode text (a lone surrogate): "${path}"; nothing was proposed.`,
    });
    expect(ctx.compiledRefs).not.toContain("overlay:main");
  });

  test("an introduced error gives compile_errors with the localized findings", async () => {
    const { ctx, error } = await refused(
      {
        changes: [
          { path: EINKAUF, edits: [{ find: "uses erp.einkauf", replace: "uses erp.gibtsnicht" }] },
        ],
      },
      { locale: "de" },
    );
    expect(error.code).toBe("compile_errors");
    expect(error.message).toMatch(
      /^Die Änderung bringt 1 neuen Fehler; nichts wurde vorgeschlagen/,
    );
    expect(error.diagnostics).toHaveLength(1);
    expect(error.diagnostics[0]).toMatchObject({
      code: "C4V-REF-001",
      severity: "error",
      file: EINKAUF,
      line: 8,
    });
    // The error text and the findings are in the caller's language.
    expect(error.diagnostics[0].message).not.toBe("");
    expect(ctx.compiledRefs).not.toContain("propose:main");
  });

  test("errors the ref already has do not block", async () => {
    // A syntax error in a new file blocks; the example's own findings (warnings) never do.
    const { error } = await refused({
      changes: [{ path: "departments/einkauf/kaputt.c4v", content: "department {\n" }],
    });
    expect(error.code).toBe("compile_errors");
    expect(
      error.diagnostics.every((d: { file: string }) => d.file === "departments/einkauf/kaputt.c4v"),
    ).toBe(true);
  });

  test("an unknown ref answers unknown_ref and asks the host nothing", async () => {
    const { ctx, error } = await refused({
      ref: "scenario/gibtsnicht",
      changes: [{ path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] }],
    });
    expect(error.code).toBe("unknown_ref");
    expect(ctx.compiledRefs).toEqual([`file:scenario/gibtsnicht:${EINKAUF}`]);
  });

  test("a refusal by the host passes through, with its findings rendered", async () => {
    const { ctx, outcome } = await propose(
      { changes: [{ path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] }] },
      {
        propose: () => ({
          status: "refused",
          code: "compile_errors",
          text: { key: "compileErrors", count: 1 },
          introduced: [
            {
              code: "C4V-REF-001",
              severity: "error",
              target: "org:einkauf",
              params: { ref: "erp.einkauf" },
              source: {
                file: EINKAUF,
                range: { start: { line: 7, character: 4 }, end: { line: 7, character: 20 } },
              },
            },
          ],
        }),
      },
    );
    expect(outcome.isError).toBe(true);
    expect(outcome.json.error).toMatchObject({
      code: "compile_errors",
      message:
        "The change introduces 1 error; nothing was proposed. Fix it (see diagnostics) and check the files with validate_dsl.",
      diagnostics: [{ code: "C4V-REF-001", severity: "error", file: EINKAUF, line: 8 }],
    });
    // The host was asked exactly once; nothing else happened.
    expect(ctx.proposals).toHaveLength(1);
  });

  test("a refusal without findings", async () => {
    const { ctx, outcome } = await propose(
      { changes: [{ path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] }] },
      {
        propose: () => ({
          status: "refused",
          code: "forbidden",
          text: { key: "outsideScopeReason", params: { reason: "token scope" } },
        }),
      },
    );
    expect(outcome.json).toEqual({
      error: {
        code: "forbidden",
        message: "The change is outside what you may propose (token scope); nothing was proposed.",
      },
    });
    expect(ctx.proposals).toHaveLength(1);
  });

  test("the ref moving between the reads and the compile gives ref_changed", async () => {
    const ctx = exampleContext({ propose: createdProposal });
    const session = await connect({
      ...ctx,
      async readFile(ref, path) {
        const file = await ctx.readFile(ref, path);
        return file && { ...file, commit: "0".repeat(40) };
      },
    });
    const outcome = await session.call("propose_change", {
      title: TITLE,
      changes: [{ path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] }],
    });
    await session.close();
    expect(outcome.json.error.code).toBe("ref_changed");
    expect(ctx.proposals).toEqual([]);
  });

  test("a host that throws answers internal_error and logs", async () => {
    const { ctx, outcome } = await propose(
      { changes: [{ path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] }] },
      {
        propose: () => {
          throw new Error("database down: secret detail");
        },
      },
    );
    expect(outcome.json.error.code).toBe("internal_error");
    expect(outcome.text).not.toContain("secret");
    expect(ctx.errors).toHaveLength(1);
  });
});

describe("permission and paths", () => {
  test("asks once for propose, with the ref and every path, before anything else", async () => {
    const { ctx } = await propose({
      ref: "main",
      changes: [
        { path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] },
        { path: "departments/einkauf/neu.c4v", content: "// neu\n" },
        { path: "departments/einkauf/alt.c4v", delete: true },
      ],
    });
    expect(ctx.requests).toEqual([
      {
        permission: "propose",
        tool: "propose_change",
        ref: "main",
        paths: [EINKAUF, "departments/einkauf/neu.c4v", "departments/einkauf/alt.c4v"],
      },
    ]);
  });

  test("a denied call answers forbidden and reads nothing", async () => {
    const { ctx, outcome } = await propose(
      { changes: [{ path: "catalog/systems.c4v", content: "// weg\n" }] },
      { allow: () => false },
    );
    expect(outcome.json).toEqual({
      error: {
        code: "forbidden",
        message: 'You may not call propose_change on ref "main".',
      },
    });
    expect(ctx.compiledRefs).toEqual([]);
    expect(ctx.proposals).toEqual([]);
  });

  test.each([
    ["../secrets.c4v", /is not a workspace path/],
    ["departments/einkauf/.git/config.c4v", /is not a workspace path/],
    ["README.md", /is not a workspace file/],
    ["departments/einkauf/notes.txt", /is not a workspace file/],
  ])("%s is refused as invalid_path before any read", async (path, message) => {
    const { ctx, outcome } = await propose({ changes: [{ path, content: "x" }] });
    expect(outcome.json.error.code).toBe("invalid_path");
    expect(outcome.json.error.message).toMatch(message);
    expect(ctx.compiledRefs).toEqual([]);
  });

  test("a path listed twice is refused", async () => {
    const { ctx, outcome } = await propose({
      changes: [
        { path: EINKAUF, content: "a" },
        { path: EINKAUF, delete: true },
      ],
    });
    expect(outcome.json.error).toEqual({
      code: "invalid_path",
      message: `"${EINKAUF}" is listed twice.`,
    });
    expect(ctx.compiledRefs).toEqual([]);
  });
});

// The texts of documents (ADR-0049): proposed like any file, and one that cannot be read is there all
// the same, so it is never replaced unseen.
describe("the text of a document", () => {
  const LATIN1 = "departments/einkauf/latin1.md";
  const NEW = "departments/einkauf/bestellen.md";
  const OLDER = "0a".repeat(20);
  const documents = { [LATIN1]: { unreadable: "encoding" } } as const;

  test("is created, up to 1 MiB with `content`", async () => {
    const content = "x".repeat(MAX_DOCUMENT_BYTES);
    const { ctx, outcome } = await propose({ changes: [{ path: NEW, content }] });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.files).toEqual([{ path: NEW, change: "created" }]);
    expect(ctx.proposals[0]?.changes.upsert).toEqual([{ path: NEW, content }]);

    const over = await propose({
      changes: [{ path: NEW, content: "ä".repeat(MAX_DOCUMENT_BYTES / 2 + 1) }],
    });
    expect(over.outcome.json.error.code).toBe("too_large");
    expect(over.ctx.proposals).toEqual([]);
  });

  test("is edited like any file", async () => {
    const { ctx, outcome } = await propose(
      { changes: [{ path: NEW, edits: [{ find: "alt", replace: "neu" }] }] },
      { documents: { [NEW]: "1. alt\n" } },
    );
    expect(outcome.json.files, outcome.text).toEqual([{ path: NEW, change: "updated" }]);
    expect(ctx.proposals[0]?.changes.upsert).toEqual([{ path: NEW, content: "1. neu\n" }]);
  });

  test("one that cannot be read is replaced or deleted only with base", async () => {
    for (const [change, reported] of [
      [{ path: LATIN1, content: "Neu\n" }, "updated"],
      [{ path: LATIN1, delete: true }, "deleted"],
    ] as const) {
      const without = await propose({ changes: [change] }, { documents });
      expect(without.outcome.json.error.code).toBe("base_required");
      expect(without.outcome.json.error.message).toContain(LATIN1);
      expect(without.ctx.proposals).toEqual([]);

      const { ctx, outcome } = await propose(
        { base: MAIN_COMMIT, changes: [change] },
        { documents },
      );
      expect(outcome.isError, outcome.text).toBe(false);
      expect(outcome.json.files).toEqual([{ path: LATIN1, change: reported }]);
      expect(ctx.proposals).toHaveLength(1);
    }
  });

  test("one that cannot be read takes no edits", async () => {
    const { ctx, outcome } = await propose(
      { base: MAIN_COMMIT, changes: [{ path: LATIN1, edits: [{ find: "a", replace: "b" }] }] },
      { documents },
    );
    expect(outcome.json.error).toEqual({
      code: "edit_failed",
      message: `The text of the document "${LATIN1}" cannot be read (not UTF-8, or too large), so \`edits\` cannot change it; nothing was proposed. Pass the whole new text as \`content\` or remove the file with \`delete\`, both with the \`commit\` of list_files as \`base\`.`,
    });
    expect(ctx.proposals).toEqual([]);
  });

  test("one that cannot be read on either side counts as changed since an older base", async () => {
    const changes = [{ path: LATIN1, content: "Neu\n" }];
    const unreadable = new Map([[LATIN1, { unreadable: "encoding" } as const]]);
    const cases = [
      // Unreadable on both sides: perhaps another text.
      { documents, history: { [OLDER]: unreadable } },
      // A colleague's unreadable text where there was none, and a readable one instead of it.
      { documents, history: { [OLDER]: new Map() } },
      { documents: { [LATIN1]: "Kollegin\n" }, history: { [OLDER]: unreadable } },
      // Deleted by a colleague since.
      { history: { [OLDER]: unreadable } },
    ];
    for (const options of cases) {
      const { ctx, outcome } = await propose({ base: OLDER, changes }, options);
      expect(outcome.json.error.code).toBe("ref_changed");
      expect(ctx.proposals).toEqual([]);
    }
    // Missing on both sides: a new text, whatever else happened.
    const created = await propose({ base: OLDER, changes }, { history: { [OLDER]: new Map() } });
    expect(created.outcome.json.files).toEqual([{ path: LATIN1, change: "created" }]);
  });
});

describe("limits", () => {
  async function invalid(args: Record<string, unknown>) {
    const { ctx, outcome } = await propose(args);
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(/Input validation error/);
    expect(ctx.requests).toEqual([]);
  }

  const edit = { path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] };

  test("the title is one line of 1-120 characters", async () => {
    await invalid({ title: "", changes: [edit] });
    await invalid({ title: "x".repeat(121), changes: [edit] });
    await invalid({ title: "zwei\nZeilen", changes: [edit] });
  });

  test("the description has at most 4000 characters", async () => {
    await invalid({ description: "x".repeat(4001), changes: [edit] });
  });

  test("1-50 changes, each of one form", async () => {
    await invalid({ changes: [] });
    const many = Array.from({ length: 51 }, (_, index) => ({
      path: `departments/einkauf/n${index}.c4v`,
      content: "",
    }));
    await invalid({ changes: many });
    await invalid({ changes: [{ path: EINKAUF }] });
    await invalid({ changes: [{ path: EINKAUF, content: "x", delete: true }] });
    await invalid({ changes: [{ path: EINKAUF, delete: false }] });
  });

  test("1-100 edits per file, with a find text", async () => {
    await invalid({ changes: [{ path: EINKAUF, edits: [] }] });
    await invalid({ changes: [{ path: EINKAUF, edits: [{ find: "", replace: "x" }] }] });
    const edits = Array.from({ length: 101 }, () => ({ find: "count 4", replace: "count 5" }));
    await invalid({ changes: [{ path: EINKAUF, edits }] });
  });

  test("files of at most 1,000,000 characters, 5,000,000 together", async () => {
    await invalid({ changes: [{ path: EINKAUF, content: "x".repeat(1_000_001) }] });
    const big = "x".repeat(1_000_000);
    const { ctx, outcome } = await propose({
      changes: Array.from({ length: 6 }, (_, index) => ({
        path: `departments/einkauf/gross${index}.c4v`,
        content: big,
      })),
    });
    expect(outcome.json.error.code).toBe("too_large");
    expect(ctx.compiledRefs).toEqual([]);
  });
});

describe("registration", () => {
  test("a host with propose lists the write tool after the read tools", async () => {
    const { session } = await proposeHost();
    const { tools } = await session.client.listTools();
    await session.close();
    // Only the write it hosts: no comment_on_proposal without `commentOnProposal`.
    expect(tools.map((tool) => tool.name)).toEqual([...READ_TOOL_NAMES, "propose_change"]);
    const tool = tools.find((entry) => entry.name === "propose_change");
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect([...(tool?.inputSchema.required ?? [])].sort()).toEqual(["changes", "title"]);
    expect([...(tool?.outputSchema?.required ?? [])].sort()).toEqual([
      "commit",
      "counts",
      "files",
      "proposal",
      "ref",
      "resolved",
    ]);
  });

  test("a host without propose (the CLI) gets no write tools", async () => {
    const session = await connect(exampleContext());
    const { tools } = await session.client.listTools();
    const outcome = await session.call("propose_change", {
      title: TITLE,
      changes: [{ path: EINKAUF, content: "x" }],
    });
    await session.close();
    expect(tools.map((tool) => tool.name)).toEqual([...READ_TOOL_NAMES]);
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(/propose_change not found/);
  });
});

// `proposal` adds the change to an open proposal as one commit (ProposalService.append on
// the server) instead of opening a new one.
describe("a change added to an open proposal", () => {
  const APPENDED_COMMIT = "a1".repeat(20);

  function appended(request: McpProposeRequest): McpProposeResult {
    return {
      status: "appended",
      ref: request.ref,
      commit: APPENDED_COMMIT,
      proposal: {
        number: 42,
        ref: "proposal/42",
        url: "https://c4visual.example.com/proposals/42",
      },
    };
  }

  const edit = { path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] };

  async function append(args: Record<string, unknown>, options = {}) {
    return propose(
      { proposal: 42, changes: [edit], ...args },
      { propose: appended, proposalStore: PROPOSAL_STORE, ...options },
    );
  }

  test("is read, compiled and gated on the proposal's branch and handed to the host", async () => {
    const { ctx, outcome } = await append({ description: "Antwort auf die Rückfrage." });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json).toEqual({
      ref: "main",
      commit: APPENDED_COMMIT,
      proposal: {
        number: 42,
        ref: "proposal/42",
        url: "https://c4visual.example.com/proposals/42",
      },
      appended: true,
      files: [{ path: EINKAUF, change: "updated" }],
      counts: { error: 0, warning: 15, info: 13 },
      resolved: 0,
    });
    // The permission names the proposal instead of a ref; the host checks its target and author.
    expect(ctx.requests).toEqual([
      { permission: "propose", tool: "propose_change", proposal: 42, paths: [EINKAUF] },
    ]);
    expect(ctx.proposalReads).toEqual([42]);
    expect(ctx.compiledRefs).toEqual([
      `file:proposal/42:${EINKAUF}`,
      "proposal/42",
      "overlay:proposal/42",
      "propose:main",
    ]);
    // The target as ref, the checked proposal head as base (compare-and-swap on the host).
    expect(ctx.proposals).toEqual([
      expect.objectContaining({
        ref: "main",
        baseCommit: PROPOSAL_COMMIT,
        title: TITLE,
        description: "Antwort auf die Rückfrage.",
        proposal: 42,
      }),
    ]);
  });

  test("ref may name the proposal's branch or its target, nothing else", async () => {
    for (const ref of ["proposal/42", "main"]) {
      const { outcome } = await append({ ref });
      expect(outcome.isError, outcome.text).toBe(false);
    }
    const { ctx, outcome } = await append({ ref: "scenario/erp-2027" });
    expect(outcome.json.error).toEqual({
      code: "unknown_ref",
      message:
        'Proposal #42 is on "proposal/42" and targets "main"; leave out `ref` with `proposal`.',
    });
    expect(ctx.proposals).toEqual([]);
  });

  test("a closed proposal answers proposal_closed and proposes nothing", async () => {
    const { ctx, outcome } = await append({ proposal: 41 });
    expect(outcome.json.error).toEqual({
      code: "proposal_closed",
      message:
        "Proposal #41 is merged: closed proposals take no commits, so nothing was proposed. Leave out `proposal` to open a new one.",
    });
    expect(ctx.compiledRefs).toEqual([]);
    expect(ctx.proposals).toEqual([]);
  });

  test("an unknown proposal, or a host without proposals, answers not_found", async () => {
    const unknown = await append({ proposal: 7 });
    expect(unknown.outcome.json.error.code).toBe("not_found");
    expect(unknown.ctx.compiledRefs).toEqual([]);
    const without = await propose({ proposal: 42, changes: [edit] }, { propose: appended });
    expect(without.outcome.json.error).toEqual({
      code: "not_found",
      message: "This server has no proposals; leave out `proposal`.",
    });
  });

  test("paths are checked before the proposal is read; a denied call reads nothing", async () => {
    const invalid = await append({ changes: [{ path: "../x.c4v", content: "x" }] });
    expect(invalid.outcome.json.error.code).toBe("invalid_path");
    expect(invalid.ctx.proposalReads).toEqual([]);
    const denied = await append({}, { allow: () => false });
    expect(denied.outcome.json.error).toEqual({
      code: "forbidden",
      message: "You may not call propose_change on proposal #42.",
    });
    expect(denied.ctx.proposalReads).toEqual([]);
  });

  test("the host's proposal_closed passes through (closed while the change was checked)", async () => {
    const { outcome } = await append(
      {},
      {
        propose: (): McpProposeResult => ({
          status: "refused",
          code: "proposal_closed",
          text: { key: "proposalNotOpen" },
        }),
        locale: "de",
      },
    );
    // The host's text is rendered in the caller's language.
    expect(outcome.json.error).toEqual({
      code: "proposal_closed",
      message:
        "Der Vorschlag ist abgeschlossen (übernommen, abgelehnt oder zurückgezogen) und nimmt keine Commits an; nichts wurde vorgeschlagen. Lassen Sie `proposal` weg, um einen neuen zu öffnen.",
    });
  });

  test("an introduced error is refused on the proposal's branch as well", async () => {
    const { ctx, outcome } = await append({
      changes: [
        { path: EINKAUF, edits: [{ find: "uses erp.einkauf", replace: "uses erp.gibtsnicht" }] },
      ],
    });
    expect(outcome.json.error.code).toBe("compile_errors");
    expect(ctx.proposals).toEqual([]);
  });
});

// ADR-0021 (a write is checked against the version the client loaded): `base` is the commit
// get_file answered. A change to a file that differs between `base` and the head is refused with
// ref_changed instead of silently undoing a collaborator's change; a whole-file replacement or a
// delete without `base` is refused with base_required.
describe("base: the commit the client read", () => {
  const OLD = "0b5e".repeat(10);
  const SYSTEMS = "catalog/systems.c4v";
  const IT = "departments/it/it.c4v";
  /** Einkauf as the client read it at OLD: a collaborator changed `count 3` to `count 4` since. */
  const OLD_EINKAUF = EINKAUF_TEXT.replace("count 4", "count 3");
  const renamed = (text: string) =>
    text.replace('department einkauf "Einkauf"', 'department einkauf "Einkauf und Beschaffung"');

  /** The workspace at OLD: main's files with `changed` (`null`: the file did not exist yet). */
  function history(changed: Readonly<Record<string, string | null>>) {
    const files = new Map(WORKSPACE_FILES);
    for (const [path, content] of Object.entries(changed)) {
      if (content === null) files.delete(path);
      else files.set(path, content);
    }
    return { history: { [OLD]: files } };
  }

  async function refused(args: Record<string, unknown>, options = {}) {
    const { ctx, outcome } = await propose(args, options);
    expect(outcome.isError, outcome.text).toBe(true);
    expect(ctx.proposals).toEqual([]);
    expect(ctx.compiledRefs).not.toContain("overlay:main");
    return { ctx, error: outcome.json.error };
  }

  test("a content replacement of a file changed since base is refused, naming it", async () => {
    const { ctx, error } = await refused(
      { base: OLD, changes: [{ path: EINKAUF, content: renamed(OLD_EINKAUF) }] },
      history({ [EINKAUF]: OLD_EINKAUF }),
    );
    expect(error).toEqual({
      code: "ref_changed",
      message: `Changed on "main" since base ${OLD}: "${EINKAUF}"; nothing was proposed, so nobody's change is undone. Read it again with get_file, redo your change on the new text and pass the new \`commit\` as \`base\`.`,
    });
    // The head, then the same path at base; nothing compiled, the host never asked.
    expect(ctx.compiledRefs).toEqual([`file:main:${EINKAUF}`, `file:${OLD}:${EINKAUF}`]);
  });

  test("only other files changed since base: the proposal goes onto the head", async () => {
    const { ctx, outcome } = await propose(
      { base: OLD, changes: [{ path: EINKAUF, content: renamed(EINKAUF_TEXT) }] },
      history({ [SYSTEMS]: `${EXAMPLE_FILES.get(SYSTEMS)}\n// vorher\n` }),
    );
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.files).toEqual([{ path: EINKAUF, change: "updated" }]);
    expect(ctx.proposals).toEqual([
      expect.objectContaining({
        ref: "main",
        baseCommit: MAIN_COMMIT,
        base: OLD,
        changes: { upsert: [{ path: EINKAUF, content: renamed(EINKAUF_TEXT) }], delete: [] },
      }),
    ]);
  });

  test("a delete of a file changed since base is refused", async () => {
    const { error } = await refused(
      { base: OLD, changes: [{ path: EINKAUF, delete: true }] },
      history({ [EINKAUF]: OLD_EINKAUF }),
    );
    expect(error.code).toBe("ref_changed");
    expect(error.message).toContain(`"${EINKAUF}"`);
  });

  test("every changed path is named: edits too, and a file created since base", async () => {
    const { error } = await refused(
      {
        base: OLD,
        changes: [
          { path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] },
          { path: SYSTEMS, edits: [{ find: '"ERP"', replace: '"ERP (S/4HANA)"' }] },
          { path: IT, content: "// neu\n" },
        ],
      },
      history({ [EINKAUF]: OLD_EINKAUF, [IT]: null }),
    );
    expect(error.code).toBe("ref_changed");
    expect(error.message).toContain(`since base ${OLD}: "${EINKAUF}", "${IT}"; nothing was`);
    expect(error.message).not.toContain(SYSTEMS);
  });

  test("base = the head: checked as before, nothing else is read", async () => {
    const { ctx, outcome } = await propose({
      base: MAIN_COMMIT,
      changes: [{ path: EINKAUF, content: renamed(EINKAUF_TEXT) }],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(ctx.compiledRefs).toEqual([
      `file:main:${EINKAUF}`,
      "main",
      "overlay:main",
      "propose:main",
    ]);
    expect(ctx.proposals[0]).toMatchObject({ baseCommit: MAIN_COMMIT, base: MAIN_COMMIT });
  });

  test("a base the host does not know answers unknown_ref", async () => {
    const unknown = "ab".repeat(20);
    const { error } = await refused({
      base: unknown,
      changes: [{ path: EINKAUF, content: renamed(EINKAUF_TEXT) }],
    });
    expect(error).toEqual({
      code: "unknown_ref",
      message: `Base ${unknown} is not a commit of this workspace; nothing was proposed. Pass the \`commit\` get_file or list_files answered.`,
    });
  });

  test("base is a full commit id", async () => {
    const { ctx, outcome } = await propose({
      base: "main",
      changes: [{ path: EINKAUF, content: renamed(EINKAUF_TEXT) }],
    });
    expect(outcome.text).toMatch(/Input validation error/);
    expect(ctx.requests).toEqual([]);
  });

  test("without base, replacing or deleting an existing file answers base_required", async () => {
    const { error } = await refused({
      changes: [
        { path: EINKAUF, content: renamed(EINKAUF_TEXT) },
        { path: "departments/einkauf/neu.c4v", content: "// neu\n" },
        { path: IT, delete: true },
      ],
    });
    expect(error).toEqual({
      code: "base_required",
      message: `Replacing or deleting an existing file needs \`base\`: "${EINKAUF}", "${IT}"; nothing was proposed. Pass the \`commit\` get_file answered when you read them, or use \`edits\`.`,
    });
  });

  test("edits and new files may leave base out", async () => {
    const { ctx, outcome } = await propose({
      changes: [
        { path: EINKAUF, edits: [{ find: "count 4", replace: "count 5" }] },
        { path: "departments/einkauf/neu.c4v", content: "// neu\n" },
      ],
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(ctx.proposals).toHaveLength(1);
    expect(ctx.proposals[0]).not.toHaveProperty("base");
  });

  test("a stale append is refused: the proposal got another commit since base", async () => {
    const options = { propose: createdProposal, proposalStore: PROPOSAL_STORE };
    const args = { proposal: 42, changes: [{ path: EINKAUF, content: renamed(EINKAUF_TEXT) }] };
    // MAIN_COMMIT was the proposal's head when the client read it; it is PROPOSAL_COMMIT now.
    const { error } = await refused({ ...args, base: MAIN_COMMIT }, options);
    expect(error).toEqual({
      code: "ref_changed",
      message: `Proposal #42 got another commit since base ${MAIN_COMMIT}: "${EINKAUF}" may have changed; nothing was proposed. Read the files again with get_file and ref "proposal/42", redo the change on them and pass that commit as \`base\`.`,
    });
    // Read at the current head: the host gets it as `base` for its compare-and-swap.
    const { ctx, outcome } = await propose({ ...args, base: PROPOSAL_COMMIT }, options);
    expect(outcome.isError, outcome.text).toBe(false);
    expect(ctx.proposals).toEqual([
      expect.objectContaining({ proposal: 42, baseCommit: PROPOSAL_COMMIT, base: PROPOSAL_COMMIT }),
    ]);
  });
});
