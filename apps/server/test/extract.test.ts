import { UploadRequest } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { extractUpload } from "../src/upload/extract.ts";
import { rawZipBase64, WORKSPACE_CONFIG, zipBase64 } from "./model-fixtures.ts";

const LIMITS = { maxBytes: 10_000, maxFiles: 10 };

function fromZip(entries: ReadonlyArray<readonly [string, string | Uint8Array]>, limits = LIMITS) {
  return extractUpload(UploadRequest.parse({ kind: "zip", data: zipBase64(entries) }), limits);
}

describe("extractUpload", () => {
  test("keeps workspace files and lists the rest as ignored, both sorted", () => {
    const extracted = fromZip([
      ["departments/einkauf/p.bpmn", "<xml/>"],
      ["README.md", "x"],
      ["c4visual.json", WORKSPACE_CONFIG],
      ["catalog/a/b.c4v", "x\r\ny"],
      ["catalog/readme.txt", "x"],
      ["departments/einkauf.c4v", "outside a department folder"],
      ["empty/", ""],
    ]);
    expect([...extracted.files]).toEqual([
      ["c4visual.json", WORKSPACE_CONFIG],
      ["catalog/a/b.c4v", "x\ny"],
      ["departments/einkauf/p.bpmn", "<xml/>"],
    ]);
    expect(extracted.ignored).toEqual([
      "README.md",
      "catalog/readme.txt",
      "departments/einkauf.c4v",
    ]);
  });

  test("strips one wrapper folder only when nothing is a workspace path as it stands", () => {
    const wrapped = fromZip([
      ["ws/c4visual.json", WORKSPACE_CONFIG],
      ["ws/catalog/a.c4v", "x"],
    ]);
    expect([...wrapped.files.keys()]).toEqual(["c4visual.json", "catalog/a.c4v"]);

    const twoFolders = () =>
      fromZip([
        ["a/c4visual.json", WORKSPACE_CONFIG],
        ["b/catalog/a.c4v", "x"],
      ]);
    expect(twoFolders).toThrow(expect.objectContaining({ code: "invalid_upload" }));

    const rootFile = fromZip([
      ["catalog/a.c4v", "x"],
      ["catalog/b.c4v", "y"],
    ]);
    expect([...rootFile.files.keys()]).toEqual(["catalog/a.c4v", "catalog/b.c4v"]);
  });

  test("checks the declared sizes before inflating anything (zip bombs)", () => {
    const bomb = new Uint8Array(1_000_000); // zeros: deflates to about a kilobyte
    const data = zipBase64([["catalog/a.c4v", bomb]]);
    expect(data.length).toBeLessThan(10_000);
    expect(() => extractUpload(UploadRequest.parse({ kind: "zip", data }), LIMITS)).toThrow(
      expect.objectContaining({ code: "payload_too_large" }),
    );
  });

  test("does not count ignored files against the size limit, but against the file count", () => {
    const docs = new Uint8Array(50_000);
    const extracted = fromZip([
      ["c4visual.json", WORKSPACE_CONFIG],
      ["docs/manual.pdf", docs],
    ]);
    expect(extracted.ignored).toEqual(["docs/manual.pdf"]);
    const many = Array.from({ length: 11 }, (_, index) => [`docs/${index}.md`, "x"] as const);
    expect(() => fromZip([["c4visual.json", WORKSPACE_CONFIG], ...many])).toThrow(
      expect.objectContaining({ code: "payload_too_large" }),
    );
  });

  test("ignores git's own files in a zipped clone but rejects workspace files inside .git", () => {
    const clone = fromZip([
      ["ws/c4visual.json", WORKSPACE_CONFIG],
      ["ws/.git/HEAD", "ref: refs/heads/main\n"],
      ["ws/.git/config", "[core]\n"],
    ]);
    expect([...clone.files.keys()]).toEqual(["c4visual.json"]);
    expect(clone.ignored).toEqual([".git/HEAD", ".git/config"]);

    const inside = () =>
      fromZip([
        ["c4visual.json", WORKSPACE_CONFIG],
        ["catalog/.Git/a.c4v", "x"],
      ]);
    expect(inside).toThrow(
      expect.objectContaining({
        code: "invalid_upload",
        details: { reason: "unsafe-path", path: "catalog/.Git/a.c4v" },
      }),
    );
  });

  test("rejects workspace files Windows cannot check out; ignored files may have any name", () => {
    for (const path of [
      "catalog/con.c4v",
      "catalog/AUX.c4v",
      "departments/con/dept.c4v",
      "departments/lpt1/prozess.bpmn",
      "departments/sales/processes/nul.bpmn",
      "catalog/was ist das?.c4v",
      "catalog/neu /x.c4v",
    ]) {
      const zip = () =>
        fromZip([
          ["c4visual.json", WORKSPACE_CONFIG],
          [path, "x"],
        ]);
      expect(zip, path).toThrow(
        expect.objectContaining({
          code: "invalid_upload",
          details: { reason: "unsafe-path", path },
        }),
      );
      const files = () =>
        extractUpload(
          UploadRequest.parse({
            kind: "files",
            files: [
              { path: "c4visual.json", content: WORKSPACE_CONFIG },
              { path, content: "x" },
            ],
          }),
          LIMITS,
        );
      expect(files, path).toThrow(
        expect.objectContaining({
          code: "invalid_upload",
          details: { reason: "unsafe-path", path },
        }),
      );
    }
    // A file outside the workspace layout is never written: it is only listed.
    const extracted = fromZip([
      ["c4visual.json", WORKSPACE_CONFIG],
      ["docs/aux.txt", "x"],
      ["catalog/auxiliary.c4v", "x"],
    ]);
    expect([...extracted.files.keys()]).toEqual(["c4visual.json", "catalog/auxiliary.c4v"]);
    expect(extracted.ignored).toEqual(["docs/aux.txt"]);
  });

  test("never trusts an entry named __proto__", () => {
    const data = rawZipBase64([
      ["__proto__", "x"],
      ["c4visual.json", WORKSPACE_CONFIG],
    ]);
    const extracted = extractUpload(UploadRequest.parse({ kind: "zip", data }), LIMITS);
    expect([...extracted.files.keys()]).toEqual(["c4visual.json"]);
    expect(extracted.ignored).toEqual(["__proto__"]);
  });
});
