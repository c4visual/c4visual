import { type CompileResult, compile } from "@c4visual/engine";
import type { McpContext, McpDocumentRecord, McpDocumentStanding } from "@c4visual/mcp";
import {
  type DocumentKey,
  documentFileOf,
  documentList,
  type FileSet,
  isDocumentPath,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { PART_LENGTH } from "../src/format/parts";
import { connect, exampleContext, MAIN_COMMIT, type TestContext } from "./helpers";

// The documents of a step for AI clients (#580): the text with its state, and the documents named beside a process and an element.
// The state comes from the host's records, which are made up here; the server's own are tested in apps/server.

const PICTURE = "ab".repeat(32);
const TEXT = `# Bestellen\n\n1. Maske öffnen ![Maske *Bestellung*](picture:${PICTURE} "Kopfdaten")\n2. Speichern\n`;
const LONG = Array.from({ length: 3000 }, (_, index) => `Zeile ${index} 😀 mit etwas Text`).join(
  "\n",
);
/** One line without any break: it has to be cut inside. */
const ONE_LINE = "😀".repeat(PART_LENGTH);

const FILES: FileSet = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/base.c4v",
    `company muster "Muster GmbH" { }
system erp "ERP" {
  category erp
  module einkauf "ERP Einkauf" { }
}
system crm "CRM" { category crm }
interface crm_erp crm -> erp "Kunden" { protocol rest }
document stoerungen "Störungen" {
  kind system_guide
  file "stoerungen.md"
  describes erp
  describes interface crm_erp
}
document handbuch "Handbuch" {
  kind system_guide
  url "https://dms.example/handbuch"
  describes erp.einkauf
}
`,
  ],
  ["catalog/stoerungen.md", "Neu starten.\n"],
  [
    "departments/einkauf/einkauf.c4v",
    `department einkauf "Einkauf" {
  process p2p "Purchase-to-Pay" {
    step bestellen "Bestellen" { system erp.einkauf calls ablage }
    step ablegen "Ablegen" { manual }
  }
  process ablage "Ablage" {
    step lochen "Lochen" { manual }
  }
  document bestellen "Bestellen" {
    kind work_instruction
    file "bestellen.md"
    describes p2p
    describes p2p step "bestellen"
  }
  document lang "Lang" { kind work_instruction file "lang.md" describes p2p step "ablegen" }
  document zeile "Eine Zeile" { kind test_case file "zeile.md" describes p2p }
  document fehlt "Fehlt" { kind work_instruction file "fehlt.md" describes p2p step "ablegen" }
}
`,
  ],
  ["departments/einkauf/bestellen.md", TEXT],
  ["departments/einkauf/lang.md", LONG],
  ["departments/einkauf/zeile.md", ONE_LINE],
]);

let compiled: CompileResult;
beforeAll(async () => {
  const texts = [...FILES].filter(([path]) => isDocumentPath(path));
  compiled = await compile(
    FILES,
    documentList(texts.map(([path, text]) => documentFileOf(path, text))),
  );
});

const RECORD: McpDocumentRecord = {
  state: "approved",
  at: "2027-03-01T08:00:00.000Z",
  confirmedAt: "2027-03-05T08:00:00.000Z",
  version: { commit: "c".repeat(40), at: "2027-02-28T08:00:00Z" },
  changes: [
    {
      target: "process:p2p",
      step: "bestellen",
      gone: false,
      parts: [
        {
          step: "bestellen",
          name: "Bestellen",
          state: "changed",
          facts: [
            {
              fact: "system",
              before: [{ fact: "system", key: "element:crm", name: "CRM" }],
              after: [{ fact: "system", key: "element:erp.einkauf", name: "ERP Einkauf" }],
            },
            { fact: "manual", before: [{ fact: "manual" }], after: [] },
          ],
        },
      ],
    },
  ],
  reports: { count: 2, latest: "2027-03-04" },
};

const STATES = new Map<DocumentKey, McpDocumentStanding>([
  ["document:einkauf.bestellen", { state: "approved", changed: true }],
  ["document:einkauf.lang", { state: "taken-over", changed: false }],
  ["document:einkauf.zeile", { state: "proposed", changed: false }],
  ["document:stoerungen", { state: "approved", changed: false }],
]);

/** A host with records, as the server is; without `records` one like the CLI. */
function host(records: Partial<McpContext> | null = {}) {
  const documents = Object.fromEntries([...FILES].filter(([path]) => isDocumentPath(path)));
  const ctx: TestContext = {
    ...exampleContext({ documents }),
    compiled: async (ref) =>
      ref === "main" ? { ref, commit: MAIN_COMMIT, result: compiled } : undefined,
  };
  const asked: unknown[] = [];
  if (records === null) return { ctx, asked };
  return {
    asked,
    ctx: {
      ...ctx,
      documentStates: async (ref: string, commit: string) => {
        asked.push(["states", ref, commit]);
        return STATES;
      },
      documentRecord: async (ref: string, commit: string, document: { key: string }) => {
        asked.push(["record", ref, commit, document.key]);
        return RECORD;
      },
      appPage: (ref: string, key: string, step?: string) =>
        `https://app.example/${ref}/${key}${step === undefined ? "" : `/${step}`}`,
      ...records,
    },
  };
}

async function ask(ctx: McpContext, name: string, args: Record<string, unknown>) {
  const session = await connect(ctx);
  const outcome = await session.call(name, args);
  await session.close();
  // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON answers.
  return { ...outcome, json: outcome.json as any };
}

describe("get_document", () => {
  test("returns the text with its state, what changed, the open reports and the pages", async () => {
    const { ctx, asked } = host();
    const { json } = await ask(ctx, "get_document", { document: "einkauf.bestellen" });
    expect(json).toEqual({
      ref: "main",
      commit: MAIN_COMMIT,
      document: "document:einkauf.bestellen",
      kind: "work_instruction",
      department: "org:einkauf",
      state: "approved",
      at: "2027-03-01T08:00:00.000Z",
      confirmedAt: "2027-03-05T08:00:00.000Z",
      version: { commit: "c".repeat(40), at: "2027-02-28T08:00:00Z" },
      describes: [
        { target: "process:p2p", page: "https://app.example/main/process:p2p" },
        {
          target: "process:p2p",
          step: "bestellen",
          changed: true,
          page: "https://app.example/main/process:p2p/bestellen",
        },
      ],
      changes: [
        {
          target: "process:p2p",
          step: "bestellen",
          parts: [
            {
              step: "bestellen",
              name: "Bestellen",
              state: "changed",
              facts: [
                { fact: "system", before: ["CRM"], after: ["ERP Einkauf"] },
                { fact: "manual", before: ["manual"], after: [] },
              ],
            },
          ],
        },
      ],
      openReports: { count: 2, latest: "2027-03-04" },
      page: "https://app.example/main/document:einkauf.bestellen",
      length: expect.any(Number),
      text: '# Bestellen\n\n1. Maske öffnen ![Maske *Bestellung*] "Kopfdaten"\n2. Speichern\n',
      names: {
        "document:einkauf.bestellen": "Bestellen",
        "org:einkauf": "Einkauf",
        "process:p2p": "Purchase-to-Pay",
      },
    });
    expect(asked).toEqual([["record", "main", MAIN_COMMIT, "document:einkauf.bestellen"]]);
    // The text is that of the compiled commit, also when the ref moves in between.
    expect(ctx.compiledRefs).toContain(`file:${MAIN_COMMIT}:departments/einkauf/bestellen.md`);
  });

  test("no open report is a count of 0; a version that takes none has no openReports", async () => {
    const none = host({ documentRecord: async () => ({ changes: [], reports: { count: 0 } }) });
    expect((await ask(none.ctx, "get_document", { document: "stoerungen" })).json).toMatchObject({
      openReports: { count: 0 },
    });
    const takesNone = host({ documentRecord: async () => ({ state: "approved", changes: [] }) });
    const { json } = await ask(takesNone.ctx, "get_document", { document: "stoerungen" });
    expect(json).not.toHaveProperty("openReports");
    expect(json).not.toHaveProperty("changes");
    // A guide of the catalog has no department; systems and interfaces have no page here.
    expect(json).not.toHaveProperty("department");
    expect(json.describes).toEqual([{ target: "element:erp" }, { target: "interface:crm_erp" }]);
  });

  test("an approval that came with the demo company is named as such, at the document and at its step", async () => {
    const { ctx } = host({
      documentRecord: async () => ({ state: "approved", demo: true, changes: [] }),
      documentStates: async () =>
        new Map([["document:einkauf.lang", { state: "approved", changed: false, demo: true }]]),
    });
    const { json } = await ask(ctx, "get_document", { document: "einkauf.lang" });
    expect(json).toMatchObject({ state: "approved", demo: true });
    const journey = await ask(ctx, "get_process_journey", { process: "p2p" });
    const marked = journey.json.documents.filter((one: { demo?: true }) => one.demo === true);
    expect(marked.map((one: { document: string }) => one.document)).toEqual([
      "document:einkauf.lang",
    ]);
    expect(
      (await ask(host().ctx, "get_document", { document: "stoerungen" })).json,
    ).not.toHaveProperty("demo");
  });

  test("a host without records returns the text and says that neither state nor reports are known", async () => {
    const { json } = await ask(host(null).ctx, "get_document", {
      document: "einkauf.bestellen",
    });
    expect(json).toMatchObject({ state: "unknown", openReports: "unknown" });
    expect(json.text).toContain("# Bestellen");
    for (const field of ["page", "at", "version", "changes"]) {
      expect(json).not.toHaveProperty(field);
    }
    expect(JSON.stringify(json)).not.toContain("http");
  });

  test("a document kept elsewhere gives its address, one without its file says so", async () => {
    const { ctx } = host({ documentRecord: async () => ({ changes: [], reports: { count: 1 } }) });
    const { json } = await ask(ctx, "get_document", { document: "handbuch" });
    expect(json).toMatchObject({
      state: "elsewhere",
      url: "https://dms.example/handbuch",
      openReports: { count: 1 },
    });
    expect(json).not.toHaveProperty("text");
    const missing = await ask(ctx, "get_document", { document: "einkauf.fehlt" });
    expect(missing.json.state).toBe("no-text");
    expect(missing.json).not.toHaveProperty("text");
  });

  test("a long text comes in parts that give the whole text again, cut at lines and never inside a character", async () => {
    for (const [document, text] of [
      ["einkauf.lang", LONG],
      ["einkauf.zeile", ONE_LINE],
    ] as const) {
      const { ctx } = host();
      const parts: string[] = [];
      let cursor: string | undefined;
      do {
        const { json } = await ask(ctx, "get_document", {
          document,
          ...(cursor === undefined ? {} : { cursor }),
        });
        expect(json.length).toBe(text.length);
        expect(json.text.length).toBeLessThanOrEqual(PART_LENGTH);
        expect(json.text.isWellFormed()).toBe(true);
        // Every part says how far it can be relied on.
        expect(json.state).toBe("approved");
        parts.push(json.text);
        cursor = json.nextCursor;
      } while (cursor !== undefined);
      expect(parts.length).toBeGreaterThan(1);
      expect(parts.join("")).toBe(text);
      if (document === "einkauf.lang") {
        for (const part of parts.slice(0, -1)) expect(part.endsWith("\n")).toBe(true);
      }
    }
  });

  test("a cursor of another text or none at all is refused: two versions are never put together", async () => {
    const { ctx } = host();
    const { json } = await ask(ctx, "get_document", { document: "einkauf.lang" });
    for (const cursor of [json.nextCursor.replace(/^./, "x"), "20", `${json.nextCursor}9999`, ""]) {
      const { json: refused } = await ask(ctx, "get_document", {
        document: "einkauf.lang",
        cursor,
      });
      expect(refused.error.code, cursor).toBe("invalid_cursor");
    }
  });

  test("only a document is one; a near miss names candidates", async () => {
    const { ctx } = host();
    const wrong = await ask(ctx, "get_document", { document: "process:p2p" });
    expect(wrong.json.error.code).toBe("wrong_kind");
    const near = await ask(ctx, "get_document", { document: "einkauf.bestelen" });
    expect(near.json.error).toMatchObject({
      code: "not_found",
      candidates: expect.arrayContaining(["document:einkauf.bestellen"]),
    });
  });

  test("records that cannot be read are an internal error, never a text without its state", async () => {
    const { ctx } = host({ documentRecord: () => Promise.reject(new Error("secret detail")) });
    const { json, text } = await ask(ctx, "get_document", { document: "einkauf.bestellen" });
    expect(json.error.code).toBe("internal_error");
    expect(text).not.toContain("secret detail");
  });
});

describe("the documents of a process and an element", () => {
  test("get_process_journey names each document once, with its state, and each step its own", async () => {
    const { ctx, asked } = host();
    const { json } = await ask(ctx, "get_process_journey", { process: "p2p" });
    const page = (key: string) => `https://app.example/main/${key}`;
    expect(json.documents).toEqual([
      {
        document: "document:einkauf.bestellen",
        kind: "work_instruction",
        steps: ["bestellen"],
        whole: true,
        state: "approved",
        changed: true,
        page: page("document:einkauf.bestellen"),
      },
      {
        document: "document:einkauf.fehlt",
        kind: "work_instruction",
        steps: ["ablegen"],
        state: "no-text",
        page: page("document:einkauf.fehlt"),
      },
      {
        document: "document:einkauf.lang",
        kind: "work_instruction",
        steps: ["ablegen"],
        state: "taken-over",
        page: page("document:einkauf.lang"),
      },
      {
        document: "document:einkauf.zeile",
        kind: "test_case",
        state: "proposed",
        page: page("document:einkauf.zeile"),
      },
    ]);
    expect(json.page).toBe(page("process:p2p"));
    expect(
      json.steps.map(({ id, documents }: { id: string; documents?: string[] }) => [id, documents]),
    ).toEqual([
      ["bestellen", ["document:einkauf.bestellen"]],
      ["ablegen", ["document:einkauf.fehlt", "document:einkauf.lang"]],
    ]);
    expect(json.names["document:einkauf.lang"]).toBe("Lang");
    expect(asked).toEqual([["states", "main", MAIN_COMMIT]]);
  });

  test("a process without documents asks for no records, and its answer is the one of a host without them", async () => {
    for (const [tool, args] of [
      ["get_process_journey", { process: "ablage" }],
      ["get_element", { key: "process:ablage" }],
      ["get_element", { key: "org:einkauf" }],
    ] as const) {
      const { ctx, asked } = host();
      const { text, json } = await ask(ctx, tool, args);
      expect(text).toBe((await ask(host(null).ctx, tool, args)).text);
      expect(asked).toEqual([]);
      expect(json).not.toHaveProperty("documents");
      expect(json).not.toHaveProperty("page");
    }
  });

  test("get_element does so for a process, a system, a module, an interface and a document", async () => {
    const { ctx } = host();
    const documentsOf = async (key: string) =>
      (await ask(ctx, "get_element", { key })).json.documents.map(
        ({ document, state, url }: Record<string, string>) =>
          [document, state, url].filter(Boolean).join(" "),
      );
    expect(await documentsOf("element:erp")).toEqual(["document:stoerungen approved"]);
    expect(await documentsOf("interface:crm_erp")).toEqual(["document:stoerungen approved"]);
    expect(await documentsOf("element:erp.einkauf")).toEqual([
      "document:handbuch elsewhere https://dms.example/handbuch",
    ]);
    expect(await documentsOf("document:einkauf.lang")).toEqual([
      "document:einkauf.lang taken-over",
    ]);
    expect(await documentsOf("process:p2p")).toHaveLength(4);
    const { json } = await ask(ctx, "get_element", { key: "process:p2p" });
    expect(json.page).toBe("https://app.example/main/process:p2p");
    const system = await ask(ctx, "get_element", { key: "element:erp" });
    expect(system.json.page).toBe("https://app.example/main/element:erp");
  });

  test("a host without records says unknown; one whose records fail does too, and keeps the rest", async () => {
    const { ctx } = host({ documentStates: () => Promise.reject(new Error("secret detail")) });
    for (const context of [host(null).ctx, ctx]) {
      const { json, isError, text } = await ask(context, "get_process_journey", { process: "p2p" });
      expect(isError).toBe(false);
      expect(json.documents.map(({ state }: { state: string }) => state)).toEqual([
        "unknown",
        "no-text",
        "unknown",
        "unknown",
      ]);
      expect(text).not.toContain("secret detail");
    }
    expect(ctx.errors).toHaveLength(1);
  });

  test("search_elements finds documents by name, and only them", async () => {
    const { ctx } = host();
    const { json } = await ask(ctx, "search_elements", {
      query: "Störungen",
      kinds: ["document"],
    });
    expect(json.items).toEqual([
      { key: "document:stoerungen", kind: "document", name: "Störungen" },
    ]);
    const all = await ask(ctx, "search_elements", { kinds: ["document"] });
    expect(all.json.total).toBe(6);
  });

  test("the pack lists them by name, kind and place, without a text or a state", async () => {
    const { ctx, asked } = host();
    const { json } = await ask(ctx, "get_context_pack", { chunk: "documents" });
    expect(json.text).toContain("`document:einkauf.bestellen`");
    expect(json.text).toContain("Bestellen (`bestellen`) in Purchase-to-Pay (`process:p2p`)");
    expect(json.text).not.toMatch(/Maske|Neu starten|taken-over|https:/);
    expect(asked).toEqual([]);
  });
});
