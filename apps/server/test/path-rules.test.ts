import { isPortableWorkspacePath, isSafeWorkspacePath, MAX_PATH_LENGTH } from "@c4visual/model";
import {
  isNormalizedWorkspacePath,
  normalizeWorkspacePath as normalizeInWorkspace,
  WorkspaceError,
} from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { normalizeWorkspacePath as normalizeInServer } from "../src/auth/permissions.ts";

/**
 * One list of paths for every layer's path check. `packages/workspace` keeps its own copy of
 * model's `..`, `.git`, absolute-path and drive-letter rules as a second line of defence, without a
 * dependency on `packages/model` (see its CLAUDE.md, "Path rules"). The server is the one place that
 * depends on both, so this test lives here: a change to either copy that makes them disagree fails.
 */
const SHARED_PATHS = [
  // Canonical paths, accepted everywhere.
  "c4visual.json",
  "catalog/systems.c4v",
  "departments/vertrieb/processes/o2c.bpmn",
  "catalog/stückliste.c4v",
  "catalog/.gitkeep",
  ".github/notes.c4v",
  "departments/einkauf/..hidden.c4v",
  "a/b/c/d/e.c4v",
  // Not canonical: model refuses them, workspace and server normalize them.
  "catalog\\systems.c4v",
  "departments\\vertrieb\\processes\\o2c.bpmn",
  "./catalog/systems.c4v",
  "catalog/./systems.c4v",
  "catalog//systems.c4v",
  "catalog/ot.c4v/",
  // Empty.
  "",
  ".",
  "./",
  "./.",
  "/",
  // Absolute, UNC and drive-letter paths.
  "/etc/passwd",
  "/catalog/systems.c4v",
  "\\catalog\\systems.c4v",
  "\\\\server\\share\\x.c4v",
  "//server/share/x.c4v",
  "C:\\workspace\\catalog.c4v",
  "C:/catalog/systems.c4v",
  "C:catalog/systems.c4v",
  "c:catalog.c4v",
  // Parent segments, also ones that would stay inside.
  "..",
  "../outside.c4v",
  "catalog/..",
  "catalog/../systems.c4v",
  "catalog/../../outside.c4v",
  "catalog\\..\\..\\evil.c4v",
  // Git's own directory in any letter case.
  ".git",
  ".git/config",
  "catalog/.git/x.c4v",
  "catalog/.GIT/hooks/x.c4v",
  "departments/x/.Git/config",
  "catalog\\.git\\config",
  // Git's NTFS and HFS+ aliases of its directory, and look-alikes git allows.
  ".git /config",
  "catalog/.GIT./x.c4v",
  "catalog\\.git. \\config",
  "git~1/config",
  "departments/x/GIT~1/a.c4v",
  ".g\u200cit/config",
  "catalog/.Gi\u202et\ufeff/x.c4v",
  // NTFS streams of git's directory: workspace refuses them as git segments, model as `:`.
  ".git::$INDEX_ALLOCATION/config",
  "catalog/git~1:x/a.c4v",
  ".github/workflows/x.c4v",
  "catalog/git~2/x.c4v",
  "catalog/.git x.c4v",
  // Control characters.
  "catalog/sys\u0000tems.c4v",
  "catalog/sys\ntems.c4v",
  "catalog/sys\u001ftems.c4v",
  "catalog/sys\u007ftems.c4v",
];

/**
 * The rules only model has, by design: a `:` that is no drive letter (Windows streams; workspace has
 * no working tree a stream could land in) and `MAX_PATH_LENGTH`, a limit of the API. The server
 * refuses these through model before workspace sees them.
 */
const MODEL_ONLY_PATHS = [
  "catalog/systems.c4v:stream",
  "catalog/a:b.c4v",
  `catalog/${"x".repeat(MAX_PATH_LENGTH)}.c4v`,
  `${"a/".repeat(256)}x.c4v`,
];

/**
 * Paths Git for Windows refuses to check out: a device name, one of `< > " | ? *`, a dot
 * or space at the end of a name, and a name longer than 255 UTF-8 bytes, which no common file
 * system creates. A write-side rule of model only (`isPortableWorkspacePath`:
 * the upserts of `checkFileChanges`, upload files, pushed paths, the editor's new path). The
 * safety rules of all three layers accept these paths, by design: an existing file with such a
 * name must stay readable and deletable, so it can be moved away. A separate list, because the
 * two copies of the safety rules must still agree on it.
 */
const WINDOWS_ONLY_PATHS = [
  "departments/con/con.c4v",
  "departments/aux/nul.c4v",
  "catalog/aux.c4v",
  "catalog/COM1.c4v",
  "departments/lpt1/prozess.bpmn",
  "departments/sales/processes/nul.bpmn",
  "catalog/Prn.c4v",
  "catalog/conin$.c4v",
  "catalog/aux .c4v",
  "catalog/was ist das?.c4v",
  "catalog/a*b.c4v",
  "catalog/a|b.c4v",
  "catalog/<neu>.c4v",
  'catalog/"neu".c4v',
  "catalog/foo /x.c4v",
  "catalog/foo./x.c4v",
  "catalog/x.c4v.",
  `catalog/${"x".repeat(256)}.c4v`,
  `departments/${"ü".repeat(128)}/a.c4v`,
];

/** `normalizeWorkspacePath` of workspace with `null` for a refusal, like the server's. */
function normalizedInWorkspace(path: string): string | null {
  try {
    return normalizeInWorkspace(path);
  } catch (error) {
    expect(error).toBeInstanceOf(WorkspaceError);
    expect((error as WorkspaceError).code).toBe("invalid-path");
    return null;
  }
}

describe("workspace path rules (model, workspace, server)", () => {
  test("model and workspace give the same answer for every canonical-path check", () => {
    for (const path of SHARED_PATHS) {
      expect(isNormalizedWorkspacePath(path), JSON.stringify(path)).toBe(isSafeWorkspacePath(path));
    }
  });

  test("the server and workspace normalize every path to the same result", () => {
    for (const path of SHARED_PATHS) {
      expect(normalizedInWorkspace(path), JSON.stringify(path)).toBe(normalizeInServer(path));
    }
  });

  test("the shared list covers accepted, normalized and refused paths", () => {
    const answers = SHARED_PATHS.map((path) => [
      isSafeWorkspacePath(path),
      normalizeInServer(path),
    ]);
    expect(answers.some(([safe]) => safe)).toBe(true);
    expect(answers.some(([safe, normalized]) => !safe && normalized !== null)).toBe(true);
    expect(answers.some(([, normalized]) => normalized === null)).toBe(true);
  });

  test("paths Windows cannot check out are safe to read in every layer, not portable to write", () => {
    for (const path of WINDOWS_ONLY_PATHS) {
      const label = JSON.stringify(path);
      expect(isSafeWorkspacePath(path), label).toBe(true);
      expect(isNormalizedWorkspacePath(path), label).toBe(true);
      expect(normalizeInServer(path), label).toBe(path);
      expect(isPortableWorkspacePath(path), label).toBe(false);
    }
    // Every canonical path of the shared list is one a change may write.
    for (const path of SHARED_PATHS) {
      if (isSafeWorkspacePath(path)) {
        expect(isPortableWorkspacePath(path), JSON.stringify(path)).toBe(true);
      }
    }
  });

  test("only model refuses `:` and over-long paths; the server refuses them through model", () => {
    for (const path of MODEL_ONLY_PATHS) {
      const label = JSON.stringify(path.slice(0, 40));
      expect(isSafeWorkspacePath(path), label).toBe(false);
      expect(normalizeInServer(path), label).toBeNull();
      expect(isNormalizedWorkspacePath(path), label).toBe(true);
    }
  });
});
