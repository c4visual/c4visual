import type { Diagnostic } from "@c4visual/model";
import { deriveView } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { department, model, system } from "./builders";
import { landscape } from "./request";

const workspace = model(
  department("it"),
  system("erp", { owner: "it" }),
  system("crm", { owner: "it" }),
);
const diagnostics: readonly Diagnostic[] = [
  {
    code: "C4V-SYS-002",
    severity: "info",
    target: "element:erp",
    params: { system: "element:erp" },
  },
  {
    code: "C4V-SYS-002",
    severity: "info",
    target: "element:crm",
    params: { system: "element:crm" },
  },
];

describe("Key-User finding tooltip evidence", () => {
  test("each badge retains only its exact target diagnostics, with deterministic order", () => {
    const derive = (findings: readonly Diagnostic[]) =>
      deriveView(workspace, landscape(), findings);
    const graph = derive(diagnostics);
    expect(graph).toEqual(derive([...diagnostics].reverse()));
    for (const badge of graph.badges) {
      if (badge.kind !== "finding") throw new Error("Expected per-code badge");
      expect(badge.diagnostics).toEqual(
        diagnostics.filter((diagnostic) => diagnostic.target === badge.target),
      );
      expect(badge.label).toEqual({
        key: "views.badge.finding",
        params: { code: "C4V-SYS-002", count: 1 },
      });
    }
  });
  test("Expert codes and Management count graphs do not gain tooltip payload", () => {
    for (const audience of ["expert", "management"] as const) {
      const graph = deriveView(workspace, landscape({ audience }), diagnostics);
      expect(graph.badges.every((badge) => !("diagnostics" in badge))).toBe(true);
    }
  });
  test("a collapsed group preserves both original findings for the host tooltip", () => {
    const graph = deriveView(workspace, landscape({ collapsed: "all" }), diagnostics);
    const badge = graph.badges.find((badge) => badge.target === "group:org:it");
    if (badge?.kind !== "findings") throw new Error("Missing collapsed finding badge");
    expect(badge.count).toBe(2);
    expect(badge.diagnostics).toHaveLength(2);
    expect(badge.diagnostics).toEqual(expect.arrayContaining([...diagnostics]));
  });
});
