// The page of a document (#559): what it says about who stands behind the text, what it belongs to, how main and a
// scenario stand to each other, the printed sheet, and what a printed code opens.
import type { DocumentLinkResponse, DocumentTextResponse } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { parseMarkdown } from "@c4visual/markdown/parse";
import { documentFileOf } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { differingBlocks } from "../src/features/documents/differing-blocks";
import { printedAddress } from "../src/features/documents/document-print";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";
import { macrotask } from "./settle";

const COMMIT = "4d2882ba4f8cc7f7c056a168adf69de1b942039c";
const HASH = "a".repeat(64);
const KEY = "document:einkauf.bestellen";
const SCENARIO = "scenario/neues-erp";
const TEXT = `# Vorbereiten\n\n1. Maske öffnen\n\n![Maske](picture:${HASH})\n`;
const documents = new Map([
  ["departments/einkauf/bestellen.md", TEXT],
  ["departments/einkauf/ablauf.md", "Ablauf.\n"],
  ["catalog/stoerungen.md", "Neu starten.\n"],
]);
const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  category erp\n}\n'],
  [
    "catalog/documents.c4v",
    'document stoerungen "Störungen" {\n  kind system_guide\n  file "stoerungen.md"\n  describes erp\n}\n',
  ],
  [
    "departments/einkauf/einkauf.c4v",
    `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  process p2p "Purchase-to-Pay" {
    step bestellen "Bestellung anlegen" { role einkaeufer system erp }
  }
  document bestellen "Bestellen im ERP" {
    kind work_instruction
    file "bestellen.md"
    describes p2p step "bestellen"
  }
  document allgemein "Allgemeines" {
    kind work_instruction
    url "https://dms.example/a/1"
  }
  process lager "Lager" {
    step z_erst "1 Annehmen" { manual }
    step m_dann "2 Prüfen" { manual }
    step a_ende "3 Einlagern" { manual }
  }
  document ablauf "Ablauf" {
    kind work_instruction
    file "ablauf.md"
    describes lager
  }
  document kaputt "Kaputt" {
    kind work_instruction
    file "kaputt.md"
  }
}
`,
  ],
]);
const result = await compile(files, [
  ...[...documents].map(([path, text]) => documentFileOf(path, text)),
  { path: "departments/einkauf/kaputt.md", id: null, unreadable: "encoding" },
]);

const answer = (more: Partial<DocumentTextResponse> = {}): DocumentTextResponse => ({
  document: KEY,
  commit: COMMIT,
  text: TEXT,
  pictures: [
    {
      hash: HASH,
      state: "stored",
      url: `/api/v1/pictures/${HASH}`,
      type: "image/png",
      width: 640,
      height: 480,
    },
  ],
  approval: {
    state: "approved",
    person: "Kai Keyuser",
    at: "2026-12-12T09:00:00.000Z",
    commit: COMMIT,
    channel: "rest",
  },
  target: null,
  basis: [],
  standing: {
    changes: [],
    confirmation: null,
    comparable: true,
    noKeyUser: false,
    confirm: null,
  },
  ...more,
});
const place = (ref: string, content: string, document = KEY) =>
  ({ ref, document, content }) as DocumentLinkResponse["main"];
const own = result.model.elements[KEY as never] as unknown as { content: string };

async function open(
  options: {
    ref?: string;
    url?: string;
    key?: string;
    text?: DocumentTextResponse;
    main?: DocumentTextResponse;
    link?: DocumentLinkResponse;
    /** The answer of the versions waits for it, or fails. */
    versions?: () => Promise<Response | undefined>;
    signedOut?: boolean;
    findings?: typeof result.diagnostics;
    publicUrl?: string;
  } = {},
) {
  const asked: string[] = [];
  const ref = options.ref ?? "main";
  const url =
    options.url ??
    `/r/${encodeURIComponent(ref)}/e/documents/${encodeURIComponent(options.key ?? KEY)}`;
  const rendered = await renderApp({
    url,
    session:
      options.signedOut === true
        ? null
        : session({
            role: "viewer",
            ...(options.publicUrl === undefined ? {} : { publicUrl: options.publicUrl }),
          }),
    refs: [...REFS, refInfo(SCENARIO, "scenario"), refInfo("proposal/7", "proposal")],
    workspace: {
      result: { ...result, diagnostics: options.findings ?? result.diagnostics },
      files,
      commit: COMMIT,
      documents,
    },
    routes: async ({ url }: ApiRequest) => {
      const path = decodeURIComponent(url);
      if (!path.includes("/documents/")) return undefined;
      asked.push(path);
      if (path.endsWith("/versions")) {
        const answered = await options.versions?.();
        if (answered !== undefined) return answered;
        return json(200, {
          document: KEY,
          complete: true,
          versions: [
            {
              commit: COMMIT,
              at: "2026-12-10T09:00:00.000Z",
              author: "Kai",
              content: own.content,
              approval: null,
            },
          ],
        });
      }
      if (path.startsWith("/api/v1/documents/")) {
        return json(200, options.link ?? { main: null, scenario: null });
      }
      if (path.startsWith("/api/v1/refs/main/") && options.main !== undefined)
        return json(200, options.main);
      return json(200, options.text ?? answer());
    },
  });
  return { ...rendered, asked };
}
const approval = () => document.querySelector("[data-approval]")?.textContent;
const sheet = () => document.querySelector("[data-print-head]") as HTMLElement;
const code = () => sheet().querySelector("svg")?.getAttribute("data-address");
const shown = () => screen.findByRole("heading", { level: 2, name: "Vorbereiten" });

test("the text with who approved it, since when, and what it belongs to", async () => {
  await open();
  await shown();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Bestellen im ERP");
  expect(approval()).toBe("Freigegeben von Kai Keyuser am 12.12.2026");
  const about = within(screen.getByRole("complementary", { name: "Angaben" }));
  expect(about.getByText("Einkauf")).toBeDefined();
  await waitFor(() => expect(about.getByText("10.12.2026")).toBeDefined());
  const process = about.getByRole("link", { name: "Purchase-to-Pay" });
  expect(process.getAttribute("href")).toBe("/r/main/process/p2p?step=bestellen");
  expect(about.getByText("(Einkäufer/in · ERP)")).toBeDefined();
  expect(screen.getByRole("img", { name: "Maske" })).toBeDefined();
});

test("the printed code leads to the address the install is known by, not to the one somebody used", async () => {
  await open({ publicUrl: "https://c4visual.firma.example" });
  await shown();
  expect(code()).toBe(`https://c4visual.firma.example/d/${KEY}`);
});

test("„Übernommen“ explains itself; a push is named, a person that nobody knows is left out", async () => {
  const base = answer().approval as NonNullable<DocumentTextResponse["approval"]>;
  await open({
    text: answer({ approval: { ...base, state: "taken-over", person: "Eva", channel: "git" } }),
  });
  await shown();
  expect(approval()).toBe("Übernommen von Eva am 12.12.2026 (per git)");
  expect(screen.getByText(/Die Abteilung selbst hat ihn noch nicht freigegeben/)).toBeDefined();
  document.body.innerHTML = "";
  await open({
    text: answer({ approval: { ...base, state: "taken-over", person: null, channel: null } }),
  });
  await shown();
  expect(approval()).toBe("Übernommen am 12.12.2026");
});

test("an element link and an old address of the element page lead here", async () => {
  const { router } = await open({ url: `/r/main/e/${encodeURIComponent(KEY)}` });
  await shown();
  expect(decodeURIComponent(router.state.location.pathname)).toBe(`/r/main/e/documents/${KEY}`);
});

test("a document of another system opens there, has no approval and nothing to print", async () => {
  const { asked } = await open({ key: "document:einkauf.allgemein" });
  const link = await screen.findByRole("link", { name: /Im anderen System öffnen/ });
  expect(link.getAttribute("href")).toBe("https://dms.example/a/1");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(screen.getByText("extern")).toBeDefined();
  expect(screen.getByText("Die Abteilung insgesamt")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Drucken" })).toBeNull();
  expect(approval()).toBeUndefined();
  expect(asked).toEqual([]);
});

test("the sheet has the title, the version, the approval and a code without a version", async () => {
  const print = vi.fn();
  vi.stubGlobal("print", print);
  const { user } = await open();
  await shown();
  await waitFor(() => expect(sheet().textContent).toContain("Stand 10.12.2026 · Version 4d2882b"));
  expect(sheet().textContent).toContain("Bestellen im ERP");
  expect(sheet().textContent).toContain("Arbeitsanweisung · Einkauf");
  expect(sheet().textContent).toContain("Freigegeben von Kai Keyuser am 12.12.2026");
  expect(code()).toBe(`${window.location.origin}/d/${KEY}`);
  await user.click(screen.getByRole("button", { name: "Drucken" }));
  await waitFor(() => expect(print).toHaveBeenCalledOnce());
});

test("„Drucken“ waits for the pictures, also for one that cannot be shown", async () => {
  const print = vi.fn();
  vi.stubGlobal("print", print);
  const pending: { readonly done: () => void; readonly failed: (why: Error) => void }[] = [];
  const decode = () =>
    new Promise<void>((done, failed) => {
      pending.push({ done, failed });
    });
  // jsdom loads no picture and has no `decode`.
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    value: decode,
    configurable: true,
  });
  try {
    const { user } = await open();
    await shown();
    await user.click(screen.getByRole("button", { name: "Drucken" }));
    expect(pending.length).toBeGreaterThan(0);
    await macrotask();
    expect(print).not.toHaveBeenCalled();
    for (const { failed } of pending) failed(new Error("no picture"));
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
  } finally {
    Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
  }
});

test("a print is light, also in the dark theme", async () => {
  await open();
  await shown();
  document.documentElement.classList.add("dark");
  window.dispatchEvent(new Event("beforeprint"));
  expect(document.documentElement.classList.contains("dark")).toBe(false);
  window.dispatchEvent(new Event("afterprint"));
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  document.documentElement.classList.remove("dark");
});

test("what a proposal changes is approved by nobody and has no code; the rest has its approval and one", async () => {
  await open({ ref: "proposal/7", text: answer({ approval: null }) });
  await shown();
  expect(approval()).toBe("Vorschlag, noch nicht freigegeben");
  expect(sheet().textContent).toContain("Vorschlag, noch nicht freigegeben");
  expect(code()).toBeUndefined();
  document.body.innerHTML = "";
  await open({ ref: "proposal/7" });
  await shown();
  expect(approval()).toBe("Freigegeben von Kai Keyuser am 12.12.2026");
  expect(code()).toBe(`${window.location.origin}/d/${KEY}`);
});

test("in a scenario: its text, how main stands to it, and both beside each other", async () => {
  const { user } = await open({
    ref: SCENARIO,
    link: { main: place("main", "b".repeat(40)), scenario: place(SCENARIO, own.content) },
    main: answer({ text: "# Vorbereiten\n\nHeute anders.\n", pictures: [] }),
  });
  await shown();
  expect(await screen.findByText("Heute gilt auf main ein anderer Text.")).toBeDefined();
  expect(code()).toBe(`${window.location.origin}/d/${KEY}?scenario=neues-erp`);
  expect(sheet().textContent).toContain("Szenario neues-erp: gilt ab Go-live");
  await user.click(screen.getByRole("button", { name: "Mit main vergleichen" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Vergleich mit main" }));
  const main = await dialog.findByRole("region", { name: "Heute (main)" });
  await within(main).findByText("Heute anders.");
  const here = dialog.getByRole("region", { name: "Szenario neues-erp" });
  await within(here).findByText("Maske öffnen");
  expect(within(main).getAllByText("Unterschied:")).toHaveLength(1);
  expect(within(here).getAllByText("Unterschied:")).toHaveLength(2);
});

test("in a scenario that has main's text it says so", async () => {
  await open({
    ref: SCENARIO,
    link: { main: place("main", own.content), scenario: place(SCENARIO, own.content) },
  });
  await shown();
  expect(await screen.findByText("Derselbe Text gilt heute auf main.")).toBeDefined();
});

test("a document only the scenario has is valid from the go-live, and there is nothing to compare", async () => {
  await open({ ref: SCENARIO, link: { main: null, scenario: place(SCENARIO, own.content) } });
  await shown();
  expect(await screen.findByText(/Gilt ab Go-live/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Mit main vergleichen" })).toBeNull();
});

test("on main, a print from a scenario with another text links to that one", async () => {
  await open({
    url: `/r/main/e/documents/${encodeURIComponent(KEY)}?scenario=neues-erp`,
    link: { main: place("main", own.content), scenario: place(SCENARIO, "b".repeat(40)) },
  });
  await shown();
  const link = await screen.findByRole("link", { name: "Fassung im Szenario öffnen" });
  expect(decodeURIComponent(link.getAttribute("href") ?? "")).toBe(
    `/r/${SCENARIO}/e/documents/${KEY}`,
  );
});

test.each([
  [
    "main",
    { main: place("main", own.content), scenario: place(SCENARIO, own.content) },
    `/r/main/e/documents/${KEY}`,
  ],
  [
    "the scenario while main does not have it",
    { main: null, scenario: place(SCENARIO, own.content) },
    `/r/${SCENARIO}/e/documents/${KEY}`,
  ],
])("a printed code opens %s", async (_, link, expected) => {
  const { router, asked } = await open({
    url: "/d/document:einkauf.frueher?scenario=neues-erp",
    link,
  });
  await shown();
  expect(asked[0]).toBe("/api/v1/documents/document:einkauf.frueher?scenario=neues-erp");
  expect(decodeURIComponent(router.state.location.pathname)).toBe(expected);
});

test("a code whose document is gone, or that is none, says so", async () => {
  await open({ url: `/d/${KEY}?scenario=neues-erp` });
  expect(
    await screen.findByRole("heading", { name: "Dieses Dokument gibt es nicht mehr" }),
  ).toBeDefined();
  expect(screen.getByText(/noch das Szenario neues-erp/)).toBeDefined();
  document.body.innerHTML = "";
  await open({ url: "/d/unsinn" });
  expect(
    await screen.findByRole("heading", { name: "Dieses Dokument gibt es nicht mehr" }),
  ).toBeDefined();
});

test("without a session a code asks for the sign-in and comes back to itself", async () => {
  const { router } = await open({ url: `/d/${KEY}?scenario=neues-erp`, signedOut: true });
  await screen.findByRole("button", { name: "Anmelden" });
  expect((router.state.location.search as { returnTo?: string }).returnTo).toBe(
    `/d/${KEY}?scenario=neues-erp`,
  );
});

test("the printed address keeps the key readable", () => {
  expect(printedAddress("https://c4.example", KEY, undefined)).toBe(`https://c4.example/d/${KEY}`);
  expect(printedAddress("https://c4.example", KEY, "a-b")).toBe(
    `https://c4.example/d/${KEY}?scenario=a-b`,
  );
});

test("steps of a list and rows of a table are compared one by one", () => {
  const text = (step: string, row: string) =>
    parseMarkdown(
      `1. Scannen\n2. ${step}\n3. Buchen\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| ${row} | 4 |`,
    );
  const marks = differingBlocks(text("Zählen", "3"), text("Wiegen", "5"));
  expect([...(marks?.before ?? [])]).toEqual(["0.1", "1.1"]);
  expect([...(marks?.after ?? [])]).toEqual(["0.1", "1.1"]);
});

test("the blocks only one text has, also when one was moved in between", () => {
  const [before, after] = ["Eins\n\nZwei\n\nDrei", "Eins\n\nNeu\n\nDrei\n\nVier"].map((text) =>
    parseMarkdown(text),
  );
  const marks = differingBlocks(before ?? [], after ?? []);
  expect([...(marks?.before ?? [])]).toEqual(["1"]);
  expect([...(marks?.after ?? [])]).toEqual(["1", "3"]);
  expect(differingBlocks([], parseMarkdown("a"))?.after.size).toBe(1);
  expect(differingBlocks(new Array(1501).fill({ kind: "rule" }), [])).toBeUndefined();
});

test("the steps of a whole process stand in their order", async () => {
  await open({ key: "document:einkauf.ablauf", text: answer({ text: "Ablauf.\n" }) });
  await screen.findByText("Ablauf.");
  const about = within(screen.getByRole("complementary", { name: "Angaben" }));
  const steps = about.getAllByText(/^\d /).map((step) => step.textContent);
  expect(steps).toEqual(["1 Annehmen", "2 Prüfen", "3 Einlagern"]);
});

test("a text that cannot be read names its finding", async () => {
  await open({ key: "document:einkauf.kaputt", text: answer({ text: null, approval: null }) });
  await screen.findByText(/keinen lesbaren Text/);
  const findings = within(screen.getByRole("complementary", { name: "Befunde" }));
  expect(findings.queryByText("Keine Befunde")).toBeNull();
});

test("a finding of the whole workspace is none of a document that is only a link", async () => {
  const {
    target: _,
    source: __,
    ...whole
  } = result.diagnostics[0] as (typeof result.diagnostics)[0];
  const key = "document:einkauf.allgemein";
  await open({ key, text: answer({ text: null, approval: null }), findings: [whole] });
  const findings = within(await screen.findByRole("complementary", { name: "Befunde" }));
  expect(findings.getByText("Keine Befunde")).toBeDefined();
});

test("the sheet waits for its version, and says so when nobody can tell it", async () => {
  let release = (_: Response) => {};
  const waiting = new Promise<Response>((resolve) => {
    release = resolve;
  });
  await open({ versions: () => waiting });
  await shown();
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Drucken" });
  expect(button.disabled).toBe(true);
  release(json(500, { code: "internal_error", message: "x" }));
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(sheet().textContent).toContain("Stand nicht ermittelbar");
});

test("a sheet from a proposal for a scenario belongs to the scenario", async () => {
  await open({ ref: "proposal/7", text: answer({ target: SCENARIO }) });
  await shown();
  expect(sheet().textContent).toContain("Szenario neues-erp: gilt ab Go-live");
  expect(code()).toBe(`${window.location.origin}/d/${KEY}?scenario=neues-erp`);
});

test("a print from a scenario leads on to its text when main's document is in another system", async () => {
  const key = "document:einkauf.allgemein";
  await open({
    url: `/r/main/e/documents/${encodeURIComponent(key)}?scenario=neues-erp`,
    link: {
      main: { ref: "main", document: key, content: null },
      scenario: { ref: SCENARIO, document: key, content: "b".repeat(40) },
    },
  });
  expect(await screen.findByRole("link", { name: "Fassung im Szenario öffnen" })).toBeDefined();
});

test("a changed table head stands out", async () => {
  const table = (unit: string) =>
    `# Vorbereiten\n\n| Artikel | Menge (${unit}) |\n|---|---|\n| A | 1 |\n`;
  const { user } = await open({
    ref: SCENARIO,
    text: answer({ text: table("kg") }),
    link: { main: place("main", "b".repeat(40)), scenario: place(SCENARIO, own.content) },
    main: answer({ text: table("Stück") }),
  });
  await shown();
  await user.click(await screen.findByRole("button", { name: "Mit main vergleichen" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Vergleich mit main" }));
  const head = await dialog.findByRole("columnheader", { name: "Menge (kg)" });
  expect(head.className).toContain("bg-accent-tint");
  const cell = dialog.getAllByRole("cell", { name: "1" })[0];
  expect(cell?.closest("tr")?.className).not.toContain("bg-accent-tint");
});
