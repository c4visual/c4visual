import { expect, test } from "vitest";
import { colorSearch, parseLandscapeSearch } from "../src/features/landscape/landscape-search";

test.each(["lifecycle", "criticality", "hosting", "disposition", "my portfolio score"])(
  "property coloring is a shareable landscape URL: %s",
  (property) => {
    expect(parseLandscapeSearch({ colorBy: "property", property })).toEqual({
      colorBy: "property",
      property,
    });
  },
);

test("one and two steps round-trip without replacing collapse, filters or comparison", () => {
  const place = { collapsed: "org:vertrieb", department: "org:vertrieb", compare: "main" };
  expect(parseLandscapeSearch({ ...place, around: "element:erp", steps: "2" })).toEqual({
    ...place,
    around: "element:erp",
    steps: 2,
  });
  expect(parseLandscapeSearch({ around: "element:erp", steps: 1 })).toEqual({
    around: "element:erp",
    steps: 1,
  });
});

test("standard drops its obsolete property; invalid inputs cannot widen the walk", () => {
  // Standard stays explicit in the URL, so a link reopens uncoloured.
  expect(parseLandscapeSearch({ colorBy: "standard", property: "criticality" })).toEqual({
    colorBy: "standard",
  });
  expect(parseLandscapeSearch({ colorBy: "red" })).toEqual({});
  for (const property of ["", " ", "x\ninvalid", "x".repeat(201), 7, null]) {
    expect(parseLandscapeSearch({ colorBy: "property", property })).toEqual({});
  }
  for (const around of ["erp", "<script>", "", 5]) {
    expect(parseLandscapeSearch({ around, steps: 2 })).toEqual({});
  }
  for (const steps of [0, 3, 100000, "3", "unlimited", {}]) {
    expect(parseLandscapeSearch({ around: "element:erp", steps })).toEqual({
      around: "element:erp",
    });
  }
});

test("the colouring a drill-down keeps: a property, an explicit Standard, else nothing", () => {
  expect(colorSearch({ colorBy: "property", property: "hosting" })).toEqual({
    colorBy: "property",
    property: "hosting",
  });
  expect(colorSearch({ colorBy: "standard" })).toEqual({ colorBy: "standard" });
  expect(colorSearch({})).toEqual({});
});
