import { UploadRequest } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { extractUpload } from "../src/upload/extract.ts";
import { rawZipBase64, WORKSPACE_CONFIG, zipBase64 } from "./model-fixtures.ts";

const LIMITS = { maxBytes: 10_000, maxFiles: 10 };

function fromZip(entries: ReadonlyArray<readonly [string, string | Uint8Array]>, limits = LIMITS) {
  return extractUpload(UploadRequest.parse({ kind: "zip", data: zipBase64(entries) }), limits);
}

/**
 * A zip (base64) with each central directory record changed by `patch`, which also gets the
 * first record as it was.
 */
function patchDirectory(
  base64: string,
  patch: (record: DataView, index: number, first: DataView) => void,
): string {
  const bytes = Buffer.from(base64, "base64");
  const original = Buffer.from(bytes);
  let first: DataView | undefined;
  let index = 0;
  for (let offset = 0; offset + 46 <= bytes.length; offset++) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) continue;
    first ??= new DataView(original.buffer, original.byteOffset + offset, 46);
    patch(new DataView(bytes.buffer, bytes.byteOffset + offset, 46), index++, first);
  }
  return bytes.toString("base64");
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

  describe("the texts of documents in a zip", () => {
    const MIB = 1024 * 1024;
    const SMALL = { maxBytes: 200_000, maxFiles: 10 };
    const zip = (data: string, limits = SMALL) =>
      extractUpload(UploadRequest.parse({ kind: "zip", data }), limits);
    /** Each document declares the size `sizes` gives it; what it holds is a few bytes. */
    const declaring = (sizes: Readonly<Record<string, number>>) => {
      const names = Object.keys(sizes).sort();
      const data = rawZipBase64([
        ...names.map((name) => [name, "Text\n"] as const),
        ["catalog/a.c4v", "x"],
      ]);
      return patchDirectory(data, (record, index) => {
        const size = sizes[names[index] ?? ""];
        if (size !== undefined) record.setUint32(24, size, true);
      });
    };

    test("one that declares 3 MiB is left out without being inflated", () => {
      // Inflating it would tell that the size is a lie, and the reason would be "encoding".
      const { files, ignored, skippedDocuments } = zip(declaring({ "catalog/a.md": 3 * MIB }));
      expect([...files.keys()]).toEqual(["catalog/a.c4v"]);
      expect(ignored).toEqual(["catalog/a.md"]);
      expect(skippedDocuments).toEqual([{ path: "catalog/a.md", reason: "size" }]);
    });

    test("together they declare at most five times the limit of an upload", () => {
      const documents = (total: number) =>
        declaring({ "catalog/a.md": total / 2, "catalog/b.md": total / 2 });
      // At the limit each is inflated, and found to lie about its size.
      expect(zip(documents(5 * SMALL.maxBytes)).skippedDocuments).toEqual([
        { path: "catalog/a.md", reason: "encoding" },
        { path: "catalog/b.md", reason: "encoding" },
      ]);
      expect(() => zip(documents(5 * SMALL.maxBytes + 2))).toThrow(
        expect.objectContaining({
          code: "payload_too_large",
          details: { limit: "maxBytes", ...SMALL },
        }),
      );
    });

    test("one with damaged data is left out, the rest is taken", () => {
      const text = Array.from({ length: 200 }, (_, line) => `Zeile ${line}\n`).join("");
      const bytes = Buffer.from(
        zipBase64([
          ["catalog/a.md", text],
          ["catalog/b.md", "Heil\n"],
          ["catalog/a.c4v", "x"],
        ]),
        "base64",
      );
      // The data of the first entry, behind its header of 30 bytes and its name.
      bytes.fill(0xff, 30 + "catalog/a.md".length, 30 + "catalog/a.md".length + 20);
      const { files, skippedDocuments } = zip(bytes.toString("base64"));
      expect([...files]).toEqual([
        ["catalog/a.c4v", "x"],
        ["catalog/b.md", "Heil\n"],
      ]);
      expect(skippedDocuments).toEqual([{ path: "catalog/a.md", reason: "encoding" }]);
    });
  });

  test("refuses an entry larger than it declares instead of cutting it short", () => {
    const text = "x".repeat(5000);
    const data = patchDirectory(zipBase64([["catalog/a.c4v", text]]), (record) =>
      record.setUint32(24, 10, true),
    );
    expect(() => extractUpload(UploadRequest.parse({ kind: "zip", data }), LIMITS)).toThrow(
      expect.objectContaining({
        code: "invalid_upload",
        details: { reason: "invalid-zip", path: "catalog/a.c4v" },
      }),
    );
  });

  test("refuses records that share one entry's data, each declaring a small size", () => {
    const honest = zipBase64([
      ["catalog/a.c4v", new Uint8Array(1_000_000)],
      ["catalog/b.c4v", "x"],
    ]);
    // Every record points at the first entry and declares 1 byte: within the limit as declared.
    const data = patchDirectory(honest, (record, _index, first) => {
      record.setUint32(42, 0, true);
      record.setUint32(20, first.getUint32(20, true), true);
      record.setUint32(24, 1, true);
    });
    expect(() => extractUpload(UploadRequest.parse({ kind: "zip", data }), LIMITS)).toThrow(
      expect.objectContaining({ code: "invalid_upload", details: { reason: "invalid-zip" } }),
    );
  });

  test("stops reading the zip's directory at the first file past the file count", () => {
    const files = Array.from({ length: 12 }, (_, index) => [`docs/${index}.md`, "x"] as const);
    // The last record points at the first entry's data: read to its end, the zip is unreadable.
    const data = patchDirectory(zipBase64(files), (record, index, first) => {
      if (index !== 11) return;
      record.setUint32(42, first.getUint32(42, true), true);
    });
    expect(() => extractUpload(UploadRequest.parse({ kind: "zip", data }), LIMITS)).toThrow(
      expect.objectContaining({
        code: "payload_too_large",
        details: expect.objectContaining({ limit: "maxFiles" }),
      }),
    );
    // Folders do not count.
    const folders = Array.from({ length: 12 }, (_, index) => [`docs/${index}/`, ""] as const);
    const extracted = fromZip([["c4visual.json", WORKSPACE_CONFIG], ...folders]);
    expect([...extracted.files.keys()]).toEqual(["c4visual.json"]);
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
