import { describe, expect, test } from "vitest";
import {
  authorizeChange,
  isDepartmentId,
  normalizeWorkspacePath,
  principalFromAuth,
} from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";

const keyuser = (...departments: string[]) => ({ role: "keyuser" as Role, departments });
const EINKAUF = keyuser("einkauf");

/** The verdict on a proposal over REST that changes `paths`. */
function proposing(
  { role, departments }: { readonly role: Role | null; readonly departments: readonly string[] },
  paths: readonly string[],
) {
  const principal = principalFromAuth({ userId: "", role, departments }, "rest");
  return authorizeChange(principal, { action: "propose", paths, transport: "rest" });
}

const ALLOWED = { allowed: true };
const refused = (reason: string) => ({ allowed: false, reason });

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

describe("authorizeChange: the paths of a proposal", () => {
  test("lets a keyuser change files of their own departments only", () => {
    const user = keyuser("einkauf", "vertrieb");
    expect(
      proposing(user, ["departments/einkauf/a.c4v", "departments/vertrieb/sub/b.bpmn"]),
    ).toEqual(ALLOWED);
    for (const paths of [
      ["departments/einkauf/a.c4v", "departments/produktion/x.c4v"],
      ["catalog/systems.c4v"],
      ["workspace.c4v"],
    ])
      expect(proposing(user, paths), paths.join()).toEqual(refused("department"));
  });

  test("normalizes backslashes and dot segments before checking", () => {
    expect(proposing(EINKAUF, ["departments\\einkauf\\prozesse\\bestellung.bpmn"])).toEqual(
      ALLOWED,
    );
    expect(proposing(EINKAUF, ["./departments/einkauf//./a.c4v"])).toEqual(ALLOWED);
  });

  test.each([
    ["escape with ..", "departments/einkauf/../vertrieb/a.c4v", "path"],
    ["escape with backslash ..", "departments\\einkauf\\..\\..\\catalog\\a.c4v", "path"],
    ["round trip with ..", "departments/einkauf/../einkauf/a.c4v", "path"],
    ["a sibling sharing the prefix", "departments/einkauf_alt/a.c4v", "department"],
    ["a different letter case of the department", "departments/Einkauf/a.c4v", "department"],
    ["a different letter case of the folder", "Departments/einkauf/a.c4v", "department"],
    ["the department folder itself", "departments/einkauf", "department"],
    ["the department folder with a slash", "departments/einkauf/", "department"],
    ["the departments folder", "departments", "department"],
    ["an absolute path", "/departments/einkauf/a.c4v", "path"],
    ["a git path inside the department", "departments/einkauf/.git/config", "path"],
    ["an NTFS alias of a git path", "departments/einkauf/git~1/config", "path"],
    ["an HFS+ alias of a git path", "departments/einkauf/.G\ufeffIT/x", "path"],
  ])("denies a keyuser %s", (_case, path, reason) => {
    expect(proposing(EINKAUF, [path])).toEqual(refused(reason));
  });

  test.each(["expert", "admin"] as const)("lets an %s change any file in the workspace", (role) => {
    const user = { role, departments: [] };
    expect(proposing(user, ["catalog/systems.c4v", "departments/einkauf/a.c4v"])).toEqual(ALLOWED);
    expect(proposing(user, ["departments\\vertrieb\\b.bpmn"])).toEqual(ALLOWED);
    expect(proposing(user, ["../outside.c4v"])).toEqual(refused("path"));
    expect(proposing(user, [".git/config"])).toEqual(refused("path"));
  });

  test("lets a viewer and a user without a role change nothing", () => {
    for (const role of ["viewer", null] as const) {
      const user = { role, departments: ["einkauf"] };
      expect(proposing(user, ["departments/einkauf/a.c4v"])).toEqual(refused("role"));
      expect(proposing(user, [])).toEqual(refused("role"));
    }
  });

  test("allows an empty change for keyusers and above", () => {
    expect(proposing(EINKAUF, [])).toEqual(ALLOWED);
    expect(proposing(keyuser(), [])).toEqual(ALLOWED);
    expect(proposing({ role: "expert", departments: [] }, [])).toEqual(ALLOWED);
  });

  test("lets a keyuser without departments change nothing", () => {
    expect(proposing(keyuser(), ["departments/einkauf/a.c4v"])).toEqual(refused("department"));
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
