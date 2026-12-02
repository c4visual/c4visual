import {
  isNormalizedWorkspacePath,
  isWorkspaceFile,
  normalizeWorkspacePath,
  WorkspaceError,
} from "@c4visual/workspace";
import { describe, expect, test } from "vitest";

function rejection(path: string): string | undefined {
  try {
    normalizeWorkspacePath(path);
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(WorkspaceError);
    expect((error as WorkspaceError).code).toBe("invalid-path");
    return (error as WorkspaceError).details.reason;
  }
}

describe("normalizeWorkspacePath", () => {
  test.each([
    ["catalog/systems.c4v", "catalog/systems.c4v"],
    ["catalog\\systems.c4v", "catalog/systems.c4v"],
    ["departments\\vertrieb\\processes\\o2c.bpmn", "departments/vertrieb/processes/o2c.bpmn"],
    ["./catalog//systems.c4v", "catalog/systems.c4v"],
    ["catalog/./ot.c4v/", "catalog/ot.c4v"],
    ["catalog/stückliste.c4v", "catalog/stückliste.c4v"],
    ["c4visual.json", "c4visual.json"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeWorkspacePath(input)).toBe(expected);
  });

  test.each([
    ["", "empty"],
    [".", "empty"],
    ["./", "empty"],
    ["/etc/passwd", "absolute"],
    ["\\catalog\\systems.c4v", "absolute"],
    ["C:\\workspace\\catalog.c4v", "absolute"],
    ["c:catalog.c4v", "absolute"],
    ["\\\\server\\share\\x.c4v", "absolute"],
    ["//server/share/x.c4v", "absolute"],
    ["../outside.c4v", "parent-segment"],
    ["catalog/../../outside.c4v", "parent-segment"],
    ["catalog\\..\\x.c4v", "parent-segment"],
    [".git/config", "git-segment"],
    ["catalog/.GIT/hooks/x.c4v", "git-segment"],
    [".git /config", "git-segment"],
    ["catalog/.Git./x.c4v", "git-segment"],
    ["GIT~1/config", "git-segment"],
    ["catalog/.g\u200cit/x.c4v", "git-segment"],
    ["\ufeff.git/config", "git-segment"],
    [".git::$INDEX_ALLOCATION/config", "git-segment"],
    ["catalog/git~1:x/a.c4v", "git-segment"],
    ["catalog/a\u0000.c4v", "control-character"],
    ["catalog/a\nb.c4v", "control-character"],
  ])("rejects %j (%s)", (input, reason) => {
    expect(rejection(input)).toBe(reason);
  });

  test("isNormalizedWorkspacePath accepts only canonical paths", () => {
    expect(isNormalizedWorkspacePath("catalog/systems.c4v")).toBe(true);
    expect(isNormalizedWorkspacePath("catalog\\systems.c4v")).toBe(false);
    expect(isNormalizedWorkspacePath("./catalog/systems.c4v")).toBe(false);
    expect(isNormalizedWorkspacePath("../systems.c4v")).toBe(false);
  });

  test("keeps look-alikes of .git that git allows", () => {
    for (const path of [".github/x.c4v", "catalog/.gitkeep", "git~2/x.c4v", "catalog/.git x"]) {
      expect(normalizeWorkspacePath(path)).toBe(path);
    }
  });
});

describe("isWorkspaceFile", () => {
  test.each([
    ["c4visual.json", true],
    ["catalog/systems.c4v", true],
    ["departments/vertrieb/processes/o2c.bpmn", true],
    ["departments/vertrieb/c4visual.json", false],
    ["README.md", false],
    ["catalog/logo.png", false],
    ["catalog/SYSTEMS.C4V", false],
  ])("%s → %s", (path, expected) => {
    expect(isWorkspaceFile(path)).toBe(expected);
  });
});
