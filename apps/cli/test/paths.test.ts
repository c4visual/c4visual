import path from "node:path";
import { describe, expect, test } from "vitest";
import { displayPath, resolveArgument, shellArgument, workspaceFilePath } from "../src/paths";

describe("Windows paths (path.win32)", () => {
  const { win32 } = path;

  test("backslash and slash arguments resolve to the same folder", () => {
    const cwd = "C:\\Users\\Ada\\repo";
    expect(resolveArgument(cwd, "examples\\muster-fertigung", win32)).toBe(
      "C:\\Users\\Ada\\repo\\examples\\muster-fertigung",
    );
    expect(resolveArgument(cwd, "examples/muster-fertigung", win32)).toBe(
      "C:\\Users\\Ada\\repo\\examples\\muster-fertigung",
    );
    expect(resolveArgument(cwd, "D:\\ws", win32)).toBe("D:\\ws");
    expect(resolveArgument(cwd, "\\\\server\\share\\ws", win32)).toBe("\\\\server\\share\\ws");
    expect(resolveArgument(cwd, undefined, win32)).toBe(cwd);
  });

  test('cmd.exe\'s `"C:\\my ws\\"` (arrives as `C:\\my ws"`) is the folder', () => {
    expect(resolveArgument("C:\\repo", 'C:\\my ws"', win32)).toBe("C:\\my ws");
    expect(resolveArgument("C:\\repo", 'ws\\"', win32)).toBe("C:\\repo\\ws");
    // On POSIX `"` is a valid file name character.
    expect(resolveArgument("/repo", 'ws"', path.posix)).toBe('/repo/ws"');
  });

  test("workspace files join with the OS separator", () => {
    expect(workspaceFilePath("C:\\ws", "departments/it/it.c4v", win32)).toBe(
      "C:\\ws\\departments\\it\\it.c4v",
    );
  });

  test("printed paths use `/`: relative inside the cwd, absolute outside", () => {
    const cwd = "C:\\repo";
    expect(displayPath(cwd, "C:\\repo\\examples\\mm\\catalog\\x.c4v", win32)).toBe(
      "examples/mm/catalog/x.c4v",
    );
    expect(displayPath(cwd, "C:\\repo", win32)).toBe(".");
    expect(displayPath(cwd, "C:\\other\\ws", win32)).toBe("C:/other/ws");
    expect(displayPath(cwd, "D:\\ws\\c4visual.json", win32)).toBe("D:/ws/c4visual.json");
  });
});

describe("POSIX paths (path.posix)", () => {
  const { posix } = path;

  test("relative inside the cwd, absolute outside", () => {
    expect(displayPath("/repo", "/repo/examples/mm", posix)).toBe("examples/mm");
    expect(displayPath("/repo", "/repo/..data/ws", posix)).toBe("..data/ws");
    expect(displayPath("/repo", "/srv/ws", posix)).toBe("/srv/ws");
    expect(resolveArgument("/repo", "../ws", posix)).toBe("/ws");
  });
});

test("shellArgument quotes paths a shell would split", () => {
  expect(shellArgument("examples/muster-fertigung")).toBe("examples/muster-fertigung");
  expect(shellArgument("C:/Users/Ada/my ws")).toBe('"C:/Users/Ada/my ws"');
});
