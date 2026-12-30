// The element panel's data (details, usage, findings) and the element page, per audience.

import { elementFacts } from "@c4visual/views";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { currentPath, renderApp, session } from "./helpers";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

describe("element facts", () => {
  test("a system: category, owner, sites, parts; used by departments, roles and processes", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const facts = elementFacts(model, diagnostics, "element:erp", {});
    const names = facts?.details.map((fact) => fact.name);
    expect(names).toEqual(expect.arrayContaining(["category", "owner", "sites", "parts"]));
    const usedBy = facts?.usage.find((fact) => fact.name === "usedBy")?.values ?? [];
    expect(usedBy).toEqual(expect.arrayContaining([{ kind: "element", key: "org:vertrieb" }]));
    const processes = facts?.usage.find((fact) => fact.name === "processes")?.values ?? [];
    expect(processes).toEqual(expect.arrayContaining([{ kind: "element", key: "process:o2c" }]));
    // The level is a technical detail (Expert mode only).
    expect(facts?.details.find((fact) => fact.name === "level")?.technical).toBe(true);
  });

  test("a capability gap has its finding; master data its lead and consumers", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const gap = elementFacts(model, diagnostics, "capability:qualitaetspruefung", {});
    expect(gap?.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["C4V-CAP-001"]);
    const group = elementFacts(model, diagnostics, "data:material.konstruktion", {});
    expect(group?.details.find((fact) => fact.name === "leading")?.values).toEqual([
      { kind: "element", key: "element:plm" },
    ]);
    expect(elementFacts(model, diagnostics, "element:nope", {})).toBeUndefined();
  });

  test("diagnostic messages use display names, DSL paths for Experts", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const medienbruch = diagnostics.find((diagnostic) => diagnostic.code === "C4V-PR-003");
    if (medienbruch === undefined) throw new Error("no Medienbruch");
    const named = diagnosticMessage("de", medienbruch, diagnosticLabels(model, "keyuser"));
    expect(named).toContain("„Order-to-Cash“");
    expect(named).toContain("„CRM“");
    // Step ids (BPMN ids) become the step names.
    expect(named).toContain("„Angebot erstellen“");
    expect(named).not.toContain("Task_Angebot");
    const technical = diagnosticMessage("en", medienbruch, diagnosticLabels(model, "expert"));
    expect(technical).toContain("o2c");
    expect(technical).toContain("Task_Angebot");
  });
});

describe("element page", () => {
  test.each([
    ["de", "Auftragsannahme per Fax (archiviert)"],
    ["en", "Auftragsannahme per Fax (archived)"],
  ] as const)("an archived process among its users says so, in %s (#784)", async (locale, text) => {
    await renderApp({
      locale,
      url: "/r/main/e/data%3Akundenauftrag",
      workspace: await workspace(),
    });
    const link = await screen.findByRole("link", { name: "Auftragsannahme per Fax" });
    expect(link.closest("dd")?.textContent).toContain(text);
    expect(link.closest("dd")?.textContent?.match(/\(arch/g)).toHaveLength(1);
  });

  test("shows the element's details, usage, findings and its view", async () => {
    await renderApp({
      url: "/r/main/e/element%3Aeinkauf.lieferantenbewertung",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Lieferantenbewertung.xlsx",
      ),
    );
    const findings = screen.getByRole("complementary", { name: "Befunde" });
    expect(findings.textContent).toContain("Warnung");
    expect(screen.getByRole("region", { name: "Nutzung" }).textContent).toContain("Einkauf");
    expect(screen.getByRole("link", { name: "Systemkontext" }).getAttribute("href")).toBe(
      "/r/main/landscape?level=L2&focus=element%3Aeinkauf.lieferantenbewertung",
    );
    // The view link is a header button with the sidebar's icon, not a link in the card.
    const viewLink = screen.getByRole("link", { name: "Systemkontext" });
    expect(viewLink.getAttribute("data-slot")).toBe("button");
    expect(viewLink.querySelector("svg.lucide-layers")).not.toBeNull();
    expect(viewLink.closest('[data-slot="card"]')).toBeNull();
  });

  test("workspace names carry the workspace's language, labels the UI's", async () => {
    // An English UI on a German workspace: German names hyphenate by German rules.
    await renderApp({
      url: "/r/main/e/element%3Aerp",
      workspace: await workspace(),
      locale: "en",
      workspaceLocale: "de",
    });
    const owner = await screen.findByText("Owner", { selector: "dt" });
    expect(owner.closest("[lang]")?.getAttribute("lang")).toBe("en");
    const value = owner.nextElementSibling as HTMLElement;
    const names = within(value).getAllByRole("link");
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name.getAttribute("lang")).toBe("de");
    // The value words the UI translates stay in the UI's language.
    const category = screen.getByText("Category", { selector: "dt" });
    expect(category.nextElementSibling?.querySelector("[lang]")).toBeNull();
  });

  test("Experts see the key, codes and the source location", async () => {
    const { user } = await renderApp({
      url: "/r/main/e/interface%3Asps_erp_direkt",
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Befunde" })).not.toBeNull(),
    );
    expect(screen.queryByText("C4V-OT-001")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Expert" }));
    expect(screen.getByText("interface:sps_erp_direkt")).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Stückzahlen (Direktzugriff)·interface:sps_erp_direkt",
      }),
    ).toBeTruthy();
    const findings = screen.getByRole("complementary", { name: "Befunde" });
    expect(within(findings).getByText("C4V-OT-001")).toBeTruthy();
    // A long path breaks inside the panel instead of running out of it.
    const source = screen.getByText(/^catalog\/ot\.c4v:\d+$/);
    expect([...source.classList]).toEqual(expect.arrayContaining(["min-w-0", "break-all"]));
    expect(screen.getByText("Protokoll")).toBeTruthy();
  });

  test("a zone names its assets and the interfaces across its boundary, each a link", async () => {
    await renderApp({ url: "/r/main/e/element%3Aot_werk_b", workspace: await workspace() });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Fertigungsnetz Werk B"),
    );
    const hrefs = (label: string) => {
      const values = screen.getByText(label).nextElementSibling;
      if (!(values instanceof HTMLElement)) throw new Error(`no ${label}`);
      return within(values)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"));
    };
    // The landscape's zone card counts "3 Anlagen"; the page names them.
    expect(hrefs("Anlagen")).toEqual([
      "/r/main/e/element%3Acnc_01",
      "/r/main/e/element%3Acnc_02",
      "/r/main/e/element%3Aedge_werk_b",
    ]);
    // Its one conduit: the edge gateway to the MES. The machines' interfaces to the gateway stay
    // inside the zone.
    const usage = screen.getByRole("region", { name: "Nutzung" });
    expect(within(usage).getByText("Schnittstellen nach außen")).toBeTruthy();
    expect(hrefs("Schnittstellen nach außen")).toEqual(["/r/main/e/interface%3Aedge_mes"]);
  });

  test("an unknown key is not found", async () => {
    await renderApp({ url: "/r/main/e/element%3Anope", workspace: await workspace() });
    expect(await screen.findByText("Dieses Element gibt es in diesem Stand nicht.")).toBeTruthy();
  });
});

describe("facts as the model holds them", () => {
  test("an unresolved reference is plain text; equal list entries each show", async () => {
    const data = await workspace();
    const erp = data.result.model.elements["element:erp"];
    if (erp === undefined) throw new Error("missing ERP");
    // An owner that does not resolve (C4V-REF-001 keeps the key) and a tag written twice (list
    // statements add up, duplicates included): a duplicate React key fails the test.
    await renderApp({
      url: "/r/main/e/element%3Aerp",
      workspace: {
        ...data,
        result: {
          ...data.result,
          model: {
            ...data.result.model,
            elements: {
              ...data.result.model.elements,
              "element:erp": { ...erp, owner: "org:nope", tags: ["kritisch", "kritisch"] },
            } as typeof data.result.model.elements,
          },
        },
      },
    });
    const label = await screen.findByText("Eigentümer", { selector: "dt" });
    const owner = label.nextElementSibling as HTMLElement;
    expect(owner.textContent).toBe("nope");
    expect(within(owner).queryByRole("link")).toBeNull();
    expect(screen.getAllByText("kritisch")).toHaveLength(2);
  });
});

describe("maintained external URLs", () => {
  test("HTTP links are visible with protected new-tab navigation", async () => {
    await renderApp({ url: "/r/main/e/element%3Aerp", workspace: await workspace() });
    const link = await screen.findByRole("link", { name: "https://erp.muster.example" });
    expect(link.getAttribute("href")).toBe("https://erp.muster.example/");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  });
  test("an unsafe maintained URL stays literal text with no active link", async () => {
    const data = await workspace();
    const erp = data.result.model.elements["element:erp"];
    if (erp === undefined) throw new Error("missing ERP");
    await renderApp({
      url: "/r/main/e/element%3Aerp",
      workspace: {
        ...data,
        result: {
          ...data.result,
          model: {
            ...data.result.model,
            elements: {
              ...data.result.model.elements,
              "element:erp": { ...erp, url: "javascript:alert(1)" },
            },
          },
        },
      },
    });
    expect(await screen.findByText("javascript:alert(1)")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "javascript:alert(1)" })).toBeNull();
  });
});

test.each(["de", "en"] as const)(
  "a system's interface details are reachable and operable by keyboard (%s)",
  async (locale) => {
    const { user, router } = await renderApp({
      url: "/r/main/e/element%3Acrm",
      locale,
      session: session({ role: "viewer" }),
      workspace: await workspace(),
    });
    const usage = await screen.findByRole("region", {
      name: locale === "de" ? "Nutzung" : "Usage",
    });
    const heading = within(usage).getByText(locale === "de" ? "Schnittstellen" : "Interfaces");
    const values = heading.nextElementSibling;
    if (!(values instanceof HTMLElement)) throw new Error("Missing connected-interface facts");
    const link = within(values)
      .getAllByRole("link")
      .find((node) => node.getAttribute("href") === "/r/main/e/interface%3Acrm_erp_kunde");
    if (link === undefined) throw new Error("Missing CRM to ERP interface link");
    link.focus();
    await user.tab({ shift: true });
    await user.tab();
    expect(document.activeElement).toBe(link);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/e/interface%3Acrm_erp_kunde"));
  },
);
