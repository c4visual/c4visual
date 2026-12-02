// The DCO check (scripts/dco.mjs): every non-merge commit of a pull request is signed off
// by its author, name and address; a GitHub App's bot commit by its own name. The log is read from
// a real temporary repository, never the developer's.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { commitsBetween, signOffs, unsigned } from "./dco.mjs";

const ADA = { name: "Ada Example", email: "ada@example.com" };
const commit = (message, author = ADA) => ({ sha: "0".repeat(40), ...author, message });

test("signOffs reads every Signed-off-by line, anywhere in the message", () => {
  expect(
    signOffs(
      "feat: x\n\nBody.\n\nSigned-off-by: Ada Example <ada@example.com>\nsigned-off-by:Bo B <bo@example.com>  \n",
    ),
  ).toEqual([
    { name: "Ada Example", email: "ada@example.com" },
    { name: "Bo B", email: "bo@example.com" },
  ]);
  // Not a trailer: no address, or text after it.
  expect(signOffs("Signed-off-by: Ada Example\nSigned-off-by: A <a@example.com> extra")).toEqual(
    [],
  );
});

test("a commit passes with its author's sign-off, name and address compared without case", () => {
  expect(unsigned([commit("fix: y\n\nSigned-off-by: Ada Example <ada@example.com>")])).toEqual([]);
  expect(unsigned([commit("fix: y\n\nSigned-off-by: ada example <ADA@Example.com>")])).toEqual([]);
  // Beside a co-author's sign-off too.
  expect(
    unsigned([
      commit(
        "fix: y\n\nSigned-off-by: Bo B <bo@example.com>\nSigned-off-by: Ada Example <ada@example.com>",
      ),
    ]),
  ).toEqual([]);
});

test("a commit without its author's sign-off fails", () => {
  const cases = [
    commit("fix: y"),
    // Someone else's sign-off.
    commit("fix: y\n\nSigned-off-by: Bo B <bo@example.com>"),
    // The author's name with another address, and the other way round.
    commit("fix: y\n\nSigned-off-by: Ada Example <ada@elsewhere.example>"),
    commit("fix: y\n\nSigned-off-by: Ada E. <ada@example.com>"),
    // Only mentioned in the text, not a trailer line.
    commit("fix: y, Signed-off-by: Ada Example <ada@example.com>"),
  ];
  expect(unsigned(cases)).toEqual(cases);
});

test("a GitHub App's bot commit passes with a sign-off in its own name", () => {
  const bot = {
    name: "dependabot[bot]",
    email: "49699333+dependabot[bot]@users.noreply.github.com",
  };
  expect(
    unsigned([
      commit("chore(deps): bump\n\nSigned-off-by: dependabot[bot] <support@github.com>", bot),
    ]),
  ).toEqual([]);
  expect(unsigned([commit("chore(deps): bump", bot)])).toHaveLength(1);
  // A person whose name merely ends in [bot] is no app: the address must match.
  const person = { name: "Mallory[bot]", email: "mallory@example.com" };
  expect(
    unsigned([commit("x\n\nSigned-off-by: Mallory[bot] <other@example.com>", person)]),
  ).toHaveLength(1);
});

const dir = mkdtempSync(join(tmpdir(), "c4v-dco-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("commitsBetween reads the authors and messages of base..head, merges left out", () => {
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: ADA.name,
        GIT_AUTHOR_EMAIL: ADA.email,
        GIT_COMMITTER_NAME: ADA.name,
        GIT_COMMITTER_EMAIL: ADA.email,
        GIT_CONFIG_GLOBAL: join(dir, "no-global-config"),
        GIT_CONFIG_NOSYSTEM: "1",
      },
    }).trim();
  git("init", "--quiet", "--initial-branch=main");
  const change = (file, message, ...flags) => {
    writeFileSync(join(dir, file), file);
    git("add", file);
    git("commit", "--quiet", ...flags, "-m", message);
    return git("rev-parse", "HEAD");
  };
  change("a.txt", "chore: start");
  git("switch", "--quiet", "-c", "topic");
  const signed = change("b.txt", "feat: signed\n\nWith a body.", "--signoff");
  git("switch", "--quiet", "main");
  // The pull request's base: main's tip, which the branch then merges ("Update branch").
  const base = change("c.txt", "chore: main moves on");
  git("switch", "--quiet", "topic");
  git("merge", "--quiet", "--no-edit", "main");
  const plain = change("d.txt", "fix: not signed");

  const commits = commitsBetween(base, "HEAD", dir);
  // Newest first, the branch's own commits only: no merge, nothing of the base.
  expect(commits.map((entry) => entry.sha)).toEqual([plain, signed]);
  expect(commits[0]).toMatchObject({ ...ADA, message: "fix: not signed\n" });
  expect(commits[1].message).toBe(
    "feat: signed\n\nWith a body.\n\nSigned-off-by: Ada Example <ada@example.com>\n",
  );
  expect(unsigned(commits).map((entry) => entry.sha)).toEqual([plain]);
});
