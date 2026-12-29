// What pages of others show of KPIs and capabilities (ADR-0055): off, the part is gone, a fact stays as a name without a link, and nothing leads into the area.
import { type Area, INTERVIEW_FOCUS_AREAS } from "@c4visual/api-contract";
import type { ModelElement } from "@c4visual/model";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { catalogTree } from "../src/features/catalog/catalog-tree";
import { describableElements } from "../src/features/edit/forms/description";
import { type FocusDraft, FocusFields } from "../src/features/interviews/interview-focus";
import { landscapeFindings } from "../src/features/views/findings";
import { createI18n } from "../src/i18n";
import { sessionQuery } from "../src/lib/api";
import { createQueryClient } from "../src/lib/query-client";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { openEditPanel, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

const result = await compiledExample();
const elements = Object.values(result.model.elements as Record<string, ModelElement>);
const VERTRIEB = "org:vertrieb";

async function open(
  url: string,
  off: readonly Area[],
  options: { audience?: "management" | "keyuser" | "expert"; locale?: "de" | "en" } = {},
) {
  const app = await renderApp({
    url: `/r/main/${url}`,
    workspace: { result, files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    session: session({ role: "admin", departments: [VERTRIEB], areasOff: [...off] }),
    preferences: { audience: options.audience ?? "expert" },
    ...(options.locale === undefined ? {} : { locale: options.locale }),
  });
  await queriesSettled(app.queryClient);
  return app;
}

/** Links into an area, however they are written. */
const LINKS: Partial<Record<Area, RegExp>> = {
  kpis: /^\/r\/[^/]+\/(kpis|e\/(measure|report):)/,
  capabilities: /^\/r\/[^/]+\/(capabilities|e\/capability:)/,
};
const linksInto = (area: Area) =>
  [...document.querySelectorAll("a[href]")]
    .map((link) => decodeURIComponent(link.getAttribute("href") ?? ""))
    .filter((href) => LINKS[area]?.test(href));

const record = elements.find(
  (one) => one.kind === "transactionData" && one.key.endsWith("rechnung"),
)?.key as string;
const id = record.slice(record.indexOf(":") + 1);

// Each: the area, the page, and a text that is there while the area is on.
const PARTS: readonly (readonly [Area, string, RegExp, string])[] = [
  ["kpis", "my-area", /Kennzahlen und Berichte/, "the card in Mein Bereich"],
  ["kpis", "masterdata/transaction-data", /^Kennzahlen$/, "the column of Bewegungsdaten"],
  ["kpis", `masterdata/${id}`, /^Kennzahlen$/, "the fact of a record"],
  ["kpis", "masterdata/data-model?view=busMatrix", /mit Daten verknüpft/, "the coverage line"],
  ["kpis", "e", /^Berichtswesen$/, "the tiles of the Überblick"],
  ["capabilities", "e", /^Fähigkeiten/, "the group of the Architektur tree"],
  ["capabilities", "e/process%3Ao2c", /^Fähigkeiten$/, "the fact of a process"],
];

test.each(PARTS)("%s, %s: %s goes with the area and nothing else does", async (area, url, text) => {
  await open(url, []);
  await waitFor(() => expect(screen.queryAllByText(text).length).toBeGreaterThan(0));
  const title = screen.getByRole("heading", { level: 1 }).textContent;
  cleanup();
  await open(url, [area]);
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title));
  expect(screen.queryAllByText(text)).toEqual([]);
  expect(linksInto(area)).toEqual([]);
});

test("the way to the data model stands in the Überblick without the KPIs, too", async () => {
  await open("e", ["kpis"], { audience: "management" });
  await waitFor(() =>
    expect(document.querySelector('a[href*="/masterdata/data-model"]')).not.toBeNull(),
  );
});

test("what hangs on a system stays true: a report is named, without a link", async () => {
  const system = elements.find((one) => one.kind === "report" && one.system !== undefined);
  if (system?.kind !== "report" || system.system === undefined) throw new Error("no report");
  const url = `e/${encodeURIComponent(system.system)}`;
  const names = async (off: readonly Area[]) => {
    await open(url, off);
    const list = await screen.findByRole("region", { name: "Was hängt an diesem System?" });
    const row = within(list).getByText(system.name);
    const found = {
      count: list.querySelector("[data-count]")?.getAttribute("data-count"),
      isLink: row.closest("a") !== null,
    };
    cleanup();
    return found;
  };
  const on = await names([]);
  expect(on.isLink).toBe(true);
  expect(await names(["kpis"])).toEqual({ ...on, isLink: false });
});

test("the landscape has no card that leads to a map that is off", async () => {
  const codes = (capabilities: boolean) =>
    landscapeFindings(result.diagnostics, { capabilities }).cards.map(({ code }) => code);
  expect(codes(true)).toContain("C4V-CAP-001");
  expect(codes(false)).toEqual(codes(true).filter((code) => code !== "C4V-CAP-001"));
  await open("landscape", ["capabilities"], { audience: "management" });
  await screen.findByRole("region", { name: "Auffälligkeiten" });
  expect(linksInto("capabilities")).toEqual([]);
});

test("a finding stays where findings are listed", async () => {
  await open("diagnostics", ["capabilities"]);
  await waitFor(() => expect(screen.getAllByText("C4V-CAP-001").length).toBeGreaterThan(0));
});

test("the forms of an area go, and one somebody has open stays", async () => {
  const { user, queryClient } = await open("my-area", [], { audience: "keyuser" });
  const names = () => screen.queryAllByRole("radio").map((one) => (one as HTMLInputElement).value);
  await openEditPanel(user);
  expect(names()).toContain("measure");
  await user.click(screen.getByRole("radio", { name: "Kennzahl vorschlagen" }));
  await act(async () => {
    queryClient.setQueryData(
      sessionQuery.queryKey,
      session({ role: "admin", departments: [VERTRIEB], areasOff: ["kpis"] }),
    );
  });
  // The card is gone, the form and what is written in it are not.
  await waitFor(() => expect(document.querySelector("[data-measure]")).toBeNull());
  expect(names()).toContain("measure");
  cleanup();
  const later = await open("my-area", ["kpis"], { audience: "keyuser" });
  await openEditPanel(later.user);
  expect(names().length).toBeGreaterThan(2);
  expect(names()).not.toContain("measure");
  expect(names()).not.toContain("report");
});

test("no description of a KPI is offered, and the tree counts only what it lists", () => {
  const isShown = (kind: ModelElement["kind"]) =>
    !["measure", "report", "capability"].includes(kind);
  const kinds = (shown?: typeof isShown) =>
    describableElements(result.model, VERTRIEB, "de", shown).map(({ kind }) => kind);
  expect(kinds()).toContain("measure");
  expect(kinds(isShown)).toEqual(kinds().filter(isShown));
  const all = catalogTree(result.model, "de");
  const fewer = catalogTree(result.model, "de", isShown);
  expect(fewer.groups.map(({ id: group }) => group)).toEqual(
    all.groups.map(({ id: group }) => group).filter((group) => group !== "capabilities"),
  );
  for (const [at, department] of fewer.departments.entries())
    expect(department.elements).toEqual(
      all.departments[at]?.elements.filter(({ kind }) => isShown(kind)),
    );
});

test("the export and the import offer no table of an area that is off, in both languages", async () => {
  const { user } = await open("e", ["capabilities"], { locale: "en" });
  await user.click(await screen.findByRole("button", { name: /Export/ }));
  const items = (await screen.findAllByRole("menuitem")).map((one) => one.textContent).join("\n");
  expect(items).toContain("Interfaces");
  expect(items).not.toContain("Capabilities");
  cleanup();
  const on = await open("e", []);
  await on.user.click(await screen.findByRole("button", { name: /Exportieren|Katalog/ }));
  await waitFor(() =>
    expect(screen.getAllByRole("menuitem").some((one) => /Fähigkeiten/.test(one.textContent))).toBe(
      true,
    ),
  );
});

test("the import offers no starter map of capabilities then, and the palette does not name them", async () => {
  const { user } = await open("diagnostics", ["capabilities"]);
  await user.click(await screen.findByRole("button", { name: "Aus Tabelle übernehmen" }));
  const dialog = await screen.findByRole("dialog", { name: "Aus Tabelle übernehmen" });
  expect(within(dialog).getAllByRole("link", { name: ".xlsx" })).toHaveLength(1);
  expect(dialog.textContent).not.toContain("Fähigkeit");
  await user.keyboard("{Escape}");
  await user.keyboard("{Control>}k{/Control}");
  const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
  expect(palette.textContent).toContain("Systeme, Schnittstellen und Stammdaten aus Excel");
});

test("an interview is not asked to be about an area that is off, and what was chosen stays chosen", async () => {
  const chips = async (off: readonly Area[], areas: FocusDraft["areas"]) => {
    const client = createQueryClient();
    client.setQueryData(sessionQuery.queryKey, session({ role: "expert", areasOff: [...off] }));
    render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={createI18n("de")}>
          <FocusFields
            value={{ areas, note: "" }}
            onChange={() => {}}
            disabled={false}
            invalid={false}
          />
        </I18nextProvider>
      </QueryClientProvider>,
    );
    const found = screen.getAllByRole("button").map((chip) => chip.getAttribute("data-focus-area"));
    cleanup();
    return found;
  };
  const all = await chips([], []);
  expect(all).toEqual(INTERVIEW_FOCUS_AREAS);
  expect(await chips(["kpis", "capabilities", "valueStreams"], ["capabilities"])).toEqual(
    all.filter((area) => area !== "kpis-and-reports" && area !== "value-stream"),
  );
});
