import type { ViewGraph } from "@c4visual/views";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import {
  LandscapeColorControl,
  landscapeColoring,
  NeighbourhoodControls,
} from "../src/features/landscape/answer-controls";
import { createI18n } from "../src/i18n";

test.each(["en", "de"] as const)(
  "the actual color choice round-trips without dropping context, %s",
  (locale) => {
    const i18n = createI18n(locale);
    const search = {
      colorBy: "property",
      property: "criticality",
      around: "element:erp",
      steps: 2,
      collapsed: "all",
      tag: "keep",
      compare: "main",
    } as const;
    const change = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <LandscapeColorControl model={{ elements: {} }} search={search} onChange={change} />
      </I18nextProvider>,
    );
    const select = screen.getByRole("combobox", { name: i18n.t("explore.landscape.colorBy") });
    expect(select).toHaveProperty("value", "property:criticality");
    fireEvent.change(select, { target: { value: "property:hosting" } });
    expect(change).toHaveBeenLastCalledWith({ ...search, property: "hosting" });
    fireEvent.change(select, { target: { value: "standard" } });
    expect(change).toHaveBeenLastCalledWith({
      ...search,
      property: undefined,
      colorBy: "standard",
    });
  },
);

test("two steps and Show all preserve the property, filters and collapse", () => {
  const i18n = createI18n("en");
  const search = {
    around: "element:erp",
    colorBy: "property",
    property: "hosting",
    collapsed: "all",
    tag: "keep",
  } as const;
  const graph: ViewGraph = {
    type: "landscape",
    nodes: [],
    edges: [],
    groups: [],
    badges: [],
    legend: [],
    neighbourhood: { around: "element:erp", steps: 1, hidden: 8 },
  };
  const change = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <NeighbourhoodControls search={search} graph={graph} onChange={change} />
    </I18nextProvider>,
  );
  expect(screen.getByRole("status").textContent).toBe("8 more cards hidden");
  fireEvent.click(screen.getByRole("button", { name: "2 steps" }));
  expect(change).toHaveBeenLastCalledWith({ ...search, steps: 2 });
  fireEvent.click(screen.getByRole("button", { name: "Show all" }));
  expect(change).toHaveBeenLastCalledWith({ ...search, around: undefined, steps: undefined });
});

test("a property the select does not offer colours nothing and the select shows Standard", () => {
  const model = {
    elements: {},
    propertyScales: { score: { values: [] } },
  } as unknown as Parameters<typeof landscapeColoring>[0];
  expect(landscapeColoring(model, { colorBy: "property", property: "lifecycle" })).toEqual({
    colorBy: "property",
    property: "lifecycle",
  });
  // An authored scale is offered, so it colours.
  expect(landscapeColoring(model, { colorBy: "property", property: "score" })).toEqual({
    colorBy: "property",
    property: "score",
  });
  // A hand-made link with a key the select lacks: Standard, on the canvas and in the select.
  expect(landscapeColoring(model, { colorBy: "property", property: "vendor" })).toBeUndefined();
  // Without `colorBy` the landscape starts by Lebenszyklus; an explicit Standard colours nothing.
  //
  expect(landscapeColoring(model, {})).toEqual({ colorBy: "property", property: "lifecycle" });
  expect(landscapeColoring(model, { colorBy: "standard" })).toBeUndefined();
  const i18n = createI18n("de");
  render(
    <I18nextProvider i18n={i18n}>
      <LandscapeColorControl
        model={{ elements: {} }}
        search={{ colorBy: "property", property: "vendor" }}
        onChange={vi.fn()}
      />
    </I18nextProvider>,
  );
  const select = screen.getByRole("combobox", { name: i18n.t("explore.landscape.colorBy") });
  expect(select).toHaveProperty("value", "standard");
  expect([...select.querySelectorAll("option")].map((option) => option.value)).not.toContain(
    "property:vendor",
  );
});
