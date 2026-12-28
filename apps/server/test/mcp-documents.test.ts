// The documents over MCP (#580): an AI client reads a text with the state its page shows, in every kind of version, and learns
// neither who wrote or approved it nor what a reader reported. The tools' own cases: packages/mcp/test/get-document.test.ts.

import { GetDocumentOutputSchema, READ_TOOL_NAMES } from "@c4visual/mcp";
import { describe, expect, test, vi } from "vitest";
import { appPageUrl } from "../src/mcp/documents.ts";
import {
  call,
  commit,
  confirm,
  DOCUMENT,
  EINKAUF,
  einkauf,
  GUIDE,
  propose,
  refUrl,
  SCENARIO,
  type Started,
  scenario,
  states,
  TEXT,
  textAt,
  useStanding,
} from "./document-standing-fixtures.ts";
import { sessionFor } from "./helpers.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const start = useStanding();
const APP = "http://localhost:3000/r";
const PICTURE = "ab".repeat(32);

/** One tool call of a viewer over the endpoint: the answer's text and its JSON. */
async function ask(s: Started, name: string, args: Record<string, unknown> = {}) {
  const { cookie } = await sessionFor(s.server, [{ role: "viewer" }]);
  const response = await s.app.inject({
    method: "POST",
    url: "/mcp?lang=en",
    headers: {
      cookie,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  expect(response.statusCode, response.body).toBe(200);
  const text = response.json().result.content[0].text as string;
  // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON answers.
  return { text, json: JSON.parse(text) as any, body: response.body };
}

const read = async (s: Started, ref = "main", document: string = DOCUMENT) =>
  GetDocumentOutputSchema.parse((await ask(s, "get_document", { ref, document })).json);

/** The documents of the process as the journey names them: `approved`, `taken-over*` when something has changed. */
async function named(s: Started, ref = "main", process = "p2p"): Promise<Record<string, string>> {
  const { json } = await ask(s, "get_process_journey", { ref, process });
  return Object.fromEntries(
    json.documents.map(({ document, state, changed }: Record<string, string>) => [
      document,
      `${state}${changed ? "*" : ""}`,
    ]),
  );
}

async function report(s: Started, who: { cookie: string }, text: string, ref = "main") {
  const sent = await s.app.inject({
    method: "POST",
    url: `${refUrl(ref)}/reader-reports`,
    headers: { cookie: who.cookie },
    payload: { kind: "wrong", text, element: DOCUMENT, commit: await s.workspace.resolve(ref) },
  });
  expect(sent.statusCode, sent.body).toBe(204);
}

describe("the state of a text", () => {
  test("taken over, approved, changed since: as the page says it, in the tool and in the journey", async () => {
    const s = await start();
    expect(await read(s)).toMatchObject({
      kind: "work_instruction",
      department: "org:einkauf",
      state: "taken-over",
      text: "Alt.\n",
      openReports: { count: 0 },
      version: { commit: await s.workspace.resolve("main") },
      page: `${APP}/main/e/documents/document%3Aeinkauf.bestellen`,
      describes: [
        {
          target: "process:p2p",
          step: "bestellen",
          page: `${APP}/main/process/p2p?step=bestellen`,
        },
      ],
    });
    expect(await named(s)).toEqual({
      [DOCUMENT]: "taken-over",
      "document:einkauf.woanders": "elsewhere",
    });

    await confirm(s);
    const { approval } = await textAt(s);
    expect(await read(s)).toMatchObject({ state: "approved", at: approval?.at });
    expect(await named(s)).toMatchObject({ [DOCUMENT]: "approved" });

    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    const changed = await read(s);
    expect(changed).toMatchObject({
      state: "approved",
      describes: [{ step: "bestellen", changed: true }],
      changes: [
        {
          target: "process:p2p",
          step: "bestellen",
          parts: [
            {
              name: "Bestellen",
              state: "changed",
              facts: [{ fact: "system", before: ["ERP"], after: ["Neues ERP"] }],
            },
          ],
        },
      ],
    });
    expect(await named(s)).toMatchObject({ [DOCUMENT]: "approved*" });

    // Confirmed again: the approval stays the one of before, with the day somebody said so.
    await confirm(s);
    const again = await read(s);
    expect(again).toMatchObject({ state: "approved", at: approval?.at });
    expect(again.confirmedAt).toBe((await textAt(s)).standing.confirmation?.at);
    expect(again).not.toHaveProperty("changes");

    // The guide of a system, and a document kept elsewhere.
    const { json } = await ask(s, "get_element", { key: "element:erp" });
    expect(json.documents).toEqual([
      {
        document: GUIDE,
        kind: "system_guide",
        state: "taken-over",
        page: `${APP}/main/e/documents/document%3Astoerungen`,
      },
    ]);
    const elsewhere = await read(s, "main", "einkauf.woanders");
    expect(elsewhere).toMatchObject({ state: "elsewhere", url: "https://dokumente.example/1" });
    expect(elsewhere).not.toHaveProperty("text");
  });

  test("a scenario, its commit, a snapshot and a proposal each have their own state and pages", async () => {
    const s = await start();
    await confirm(s);
    await scenario(s);
    await commit(s, SCENARIO, { [EINKAUF]: einkauf({ order: "system neu" }) });
    expect(await read(s, SCENARIO)).toMatchObject({
      ref: SCENARIO,
      state: "approved",
      describes: [
        { changed: true, page: `${APP}/scenario%2Fneues-erp/process/p2p?step=bestellen` },
      ],
      page: `${APP}/scenario%2Fneues-erp/e/documents/document%3Aeinkauf.bestellen`,
      openReports: { count: 0 },
    });
    expect(await named(s, SCENARIO)).toMatchObject({ [DOCUMENT]: "approved*" });
    expect(await named(s)).toMatchObject({ [DOCUMENT]: "approved" });

    // A commit takes no reports, and its page shows none.
    const head = (await s.workspace.resolve(SCENARIO)) as string;
    const atCommit = await read(s, head);
    expect(atCommit).toMatchObject({ ref: head, state: "approved", text: "Alt.\n" });
    expect(atCommit).not.toHaveProperty("openReports");

    // A snapshot keeps the state of its commit, and takes no reports either.
    const taken = await call(s, { cookie: s.expert.cookie }, "POST", "/api/v1/snapshots", {
      name: "vor-golive",
      ref: SCENARIO,
    });
    expect(taken.status, JSON.stringify(taken.body)).toBe(201);
    const snapshot = await read(s, "snapshot/vor-golive");
    expect(snapshot).toMatchObject({
      state: "approved",
      describes: [{ changed: true }],
      page: `${APP}/snapshot%2Fvor-golive/e/documents/document%3Aeinkauf.bestellen`,
    });
    expect(snapshot).not.toHaveProperty("openReports");

    const { ref } = await propose(s, { [TEXT]: "Vorgeschlagen.\n" });
    const proposed = await read(s, ref);
    expect(proposed).toMatchObject({ state: "proposed", text: "Vorgeschlagen.\n" });
    expect(proposed).not.toHaveProperty("at");
    expect(await named(s, ref)).toMatchObject({ [DOCUMENT]: "proposed" });
    expect(await states(s, ref)).toMatchObject({ [DOCUMENT]: "proposed" });
  });

  test("a renamed process keeps the state of its documents, and is no change of theirs", async () => {
    const s = await start();
    await confirm(s);
    await commit(
      s,
      "main",
      { [EINKAUF]: einkauf().replaceAll("p2p", "beschaffung") },
      { renamedKeys: { "process:p2p": "process:beschaffung" } },
    );
    const renamed = await read(s);
    expect(renamed).toMatchObject({
      state: "approved",
      describes: [{ target: "process:beschaffung", step: "bestellen" }],
    });
    expect(renamed.describes[0]).not.toHaveProperty("changed");
    expect(await named(s, "main", "beschaffung")).toMatchObject({ [DOCUMENT]: "approved" });
  });
});

describe("what never leaves", () => {
  test("open reports are counted with the day of the last one", async () => {
    const s = await start();
    await report(s, s.expert, "Der Knopf heißt anders.");
    await report(s, s.kai, "Schritt 3 fehlt.");
    const { openReports } = await read(s);
    expect(openReports).toEqual({
      count: 2,
      latest: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    // Those of one document are not those of another.
    expect((await read(s, "main", GUIDE)).openReports).toEqual({ count: 0 });
  });

  test("no answer of a read tool holds a person of a document, the text of a report, or a picture", async () => {
    const s = await start();
    const otto = await s.person("Otto Schreiber", [{ role: "keyuser", department: "einkauf" }]);
    // Written by one person, let in by a second, confirmed by a third.
    const made = await call(s, { cookie: otto.cookie }, "POST", "/api/v1/proposals", {
      title: "Neue Maske",
      target: "main",
      baseCommit: await s.workspace.resolve("main"),
      changes: {
        upsert: [{ path: TEXT, content: `![Die Maske](picture:${PICTURE})\nNeu.\n` }],
      },
      origin: "editor",
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const merged = await call(
      s,
      { cookie: s.expert.cookie },
      "POST",
      `/api/v1/proposals/${made.body.number}/merge`,
      { expectedHead: made.body.head, expectedTargetHead: await s.workspace.resolve("main") },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    await confirm(s);
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    await confirm(s);
    await report(s, otto, "Geheimer Hinweis XK01.");
    // The page does name them, so there is something to find.
    const page = JSON.stringify(await textAt(s));
    expect(page).toContain("Kai Keyuser");
    expect(page).toContain("Otto Schreiber");

    const calls: Readonly<
      Record<(typeof READ_TOOL_NAMES)[number], readonly Record<string, unknown>[]>
    > = {
      list_refs: [{}],
      search_elements: [{ query: "Bestellen" }, { kinds: ["document"] }],
      get_element: [{ key: DOCUMENT }, { key: "process:p2p" }, { key: "element:erp" }],
      list_diagnostics: [{}],
      get_process_journey: [{ process: "p2p" }],
      get_process_map: [{}],
      get_value_stream_maturity: [{}],
      get_masterdata_lineage: [{}],
      get_capability_coverage: [{}],
      validate_dsl: [{ files: [{ path: EINKAUF, content: einkauf() }] }],
      list_files: [{}],
      get_file: [{ path: EINKAUF }, { path: TEXT }],
      explain_measure: [{ measure: "keine" }],
      get_data_object: [{ data: "keine" }],
      get_fact: [{ fact: "keiner" }],
      get_context_pack: [{}, { format: "json" }],
      get_join_path: [{ fact: "keiner" }],
      find_source: [{ field: "keines" }],
      get_document: [{ document: DOCUMENT }, { document: GUIDE }],
    };
    for (const name of READ_TOOL_NAMES) {
      for (const args of calls[name]) {
        const { body } = await ask(s, name, args);
        for (const secret of [
          "Kai Keyuser",
          "Otto Schreiber",
          "Eva Expertin",
          "XK01",
          s.kai.userId,
          otto.userId,
          "/pictures/",
          "data:image",
          "base64",
        ]) {
          expect(body, `${name} ${JSON.stringify(args)}`).not.toContain(secret);
        }
        // The exact text of a file is for editing; it names a picture, no tool returns one.
        if (name !== "get_file") expect(body, name).not.toContain(PICTURE);
      }
    }
    expect((await read(s)).text).toBe("![Die Maske]\nNeu.\n");
  });
});

test("the pages of a document and a process, as the web app writes their addresses", () => {
  const url = "https://c4.example.com/base//";
  expect(appPageUrl(url, "scenario/erp-2027", "document:einkauf.bestellen")).toBe(
    "https://c4.example.com/base/r/scenario%2Ferp-2027/e/documents/document%3Aeinkauf.bestellen",
  );
  expect(appPageUrl(url, "main", "process:o2c")).toBe(
    "https://c4.example.com/base/r/main/process/o2c",
  );
  expect(appPageUrl(url, "main", "process:o2c", "Task 1&2")).toBe(
    "https://c4.example.com/base/r/main/process/o2c?step=Task%201%262",
  );
});
