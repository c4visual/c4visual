// „Was hängt an diesem System?“ on the demo company:
// the BI platform's dependents on `main`, marked by what `scenario/soll-2027` moves, the picker
// that compares, Management's business words, and on Architektur › Überblick the link under the
// contract-end hint and the Berichtswesen tile „Auf Plattform mit Vertragsende“. The demo and its
// scenario (the layer's patch applied) are compiled once while the file loads.
import { compile } from "@c4visual/engine";
import type { FileSet } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { type ApiRequest, json, refInfo, renderApp, session } from "./helpers";
import { queriesSettled, shown } from "./settle";

const PREFIX = "../../../examples/demo-company/";

const raw = import.meta.glob<string>(
  [
    "../../../examples/demo-company/**/*.c4v",
    "../../../examples/demo-company/**/*.bpmn",
    "../../../examples/demo-company/c4visual.json",
  ],
  { query: "?raw", import: "default", eager: true },
);
const SCENARIO_PATCH = Object.values(
  import.meta.glob<string>("../../../examples/demo-company-layer/scenario.patch", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;

const DEMO_FILES: FileSet = new Map(
  Object.entries(raw)
    .map(([path, content]) => [path.slice(PREFIX.length), content] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
);

/**
 * The scenario's files: the layer's unified diff applied hunk by hunk, each found by its lines
 * (the layer's README; `packages/engine/test/demo-layer.ts` is the full reader with its checks).
 */
function applyPatch(files: FileSet, patch: string): FileSet {
  const result = new Map(files);
  let path: string | undefined;
  const lines = patch.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] as string;
    if (line.startsWith("+++ b/")) {
      path = line.slice("+++ b/".length);
      continue;
    }
    if (!line.startsWith("@@ ") || path === undefined) continue;
    const old: string[] = [];
    const next: string[] = [];
    while (index + 1 < lines.length && /^[ +-]|^$/.test(lines[index + 1] as string)) {
      const body = lines[index + 1] as string;
      if (body.startsWith("--- ") || (body === "" && index + 2 >= lines.length)) break;
      index++;
      const [mark, text] = body === "" ? [" ", ""] : [body[0], body.slice(1)];
      if (mark !== "+") old.push(text);
      if (mark !== "-") next.push(text);
    }
    const content = (result.get(path) ?? "").split("\n");
    const start = content.findIndex((_, at) =>
      old.every((text, offset) => content[at + offset] === text),
    );
    if (start < 0) throw new Error(`${path}: hunk ${line} not found`);
    result.set(
      path,
      [...content.slice(0, start), ...next, ...content.slice(start + old.length)].join("\n"),
    );
  }
  return result;
}

const SCENARIO = "scenario/soll-2027";
const SCENARIO_COMMIT = "3".repeat(40);
const [demo, soll] = await Promise.all([
  compile(DEMO_FILES),
  compile(applyPatch(DEMO_FILES, SCENARIO_PATCH)),
]);
const workspace = { result: demo, files: DEMO_FILES, commit: "2".repeat(40) };
const REFS = [refInfo("main", "main"), refInfo(SCENARIO, "scenario")];
const EXPERT = session({ role: "expert" });
const VIEWER = session({ role: "viewer" });
const BI = "/r/main/e/element%3Abi";

/** The scenario's compiled model and diagnostics (the workspace mock answers every ref with main). */
function scenarioRoutes({ method, url }: ApiRequest) {
  if (method !== "GET") return undefined;
  if (url === `/api/v1/refs/${encodeURIComponent(SCENARIO)}/model`) {
    return json(200, {
      commit: SCENARIO_COMMIT,
      model: soll.model,
      stepSequences: soll.stepSequences,
      bpmnCoverage: [],
    });
  }
  if (url.startsWith(`/api/v1/refs/${SCENARIO_COMMIT}/diagnostics`)) {
    return json(200, { commit: SCENARIO_COMMIT, diagnostics: soll.diagnostics });
  }
  return undefined;
}

function panel(): HTMLElement {
  const section = document.querySelector<HTMLElement>("section[data-dependents]");
  if (section === null) throw new Error("no dependents section");
  return section;
}

function marks(): string[] {
  return [...panel().querySelectorAll("tbody tr[data-dependent]")].map((row) =>
    `${row.getAttribute("data-art")} ${row.getAttribute("data-mark") ?? ""}`.trim(),
  );
}

describe("„Was hängt an diesem System?“ on the BI platform", () => {
  test("compared with Soll 2027: DIM_CUSTOMER stays first, the 50 moved ones in a collapsed group", async () => {
    const { user, queryClient } = await renderApp({
      url: `${BI}?compare=${encodeURIComponent(SCENARIO)}`,
      workspace,
      refs: REFS,
      session: EXPERT,
      routes: scenarioRoutes,
    });
    await shown(() => document.querySelector("section[data-dependents] tr[data-mark]"));
    await queriesSettled(queryClient);
    const section = panel();
    expect(section.id).toBe("dependents");
    expect(within(section).getByRole("heading", { level: 2 }).textContent).toBe(
      "Was hängt an diesem System?",
    );
    expect(section.querySelector("[data-count]")?.textContent).toBe(
      "Verglichen mit scenario/soll-2027: 50 von 51 umgezogen, 1 bleibt",
    );
    // What stays comes first, highlighted, and is the only row while the group is collapsed.
    expect(marks()).toEqual(["table stays"]);
    const stays = section.querySelector<HTMLElement>('tr[data-mark="stays"]');
    expect(stays?.className).toContain("bg-warning-card");
    expect(stays?.textContent).toContain("DIM_CUSTOMER");
    expect(stays?.textContent).toContain("schema:bi_mart.dim_kunde");
    expect(stays?.textContent).toContain("bleibt auf dieser Plattform");
    expect(stays?.textContent).toContain("ohne vereinbarte Schnittstelle");
    expect(
      within(section)
        .getAllByRole("columnheader")
        .map((th) => th.textContent),
    ).toEqual(["Art", "Element", "Abteilung", "Status"]);

    await user.click(within(section).getByText("50 umgezogene anzeigen"));
    const shownMarks = marks();
    expect(shownMarks[0]).toBe("table stays");
    expect(shownMarks.slice(1).every((mark) => mark.endsWith(" moved"))).toBe(true);
    // The moved ones in the table's order: reports, KPIs, steps, roles, interfaces, DWH tables.
    expect(shownMarks.slice(1).map((mark) => mark.split(" ")[0])).toEqual([
      ...Array(2).fill("report"),
      ...Array(17).fill("measure"),
      ...Array(10).fill("step"),
      ...Array(6).fill("role"),
      ...Array(3).fill("interface"),
      ...Array(12).fill("table"),
    ]);
    const report = section.querySelector<HTMLElement>('tr[data-dependent="report:monatsbericht"]');
    expect(report?.textContent).toContain("Monatsbericht Geschäftsführung");
    expect(report?.textContent).toContain("im Szenario umgezogen");
    expect(within(report as HTMLElement).getByRole("link", { name: "Controlling" })).toBeTruthy();
    expect(within(section).getByText("50 umgezogene ausblenden")).toBeTruthy();
  });

  test("Management on main without a comparison: every dependent unmarked, in business words", async () => {
    const { queryClient } = await renderApp({
      url: BI,
      workspace,
      refs: REFS,
      session: VIEWER,
      routes: scenarioRoutes,
    });
    await shown(() => document.querySelector("section[data-dependents] tr[data-dependent]"));
    await queriesSettled(queryClient);
    const section = panel();
    expect(section.querySelector("[data-count]")?.textContent).toBe("51 abhängige Elemente");
    expect(marks()).toHaveLength(51);
    expect(marks().every((mark) => !mark.includes(" "))).toBe(true);
    expect(within(section).getAllByRole("columnheader")).toHaveLength(3);
    // No ids and no physical names: the customer dimension reads as what it holds „· DWH“.
    expect(section.textContent).not.toContain("schema:");
    expect(section.textContent).not.toContain("DIM_CUSTOMER");
    const customer = section.querySelector<HTMLElement>(
      'tr[data-dependent="schema:bi_mart.dim_kunde"]',
    );
    expect(customer?.textContent).toMatch(/Kundenstamm · DWH · geladen aus dem CRM/);
    expect(within(section).getByRole("link", { name: "Wochenbericht Vertrieb" })).toBeTruthy();
  });

  test("„Vergleichen mit“ picks the scenario and marks the list", async () => {
    const { user, router, queryClient } = await renderApp({
      url: BI,
      workspace,
      refs: REFS,
      session: EXPERT,
      routes: scenarioRoutes,
    });
    await shown(() => document.querySelector("[data-dependents-compare]"));
    await user.click(
      within(panel()).getByRole("button", { name: "Vergleichen mit" }) as HTMLElement,
    );
    await user.click(await screen.findByRole("menuitemradio", { name: SCENARIO }));
    await shown(() => document.querySelector("section[data-dependents] tr[data-mark]"));
    await queriesSettled(queryClient);
    expect(router.state.location.search).toMatchObject({ compare: SCENARIO });
    expect(marks()).toEqual(["table stays"]);
  });

  test("in English", async () => {
    await renderApp({
      url: `${BI}?compare=${encodeURIComponent(SCENARIO)}`,
      workspace,
      refs: REFS,
      session: VIEWER,
      routes: scenarioRoutes,
      locale: "en",
    });
    await shown(() => document.querySelector("section[data-dependents] tr[data-mark]"));
    const section = panel();
    expect(within(section).getByRole("heading", { level: 2 }).textContent).toBe(
      "What depends on this system?",
    );
    expect(section.querySelector("[data-count]")?.textContent).toBe(
      "Compared with scenario/soll-2027: 50 of 51 moved, 1 stays",
    );
    expect(within(section).getByText("Show 50 moved")).toBeTruthy();
  });
});

describe("„Was hängt an diesem System?“ on the ERP", () => {
  test("a step declared on a module links its journey with the system's key, not the module's", async () => {
    const { router } = await renderApp({
      url: "/r/main/e/element%3Aerp",
      workspace,
      refs: REFS,
      session: VIEWER,
    });
    // Task_Dispo is declared `system erp.pps`; the journey highlights steps by their system.
    const dispo = await shown(() =>
      document.querySelector<HTMLElement>(
        'section[data-dependents] tr[data-dependent$=" Task_Dispo"]',
      ),
    );
    const href = within(dispo).getAllByRole("link")[0]?.getAttribute("href") ?? "";
    expect(href).toContain("/process/");
    const search = router.options.parseSearch(href.slice(href.indexOf("?")));
    expect(search).toEqual({ system: "element:erp" });
  });
});

describe("archived processes (#851)", () => {
  const FILES: FileSet = new Map([
    ["c4visual.json", '{ "dslVersion": "0" }\n'],
    ["catalog/c.c4v", 'company m "M" {}\nsystem erp "ERP" {}\nsystem fax "Fax" {}\n'],
    [
      "departments/v/v.c4v",
      `department v "Vertrieb" {
  process neu "Auftrag" { step a "Erfassen" { system erp } }
  process alt "Auftrag per Fax" {
    properties { lifecycle "end_of_life" }
    step b "Abtippen" { system erp }
    step c "Empfangen" { system fax }
  }
}
`,
    ],
  ]);
  const open = async (id: string, locale: "de" | "en" = "de") => {
    const small = { result: await compile(FILES), files: FILES, commit: "4".repeat(40) };
    await renderApp({
      locale,
      url: `/r/main/e/element%3A${id}`,
      workspace: small,
      session: VIEWER,
    });
    await shown(() => document.querySelector("[data-archived-processes]"));
    return panel();
  };

  test("beside a process in use they do not count, and one line names them", async () => {
    const section = await open("erp");
    expect(marks()).toEqual(["step"]);
    expect(section.textContent).toContain("1 abhängiges Element");
    const line = section.querySelector<HTMLElement>("[data-archived-processes]") as HTMLElement;
    expect(line.textContent).toBe(
      "Nicht mitgezählt sind archivierte Prozesse, die das System noch nennen: Auftrag per Fax",
    );
    expect(within(line).getByRole("link").getAttribute("href")).toContain("process");
  });

  test("where only an archived process names the system, nothing hangs on it, and the line says why", async () => {
    const section = await open("fax", "en");
    expect(section.querySelector("table")).toBeNull();
    expect(section.textContent).toContain(
      "Not counted: archived processes that still name the system: Auftrag per Fax",
    );
  });
});

describe("Architektur › Überblick", () => {
  test("the contract-end hint links to the BI platform's section, Berichtswesen counts its reports", async () => {
    await renderApp({ url: "/r/main/e", workspace, refs: REFS, session: VIEWER });
    const link = await shown(() =>
      document.querySelector<HTMLElement>('[data-dependents-link="element:bi"]'),
    );
    expect(link.textContent).toBe(
      "Was hängt an diesem System? 2 Berichte, 17 Kennzahlen, 10 Prozessschritte",
    );
    expect(within(link).getByRole("link").getAttribute("href")).toBe(
      "/r/main/e/element%3Abi#dependents",
    );
    expect(link.closest("li")?.getAttribute("data-code")).toBe("C4V-VAL-009");

    const tile = document.querySelector<HTMLElement>("[data-contract-end-tile]");
    expect(tile?.textContent).toBe(
      "Auf Plattform mit Vertragsende2Berichte auf Berichtsplattform (BI), Vertrag bis 30.09.2027",
    );
    expect(tile?.getAttribute("href")).toBe("/r/main/e/element%3Abi#dependents");
  });
});
