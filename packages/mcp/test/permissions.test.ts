import { READ_TOOL_NAMES } from "@c4visual/mcp";
import { beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect, exampleContext } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

/** One valid call per tool. */
const CALLS: Readonly<Record<(typeof READ_TOOL_NAMES)[number], Record<string, unknown>>> = {
  list_refs: {},
  search_elements: { query: "erp" },
  get_element: { key: "element:erp" },
  list_diagnostics: {},
  get_process_journey: { process: "o2c" },
  get_process_map: { area: "vertrieb" },
  get_value_stream_maturity: { valueStream: "auftragsabwicklung" },
  get_masterdata_lineage: { data: "material" },
  get_capability_coverage: {},
  validate_dsl: {
    files: [{ path: "departments/einkauf/notes.c4v", content: "// nothing yet\n" }],
  },
  list_files: {},
  get_file: { path: "catalog/systems.c4v" },
  explain_measure: { measure: "nettoumsatz" },
  get_data_object: { data: "kunde" },
  get_fact: { fact: "rechnungsposition" },
  get_context_pack: { chunk: "nettoumsatz" },
  get_join_path: { fact: "rechnungsposition" },
  find_source: { field: "rechnungsposition.nettowert" },
  get_document: { document: "logistik.lieferung_annehmen" },
};

describe("every tool checks the permission through ctx", () => {
  test.each(READ_TOOL_NAMES.map((name) => [name]))(
    "%s asks once for read, with its ref",
    async (name) => {
      const ctx = exampleContext();
      const session = await connect(ctx);
      const outcome = await session.call(name, CALLS[name]);
      await session.close();
      expect(outcome.isError, outcome.text).toBe(false);
      expect(ctx.requests).toHaveLength(1);
      expect(ctx.requests[0]).toEqual({
        permission: "read",
        tool: name,
        ...(name === "list_refs" ? {} : { ref: "main" }),
        ...(name === "validate_dsl" ? { paths: ["departments/einkauf/notes.c4v"] } : {}),
      });
    },
  );

  test("the ref argument is what gets authorized", async () => {
    const ctx = exampleContext();
    const session = await connect(ctx);
    await session.call("list_diagnostics", { ref: "scenario/erp-2027" });
    await session.close();
    expect(ctx.requests).toEqual([
      { permission: "read", tool: "list_diagnostics", ref: "scenario/erp-2027" },
    ]);
  });
});

describe("a denied call", () => {
  test.each(READ_TOOL_NAMES.map((name) => [name]))(
    "%s answers forbidden and reads nothing",
    async (name) => {
      let listed = false;
      const ctx = exampleContext({ allow: () => false });
      const session = await connect({
        ...ctx,
        async listRefs() {
          listed = true;
          return ctx.listRefs();
        },
      });
      const outcome = await session.call(name, CALLS[name]);
      await session.close();
      expect(outcome.isError).toBe(true);
      expect(outcome.json.error.code).toBe("forbidden");
      expect(ctx.compiledRefs).toEqual([]);
      expect(listed).toBe(false);
    },
  );

  test("a host can deny by ref, e.g. proposals of other departments", async () => {
    const ctx = exampleContext({ allow: (request) => request.ref !== "proposal/7" });
    const session = await connect(ctx);
    const denied = await session.call("get_element", { key: "erp", ref: "proposal/7" });
    const allowed = await session.call("get_element", { key: "erp" });
    await session.close();
    expect(denied.json).toEqual({
      error: { code: "forbidden", message: 'You may not call get_element on ref "proposal/7".' },
    });
    expect(allowed.isError).toBe(false);
    expect(ctx.compiledRefs).toEqual(["main"]);
  });

  test.each([
    ["de", ["token"], "Dieser Verbindung fehlt die Berechtigung „Vorschlagen“."],
    ["en", ["token"], 'This connection lacks the permission "Propose".'],
    ["de", ["role"], "Ihre Rolle darf keine Änderungen vorschlagen."],
    ["en", ["role"], "Your role may not propose changes."],
    [
      "de",
      ["token", "role"],
      "Dieser Verbindung fehlt die Berechtigung „Vorschlagen“. Ihre Rolle darf keine Änderungen vorschlagen.",
    ],
    [
      "en",
      ["token", "role"],
      'This connection lacks the permission "Propose". Your role may not propose changes.',
    ],
  ] as const)(
    "the answer names the host's reasons in its order (%s, %j, #760)",
    async (locale, reasons, text) => {
      const ctx = exampleContext({ locale });
      const session = await connect({ ...ctx, authorize: () => ({ reasons }) });
      const outcome = await session.call("get_element", { key: "erp" });
      await session.close();
      const first =
        locale === "de"
          ? "Sie dürfen get_element nicht auf der Ref „main“ aufrufen."
          : 'You may not call get_element on ref "main".';
      expect(outcome.isError).toBe(true);
      expect(outcome.json).toEqual({ error: { code: "forbidden", message: `${first} ${text}` } });
      expect(ctx.compiledRefs).toEqual([]);
    },
  );

  test.each([
    ["de", ["a.c4v"], "Diese Datei liegt außerhalb Ihrer Abteilungen: „a.c4v“."],
    ["en", ["a.c4v"], 'This file is outside your departments: "a.c4v".'],
    [
      "de",
      ["a.c4v", "b.c4v"],
      "Diese Dateien liegen außerhalb Ihrer Abteilungen: „a.c4v“, „b.c4v“.",
    ],
    ["en", ["a.c4v", "b.c4v"], 'These files are outside your departments: "a.c4v", "b.c4v".'],
  ] as const)("the files outside the departments (%s, %j, #760)", async (locale, outside, text) => {
    const ctx = exampleContext({ locale });
    const session = await connect({
      ...ctx,
      authorize: () => ({ reasons: ["department"], outside }),
    });
    const outcome = await session.call("get_element", { key: "erp" });
    await session.close();
    expect(outcome.json.error.code).toBe("forbidden");
    expect(outcome.json.error.message.endsWith(` ${text}`), outcome.json.error.message).toBe(true);
  });

  test("anything but true denies, whatever a host answers", async () => {
    const odd = [
      undefined,
      null,
      1,
      "yes",
      {},
      { reasons: [] },
      { reasons: ["x"] },
      { allowed: true },
    ];
    for (const answer of odd) {
      const ctx = exampleContext();
      const session = await connect({ ...ctx, authorize: () => answer as unknown as boolean });
      const outcome = await session.call("get_element", { key: "erp" });
      await session.close();
      expect(outcome.isError, JSON.stringify(answer)).toBe(true);
      expect(outcome.json, JSON.stringify(answer)).toEqual({
        error: { code: "forbidden", message: 'You may not call get_element on ref "main".' },
      });
      expect(ctx.compiledRefs).toEqual([]);
    }
  });

  test("an async authorize works the same", async () => {
    const ctx = exampleContext();
    const session = await connect({ ...ctx, authorize: async () => false });
    const outcome = await session.call("list_refs");
    await session.close();
    expect(outcome.json.error.code).toBe("forbidden");
  });
});

describe("host failures", () => {
  test("an authorize that throws denies the call as internal_error", async () => {
    const ctx = exampleContext();
    const session = await connect({
      ...ctx,
      authorize() {
        throw new Error("role lookup failed");
      },
    });
    const outcome = await session.call("get_element", { key: "erp" });
    await session.close();
    expect(outcome.json.error.code).toBe("internal_error");
    expect(ctx.compiledRefs).toEqual([]);
    expect(ctx.errors).toEqual([new Error("role lookup failed")]);
  });

  test("a failing compile cache is logged through onError, not sent to the client", async () => {
    const ctx = exampleContext({ fail: true });
    const session = await connect(ctx);
    const outcome = await session.call("search_elements", { query: "erp" });
    await session.close();
    expect(outcome.json.error.code).toBe("internal_error");
    expect(outcome.text).not.toMatch(/secret/);
    expect(ctx.errors).toHaveLength(1);
  });

  test("an unknown ref answers unknown_ref", async () => {
    const session = await connect();
    const outcomes = await Promise.all(
      READ_TOOL_NAMES.filter((name) => name !== "list_refs").map((name) =>
        session.call(name, { ...CALLS[name], ref: "scenario/nope" }),
      ),
    );
    await session.close();
    for (const outcome of outcomes) expect(outcome.json.error.code).toBe("unknown_ref");
  });
});
