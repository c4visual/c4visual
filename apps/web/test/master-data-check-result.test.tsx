// The Stammdaten map's rail („Befunde“, „Quelle“) on its own: in Expert mode it links the
// object's source into the editor (`SourceLink`, "Im Editor öffnen"), otherwise it does not. The
// page shows the panel only after the data flow's ELK layout, which on a busy CI runner outlasts
// the `find*` waits; rendered alone, the test needs no layout at all.
import type { Session } from "@c4visual/api-contract";
import type { Diagnostic, MasterData } from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import { CheckResult, objectFindings } from "../src/features/masterdata/master-data-page";
import type { Compiled } from "../src/features/views/compiled";
import { createI18n } from "../src/i18n";
import { userPreferencesQuery } from "../src/preferences/audience";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { exampleCompiled } from "./example";
import { session } from "./helpers";

const compiled = await exampleCompiled();
const kunde = compiled.model.elements["data:kunde"];
if (kunde?.kind !== "masterData") throw new Error("the example lacks data:kunde");
const KUNDE: MasterData = kunde;

/** The panel as the page renders it: technical in Expert mode. */
function Check(props: { readonly compiled: Compiled; readonly object: MasterData }) {
  return <CheckResult compiled={props.compiled} object={props.object} currentRef="main" />;
}

/**
 * The panel for a user of `role`, whose audience is that role's default (a viewer's is
 * Management), in a router of its own: the links need one, the app's routes are not needed.
 */
async function renderCheck(
  role: Session["role"],
  locale: "de" | "en" = "de",
): Promise<HTMLElement> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  const user = session({ role });
  client.setQueryData(["session"], user);
  client.setQueryData(userPreferencesQuery(user.user.id).queryKey, {});
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <Check compiled={compiled} object={KUNDE} /> }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await act(() => router.load());
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={createI18n(locale)}>
        <AudienceProvider>
          <RouterProvider router={router as never} />
        </AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  // The rail: „Befunde“, then for Experts „Quelle“.
  const findings = await screen.findByRole("complementary", {
    name: locale === "en" ? "Findings" : "Befunde",
  });
  const rail = findings.closest<HTMLElement>("[data-rail]");
  if (rail === null) throw new Error("no rail");
  return rail;
}

/** The editor at the object's declaration: its whole block selected. */
function editorHref(): string {
  const { file, range } = KUNDE.provenance;
  const { start, end } = range;
  return (
    `/r/main/editor?file=${encodeURIComponent(file)}&line=${start.line + 1}` +
    `&column=${start.character + 1}&endLine=${end.line + 1}&endColumn=${end.character + 1}`
  );
}

describe("the Stammdaten check result", () => {
  test("in Expert mode links the object's source and 'Im Editor öffnen' into the editor", async () => {
    const check = await renderCheck("expert");
    expect(within(check).getByText("0 Fehler")).toBeTruthy();
    expect(within(check).getByText("1 Warnung")).toBeTruthy();
    const { file, range } = KUNDE.provenance;
    const line = within(check).getByRole("link", { name: `${file}:${range.start.line + 1}` });
    expect(line.getAttribute("href")).toBe(editorHref());
    expect(line.className).toContain("font-mono");
    expect(line.className).toContain("text-text-3");
    const button = within(check).getByRole("link", { name: "Im Editor öffnen" });
    expect(button.getAttribute("href")).toBe(editorHref());
    expect(within(check).getByText("Quelle")).toBeTruthy();
  });

  test("in KeyUser and Management mode shows the findings without links into the editor", async () => {
    for (const role of ["keyuser", "viewer"] as const) {
      const check = await renderCheck(role);
      expect(within(check).getByText("1 Warnung")).toBeTruthy();
      expect(check.querySelector('[data-code="C4V-MD-003"]')?.textContent).toContain("Webshop");
      expect(within(check).queryByRole("link")).toBeNull();
      expect(within(check).queryByText("Quelle")).toBeNull();
      cleanup();
    }
  });

  test("counts the findings on the object's fields, not those on another object's", () => {
    const finding = (target: `field:${string}`): Diagnostic => ({
      code: "C4V-ID-001",
      severity: "error",
      params: {},
      target,
      source: KUNDE.provenance,
    });
    expect(compiled.model.elements["field:kunde.branche"]?.kind).toBe("field");
    expect(compiled.model.elements["field:rechnung.nummer"]?.kind).toBe("field");
    const own = finding("field:kunde.branche");
    const other = finding("field:rechnung.nummer");
    const withFields: Compiled = {
      ...compiled,
      diagnostics: [...compiled.diagnostics, own, other],
    };
    const found = objectFindings(withFields, KUNDE);
    expect(found).toContain(own);
    expect(found).not.toContain(other);
    expect(found.length).toBe(objectFindings(compiled, KUNDE).length + 1);
  });

  test("strings: the Expert's links in English", async () => {
    const check = await renderCheck("expert", "en");
    expect(within(check).getByRole("link", { name: "Open in editor" }).getAttribute("href")).toBe(
      editorHref(),
    );
  });
});
