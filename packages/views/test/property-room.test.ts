import type { ViewGroup, ViewNode } from "@c4visual/views";
import { expect, test } from "vitest";
import {
  CARD_CHROME,
  collapsedGroupSize,
  compoundHeaderHeight,
  nodeSize,
  textWidth,
} from "../src/layout/sizes";

const ordinary: ViewNode = {
  id: "element:a",
  element: "element:a",
  kind: "system",
  label: "A",
  status: [],
  details: {},
};
const colored: ViewNode = {
  ...ordinary,
  propertyFacet: { value: "high", label: { text: "Very critical" }, grade: 3 },
};
test("a value row has real width and height in ordinary/compound cards", () => {
  const before = nodeSize(ordinary),
    after = nodeSize(colored);
  expect(after.height).toBe(before.height + 16);
  expect(after.width).toBeGreaterThanOrEqual(textWidth("Very critical", 12) + CARD_CHROME);
  expect(compoundHeaderHeight(colored)).toBe(compoundHeaderHeight(ordinary) + 16);
});
test("a collapsed group's additional value/count row keeps its own space", () => {
  const group: ViewGroup = {
    id: "group:org:it",
    kind: "department",
    element: "org:it",
    label: { text: "IT" },
    collapsed: { counts: [] },
  };
  const color = {
    ...group,
    propertyFacet: {
      value: "high",
      label: { text: "Very critical" },
      grade: 3 as const,
      count: 2,
      total: 8,
      unranked: 0,
    },
  };
  const before = collapsedGroupSize(group, []),
    after = collapsedGroupSize(color, []);
  expect(after.height).toBe(before.height + 16);
  expect(after.width).toBeGreaterThanOrEqual(textWidth("Very critical · 2/8", 12) + 32);
});
