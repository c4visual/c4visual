// The capability heatmap: counts, tiles from the compiled example, the colour-by switch in the URL
// (coverage, shadow IT share, properties of the capabilities and of their systems) and click-through
// to the supporting systems.
import { compile } from "@c4visual/engine";
import type { CompanyModel } from "@c4visual/model";
import { deriveView } from "@c4visual/views";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  capabilityProperties,
  coverageCounts,
  parseCapabilitiesSearch,
  supportingSystemProperties,
} from "../src/features/capabilities/capabilities-page";
import { deriveAndLayout } from "../src/features/views/worker/derive";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { IMPORT_COMMITTED, importPreview } from "./import-fixtures";

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

describe("capability search and counts", () => {
  test("colorBy property needs a property", () => {
    expect(parseCapabilitiesSearch({ colorBy: "local" })).toEqual({ colorBy: "local" });
    expect(parseCapabilitiesSearch({ colorBy: "property" })).toEqual({});
    expect(parseCapabilitiesSearch({ colorBy: "property", property: "criticality" })).toEqual({
      colorBy: "property",
      property: "criticality",
    });
    expect(parseCapabilitiesSearch({ colorBy: "systemProperty" })).toEqual({});
    expect(parseCapabilitiesSearch({ colorBy: "systemProperty", property: "lifecycle" })).toEqual({
      colorBy: "systemProperty",
      property: "lifecycle",
    });
    expect(parseCapabilitiesSearch({ colorBy: "red" })).toEqual({});
  });

  test("count leaf capabilities: one gap, overlaps", async () => {
    const compiled = await exampleCompiled();
    const graph = await deriveAndLayout(compiled, {
      type: "capabilityHeatmap",
      audience: "management",
      filters: {},
      ref: "main",
    });
    const counts = coverageCounts(graph);
    expect(counts.gaps).toBe(1);
    expect(counts.supported).toBe(counts.capabilities - 1);
    expect(counts.overlaps).toBeGreaterThan(0);
  });

  test("property options come from the capabilities' properties", async () => {
    const compiled = await exampleCompiled();
    const beschaffung = compiled.model.elements["capability:beschaffung"];
    if (beschaffung?.kind !== "capability") throw new Error("no capability");
    const withProperty: CompanyModel = {
      ...compiled.model,
      elements: {
        ...compiled.model.elements,
        "capability:beschaffung": {
          ...beschaffung,
          properties: { lifecycle: "active", criticality: "high" },
        },
      },
    };
    expect(capabilityProperties(withProperty)).toEqual(["criticality", "lifecycle"]);
  });

  test("the example colours by criticality, graded by its declared order: niedrig, mittel, hoch, then not set", async () => {
    const compiled = await exampleCompiled();
    expect(capabilityProperties(compiled.model)).toEqual(["criticality"]);
    const graph = deriveView(
      compiled.model,
      {
        type: "capabilityHeatmap",
        audience: "management",
        filters: {},
        ref: "main",
        colorBy: "property",
        property: "criticality",
      },
      compiled.diagnostics,
    );
    expect(
      graph.heatmap?.buckets.map((bucket) => `${bucket.value ?? "unset"} ${bucket.grade ?? "-"}`),
    ).toEqual(["niedrig 1", "mittel 2", "hoch 3", "unset -"]);
  });

  test("system property options come from the supporting systems' properties", async () => {
    const compiled = await exampleCompiled();
    // The systems' well-known properties with values (spec §5); the ones that hold a date, a
    // number or an owner's name (contract_end, cost_per_year, …) are no colour-by options.
    expect(supportingSystemProperties(compiled.model)).toEqual([
      "criticality",
      "disposition",
      "hosting",
      "lifecycle",
    ]);
    const graph = deriveView(
      compiled.model,
      {
        type: "capabilityHeatmap",
        audience: "management",
        filters: {},
        ref: "main",
        colorBy: "systemProperty",
        property: "lifecycle",
      },
      compiled.diagnostics,
    );
    expect(
      graph.heatmap?.buckets.map((bucket) =>
        bucket.mixed === true ? "mixed" : (bucket.value ?? "unset"),
      ),
    ).toEqual(["active", "phase_out", "planned", "mixed", "unset"]);
  });
});

describe("capabilities page", () => {
  // An empty map is no clean bill of health.
  test("a model without capabilities says so, and how the map comes to be", async () => {
    const files = new Map([
      ["c4visual.json", '{ "dslVersion": "0" }\n'],
      ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
      ["catalog/systems.c4v", 'system erp "ERP" {}\n'],
    ]);
    await renderApp({
      url: "/r/main/capabilities",
      workspace: { result: await compile(files), files, commit: EXAMPLE_COMMIT },
    });
    const findings = await screen.findByRole("region", { name: "Was auffällt" });
    expect(findings.textContent).toContain(
      "Noch keine Fähigkeiten. Experten legen die Fähigkeitenlandkarte mit „Aus Tabelle übernehmen“ an",
    );
    expect(findings.textContent).not.toContain("Keine Lücken und keine Überschneidungen.");
    // A viewer gets no button: the catalog import is the Experts'.
    expect(
      screen.queryByRole("button", {
        name: "Standard-Fähigkeitenlandkarte für die Fertigung hinzufügen",
      }),
    ).toBeNull();
  });

  // The starter map with one click, as an import.
  test("an Expert adds the standard capability map: the import dialog plans the starter file", async () => {
    const files = new Map([
      ["c4visual.json", '{ "dslVersion": "0" }\n'],
      ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
      ["catalog/systems.c4v", 'system erp "ERP" {}\n'],
    ]);
    const calls: { method: string; url: string; body: unknown }[] = [];
    const routes = (request: ApiRequest): Response | undefined => {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/v1/refs/main/import/template") {
        calls.push(request);
        return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          status: 200,
          headers: {
            "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content-disposition": 'attachment; filename="faehigkeiten-maschinenbau.xlsx"',
          },
        });
      }
      if (request.method !== "POST" || !url.pathname.startsWith("/api/v1/refs/main/import")) {
        return undefined;
      }
      calls.push(request);
      return url.pathname.endsWith("/preview")
        ? json(
            200,
            importPreview({ sheets: [{ name: "Fähigkeiten", kind: "capabilities", rows: 20 }] }),
          )
        : json(200, IMPORT_COMMITTED);
    };
    const { user } = await renderApp({
      url: "/r/main/capabilities",
      session: session({ role: "expert" }),
      workspace: { result: await compile(files), files, commit: EXAMPLE_COMMIT },
      routes,
    });
    const findings = await screen.findByRole("region", { name: "Was auffällt" });
    const button = await within(findings).findByRole("button", {
      name: "Standard-Fähigkeitenlandkarte für die Fertigung hinzufügen",
    });
    expect(button.className).toContain("bg-surface");
    await user.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Aus Tabelle übernehmen" });
    // The starter file is fetched and planned at once; the preview offers the import's choices.
    const take = await within(dialog).findByRole("button", { name: "Übernehmen" });
    expect(within(dialog).getByRole("button", { name: "Als Vorschlag speichern" })).toBeTruthy();
    const [template, preview] = calls;
    expect(template?.method).toBe("GET");
    expect(new URL(template?.url ?? "", "http://localhost").searchParams.get("starter")).toBe(
      "capabilities",
    );
    expect(preview?.body).toMatchObject({
      file: { name: "faehigkeiten-maschinenbau.xlsx", data: "UEsDBA==" },
    });
    await user.click(take);
    await waitFor(() =>
      expect(calls.map((call) => call.url)).toContain("/api/v1/refs/main/import"),
    );
    expect(calls.at(-1)?.body).toMatchObject({
      file: { name: "faehigkeiten-maschinenbau.xlsx" },
      planHash: "importhash-0001",
    });
  });

  test("shows the counts and the tiles, coloured by coverage", async () => {
    await renderApp({ url: "/r/main/capabilities", workspace: await workspace() });
    const summary = await screen.findByRole("region", { name: "Abdeckung" });
    expect(summary.textContent).toContain("1 Lücke");
    await waitFor(() =>
      expect(
        document.querySelector('.react-flow__node[data-id="capability:qualitaetspruefung"]'),
      ).not.toBeNull(),
    );
    expect(screen.getByRole("combobox", { name: "Einfärben nach" })).toHaveProperty(
      "value",
      "coverage",
    );
    // "Was auffällt" (Capabilities design): the gap first, a link to the capability.
    const findings = screen.getByRole("region", { name: "Was auffällt" });
    const gap = within(findings).getAllByRole("link")[0];
    expect(gap?.textContent).toBe(
      "Qualitätsprüfung ohne IT-Unterstützung.Kein System, kein Prozess.",
    );
    expect(gap?.getAttribute("href")).toBe("/r/main/e/capability%3Aqualitaetspruefung");
    expect(within(findings).getByText(/^ERP trägt \d+ von \d+ Fähigkeiten\.$/)).toBeTruthy();
  });

  test("colours by shadow IT share through the URL", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/capabilities",
      workspace: await workspace(),
    });
    await screen.findByRole("region", { name: "Abdeckung" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Einfärben nach" }), "local");
    await waitFor(() => expect(router.state.location.search).toEqual({ colorBy: "local" }));
    await waitFor(() => expect(document.querySelector('[data-legend^="local:"]')).not.toBeNull());
  });

  test("an invalid colour-by in the URL falls back to coverage", async () => {
    // The router lays the validated search over the raw one: a dropped key would keep its value.
    for (const url of [
      "/r/main/capabilities?colorBy=property",
      "/r/main/capabilities?colorBy=systemProperty",
      "/r/main/capabilities?colorBy=red&property=criticality",
    ]) {
      const { router, unmount } = await renderApp({ url, workspace: await workspace() });
      await screen.findByRole("region", { name: "Abdeckung" });
      const search: Record<string, unknown> = router.state.location.search;
      expect(search.colorBy, url).toBeUndefined();
      expect(search.property, url).toBeUndefined();
      expect(
        (screen.getByRole("combobox", { name: "Einfärben nach" }) as HTMLSelectElement).value,
        url,
      ).toBe("coverage");
      unmount();
    }
  });

  test("colours by the systems' lifecycle through the URL, named as on the design", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/capabilities",
      workspace: await workspace(),
    });
    await screen.findByRole("region", { name: "Abdeckung" });
    // The systems' properties with values, by their labels; "(Systeme)" where a capability
    // property has the same key. Dates, numbers and owners are not offered.
    for (const name of ["Kritikalität", "Kritikalität (Systeme)", "Strategie", "Hosting"]) {
      expect(screen.getByRole("option", { name })).toBeTruthy();
    }
    expect(screen.queryByRole("option", { name: "Vertragsende" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Kosten pro Jahr" })).toBeNull();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Einfärben nach" }),
      "systemProperty:lifecycle",
    );
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        colorBy: "systemProperty",
        property: "lifecycle",
      }),
    );
    await waitFor(() =>
      expect(document.querySelector('[data-legend="systemProperty/mixed"]')?.textContent).toBe(
        "gemischt",
      ),
    );
    expect(document.querySelector('[data-legend="systemProperty:active"]')).not.toBeNull();
  });

  test("exactly four options still use the approved segments", async () => {
    const source = await workspace();
    const elements = Object.fromEntries(
      Object.entries(source.result.model.elements).map(([key, element]) => [
        key,
        {
          ...element,
          properties: key === "capability:beschaffung" ? { priority: "high", tier: "one" } : {},
        },
      ]),
    );
    await renderApp({
      url: "/r/main/capabilities",
      workspace: {
        ...source,
        result: { ...source.result, model: { ...source.result.model, elements } },
      },
    });
    await screen.findByRole("region", { name: "Abdeckung" });
    expect(screen.queryByRole("combobox", { name: "Einfärben nach" })).toBeNull();
    expect(screen.getByRole("button", { name: "Abdeckung" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Anteil Schatten-IT" })).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Einfärben nach" })).getAllByRole("button"),
    ).toHaveLength(4);
  });

  test("a tile shows its supporting systems and processes", async () => {
    await renderApp({ url: "/r/main/capabilities", workspace: await workspace() });
    const tile = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        '.react-flow__node[data-id="capability:angebotserstellung"]',
      );
      if (found === null) throw new Error("no tile");
      return found;
    });
    fireEvent.click(tile);
    const panel = await screen.findByRole("complementary", { name: /^Details: / });
    const usage = within(panel).getByRole("region", { name: "Nutzung" });
    expect(within(usage).getByRole("link", { name: "CRM" })).toBeTruthy();
    expect(within(usage).getByRole("link", { name: "Order-to-Cash" }).getAttribute("href")).toBe(
      "/r/main/e/process%3Ao2c",
    );
  });
});
