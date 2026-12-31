// Areas an admin switched off (ADR-0055): the menu, the palette, the search and an old link, in every mode. The parts on pages of other areas have their
// tests beside those pages.
import { AREAS, type Area } from "@c4visual/api-contract";
import { elementsOfKind } from "@c4visual/model";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { sessionQuery } from "../src/lib/api";
import { AREA_OF_ROUTE, areaOfPage, areasOf } from "../src/lib/areas";
import { createQueryClient } from "../src/lib/query-client";
import { createAppRouter } from "../src/router";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { pasteInto, REFS, type RenderAppOptions, refInfo, renderApp, session } from "./helpers";

const workspace = async () => ({
  ...{ result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
});

async function open(areasOff: readonly string[], options: RenderAppOptions = {}) {
  return renderApp({
    workspace: await workspace(),
    ...options,
    session: session({ role: "admin", areasOff: [...areasOff] }),
  });
}

const menu = () =>
  within(screen.getByRole("navigation", { name: "Hauptnavigation" }))
    .getAllByRole("link")
    .map((link) => link.textContent);

const title = () => screen.getByRole("heading", { level: 1 }).textContent;

test("every page says to which area it belongs, and only pages of a version belong to one", () => {
  const { routesById } = createAppRouter({ queryClient: createQueryClient() });
  expect(Object.keys(AREA_OF_ROUTE).sort()).toEqual(Object.keys(routesById).sort());
  const withArea = Object.entries(AREA_OF_ROUTE).filter(([, area]) => area !== "core");
  expect(withArea.length).toBeGreaterThan(5);
  // `AreaGate` stands in the frame of these.
  for (const [route] of withArea) expect(route).toMatch(/^\/r\/\$ref\//);
  expect(areaOfPage(["__root__", "/r/$ref", "/r/$ref/kpis/$key"])).toBe("kpis");
  expect(areaOfPage(["__root__", "/r/$ref", "/r/$ref/landscape"])).toBeUndefined();
  const element = ["__root__", "/r/$ref", "/r/$ref/e/$key"];
  for (const [key, area] of [
    ["valueStream:o2c", "valueStreams"],
    ["stage:o2c.auftrag", "valueStreams"],
    ["measure:umsatz", "kpis"],
    ["report:umsatz", "kpis"],
    ["capability:vertrieb", "capabilities"],
    ["element:erp", undefined],
    ["process:o2c", undefined],
    ["", undefined],
  ] as const)
    expect(areaOfPage(element, key), key).toBe(area);
});

test("without a word of the server everything is on, and the demo company shows everything", () => {
  for (const area of AREAS) expect(areasOf(session(), "main").isOn(area)).toBe(true);
  const off = session({ areasOff: [...AREAS, "of_a_later_version"] });
  for (const area of AREAS) {
    expect(areasOf(off, "main").isOn(area)).toBe(false);
    expect(areasOf(off, "scenario/x").isOn(area)).toBe(false);
    expect(areasOf(off, "demo/main").isOn(area)).toBe(true);
  }
  expect(areasOf(off, "main").isOn(undefined)).toBe(true);
});

test.each(["management", "keyuser", "expert"] as const)(
  "the menu has no entry of an area that is off (%s), and all others",
  async (audience) => {
    await open([], { preferences: { audience } });
    const all = menu();
    expect(all).toEqual(expect.arrayContaining(["Kennzahlen", "Fähigkeiten"]));
    cleanup();
    await open(["kpis", "capabilities"], { preferences: { audience } });
    expect(menu()).toEqual(all.filter((name) => name !== "Kennzahlen" && name !== "Fähigkeiten"));
  },
);

describe("the palette", () => {
  const found = async (off: readonly Area[], search: string) => {
    const { user } = await open(off, { preferences: { audience: "expert" } });
    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    if (search !== "") await pasteInto(user, within(dialog).getByRole("combobox"), search);
    const names = () =>
      within(dialog)
        .queryAllByRole("option")
        .map((option) => option.textContent);
    if (search !== "") await waitFor(() => expect(names().join()).toContain("Vertrieb"));
    const shown = names();
    cleanup();
    return shown.join("\n");
  };

  test("offers no pages of an area that is off", async () => {
    const pages = await found([], "");
    for (const name of ["Kennzahlen", "Berichte", "Fähigkeitenlandkarte", "Kommentare"])
      expect(pages).toContain(name);
    const fewer = await found(["kpis", "capabilities", "processComments"], "");
    for (const name of ["Kennzahlen", "Berichte", "Fähigkeitenlandkarte", "Kommentare"])
      expect(fewer).not.toContain(name);
  });

  test("offers no elements of an area that is off", async () => {
    expect(await found([], "Vertrieb")).toContain("Vertrieb & Service");
    expect(await found(["capabilities"], "Vertrieb")).not.toContain("Vertrieb & Service");
  });
});

test.each([
  ["value stream or stage", ["valueStream", "stage"]],
  ["KPI or report", ["measure", "report"]],
] as const)("the search finds no %s once their area is off", async (_names, kinds) => {
  const { model } = await compiledExample();
  const { user, queryClient } = await open([], { preferences: { audience: "expert" } });
  const found = async ({ name, key }: { readonly name: string; readonly key: string }) => {
    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    await pasteInto(user, within(dialog).getByRole("combobox"), name);
    // By its key: a capability of the example has the name of its value stream.
    const values = within(dialog)
      .queryAllByRole("option")
      .map((option) => option.getAttribute("data-value")?.toLowerCase() ?? "");
    await user.keyboard("{Escape}");
    return values.some((value) => value.endsWith(key.toLowerCase()));
  };
  const elements = kinds.map((kind) => {
    const [first] = elementsOfKind(model, kind);
    if (first === undefined) throw new Error(`the example has no ${kind}`);
    return first;
  });
  for (const element of elements) expect(await found(element), element.key).toBe(true);
  await act(async () => {
    const areasOff = ["valueStreams", "kpis"];
    queryClient.setQueryData(sessionQuery.queryKey, session({ role: "admin", areasOff }));
  });
  for (const element of elements) expect(await found(element), element.key).toBe(false);
});

const PAGES: readonly (readonly [Area, string, string])[] = [
  ["kpis", "kpis", "Kennzahlen und Berichte"],
  ["kpis", "kpis/reports", "Kennzahlen und Berichte"],
  ["kpis", "kpis/origin", "Kennzahlen und Berichte"],
  ["capabilities", "capabilities", "Fähigkeiten"],
  ["capabilities", "e/capability%3Avertrieb_service", "Fähigkeiten"],
  ["kpis", "e/measure%3Agibt_es_nicht", "Kennzahlen und Berichte"],
  ["valueStreams", "e/valueStream%3Aorder_to_cash", "Wertströme"],
  ["processComments", "e/comments", "Kommentare an Prozessen"],
  ["knowledge", "e/knowledge/7c9e6679-7425-40de-944b-e07fc1f90ae7", "Wissen zu Systemen"],
];

test.each(PAGES)("an old link into %s (%s) says that it is off", async (area, page, name) => {
  await open([area], { url: `/r/main/${page}` });
  await waitFor(() => expect(title()).toBe(`Der Bereich „${name}“ ist ausgeschaltet`));
  expect(screen.getByText(/Einschalten kann ihn ein Admin/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Zur Landschaft" }).getAttribute("href")).toBe(
    "/r/main/landscape",
  );
  expect(document.title).toContain(name);
});

test("the way from an element of the area ends there too, in Expert mode with its file", async () => {
  const url = "/r/main/e/capability%3Avertrieb_service";
  await open(["capabilities"], { url, preferences: { audience: "expert" }, locale: "en" });
  await waitFor(() => expect(title()).toBe("The area “Capabilities” is switched off"));
  expect(await screen.findByText("catalog/capabilities.c4v")).toBeTruthy();
  cleanup();
  await open(["capabilities"], { url, preferences: { audience: "management" } });
  await waitFor(() => expect(title()).toContain("ausgeschaltet"));
  expect(screen.queryByText("catalog/capabilities.c4v")).toBeNull();
});

test("the demo company shows its pages, whatever the company switched off", async () => {
  const refs = [...REFS, refInfo("demo/main", "demo")];
  await open(["capabilities"], { url: "/r/demo%2Fmain/capabilities", refs });
  await waitFor(() => expect(title()).toBe("Fähigkeitenlandkarte"));
  expect(menu()).toContain("Fähigkeiten");
});

test.each([
  ["/r/main/capabilities", "Fähigkeitenlandkarte"],
  ["/r/main/e/capability%3Avertrieb_service", "Vertrieb & Service"],
])(
  "%s stays open when its area is switched off, and is gone at the next visit",
  async (url, name) => {
    const { router, queryClient } = await open([], { url });
    await waitFor(() => expect(title()).toBe(name));
    const set = (areasOff: Area[]) =>
      act(async () => {
        queryClient.setQueryData(sessionQuery.queryKey, session({ role: "admin", areasOff }));
      });
    await set(["capabilities"]);
    await waitFor(() => expect(menu()).not.toContain("Fähigkeiten"));
    expect(title()).toBe(name);
    await act(() => router.navigate({ to: "/r/$ref/landscape", params: { ref: "main" } }));
    await act(async () => router.history.push(url));
    await waitFor(() => expect(title()).toContain("ausgeschaltet"));
    // On again, and whoever stands there sees it at once.
    await set([]);
    await waitFor(() => expect(title()).toBe(name));
    // It was shown once more, so it stays once more.
    await set(["capabilities"]);
    await waitFor(() => expect(menu()).not.toContain("Fähigkeiten"));
    expect(title()).toBe(name);
  },
);

test("while the session is asked for once more, what is off stays off", async () => {
  const { queryClient } = await open(["capabilities"], { url: "/r/main/capabilities" });
  await waitFor(() => expect(title()).toContain("ausgeschaltet"));
  const seen: (string | null)[] = [];
  const watch = new MutationObserver(() => {
    seen.push(...menu(), title());
  });
  watch.observe(document.body, { childList: true, subtree: true });
  await act(() => queryClient.resetQueries({ queryKey: sessionQuery.queryKey }));
  await waitFor(() => expect(queryClient.getQueryData(sessionQuery.queryKey)).toBeDefined());
  watch.disconnect();
  expect(seen).not.toContain("Fähigkeiten");
  expect(seen).not.toContain("Fähigkeitenlandkarte");
  expect(title()).toContain("ausgeschaltet");
});
