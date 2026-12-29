// The value stream's maturity on the process map (#396): the badge beside the value stream
// picker, the panel with the dimensions, counts and (KeyUser, Expert) the elements that lost
// points, and „Vergleichen mit …“, which compares the score with a snapshot's.
import { compile } from "@c4visual/engine";
import { getResources, type LocaleResources, resources } from "@c4visual/i18n";
import { MATURITY_DIMENSIONS, MATURITY_LOSS_REASONS, valueStreamMaturity } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { json, renderApp, session } from "./helpers";

const BASE: ReadonlyArray<readonly [string, string]> = [
  ["c4visual.json", '{\n  "dslVersion": "0",\n  "defaultLocale": "de"\n}\n'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [
    "catalog/value-streams.c4v",
    'valueStream o2c "Order-to-Cash" {\n  stage auftrag "Auftrag"\n  stage versand "Versand"\n}\n',
  ],
  ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
];

/** Today: both stages have a process; the snapshot: Versand has none yet. */
function files(placed: boolean): Map<string, string> {
  return new Map([
    ...BASE,
    [
      "departments/vertrieb/vertrieb.c4v",
      [
        'department vertrieb "Vertrieb" {',
        '  process erfassen "Auftrag erfassen" {',
        "    stage o2c.auftrag",
        "    triggers liefern",
        '    step anlegen "Anlegen" {',
        "      system erp",
        "    }",
        "  }",
        '  process liefern "Liefern" {',
        ...(placed ? ["    stage o2c.versand"] : []),
        '    properties { review_status "approved" }',
        '    step packen "Packen"',
        "  }",
        "}",
        "",
      ].join("\n"),
    ],
  ]);
}

const TODAY = files(true);
const SNAPSHOT = files(false);

async function workspace() {
  return {
    result: await compile(TODAY),
    files: TODAY,
    commit: "3333333333333333333333333333333333333333",
  };
}

const snapshotResult = compile(SNAPSHOT);

/** The snapshot's model routes answer its own compile, as the server compiles that ref. */
async function routes(request: { readonly method: string; readonly url: string }) {
  if (request.method !== "GET" || !request.url.startsWith("/api/v1/refs/snapshot")) {
    return undefined;
  }
  const result = await snapshotResult;
  if (request.url.endsWith("/model")) {
    return json(200, {
      commit: "4444444444444444444444444444444444444444",
      model: result.model,
      stepSequences: result.stepSequences,
      bpmnCoverage: result.bpmnCoverage,
    });
  }
  return undefined;
}

describe("the value stream's maturity on the process map", () => {
  test("the scores the test expects are the analysis's", async () => {
    const today = valueStreamMaturity((await compile(TODAY)).model, "valueStream:o2c");
    const before = valueStreamMaturity((await snapshotResult).model, "valueStream:o2c");
    expect(today?.assessable && today.score).toBe(6.6);
    expect(before?.assessable && before.score).toBe(6.4);
  });

  test("an Expert opens the panel: dimensions, counts and the elements that lost points", async () => {
    const { user } = await renderApp({
      url: "/r/main/process",
      workspace: await workspace(),
      session: session({ role: "expert" }),
    });
    const badge = await screen.findByRole("button", { name: "Reifegrad 6,6 / 10" });
    expect(badge.getAttribute("aria-expanded")).toBe("false");
    await user.click(badge);
    expect(badge.getAttribute("aria-expanded")).toBe("true");
    const panel = screen.getByRole("region", { name: "Reifegrad · Order-to-Cash" });
    expect(badge.getAttribute("aria-controls")).toBe(panel.id);
    // The dimensions' headings; the AI review below them (#397) has its own.
    const dimensions = within(panel.querySelector("ol") as HTMLElement).getAllByRole("heading", {
      level: 4,
    });
    expect(dimensions.map((heading) => heading.textContent)).toEqual([
      "Abdeckung Gewicht 20 %",
      "Durchgängigkeit Gewicht 20 %",
      "Systemunterstützung Gewicht 20 %",
      "Daten Gewicht 15 %",
      "Steuerung Gewicht 10 %",
      "Konsistenz Gewicht 15 %",
    ]);
    const coverage = panel.querySelector('[data-maturity-dimension="coverage"]') as HTMLElement;
    expect(within(coverage).getByText(/Abschnitte mit Prozess/).textContent).toBe(
      "Abschnitte mit Prozess: 2 von 2",
    );
    // No process has a BPMN diagram: both lose points, linked to their pages; Auftrag erfassen
    // also as not approved (#402).
    const losses = coverage.querySelector("details") as HTMLElement;
    expect(within(losses).getByText("Was Punkte kostet (3)")).toBeTruthy();
    const links = within(losses).getAllByRole("link", { name: "Auftrag erfassen" });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link.getAttribute("href")).toBe("/r/main/process/erfassen");
    expect(losses.textContent).toContain("kein BPMN-Diagramm");
    expect(losses.textContent).toContain("nicht abgestimmt");
    // Experts read the keys too.
    expect(losses.textContent).toContain("process:erfassen");
    // A step without a system names its step.
    const support = panel.querySelector('[data-maturity-dimension="systemSupport"]') as HTMLElement;
    expect(support.textContent).toContain(
      "Liefernprocess:liefern · Schritt ohne System · Schritt Packen",
    );

    await user.click(within(panel).getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("region", { name: "Reifegrad · Order-to-Cash" })).toBeNull();
  });

  test("Management sees the score and the dimensions, not the element lists", async () => {
    const { user } = await renderApp({
      url: "/r/main/process",
      workspace: await workspace(),
      session: session({ role: "viewer" }),
    });
    await user.click(await screen.findByRole("button", { name: "Reifegrad 6,6 / 10" }));
    const panel = screen.getByRole("region", { name: "Reifegrad · Order-to-Cash" });
    expect(panel.querySelectorAll("[data-maturity-dimension]")).toHaveLength(6);
    expect(panel.querySelector("details")).toBeNull();
    expect(within(panel).queryByRole("link")).toBeNull();
  });

  test("„Vergleichen mit …“ shows the snapshot's score and the change per dimension", async () => {
    const { user } = await renderApp({
      url: "/r/main/process",
      workspace: await workspace(),
      session: session({ role: "expert" }),
      routes,
    });
    await user.click(await screen.findByRole("button", { name: "Reifegrad 6,6 / 10" }));
    const panel = screen.getByRole("region", { name: "Reifegrad · Order-to-Cash" });
    const select = within(panel).getByRole("combobox", { name: "Vergleichen mit …" });
    const options = within(select)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["Vergleichen mit …", "snapshot/ist-2026-q4", "scenario/erp-2027"]);
    await user.selectOptions(select, "snapshot/ist-2026-q4");
    await waitFor(() =>
      expect(panel.querySelector('[data-maturity-comparison="ready"]')?.textContent).toBe(
        "snapshot/ist-2026-q4: 6,4 → dieser Stand: 6,6 (+0,2)",
      ),
    );
    const coverage = panel.querySelector('[data-maturity-dimension="coverage"]') as HTMLElement;
    // Stages with a process 1/2 → 2/2, core processes placed 1/2 → 2/2, BPMN 0/1 → 0/2,
    // approved 0/1 → 1/2 (only Liefern is approved, #402).
    expect(coverage.querySelector("[data-maturity-change]")?.textContent).toBe("25 % → 63 % (+38)");
  });
});

describe("the target fit („Zielbild“, spec 1.4)", () => {
  /** Today's workspace with a target: the stream expects the CRM, the step runs in the ERP. */
  const TARGETED = new Map([
    ...TODAY,
    [
      "catalog/value-streams.c4v",
      [
        'valueStream o2c "Order-to-Cash" {',
        "  expects system crm",
        '  stage auftrag "Auftrag"',
        '  stage versand "Versand"',
        "}",
        "",
      ].join("\n"),
    ],
    ["catalog/systems.c4v", 'system erp "ERP" {\n}\nsystem crm "CRM" {\n}\n'],
  ]);

  test("the seventh dimension with its share of the weights and the step that misses it", async () => {
    const { user } = await renderApp({
      url: "/r/main/process",
      workspace: {
        result: await compile(TARGETED),
        files: TARGETED,
        commit: "5555555555555555555555555555555555555555",
      },
      session: session({ role: "expert" }),
    });
    await user.click(await screen.findByRole("button", { name: /^Reifegrad / }));
    const panel = screen.getByRole("region", { name: "Reifegrad · Order-to-Cash" });
    const dimensions = within(panel).getAllByRole("heading", { level: 4 });
    expect(dimensions.map((heading) => heading.textContent)).toEqual([
      "Was hilft als Nächstes?",
      "Abdeckung Gewicht 17 %",
      "Durchgängigkeit Gewicht 17 %",
      "Systemunterstützung Gewicht 17 %",
      "Daten Gewicht 13 %",
      "Steuerung Gewicht 9 %",
      "Konsistenz Gewicht 13 %",
      "Zielbild Gewicht 13 %",
      "KI-Bewertung",
    ]);
    const fit = panel.querySelector('[data-maturity-dimension="targetFit"]') as HTMLElement;
    expect(fit.textContent).toContain("Schritte in einem System des Zielbilds: 0 von 1");
    expect(fit.querySelector("details")?.textContent).toContain(
      "Auftrag erfassenprocess:erfassen · außerhalb des Zielbilds · Schritt Anlegen · ERP statt CRM",
    );
  });
});

describe("„Vergleichen mit …“ across refs and dimensions (#422)", () => {
  test("switching to the compared ref ends the comparison: never the ref with itself", async () => {
    const app = await renderApp({
      url: "/r/main/process",
      workspace: await workspace(),
      session: session({ role: "expert" }),
      routes,
    });
    await app.user.click(await screen.findByRole("button", { name: "Reifegrad 6,6 / 10" }));
    const panel = screen.getByRole("region", { name: "Reifegrad · Order-to-Cash" });
    await app.user.selectOptions(
      within(panel).getByRole("combobox", { name: "Vergleichen mit …" }),
      "snapshot/ist-2026-q4",
    );
    await waitFor(() =>
      expect(panel.querySelector('[data-maturity-comparison="ready"]')).not.toBeNull(),
    );
    await act(() =>
      app.router.navigate({
        to: "/r/$ref/process",
        params: { ref: "snapshot/ist-2026-q4" },
      }),
    );
    await screen.findByRole("button", { name: "Reifegrad 6,4 / 10" });
    const shown = screen.getByRole("region", { name: "Reifegrad · Order-to-Cash" });
    expect(shown.querySelector("[data-maturity-comparison]")).toBeNull();
    expect(shown.querySelector("[data-maturity-change]")).toBeNull();
  });

  test("a dimension only the compared ref weighs (its Zielbild) is shown beside the others", async () => {
    const targeted = new Map([
      ...SNAPSHOT,
      [
        "catalog/value-streams.c4v",
        [
          'valueStream o2c "Order-to-Cash" {',
          "  expects system crm",
          '  stage auftrag "Auftrag"',
          '  stage versand "Versand"',
          "}",
          "",
        ].join("\n"),
      ],
      ["catalog/systems.c4v", 'system erp "ERP" {\n}\nsystem crm "CRM" {\n}\n'],
    ]);
    const compared = compile(targeted);
    const { user } = await renderApp({
      url: "/r/main/process",
      workspace: await workspace(),
      session: session({ role: "expert" }),
      routes: async (request) => {
        if (request.method !== "GET" || !request.url.startsWith("/api/v1/refs/snapshot"))
          return undefined;
        const result = await compared;
        return request.url.endsWith("/model")
          ? json(200, {
              commit: "4444444444444444444444444444444444444444",
              model: result.model,
              stepSequences: result.stepSequences,
              bpmnCoverage: result.bpmnCoverage,
            })
          : undefined;
      },
    });
    await user.click(await screen.findByRole("button", { name: "Reifegrad 6,6 / 10" }));
    const panel = screen.getByRole("region", { name: "Reifegrad · Order-to-Cash" });
    await user.selectOptions(
      within(panel).getByRole("combobox", { name: "Vergleichen mit …" }),
      "snapshot/ist-2026-q4",
    );
    const fit = await waitFor(() => {
      const found = panel.querySelector('[data-maturity-dimension="targetFit"]');
      if (found === null) throw new Error("no Zielbild row yet");
      return found as HTMLElement;
    });
    expect(fit.hasAttribute("data-maturity-compared-only")).toBe(true);
    expect(fit.textContent).toContain("Zielbild");
    expect(fit.textContent).toContain("nur im verglichenen Stand gewertet");
    expect(fit.querySelector("[data-maturity-change]")?.textContent).toBe("0 % → –");
  });
});

describe("the maturity texts", () => {
  test("every text of the panel comes from @c4visual/i18n, element names and keys aside", async () => {
    const mark = (node: unknown): unknown =>
      typeof node === "string"
        ? `⟦${node}⟧`
        : Object.fromEntries(
            Object.entries(node as object).map(([key, value]) => [key, mark(value)]),
          );
    const i18n = createInstance();
    i18n.use(initReactI18next);
    void i18n.init({
      resources: { de: { ...resources.de, ui: mark(resources.de.ui) as LocaleResources["ui"] } },
      lng: "de",
      ns: ["ui", "diagnostics", "enums", "glossary"],
      defaultNS: "ui",
      initAsync: false,
      interpolation: { escapeValue: false },
    });
    const { user } = await renderApp({
      i18n,
      url: "/r/main/process",
      workspace: await workspace(),
      session: session({ role: "expert" }),
    });
    await user.click(await screen.findByRole("button", { name: /⟦Reifegrad 6,6 \/ 10⟧/ }));
    const panel = screen.getByRole("region", { name: /⟦Reifegrad · Order-to-Cash⟧/ });
    for (const details of panel.querySelectorAll("details")) details.open = true;
    // Element names, keys and ref names are data.
    const data = new Set([
      "Auftrag erfassen",
      "Liefern",
      "process:erfassen",
      "process:liefern",
      "snapshot/ist-2026-q4",
      "scenario/erp-2027",
    ]);
    const unmarked: string[] = [];
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? "";
      if (/\p{L}/u.test(text) && !text.includes("⟦") && !data.has(text)) unmarked.push(text);
    }
    expect(unmarked).toEqual([]);
  });

  test("every dimension, criterion and reason has its text in German and English", () => {
    for (const locale of ["de", "en"] as const) {
      const maturity = getResources(locale, "ui").explore.processMap.maturity as unknown as {
        readonly dimension: Record<string, string>;
        readonly criterion: Record<string, string>;
        readonly reason: Record<string, string>;
      };
      for (const spec of MATURITY_DIMENSIONS) {
        expect(maturity.dimension[spec.dimension], `${locale} ${spec.dimension}`).toBeTruthy();
        for (const criterion of spec.criteria) {
          expect(maturity.criterion[criterion], `${locale} ${criterion}`).toBeTruthy();
        }
      }
      for (const reason of MATURITY_LOSS_REASONS) {
        expect(maturity.reason[reason], `${locale} ${reason}`).toBeTruthy();
      }
    }
  });
});
