// The records the sweep makes from commits (ADR-0049 §7): for texts nobody recorded when they came in, over REST on real git
// repositories.
import { contentIdOf } from "@c4visual/model";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { users } from "../src/db/schema.ts";
import {
  BASE,
  DOCUMENT,
  EINKAUF,
  einkauf,
  factRows,
  rows,
  TEXT_FILE,
  textAt,
  told,
  useApprovals,
} from "./document-approvals-fixtures.ts";
import { writeCommits } from "./git-seed.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const { start } = useApprovals();

describe("a text without a record gets one from its commit", () => {
  test("an adopted repository: taken over, by name only when the author is known here", async () => {
    const s = await start();
    const [text, guide] = await rows(s);
    expect(
      [text, guide].map((row) => [row?.document, row?.state, row?.fromCommit, row?.personName]),
    ).toEqual([
      [DOCUMENT, "taken-over", true, null],
      ["document:stoerungen", "taken-over", true, null],
    ]);
    const answer = await textAt(s, "main");
    expect(answer.approval).toMatchObject({ person: null, channel: null, commit: s.main });
    expect(told(answer.basis)[0]?.at(-1)).toBe("changed null");
    // Again: nothing more to do.
    await s.app.documentApprovals.sweep();
    expect(await rows(s)).toHaveLength(2);
  });

  test("a crash between commit and record; never a commit that only a proposal holds", async () => {
    const s = await start();
    await s.server.db
      .update(users)
      .set({ email: "Kai@Example.com" })
      .where(eq(users.id, s.both.userId));
    const author = { name: "Kai K.", email: "kai@example.com" };
    const [first, , only] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Verwaist.\n" }, author },
      { ref: "main", parent: 0, files: { "catalog/organization.c4v": 'company m "M" { }\n' } },
      { ref: "proposal/9", parent: 0, files: { [TEXT_FILE]: "Nur Vorschlag.\n" }, author },
    ]);
    // Shown at once, stored by the next sweep.
    expect((await textAt(s, "main")).approval).toMatchObject({
      state: "taken-over",
      person: "Kai Keyuser",
      commit: first,
    });
    expect((await textAt(s, only as string)).approval).toBeNull();
    expect(await rows(s)).toHaveLength(2);
    await s.app.documentApprovals.sweep();
    const made = await rows(s);
    expect(made).toHaveLength(3);
    expect(made[2]).toMatchObject({ commit: first, personId: s.both.userId, fromCommit: true });
    expect((await factRows(s)).at(-1)).toMatchObject({ commit: first, added: false });
  });

  test("the lost facts of a step a text was attached to are read from the commit that did it", async () => {
    const s = await start();
    const [attached] = await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.main,
        files: { [EINKAUF]: einkauf({ describes: 'describes p2p step "freigeben"' }) },
      },
      { ref: "main", parent: 0, files: { "catalog/organization.c4v": 'company m "M" { }\n' } },
    ]);
    const shown = (await textAt(s, "main")).basis;
    expect(shown).toMatchObject([{ step: "freigeben", commit: attached }]);
    await s.app.documentApprovals.sweep();
    expect((await factRows(s)).at(-1)).toMatchObject({ commit: attached, added: true });
    expect((await textAt(s, "main")).basis).toEqual(shown);
  });

  test("the demo company beside the own data", async () => {
    const s = await start();
    await writeCommits(s.repoPath, [
      { ref: "refs/demo/main", parent: null, files: { ...BASE, [TEXT_FILE]: "Demo.\n" } },
      { ref: "refs/demo/soll-2027", parent: 0, files: { [TEXT_FILE]: "Demo 2027.\n" } },
    ]);
    await s.app.documentApprovals.sweep();
    for (const ref of ["demo/main", "demo/soll-2027"]) {
      const { approval, basis } = await textAt(s, ref);
      expect(approval, ref).toMatchObject({ state: "taken-over", person: null });
      expect(told(basis)[0], ref).toContain("system element:erp");
    }
    const contents = (await rows(s)).map(({ content }) => content);
    expect(contents).toContain(contentIdOf("Demo.\n"));
    expect(contents).toContain(contentIdOf("Demo 2027.\n"));
  });

  test("a write that was still being recorded wins over what its commit alone tells", async () => {
    const s = await start();
    const [head] = await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Gerade eben.\n" } },
    ]);
    await s.app.documentApprovals.sweep();
    expect((await textAt(s, "main")).approval).toMatchObject({ state: "taken-over", person: null });
    await s.app.documentApprovals.refUpdated({
      type: "ref-update",
      actor: { userId: s.both.userId, tokenId: null, transport: "rest" },
      origin: "editor",
      ref: "main",
      old: s.main,
      new: head as string,
      paths: [TEXT_FILE],
    });
    const { approval, basis } = await textAt(s, "main");
    expect(approval).toMatchObject({ state: "approved", person: "Kai Keyuser" });
    expect(told(basis)[0]?.at(-1)).toBe("changed false");
  });
});
