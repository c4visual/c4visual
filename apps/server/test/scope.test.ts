import { describe, expect, test } from "vitest";
import type { Role } from "../src/auth/roles.ts";
import { canWritePaths, isDepartmentId, normalizeWorkspacePath } from "../src/auth/scope.ts";

const keyuser = (...departments: string[]) => ({ role: "keyuser" as Role, departments });
const EINKAUF = keyuser("einkauf");

describe("normalizeWorkspacePath", () => {
  test.each([
    ["departments/einkauf/prozesse.c4v", "departments/einkauf/prozesse.c4v"],
    ["departments\\einkauf\\prozesse.c4v", "departments/einkauf/prozesse.c4v"],
    ["./departments//einkauf/./a.c4v", "departments/einkauf/a.c4v"],
    ["departments/einkauf/sub/", "departments/einkauf/sub"],
    ["catalog/systems.c4v", "catalog/systems.c4v"],
    ["Departments/Einkauf/A.c4v", "Departments/Einkauf/A.c4v"],
    ["departments/einkauf/..hidden.c4v", "departments/einkauf/..hidden.c4v"],
    [`departments/einkauf/${"x".repeat(512 - 20)}`, `departments/einkauf/${"x".repeat(512 - 20)}`],
    [
      `./departments/einkauf/${"x".repeat(512 - 20)}`,
      `departments/einkauf/${"x".repeat(512 - 20)}`,
    ],
  ])("normalizes %j to %j", (input, expected) => {
    expect(normalizeWorkspacePath(input)).toBe(expected);
  });

  test.each([
    ["an empty path", ""],
    ["only separators and dots", "./."],
    ["an absolute POSIX path", "/etc/passwd"],
    ["an absolute Windows path", "C:\\Windows\\system.ini"],
    ["a drive-relative Windows path", "C:departments/einkauf/a.c4v"],
    ["a UNC path", "\\\\server\\share\\a.c4v"],
    ["a parent segment", "../outside.c4v"],
    ["a parent segment that stays inside", "departments/einkauf/../einkauf/a.c4v"],
    ["a backslash parent segment", "departments\\einkauf\\..\\vertrieb\\a.c4v"],
    ["the git directory", ".git/config"],
    ["the git directory in another case", "departments/einkauf/.GIT/hooks/pre-commit"],
    ["a NUL byte", "departments/einkauf/a.c4v\u0000.txt"],
    ["a newline", "departments/einkauf/a\n.c4v"],
    ["the git directory in upper case", ".GIT/config"],
    ["the git directory with a trailing dot (NTFS)", "departments/einkauf/.git./config"],
    ["the git directory with a trailing space (NTFS)", ".git /config"],
    ["the git directory's short name (NTFS)", "departments\\einkauf\\GIT~1\\config"],
    ["the git directory with an ignorable code point (HFS+)", ".g\u200dit/config"],
    ["a colon inside a segment", "departments/einkauf/a.c4v:stream"],
    ["a very long path", `departments/einkauf/${"x".repeat(1100)}`],
    ["a path one character over the shared limit", `departments/einkauf/${"x".repeat(513 - 20)}`],
  ])("rejects %s", (_case, input) => {
    expect(normalizeWorkspacePath(input)).toBeNull();
  });
});

describe("canWritePaths", () => {
  test("lets a keyuser change files of their own departments only", () => {
    const user = keyuser("einkauf", "vertrieb");
    expect(
      canWritePaths(user, ["departments/einkauf/a.c4v", "departments/vertrieb/sub/b.bpmn"]),
    ).toBe(true);
    expect(canWritePaths(user, ["departments/einkauf/a.c4v", "departments/produktion/x.c4v"])).toBe(
      false,
    );
    expect(canWritePaths(user, ["catalog/systems.c4v"])).toBe(false);
    expect(canWritePaths(user, ["workspace.c4v"])).toBe(false);
  });

  test("normalizes backslashes and dot segments before checking", () => {
    expect(canWritePaths(EINKAUF, ["departments\\einkauf\\prozesse\\bestellung.bpmn"])).toBe(true);
    expect(canWritePaths(EINKAUF, ["./departments/einkauf//./a.c4v"])).toBe(true);
  });

  test.each([
    ["escape with ..", "departments/einkauf/../vertrieb/a.c4v"],
    ["escape with backslash ..", "departments\\einkauf\\..\\..\\catalog\\a.c4v"],
    ["round trip with ..", "departments/einkauf/../einkauf/a.c4v"],
    ["a sibling sharing the prefix", "departments/einkauf_alt/a.c4v"],
    ["a different letter case of the department", "departments/Einkauf/a.c4v"],
    ["a different letter case of the folder", "Departments/einkauf/a.c4v"],
    ["the department folder itself", "departments/einkauf"],
    ["the department folder with a slash", "departments/einkauf/"],
    ["the departments folder", "departments"],
    ["an absolute path", "/departments/einkauf/a.c4v"],
    ["a git path inside the department", "departments/einkauf/.git/config"],
    ["an NTFS alias of a git path inside the department", "departments/einkauf/git~1/config"],
    ["an HFS+ alias of a git path inside the department", "departments/einkauf/.G\ufeffIT/x"],
  ])("denies a keyuser %s", (_case, path) => {
    expect(canWritePaths(EINKAUF, [path])).toBe(false);
  });

  test.each(["expert", "admin"] as const)("lets an %s change any file in the workspace", (role) => {
    const user = { role, departments: [] };
    expect(canWritePaths(user, ["catalog/systems.c4v", "departments/einkauf/a.c4v"])).toBe(true);
    expect(canWritePaths(user, ["departments\\vertrieb\\b.bpmn"])).toBe(true);
    expect(canWritePaths(user, ["../outside.c4v"])).toBe(false);
    expect(canWritePaths(user, [".git/config"])).toBe(false);
  });

  test("lets a viewer and a user without a role change nothing", () => {
    for (const user of [
      { role: "viewer" as Role, departments: ["einkauf"] },
      { role: null, departments: ["einkauf"] },
    ]) {
      expect(canWritePaths(user, ["departments/einkauf/a.c4v"])).toBe(false);
      expect(canWritePaths(user, [])).toBe(false);
    }
  });

  test("allows an empty change for keyusers and above", () => {
    expect(canWritePaths(EINKAUF, [])).toBe(true);
    expect(canWritePaths(keyuser(), [])).toBe(true);
    expect(canWritePaths({ role: "expert", departments: [] }, [])).toBe(true);
  });

  test("lets a keyuser without departments change nothing", () => {
    expect(canWritePaths(keyuser(), ["departments/einkauf/a.c4v"])).toBe(false);
  });
});

describe("isDepartmentId", () => {
  test("accepts DSL identifiers", () => {
    for (const id of ["einkauf", "Einkauf", "_intern", "werk_2", "a".repeat(64)]) {
      expect(isDepartmentId(id), id).toBe(true);
    }
    for (const id of ["", "2werk", "ein-kauf", "einkäufer", "a/b", "..", "a".repeat(65)]) {
      expect(isDepartmentId(id), id).toBe(false);
    }
  });
});
