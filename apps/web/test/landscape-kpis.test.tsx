// The landscape's KPI tiles at company size: a tile names the first few departments,
// processes or interfaces (those with the most findings) and sums up the rest, with the whole list
// as its tooltip, and each tile is a link to where its number is listed. Also the page header's
// actions, which wrap as one group. The counts of the example are landscape.test.tsx's.
import type { Diagnostic, ElementKey } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  findingsTarget,
  KPI_NAMES,
  landscapeKpis,
  shownNames,
} from "../src/features/landscape/kpis";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { renderApp } from "./helpers";
import { shown, viewsSettled } from "./settle";

function finding(code: string, target: string, severity: Diagnostic["severity"] = "warning") {
  return { code, severity, params: {}, target: target as ElementKey } as Diagnostic;
}

/** Shadow IT in six departments (roles stand in for their local elements), the IT with the most. */
const SHADOW_IT = [
  "role:it.administrator",
  "role:it.administrator",
  "role:it.administrator",
  "role:vertrieb.aussendienst",
  "role:vertrieb.innendienst",
  "role:logistik.lager",
  "role:logistik.versand",
  "role:einkauf.einkaeufer",
  "role:geschaeftsfuehrung.gf",
  "role:konstruktion.konstrukteur",
].map((role) => finding("C4V-LOC-001", role));

/** Medienbrüche in five processes, Plan-to-Produce with the most. */
const MEDIENBRUECHE = [
  "process:o2c",
  "process:p2p",
  "process:plan_to_produce",
  "process:plan_to_produce",
  "process:x_reklamation",
  "process:y_wartung",
].map((process) => finding("C4V-PR-003", process));

/** The example without its own findings of the codes of `extra`, with `extra` instead. */
async function workspaceWith(extra: readonly Diagnostic[]) {
  const result = await compiledExample();
  const codes = new Set<string>(extra.map((diagnostic) => diagnostic.code));
  const kept = result.diagnostics.filter((diagnostic) => !codes.has(diagnostic.code));
  return {
    result: { ...result, diagnostics: [...kept, ...extra] },
    files: EXAMPLE_FILES,
    commit: EXAMPLE_COMMIT,
  };
}

/** The tile (a link, or a plain box without a target) that holds the label. */
function tile(row: HTMLElement, label: string): HTMLElement {
  const box = within(row).getByText(label).parentElement;
  if (box === null) throw new Error(`no tile ${label}`);
  return box;
}

describe("the names a tile shows", () => {
  test("up to four names are all shown; from five on the first three and the rest as a count", () => {
    expect(KPI_NAMES).toBe(3);
    expect(shownNames(["a"])).toEqual({ shown: ["a"], more: 0 });
    // A fourth name instead of "und 1 weitere".
    expect(shownNames(["a", "b", "c", "d"])).toEqual({ shown: ["a", "b", "c", "d"], more: 0 });
    expect(shownNames(["a", "b", "c", "d", "e"])).toEqual({ shown: ["a", "b", "c"], more: 2 });
    expect(shownNames([])).toEqual({ shown: [], more: 0 });
  });

  test("the departments and processes with the most findings come first, then by key", async () => {
    const { model, diagnostics } = await exampleCompiled();
    // With the example's own: Einkauf 2 and Produktion 1 (C4V-LOC-001), one Medienbruch in o2c.
    const kpis = landscapeKpis(model, [...diagnostics, ...SHADOW_IT, ...MEDIENBRUECHE]);
    expect(kpis.shadowIt.departments).toEqual([
      { department: "org:einkauf", count: 3 },
      { department: "org:it", count: 3 },
      { department: "org:logistik", count: 2 },
      { department: "org:vertrieb", count: 2 },
      { department: "org:geschaeftsfuehrung", count: 1 },
      { department: "org:konstruktion", count: 1 },
      { department: "org:produktion", count: 1 },
    ]);
    expect(kpis.medienbrueche.processes).toEqual([
      "process:o2c",
      "process:plan_to_produce",
      "process:p2p",
      "process:x_reklamation",
      "process:y_wartung",
    ]);
  });
});

describe("where a finding tile leads", () => {
  const options = { audience: "management", ref: "main" } as const;

  test("one process: its journey; one interface: its system context; none: nowhere", async () => {
    const { model, diagnostics } = await exampleCompiled();
    expect(findingsTarget(model, diagnostics, "C4V-PR-003", options)).toEqual({
      view: "process",
      id: "o2c",
    });
    expect(findingsTarget(model, diagnostics, "C4V-OT-001", options)).toMatchObject({
      view: "landscape",
      search: { level: "L2" },
    });
    expect(findingsTarget(model, diagnostics, "C4V-XX-999", options)).toBeUndefined();
  });

  test("findings about several elements: the diagnostics list, filtered by their code", async () => {
    const { model, diagnostics } = await exampleCompiled();
    // The example has two manual interfaces (C4V-IF-002, hints).
    expect(findingsTarget(model, diagnostics, "C4V-IF-002", options)).toEqual({
      view: "diagnostics",
      code: "C4V-IF-002",
    });
    expect(findingsTarget(model, MEDIENBRUECHE, "C4V-PR-003", options)).toEqual({
      view: "diagnostics",
      code: "C4V-PR-003",
    });
  });
});

describe("the KPI row", () => {
  test("every tile of the example is a link to where its number is listed", async () => {
    const { queryClient } = await renderApp({ workspace: await workspaceWith([]) });
    const row = await shown(() => screen.queryByRole("region", { name: "Auf einen Blick" }));
    const href = (label: string) => tile(row, label).getAttribute("href");
    expect(href("IT-Systeme")).toBe("/r/main/e");
    expect(href("Schnittstellen")).toBe("/r/main/e/interfaces");
    expect(href("Manuelle Schnittstellen")).toBe("/r/main/e/interfaces?manual=true");
    expect(href("Schatten-IT zu prüfen")).toBe("/r/main/review/local");
    expect(href("Medienbrüche")).toBe("/r/main/process/o2c");
    expect(href("OT-Direktzugriffe")).toMatch(/^\/r\/main\/landscape\?level=L2&focus=element/);
    // The tile keeps its box and takes the finding cards' hover line.
    const systems = tile(row, "IT-Systeme");
    expect(systems.tagName).toBe("A");
    expect([...systems.classList]).toEqual(
      expect.arrayContaining(["rounded-xl", "border-border", "hover:border-border-control"]),
    );
    // The design's one and two names stay as they are, without a tooltip.
    const shadow = within(row).getByText("Einkauf 2 · Produktion 1");
    expect(shadow.getAttribute("title")).toBeNull();
    expect(within(row).getByText("in Order-to-Cash").getAttribute("title")).toBeNull();

    // The page header's actions wrap as one group: the grouping switch (and the buttons after
    // it) sit in one flex item of the header's row, beside the title block.
    const grouping = screen.getByRole("button", { name: "Nach Abteilung" }).closest("fieldset");
    const group = grouping?.parentElement;
    expect([...(group?.classList ?? [])]).toEqual(
      expect.arrayContaining(["flex", "flex-wrap", "max-w-full", "empty:hidden"]),
    );
    const heading = screen.getByRole("heading", { level: 1 });
    expect(group?.contains(heading)).toBe(false);
    expect(group?.parentElement?.contains(heading)).toBe(true);
    await viewsSettled(queryClient);
  });

  test("a finding tile that counts nothing is no link", async () => {
    const result = await compiledExample();
    const { queryClient } = await renderApp({
      workspace: {
        result: {
          ...result,
          diagnostics: result.diagnostics.filter((item) => item.code !== "C4V-PR-003"),
        },
        files: EXAMPLE_FILES,
        commit: EXAMPLE_COMMIT,
      },
    });
    const row = await shown(() => screen.queryByRole("region", { name: "Auf einen Blick" }));
    const medienbrueche = tile(row, "Medienbrüche");
    expect(medienbrueche.tagName).toBe("DIV");
    expect(medienbrueche.textContent).toBe("Medienbrüche0");
    await viewsSettled(queryClient);
  });

  test("more than four names: the first three by count, the rest summed up, the whole list as the tooltip", async () => {
    const { queryClient } = await renderApp({
      workspace: await workspaceWith([...SHADOW_IT, ...MEDIENBRUECHE]),
    });
    const row = await shown(() => screen.queryByRole("region", { name: "Auf einen Blick" }));
    const shadow = within(row).getByText("IT 3 · Logistik 2 · Vertrieb 2 · 3 weitere Abteilungen");
    expect(shadow.getAttribute("title")).toBe(
      "IT 3 · Logistik 2 · Vertrieb 2 · Einkauf 1 · Geschäftsführung 1 · Konstruktion 1",
    );
    // Processes the model lacks show their key, as before; the tile leads to its findings.
    const processes = within(row).getByText(
      "in Plan-to-Produce, Order-to-Cash, Procure-to-Pay und 2 weiteren",
    );
    expect(processes.getAttribute("title")).toBe(
      "in Plan-to-Produce, Order-to-Cash, Procure-to-Pay, process:x_reklamation, process:y_wartung",
    );
    expect(tile(row, "Medienbrüche").getAttribute("href")).toBe(
      "/r/main/diagnostics?code=C4V-PR-003",
    );
    await viewsSettled(queryClient);
  });

  test("English sums up the rest in English", async () => {
    const { queryClient } = await renderApp({
      workspace: await workspaceWith([...SHADOW_IT, ...MEDIENBRUECHE]),
      locale: "en",
    });
    const row = await shown(() => screen.queryByRole("region", { name: "At a glance" }));
    expect(within(row).getByText(/ · 3 more departments$/)).toBeTruthy();
    expect(within(row).getByText(/^in Plan-to-Produce, .* and 2 more$/)).toBeTruthy();
    await viewsSettled(queryClient);
  });
});
