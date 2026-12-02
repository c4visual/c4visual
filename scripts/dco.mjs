// The Developer Certificate of Origin check of a pull request (CONTRIBUTING.md, "Sign off
// your commits"): every commit the pull request adds carries a `Signed-off-by:` line whose name and
// address are the commit author's. Merge commits are left out (GitHub's "Update branch" writes
// them), and a GitHub App's commit (author `<name>[bot]`, such as Dependabot's) passes with a
// sign-off in its own name, because such apps sign off with another address than they author with.
//
// Usage: node scripts/dco.mjs <base> <head>   (CI passes the pull request's base and head SHAs)
// Exits 1 and names every commit without a matching sign-off, 2 on a usage error.

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The `Signed-off-by:` lines of a commit message as `{ name, email }`. */
export function signOffs(message) {
  return [...message.matchAll(/^Signed-off-by:[ \t]*(.*?)[ \t]*<([^<>\s]+)>[ \t]*$/gim)].map(
    ([, name, email]) => ({ name, email }),
  );
}

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether the author is a GitHub App's bot account, such as `dependabot[bot]`. */
const isBot = (author) =>
  /\[bot\]$/.test(author.name) && /\[bot\]@users\.noreply\.github\.com$/i.test(author.email);

/**
 * The commits without a sign-off of their author. A commit is `{ sha, name, email, message }`
 * with the author's name and address.
 */
export function unsigned(commits) {
  return commits.filter(
    (commit) =>
      !signOffs(commit.message).some(
        (signOff) =>
          same(signOff.name, commit.name) && (isBot(commit) || same(signOff.email, commit.email)),
      ),
  );
}

/** Reads the non-merge commits of `base..head` from git's log. */
export function commitsBetween(base, head, cwd) {
  const log = execFileSync(
    "git",
    ["log", "--no-merges", "--format=%H%x1f%an%x1f%ae%x1f%B%x1e", `${base}..${head}`],
    { cwd, encoding: "utf8" },
  );
  return log
    .split("\x1e")
    .map((record) => record.replace(/^\n/, ""))
    .filter(Boolean)
    .map((record) => {
      const [sha, name, email, message] = record.split("\x1f");
      return { sha, name, email, message };
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) {
    console.error("usage: node scripts/dco.mjs <base> <head>");
    process.exit(2);
  }
  const root = fileURLToPath(new URL("..", import.meta.url));
  const commits = commitsBetween(base, head, root);
  const missing = unsigned(commits);
  if (missing.length === 0) {
    console.log(`dco: all ${commits.length} commit(s) are signed off by their author`);
  } else {
    for (const commit of missing) {
      const subject = commit.message.split("\n")[0];
      console.error(`dco: ${commit.sha.slice(0, 12)} "${subject}" has no sign-off by its author`);
    }
    console.error(
      [
        "",
        "Every commit needs a line `Signed-off-by: <author name> <author address>` (git commit -s),",
        "the Developer Certificate of Origin. To sign off the commits of this branch:",
        "  git rebase --signoff main      (main: the branch the pull request targets)",
        "  git push --force-with-lease",
        "See CONTRIBUTING.md, Sign off your commits.",
      ].join("\n"),
    );
    process.exit(1);
  }
}
