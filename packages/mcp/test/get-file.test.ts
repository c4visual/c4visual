import { MAX_DOCUMENT_BYTES } from "@c4visual/model";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { utf8Length } from "../src/tools/get-file";
import {
  bytesOf,
  connect,
  exampleContext,
  MAIN_COMMIT,
  type TestContext,
  WORKSPACE_FILES,
} from "./helpers";

// One host and one session for the file, connected before the first test: on a
// loaded CI runner the first case would otherwise pay for the connect. Its reads start empty in
// every case; a host with other answers connects its own.
let ctx: TestContext;
let session: Awaited<ReturnType<typeof connect>>;
beforeAll(async () => {
  ctx = exampleContext();
  session = await connect(ctx);
});
afterAll(() => session.close());
beforeEach(() => {
  ctx.compiledRefs.length = 0;
});

const EINKAUF = "departments/einkauf/einkauf.c4v";

describe("get_file", () => {
  test("returns the exact text of a file, with its size in bytes", async () => {
    const { json } = await session.call("get_file", { path: EINKAUF });
    const content = WORKSPACE_FILES.get(EINKAUF) as string;
    expect(json).toEqual({
      ref: "main",
      commit: MAIN_COMMIT,
      path: EINKAUF,
      size: bytesOf(content),
      content,
    });
    expect(ctx.compiledRefs).toEqual([`file:main:${EINKAUF}`]);
  });

  test("reads BPMN and c4visual.json too, from the given ref", async () => {
    const bpmn = [...WORKSPACE_FILES.keys()].find((path) => path.endsWith(".bpmn")) as string;
    const diagram = await session.call("get_file", { path: bpmn, ref: MAIN_COMMIT });
    const config = await session.call("get_file", { path: "c4visual.json" });
    expect(diagram.json).toMatchObject({ ref: MAIN_COMMIT, content: WORKSPACE_FILES.get(bpmn) });
    expect(diagram.json.content).toMatch(/^<\?xml/);
    expect(config.json.content).toBe(WORKSPACE_FILES.get("c4visual.json"));
  });

  test.each([
    "../secrets.c4v",
    "/catalog/systems.c4v",
    "catalog\\systems.c4v",
    "./catalog/systems.c4v",
    "catalog//systems.c4v",
    "C:/catalog/systems.c4v",
    ".git/config",
    "catalog/\u0000.c4v",
  ])("%j answers invalid_path and reads nothing", async (path) => {
    const outcome = await session.call("get_file", { path });
    expect(outcome.json.error.code).toBe("invalid_path");
    expect(ctx.compiledRefs).toEqual([]);
  });

  test("a missing file answers not_found, with the files of the same name", async () => {
    const misplaced = await session.call("get_file", { path: "catalog/einkauf.c4v" });
    const missing = await session.call("get_file", { path: "catalog/nothing.c4v" });
    // The README is in the example folder, but it is no workspace file.
    const readme = await session.call("get_file", { path: "README.md" });
    expect(misplaced.json).toEqual({
      error: {
        code: "not_found",
        message:
          'Ref "main" has no workspace file "catalog/einkauf.c4v". Call list_files for the paths.',
        candidates: [EINKAUF],
      },
    });
    expect(missing.json.error.code).toBe("not_found");
    expect(missing.json.error).not.toHaveProperty("candidates");
    expect(readme.json.error.code).toBe("not_found");
  });

  test("files above 1 MB answer too_large; 1 MB exactly is returned", async () => {
    const big = "ä".repeat(500_000); // 1,000,000 bytes in UTF-8
    const contents = new Map([
      ["catalog/big.c4v", big],
      ["catalog/bigger.c4v", `${big}x`],
    ]);
    const own = await connect({
      ...exampleContext(),
      async readFile(ref, path) {
        return { ref, commit: MAIN_COMMIT, content: contents.get(path) ?? null };
      },
    });
    const fits = await own.call("get_file", { path: "catalog/big.c4v" });
    const tooLarge = await own.call("get_file", { path: "catalog/bigger.c4v" });
    await own.close();
    expect(fits.json.size).toBe(1_000_000);
    expect(fits.json.content).toBe(big);
    expect(tooLarge.json.error).toEqual({
      code: "too_large",
      message:
        '"catalog/bigger.c4v" has 1000001 bytes; get_file returns files of at most 1000000 bytes (1 MB).',
    });
  });

  test("reads the text of a document, up to 1 MiB", async () => {
    const example = "departments/logistik/anleitungen/lieferung-annehmen.md";
    const full = "ä".repeat(MAX_DOCUMENT_BYTES / 2);
    const own = await connect(exampleContext({ documents: { "catalog/voll.md": full } }));
    const text = await own.call("get_file", { path: example });
    const largest = await own.call("get_file", { path: "catalog/voll.md" });
    await own.close();
    expect(text.json.content).toBe(WORKSPACE_FILES.get(example));
    expect(largest.json).toMatchObject({ size: MAX_DOCUMENT_BYTES, content: full });
  });

  test("a text that cannot be read is told from a missing one", async () => {
    const documents = {
      "catalog/latin1.md": { unreadable: "encoding" },
      "catalog/gross.md": { unreadable: "size" },
    } as const;
    const answers = async (locale: "de" | "en") => {
      const own = await connect(exampleContext({ documents, locale }));
      const errors = [];
      for (const path of ["catalog/latin1.md", "catalog/gross.md", "catalog/fehlt.md"]) {
        errors.push((await own.call("get_file", { path })).json.error);
      }
      await own.close();
      return errors;
    };
    expect(await answers("en")).toEqual([
      {
        code: "invalid_content",
        message:
          'The text of the document "catalog/latin1.md" is not stored as UTF-8 and cannot be read. propose_change can replace it as a whole (`content`) or delete it, with the `commit` of list_files as `base`.',
      },
      {
        code: "too_large",
        message:
          'The text of the document "catalog/gross.md" is larger than 1048576 bytes (1 MB) and cannot be read. propose_change can replace it as a whole (`content`) or delete it, with the `commit` of list_files as `base`.',
      },
      expect.objectContaining({ code: "not_found" }),
    ]);
    expect((await answers("de"))[0].message).toBe(
      "Der Text des Dokuments „catalog/latin1.md“ ist nicht als UTF-8 gespeichert und lässt sich nicht lesen. propose_change kann ihn ganz ersetzen (`content`) oder löschen, mit dem `commit` von list_files als `base`.",
    );
  });

  test("an unknown ref answers unknown_ref", async () => {
    const outcome = await session.call("get_file", { path: EINKAUF, ref: "scenario/nope" });
    expect(outcome.json.error.code).toBe("unknown_ref");
  });

  test("a failing host answers internal_error without its message", async () => {
    const failing = exampleContext({ fail: true });
    const own = await connect(failing);
    const outcomes = [await own.call("get_file", { path: EINKAUF }), await own.call("list_files")];
    await own.close();
    for (const outcome of outcomes) {
      expect(outcome.json.error.code).toBe("internal_error");
      expect(outcome.text).not.toMatch(/secret/);
    }
    expect(failing.errors).toHaveLength(2);
  });
});

test("utf8Length counts UTF-8 bytes like Node", () => {
  for (const text of ["", "abc", "äöüß", "€", "😀 x", "\ud800", "a\udc00b", "x\ud83d"]) {
    expect(utf8Length(text), JSON.stringify(text)).toBe(bytesOf(text));
  }
});
