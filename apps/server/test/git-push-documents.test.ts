// Pushes that hold the texts of documents (`.md` below `departments/<id>/` and `catalog/`, ADR-0049):
// taken like every workspace file, whatever their line endings; refused when one cannot be stored.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { contentIdOf } from "@c4visual/model";
import { expect, test } from "vitest";
import { client } from "./git-client.ts";
import {
  expectRefused,
  indexInfo,
  PUSH_TIMEOUT,
  pushing,
  useSeededBase,
} from "./git-push-fixtures.ts";
import { writeCommits } from "./git-seed.ts";
import { useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const seeded = useSeededBase();

const TEXT = "1. Bestellung öffnen\n2. Speichern\n";
const DOCUMENT = "departments/einkauf/bestellen.md";

test(
  "a text with CRLF and a BOM is taken and gets the id of its stored text; it can be deleted",
  async () => {
    const p = await pushing(startServer, { seeded });
    try {
      await client(p.work, ["config", "core.autocrlf", "false"]);
      await p.commit({ [DOCUMENT]: `\ufeff${TEXT.replaceAll("\n", "\r\n")}` });
      const pushed = await p.push(["main"]);
      expect(pushed.code, pushed.stderr).toBe(0);
      expect(await p.repository.readDocuments("main", contentIdOf)).toEqual([
        { path: DOCUMENT, id: contentIdOf(TEXT) },
      ]);
      await client(p.work, ["rm", "--quiet", DOCUMENT]);
      await client(p.work, ["commit", "--quiet", "-m", "Weg"]);
      expect((await p.push(["main"])).code).toBe(0);
      expect(await p.repository.readDocuments("main", contentIdOf)).toEqual([]);
    } finally {
      await p.cleanup();
    }
  },
  PUSH_TIMEOUT,
);

test(
  "a push onto a branch that holds unreadable texts is judged by what it changes",
  async () => {
    const p = await pushing(startServer, { seeded });
    try {
      const [old] = await writeCommits(p.server.repoPath, [
        {
          ref: "main",
          parent: p.main,
          files: { "departments/einkauf/gross.md": "x".repeat(1024 * 1024 + 1) },
          entries: {
            [DOCUMENT]: { mode: "100644", content: Buffer.from("Schl\u00fcssel\n", "latin1") },
          },
        },
      ]);
      await client(p.work, ["fetch", "--quiet", p.server.repoPath, "main"]);
      await client(p.work, ["reset", "--quiet", "--hard", old as string]);
      await p.commit({ "catalog/crm.c4v": 'system crm "CRM" {\n  category crm\n}\n' });
      const pushed = await p.push(["main"]);
      expect(pushed.code, pushed.stderr).toBe(0);
    } finally {
      await p.cleanup();
    }
  },
  PUSH_TIMEOUT,
);

test(
  "a text that is not UTF-8, one above 1 MiB and a README in the root are refused",
  async () => {
    const p = await pushing(startServer, { seeded });
    const back = () => client(p.work, ["reset", "--quiet", "--hard", p.main]);
    try {
      await p.commit({ [DOCUMENT]: "" });
      await writeFile(join(p.work, DOCUMENT), Buffer.from("Schlüssel\n", "latin1"));
      await p.commit({});
      expect((await expectRefused(p, ["main"], "unreadable", "refs/heads/main"))[1]).toContain(
        DOCUMENT,
      );
      await back();
      await p.commit({ [DOCUMENT]: "x".repeat(1024 * 1024 + 1) });
      const large = await expectRefused(p, ["main"], "document-too-large", "refs/heads/main");
      expect(large[1]).toBe(
        `refs/heads/main: The text of the document “${DOCUMENT}” is too large; at most 1 MB is allowed. (rule document-too-large)`,
      );
      await back();
      await p.commit({ "README.md": TEXT });
      await expectRefused(p, ["main"], "not-workspace-file", "refs/heads/main");
    } finally {
      await p.cleanup();
    }
  },
  PUSH_TIMEOUT,
);

test(
  "a text whose name differs from another one in letter case only, or is not UTF-8, is refused",
  async () => {
    const p = await pushing(startServer, { seeded });
    try {
      await p.commit({ [DOCUMENT]: TEXT });
      const first = await p.push(["main"]);
      expect(first.code, first.stderr).toBe(0);
      p.events.length = 0;
      const main = await client(p.work, ["rev-parse", "HEAD"]);
      const blob = await client(p.work, ["rev-parse", `HEAD:${DOCUMENT}`]);
      // Into the index only: a working tree on Windows or macOS cannot hold these files.
      const commit = async (name: Buffer) => {
        const entry = [
          Buffer.from(`100644 ${blob}\tdepartments/einkauf/`),
          name,
          Buffer.from("\0"),
        ];
        await client(p.work, ["reset", "--quiet", "--soft", main]);
        await client(p.work, ["read-tree", main]);
        await indexInfo(p.work, Buffer.concat(entry));
        await client(p.work, ["-c", "core.ignoreCase=false", "commit", "--quiet", "-m", "Name"]);
      };
      await commit(Buffer.from("Bestellen.md"));
      const twin = await expectRefused(p, ["main"], "unsafe-path", "refs/heads/main");
      expect(twin[1]).toContain("“departments/einkauf/Bestellen.md” is not a safe workspace path");

      await commit(Buffer.from("pr\u00fcfen.md", "latin1"));
      const unreadable = await expectRefused(p, ["main"], "unreadable", "refs/heads/main");
      expect(unreadable[1]).toContain("“departments/einkauf/pr\ufffdfen.md” cannot be read");
      expect(await p.repository.resolve("main")).toBe(main);
    } finally {
      await p.cleanup();
    }
  },
  PUSH_TIMEOUT,
);
