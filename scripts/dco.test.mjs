// The DCO check (scripts/dco.mjs): every non-merge commit of a pull request is signed off
// by its author, name and address; a GitHub App's bot commit by its own name. The log is read from
// a real temporary repository, never the developer's.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  const git = (args, input) => execFileSync("git", args, { cwd: dir, input });
  const signOff = `Signed-off-by: ${ADA.name} <${ADA.email}>`;
  // One git process makes the history: a commit is its branch, its message and its parents.
  const history = {
    start: ["main", "chore: start"],
    signed: ["topic", `feat: signed\n\nWith a body.\n\n${signOff}`, "start"],
    // The pull request's base: main's tip, which the branch then merges ("Update branch").
    base: ["main", "chore: main moves on", "start"],
    merge: ["topic", "Merge branch 'main' into topic", "signed", "base"],
    plain: ["topic", "fix: not signed", "merge"],
  };
  const names = Object.keys(history);
  const mark = (name) => `:${names.indexOf(name) + 1}`;
  const stream = Object.entries(history).flatMap(([name, [branch, text, first, second]], index) => {
    const message = `${text}\n`;
    return [
      ...[`commit refs/heads/${branch}`, `mark ${mark(name)}`],
      `committer ${ADA.name} <${ADA.email}> ${1_700_000_000 + index} +0000`,
      ...[`data ${message.length}`, message],
      ...(first ? [`from ${mark(first)}`] : []),
      ...(second ? [`merge ${mark(second)}`] : []),
      "",
    ];
  });
  git(["init", "--quiet", "--initial-branch=topic"]);
  git(["fast-import", "--quiet", `--export-marks=${join(dir, "marks")}`], stream.join("\n"));
  const marks = readFileSync(join(dir, "marks"), "utf8").split("\n");
  const shaOf = (name) => marks.find((line) => line.startsWith(`${mark(name)} `)).split(" ")[1];

  const commits = commitsBetween(shaOf("base"), "HEAD", dir);
  // Newest first, the branch's own commits only: no merge, nothing of the base.
  expect(commits.map((entry) => entry.sha)).toEqual([shaOf("plain"), shaOf("signed")]);
  expect(commits[0]).toMatchObject({ ...ADA, message: "fix: not signed\n" });
  expect(commits[1].message).toBe(
    "feat: signed\n\nWith a body.\n\nSigned-off-by: Ada Example <ada@example.com>\n",
  );
  expect(unsigned(commits).map((entry) => entry.sha)).toEqual([shaOf("plain")]);
});
