// „Wissen“ on the page of a system or module (#666): its parts in the order in which they can be trusted, each only where it exists.
import type { KnowledgeSource } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, expect, test, vi } from "vitest";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

const AT = "2026-11-03T08:00:00.000Z";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    `company muster "Muster" {}
system erp "ERP" {
  category erp
  properties {
    lifecycle "active"
  }
  module pps "PPS" { }
}
system mes "MES" { category mes }
system leer "Leer" { category other }
document erpguide "ERP im Überblick" {
  kind system_guide
  file "erpguide.md"
  describes erp
}
`,
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    `department vertrieb "Vertrieb" {
  process angebot "Angebot" {
    step erfassen "Erfassen" { system mes }
  }
  document erfassen "Erfassen im MES" {
    kind work_instruction
    file "erfassen.md"
    describes angebot step "erfassen"
  }
}
`,
  ],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES, [
    documentFileOf("catalog/erpguide.md", "# ERP\n\nText.\n"),
    documentFileOf("departments/vertrieb/erfassen.md", "# Erfassen\n\nText.\n"),
  ]);
  expect(
    result.diagnostics
      .filter(({ severity }) => severity === "error")
      .map((one) => JSON.stringify(one)),
  ).toEqual([]);
});

const source = (
  number: number,
  name: string,
  element: KnowledgeSource["element"],
  kind: "wiki" | "dictionary" = "wiki",
): KnowledgeSource => ({
  id: `0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a000${number}`,
  element,
  name,
  ai: false,
  details: {
    ...{ kind, publisher: "vendor", version: null, language: null, licence: null },
    ...{ rightsHolder: null, responsible: null, ended: false, outdatedMonths: 12 },
    ...{ live: null, maintenance: null },
  },
});

async function open(
  element: string,
  options: {
    readonly sources?: readonly KnowledgeSource[];
    readonly role?: "viewer" | "expert";
    readonly mode?: "management" | "keyuser" | "expert";
    readonly ref?: string;
    readonly search?: string;
    readonly areasOff?: string[];
  } = {},
) {
  const { ref = "main", role = "viewer", sources = [] } = options;
  const asked: string[] = [];
  const app = await renderApp({
    url: `/r/${encodeURIComponent(ref)}/e/${encodeURIComponent(element)}${options.search ?? ""}`,
    session: session({ role, ...(options.areasOff && { areasOff: options.areasOff }) }),
    refs: [...REFS, refInfo("snapshot/alt", "snapshot")],
    ...(options.mode === undefined ? {} : { preferences: { audience: options.mode } }),
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    routes: ({ url }: ApiRequest) => {
      if (!url.startsWith("/api/v1/knowledge/sources?")) return undefined;
      asked.push(url);
      return json(200, { sources, ...(role === "expert" ? { container: true } : {}) });
    },
  });
  await queriesSettled(app.queryClient);
  return { ...app, asked };
}
const section = () => screen.queryByRole("region", { name: "Wissen" });
const parts = () =>
  [...(section()?.querySelectorAll("h3") ?? [])].map(({ textContent }) => textContent);

test("a system's section has the documents about it first, then what others wrote, and says its lifecycle", async () => {
  const wiki = source(1, "Hersteller-Wiki", "element:erp");
  const tables = source(2, "Tabellen", "element:erp", "dictionary");
  const ofModule = source(3, "Handbuch PPS", "element:erp.pps");
  await open("element:erp", { sources: [ofModule, wiki, tables] });
  expect(parts()).toEqual(["Dokumente über ERP", "Wissensquellen"]);
  const here = within(section() as HTMLElement);
  expect(section()?.textContent).toContain("ERP · Lebenszyklus: Aktiv");
  expect(here.getByRole("link", { name: "ERP im Überblick" })).toBeDefined();
  // The own list of tables before the wiki, and what hangs on a module last, with the way there.
  expect(here.getAllByRole("heading", { level: 4 }).map((one) => one.textContent)).toEqual([
    "Tabellen",
    "Hersteller-Wiki",
    "Handbuch PPS",
  ]);
  const way = here.getByRole("link", { name: "Gehört zum Modul PPS" });
  expect(way.getAttribute("href")).toBe("/r/main/e/element%3Aerp.pps#knowledge");
  // They stand here and not in the card above a second time.
  expect(screen.getAllByRole("link", { name: "ERP im Überblick" })).toHaveLength(1);
});

test("a module has the documents and sources of its system", async () => {
  await open("element:erp.pps", { sources: [source(1, "Hersteller-Wiki", "element:erp")] });
  expect(parts()).toEqual(["Dokumente über PPS und ERP", "Wissensquellen"]);
  // The module says no lifecycle of its own.
  expect(section()?.textContent).toContain("ERP · Lebenszyklus: Aktiv");
  expect(section()?.textContent).not.toMatch(/PPS · Lebenszyklus|Lebenszyklus: Unbekannt/);
  const here = within(section() as HTMLElement);
  expect(here.getByRole("link", { name: "Gehört zum System ERP" })).toBeDefined();
});

test("the documents of the steps stand alone where there is nothing else", async () => {
  await open("element:mes");
  expect(parts()).toEqual(["Anleitungen zu den Schritten in diesem System"]);
  expect(section()?.textContent).not.toContain("Lebenszyklus");
  expect(screen.getByRole("link", { name: "Erfassen im MES" })).toBeDefined();
});

test.each([
  ["a reader", "viewer", "expert", false],
  ["an Expert in Management mode", "expert", "management", false],
  ["an Expert in Key-User mode", "expert", "keyuser", true],
  ["an Expert", "expert", "expert", true],
] as const)(
  "without any knowledge the section is there for %s: %s, %s, %s",
  async (_, role, mode, isThere) => {
    await open("element:leer", { role, mode });
    expect(section() !== null).toBe(isThere);
    if (isThere) expect(parts()).toEqual(["Wissensquellen"]);
  },
);

test("a snapshot says that the sources are those of today, and only where there are some", async () => {
  const text = "Die Wissensquellen sind die von heute";
  await open("element:erp", {
    ref: "snapshot/alt",
    sources: [source(1, "Hersteller-Wiki", "element:erp")],
  });
  expect(section()?.textContent).toContain(text);
});

test("a snapshot without a source says nothing of them", async () => {
  await open("element:erp", { ref: "snapshot/alt" });
  expect(section()?.textContent).not.toContain("von heute");
});

test("the address with #knowledge leads to the section and gives it the focus, also when it comes late", async () => {
  const seen: string[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    seen.push(this.id || this.tagName);
  });
  // Only a source: the section is not there before the list is.
  await open("element:leer", {
    search: "#knowledge",
    sources: [source(1, "Wiki", "element:leer")],
  });
  const title = screen.getByRole("heading", { level: 2, name: "Wissen" });
  await waitFor(() => expect(document.activeElement).toBe(title));
  expect(seen.length).toBeGreaterThan(0);
});

test("a link to the section ends there and not at the top, and a person who has gone on is left alone", async () => {
  const last: string[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    last.push(this.id || this.tagName);
  });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {
    last.push("top");
  });
  const { user } = await open("element:erp", {
    sources: [source(3, "Handbuch PPS", "element:erp.pps")],
  });
  await user.click(screen.getByRole("link", { name: "Gehört zum Modul PPS" }));
  await screen.findByRole("heading", { level: 1, name: /PPS/ });
  await waitFor(() => expect(last.at(-1)).toBe("knowledge"));
  const title = screen.getByRole("heading", { level: 2, name: "Wissen" });
  await waitFor(() => expect(document.activeElement).toBe(title));
});

test("without a document nothing of the section is printed, and with one the sources are not", async () => {
  const first = await open("element:leer", { sources: [source(1, "Wiki", "element:leer")] });
  expect(section()?.className).toContain("print:hidden");
  first.unmount();
  await open("element:erp", { sources: [source(1, "Wiki", "element:erp")] });
  expect(section()?.className).not.toContain("print:hidden");
});

test.each([
  ["element:erp.pps", "element:erp"],
  ["element:erp", "element:erp.pps"],
] as const)(
  "only the own sources count for the limit: %s beside twenty of %s",
  async (at, other) => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      ...source(1, `Quelle ${index}`, other),
      id: `0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a01${String(index).padStart(2, "0")}`,
    }));
    await open(at, { role: "expert", mode: "expert", sources: many });
    expect(screen.getByRole("button", { name: "Wissensquelle anlegen" })).toBeDefined();
  },
);

test("with „Wissen zu Systemen“ off the company's own documents stay, and nobody is asked for a source", async () => {
  const sources = [source(1, "Hersteller-Wiki", "element:erp")];
  const { asked } = await open("element:erp", {
    ...{ sources, role: "expert", mode: "expert", areasOff: ["knowledge"] },
  });
  expect(parts()).toEqual(["Dokumente über ERP"]);
  // Its own search stays with it, and does not wait for a list that never comes.
  const field = within(section() as HTMLElement).getByRole("searchbox");
  expect(field).toBeDefined();
  expect(asked).toEqual([]);
  expect(screen.queryByRole("button", { name: "Wissensquelle anlegen" })).toBeNull();
});

test("a system without a document of the company has no section then, also for an Expert", async () => {
  await open("element:leer", { role: "expert", mode: "expert" });
  expect(parts()).toEqual(["Wissensquellen"]);
  cleanup();
  await open("element:leer", { role: "expert", mode: "expert", areasOff: ["knowledge"] });
  expect(section()).toBeNull();
});
