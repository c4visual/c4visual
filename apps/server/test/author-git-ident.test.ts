import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, expect, test } from "vitest";
import { gitIdentText, matchesGitIdentity } from "../src/auth/author.ts";

// The interview freezes its commit author before it writes the commit and later compares the
// two: the frozen name must be the text git stores, or the submission never verifies.
let dir: string;
let repository: GitWorkspace;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "c4v-author-ident-"));
  repository = await GitWorkspace.init(join(dir, "repo.git"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const NAMES = [
  'Bob "The Builder"',
  "Huber,",
  "O'Brien'",
  "Back\\",
  "Colon: ;",
  "Dr. Weiß.",
  " Nbsp,  ",
  ` "Quoted" `,
  "Plain Name",
];

test("the frozen identity matches real Git's stored author and committer", async () => {
  for (const raw of NAMES) {
    const name = `C4visual AI on behalf of ${gitIdentText(raw)}`;
    const email = gitIdentText(`'${raw.replaceAll(" ", "")}@example.com;'`);
    const written = await repository.writeCommit({
      parent: null,
      changes: { upsert: new Map([["c4visual.json", "{}\n"]]) },
      author: { name, email },
      message: "ident",
    });
    const stored = await repository.readCommit(written.commit);
    if (!stored) throw new Error("Missing test commit");
    expect(matchesGitIdentity({ name, email }, stored.author), raw).toBe(true);
    expect(stored.author.email, raw).toBe(email);
    expect(stored.committer).toEqual(stored.author);
    expect(gitIdentText(name)).toBe(name);
  }
});

test("a frozen identity accepts both Git spellings as complete name and email pairs", () => {
  const frozen = { name: "Dr. Weiß,.", email: ".w@example.com." };
  const older = { name: "Dr. Weiß", email: "w@example.com" };
  expect(matchesGitIdentity(frozen, frozen)).toBe(true);
  expect(matchesGitIdentity(frozen, older)).toBe(true);
  expect(matchesGitIdentity(frozen, { ...older, email: frozen.email })).toBe(false);
  expect(matchesGitIdentity(frozen, { ...older, name: "Dr Weiß" })).toBe(false);
  expect(matchesGitIdentity(frozen, { ...older, email: "other@example.com" })).toBe(false);
});

test("a frozen name that git would strip compares in its stored form", async () => {
  const frozen = 'C4visual AI on behalf of Bob "The Builder"';
  const written = await repository.writeCommit({
    parent: null,
    changes: { upsert: new Map([["c4visual.json", "{}\n"]]) },
    author: { name: frozen, email: "bob@example.com" },
    message: "ident",
  });
  const stored = await repository.readCommit(written.commit);
  expect(stored?.author.name).not.toBe(frozen);
  expect(stored?.author.name).toBe(gitIdentText(frozen));
});
