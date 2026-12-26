import { afterAll, describe, expect, test } from "vitest";
import { bytesOf, connect, exampleContext, MAIN_COMMIT, WORKSPACE_FILES } from "./helpers";

const session = await connect();
afterAll(() => session.close());

const ALL = [...WORKSPACE_FILES.keys()].sort();
const pathsOf = (json: { files: { path: string }[] }) => json.files.map((file) => file.path);

describe("list_files", () => {
  test("lists every workspace file of the ref, sorted, with its size in bytes", async () => {
    const { json } = await session.call("list_files");
    expect(json).toMatchObject({ ref: "main", commit: MAIN_COMMIT, total: ALL.length });
    expect(json).not.toHaveProperty("nextCursor");
    expect(pathsOf(json)).toEqual(ALL);
    expect(ALL).toContain("c4visual.json");
    expect(ALL.some((path) => path.endsWith(".bpmn"))).toBe(true);
    // The texts of documents, of the catalog and of a department.
    expect(ALL).toContain("catalog/anleitungen/edi-stoerungen.md");
    expect(ALL).toContain("departments/logistik/testfaelle/wareneingang.md");
    // Only workspace files: the README of the example is not one.
    expect(ALL).not.toContain("README.md");
    const einkauf = "departments/einkauf/einkauf.c4v";
    expect(json.files).toContainEqual({
      path: einkauf,
      size: bytesOf(WORKSPACE_FILES.get(einkauf) as string),
    });
  });

  test("prefix keeps the paths that start with it", async () => {
    const { json } = await session.call("list_files", { prefix: "departments/einkauf/" });
    const expected = ALL.filter((path) => path.startsWith("departments/einkauf/"));
    expect(expected.length).toBeGreaterThan(0);
    expect(json.total).toBe(expected.length);
    expect(pathsOf(json)).toEqual(expected);
    const none = await session.call("list_files", { prefix: "nowhere/" });
    expect(none.json).toEqual({ ref: "main", commit: MAIN_COMMIT, total: 0, files: [] });
  });

  test("pages with limit and cursor", async () => {
    const first = await session.call("list_files", { limit: 3 });
    expect(pathsOf(first.json)).toEqual(ALL.slice(0, 3));
    expect(first.json.nextCursor).toBe("3");
    const second = await session.call("list_files", { limit: 3, cursor: first.json.nextCursor });
    expect(pathsOf(second.json)).toEqual(ALL.slice(3, 6));
    const bad = await session.call("list_files", { cursor: "nope" });
    expect(bad.json.error.code).toBe("invalid_cursor");
    const tooMany = await session.call("list_files", { limit: 501 });
    expect(tooMany.text).toMatch(/Input validation error/);
  });

  test("sorts the host's listing, so pages are stable", async () => {
    const ctx = exampleContext();
    const local = await connect({
      ...ctx,
      async listFiles(ref) {
        const listing = await ctx.listFiles(ref);
        return listing && { ...listing, files: [...listing.files].reverse() };
      },
    });
    const { json } = await local.call("list_files");
    await local.close();
    expect(pathsOf(json)).toEqual(ALL);
  });

  test("reads the given ref; a folder host answers without commit", async () => {
    const ctx = exampleContext();
    const local = await connect({
      ...ctx,
      async listFiles(ref) {
        if (ref !== "workspace") return undefined;
        return { ref, files: [{ path: "c4visual.json", size: 2 }] };
      },
    });
    const folder = await local.call("list_files", { ref: "workspace" });
    const unknown = await local.call("list_files", { ref: "main" });
    await local.close();
    expect(folder.json).toEqual({
      ref: "workspace",
      total: 1,
      files: [{ path: "c4visual.json", size: 2 }],
    });
    expect(unknown.json.error.code).toBe("unknown_ref");
  });
});
