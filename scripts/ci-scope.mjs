// What a CI run checks: `node scripts/ci-scope.mjs <event name>` prints `scope=<scope>` and,
// for a pull request, `base=<sha>` and, when it has one, `filter=<turbo filters>`, as lines for
// $GITHUB_OUTPUT (.github/workflows/ci.yml).
//
// - `full`: everything. Every run that is not a pull request (`main` after a merge, "Run workflow"),
//   and a pull request that changes a file outside the packages, apps, scripts/, .github/ and docs
//   (examples/, root configuration, the lockfile, the Dockerfile ...) or a file the root turbo.json
//   names as a `$TURBO_ROOT$/...` input (`examples/**`, which every package's tests read).
// - `affected`: the pull request changes only files in packages and apps, scripts/, .github/ and
//   docs, among them files a package's own turbo.json names as a `$TURBO_ROOT$/...` test input
//   (docs/process/testing.md; `docs/reference/language-specification.md` and `docs/reference/glossary.md` for i18n's
//   tests); a root file outside these stays `full`, also when a package names it (`LICENSE`).
//   The job `verify` runs `turbo run typecheck --affected` and `turbo run test --affected`
//   without the web app and the server against the PR's base plus the tests in scripts/, the jobs `web` and
//   `server` those two packages' tests when the PR affects them; the jobs `docker` and `e2e` run. `turbo --affected`
//   maps a changed file only to the package it lies in, so it misses a test that reads a changed
//   file from outside its package: `filter` selects the packages whose turbo.json names a changed
//   file (`--filter=<name>` each), and `verify`, `web` and `server` test them in a step of their own.
//   Only the package that names the file reads it, so the filter leaves out its dependents and
//   dependencies.
// - `docs`: the pull request changes only docs (`**/*.md`, `docs/**`) that no test reads.
//   `verify` runs lint, the generated-code check, the tests in scripts/ and the license check;
//   `web`, `server`, `docker` and `e2e` skip every step after `Scope` and end green, so the PR stays
//   mergeable.
//
// Beside the scope, `kubernetes=true|false` says whether the job `kubernetes` (scripts/k8s-smoke.mjs:
// the Kubernetes base rendered, validated and applied to a kind cluster) runs: on every run that is
// not a pull request, and on a pull request that changes the base (`deploy/kubernetes/`), the
// image (the Dockerfile, `.dockerignore`), a compose file, the job's tools, its scripts or the
// job's own lines in ci.yml. If the script fails, the output stays empty and the job runs.
//
// `extension=true|false` says the same for the job `extension` (apps/vscode/smoke: the built .vsix
// installed in a real VS Code): on every run that is not a pull request, and on a pull request
// that changes the extension, a package it bundles, a file or script its packer reads from the
// repository's root (the license, the changelog, the notices), the example the smoke test opens,
// the installed packages or the job's lines.
//
// `upgrade=true|false` says the same for one step of the job `docker`: the upgrade from
// each tested release (scripts/docker-smoke.mjs --upgrade-from tested). On every run that is not a
// pull request, so on `main`, and on a pull request that changes the database
// (the migrations, the schema), what reads the data an older version stored, the deployment, the
// test itself or the job's lines.
//
// A pull request's checkout is GitHub's merge commit, whose first parent is the base the PR is
// tested against; every job checks out two commits deep for it and runs this script in its own
// first step, so no job waits for another one (but `verified` and `server-tests`, the checks for
// what two jobs do together). Tests: scripts/ci-scope.test.mjs.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCOPES = ["docs", "affected", "full"];

/** A doc: Markdown anywhere, or anything below docs/. */
const isDoc = (file) => file.endsWith(".md") || file.startsWith("docs/");

/** Files whose tests `turbo --affected` or the tests in scripts/ cover. */
const isCovered = (file) =>
  /^(packages|apps)\/[^/]+\//.test(file) ||
  file.startsWith("scripts/") ||
  file.startsWith(".github/");

/** The files below `dir` (repository relative, `/`-separated), without dependencies and build output. */
function filesBelow(root, dir) {
  const skip = new Set(["node_modules", "dist", "generated", ".turbo", "cache"]);
  const files = [];
  const walk = (relative) => {
    for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) walk(child);
      } else files.push(child);
    }
  };
  if (existsSync(path.join(root, dir))) walk(dir);
  return files;
}

const CODE = /\.(?:[cm]?[jt]sx?|json)$/;

/**
 * Markdown inside a package or app that its own code or tests name in a quoted string, relative to
 * the package (`"README.md"`) or to the repository root (`"apps/vscode/README.md"`): the VS Code
 * extension packs its README. `turbo --affected` tests that package when such a file changes.
 * Kept when the file exists in the checkout or at the pull request's base (`exists`), so deleting
 * or renaming it (the diff runs with `--no-renames` and lists the old path) counts as an edit.
 */
function packageMarkdownReads(root, exists) {
  const names = new Set();
  for (const area of ["packages", "apps"]) {
    if (!existsSync(path.join(root, area))) continue;
    for (const dir of readdirSync(path.join(root, area))) {
      const pkg = `${area}/${dir}`;
      for (const file of filesBelow(root, pkg).filter((name) => CODE.test(name))) {
        const source = readFileSync(path.join(root, file), "utf8");
        // Quotes only: backticks name paths in comments as well.
        for (const [, literal] of source.matchAll(/["']([^"'$\s]*\.md)["']/g)) {
          for (const candidate of [`${pkg}/${literal}`, literal]) {
            const normal = path.posix.normalize(candidate);
            if (normal.startsWith(`${pkg}/`) && exists(normal)) names.add(normal);
          }
        }
      }
    }
  }
  return names;
}

/**
 * The help pages (docs/) that the E2E specs and the smoke scripts open or assert on, by the
 * address the image serves them at (`"/help/operate/accessibility"`, `"de/use/read-the-architecture"`,
 * `` `${prefix}use/faq$` `` with the prefix of either language): the jobs `docker` and `e2e` read
 * them, and the scope docs would skip both. A page without a language names both, the English
 * page and the German one below `docs/de/`. Kept when the page exists in the checkout or at the
 * pull request's base (`exists`), so deleting or renaming one is not docs only either.
 */
function stackDocReads(root, exists) {
  const names = new Set();
  const sources = [
    ...filesBelow(root, "apps/web/e2e").filter((name) => CODE.test(name)),
    "scripts/docker-smoke.mjs",
    "scripts/quick-start-smoke.mjs",
  ];
  for (const file of sources) {
    if (!existsSync(path.join(root, file))) continue;
    const source = readFileSync(path.join(root, file), "utf8");
    // A page path after a quote, after `/help/`, or after a template's `${prefix}`; it ends at a
    // quote, an anchor, a query or a regular expression's `$`.
    for (const [, page] of source.matchAll(
      /(?:["'`]|\/help\/|\})([a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)+)(?=[#?"'`$])/g,
    )) {
      for (const doc of [
        `docs/${page}.md`,
        ...(page.startsWith("de/") ? [] : [`docs/de/${page}.md`]),
      ])
        if (exists(doc)) names.add(doc);
    }
  }
  return names;
}

/**
 * The files tests read from outside their package, relative to the repository root. `baseFiles`
 * lists the files of the pull request's base: a file a test reads there and the pull request
 * deletes or renames is still one a test reads.
 * - `pinned`: Markdown and docs/ paths the tests in scripts/ name (`"CLAUDE.md"`, `"docs/process/workflow.md"`, the
 *   folder `"../docs/adr/"`); a path ending in `/` stands for everything below it; Markdown inside
 *   a package that the package's code or tests name (`apps/vscode/README.md`); and the help pages
 *   the E2E specs and the smoke scripts open (`docs/operate/accessibility.md`);
 * - `inputs`: the `$TURBO_ROOT$/...` globs of the root turbo.json, without the prefix;
 * - `readers`: the other `$TURBO_ROOT$/...` globs of the test tasks in the packages' own turbo.json
 *   files, without the prefix and without the globs a root input matches, each with the names of the
 *   packages that name it
 *   (`{ "docs/reference/glossary.md": ["@c4visual/i18n"], ... }`).
 */
export function testReads(root, { baseFiles = [] } = {}) {
  const scripts = path.join(root, "scripts");
  const atBase = new Set(baseFiles);
  /** A file of the checkout, or one the pull request's base has (a deleted or renamed one). */
  const exists = (file) => atBase.has(file) || existsSync(path.join(root, file));
  const pinned = new Set();
  // ci-scope.test.mjs names example paths, not files it reads. docs.test.mjs reads every doc and
  // docs-labels.test.mjs every guide; like every test in scripts/, they run in the scope docs too,
  // so a doc they name stays docs only.
  const unpinned = new Set(["ci-scope.test.mjs", "docs.test.mjs", "docs-labels.test.mjs"]);
  const tests = readdirSync(scripts).filter(
    (name) => name.endsWith(".test.mjs") && !unpinned.has(name),
  );
  for (const file of tests) {
    const source = readFileSync(path.join(scripts, file), "utf8");
    for (const [, name] of source.matchAll(
      /["'`](?:\.\.\/)?(docs\/[^"'`$\s]*|[^"'`$\s]*\.md)["'`]/g,
    )) {
      pinned.add(name);
    }
  }
  for (const name of packageMarkdownReads(root, exists)) pinned.add(name);
  for (const name of stackDocReads(root, exists)) pinned.add(name);
  /**
   * The `$TURBO_ROOT$/...` inputs of the tasks of one turbo.json (all of them, or only those named
   * in `only`), without the prefix.
   */
  const rootInputs = (config, only) => {
    const { tasks = {} } = JSON.parse(readFileSync(path.join(root, config), "utf8"));
    return Object.entries(tasks)
      .filter(([task]) => !only || only.includes(task))
      .flatMap(([, task]) => task.inputs ?? [])
      .filter((input) => input.startsWith("$TURBO_ROOT$/"))
      .map((input) => input.slice("$TURBO_ROOT$/".length));
  };
  const inputs = new Set(rootInputs("turbo.json"));
  // A glob a root input already matches (`examples/**` covers `examples/muster-fertigung/**`)
  // runs everything anyway, so it selects no package.
  const isRootInput = (glob) => [...inputs].some((input) => path.posix.matchesGlob(glob, input));
  const readers = new Map();
  for (const area of ["packages", "apps"]) {
    for (const dir of readdirSync(path.join(root, area))) {
      const config = `${area}/${dir}/turbo.json`;
      if (!existsSync(path.join(root, config))) continue;
      const { name } = JSON.parse(readFileSync(path.join(root, area, dir, "package.json"), "utf8"));
      // The filter runs `turbo run test`, so only the test task's inputs select a package.
      for (const input of rootInputs(config, ["test"]).filter((glob) => !isRootInput(glob))) {
        readers.set(input, [...new Set([...(readers.get(input) ?? []), name])].sort());
      }
    }
  }
  return {
    pinned: [...pinned].sort(),
    inputs: [...inputs].sort(),
    readers: Object.fromEntries([...readers].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  };
}

/** The packages whose own turbo.json names one of `files` as an input, sorted by name. */
export function readersOf(files, { readers }) {
  const names = new Set();
  for (const file of files) {
    for (const [glob, packages] of Object.entries(readers)) {
      if (path.posix.matchesGlob(file, glob)) for (const name of packages) names.add(name);
    }
  }
  return [...names].sort();
}

/**
 * The files whose change runs the job `kubernetes` on a pull request: the base, the image and the
 * compose files it mirrors (compose.yaml's variables, the PostgreSQL digest), the CI-only tools'
 * Dockerfiles and the scripts the job runs (`compose-stack.mjs` builds its image).
 */
export const KUBERNETES_FILES = [
  "deploy/kubernetes/**",
  "Dockerfile",
  ".dockerignore",
  "compose*.yaml",
  "ci-images/kustomize/**",
  "ci-images/kubeconform/**",
  "scripts/k8s-smoke.mjs",
  "scripts/compose-stack.mjs",
];

/**
 * The files whose change runs the job `extension` on a pull request: the extension and the packages
 * it bundles, the example its smoke test opens, what decides the installed packages, and what its
 * packer reads outside its folder (the `$TURBO_ROOT$` build inputs of apps/vscode/turbo.json).
 */
export const EXTENSION_FILES = [
  "apps/vscode/**",
  "packages/**",
  "examples/muster-fertigung/**",
  "patches/**",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "package.json",
  "LICENSE",
  "CHANGELOG.md",
  "scripts/license-notices.mjs",
  "scripts/embedded-licenses.mjs",
  "scripts/sbom.mjs",
];

/**
 * The files whose change runs the upgrade test on a pull request: the migrations and the schema;
 * the code that reads stored interviews, reports, proposals, comments, mails, sessions, tokens and git refs, with
 * the zod schemas it checks them with; the replay of a stored interview's operations; what
 * starts on the old volumes (the image, compose.yaml with PostgreSQL's digest); the test's own
 * scripts.
 */
export const UPGRADE_FILES = [
  "apps/server/drizzle/**",
  "apps/server/src/db/**",
  "apps/server/src/ai/**",
  "apps/server/src/auth/**",
  "apps/server/src/proposals/**",
  "apps/server/src/pictures/**",
  "apps/server/src/documents/**",
  "apps/server/src/reader-reports/**",
  "apps/server/src/word-imports/**",
  "apps/server/src/comments/**",
  "apps/server/src/mail/**",
  "packages/api-contract/src/**",
  "packages/workspace/src/git/**",
  "packages/model/src/process-description.ts",
  "packages/model/src/validate-process-description.ts",
  "packages/engine/src/apply-operations.ts",
  "packages/engine/src/operation-summary.ts",
  "packages/engine/src/plan-hash.ts",
  "packages/dsl/src/edit/**",
  "Dockerfile",
  "compose.yaml",
  "compose.build.yaml",
  "scripts/docker-smoke.mjs",
  "scripts/upgrade-from.mjs",
  "scripts/upgrade-data.mjs",
  "scripts/compose-stack.mjs",
];

/** The lines of one job of a workflow: from its key up to the next job, comment or top-level key. */
export function jobLines(workflow, id) {
  const lines = workflow.replaceAll("\r\n", "\n").split("\n");
  const start = lines.indexOf(`  ${id}:`);
  if (start === -1) return "";
  const end = lines.findIndex((line, i) => i > start && /^ {0,2}\S/.test(line));
  return lines
    .slice(start, end === -1 ? undefined : end)
    .join("\n")
    .trimEnd();
}

/**
 * Whether a pull request that changes `files` runs the job `kubernetes`: a file of
 * KUBERNETES_FILES, or `jobChanged`, the job's own lines in ci.yml.
 */
export function runsKubernetes(files, { jobChanged = false } = {}) {
  return jobChanged || changesOneOf(files, KUBERNETES_FILES);
}

/**
 * Whether a pull request that changes `files` runs the job `extension`: a file of EXTENSION_FILES,
 * or `jobChanged`, the job's own lines in ci.yml.
 */
export function runsExtension(files, { jobChanged = false } = {}) {
  return jobChanged || changesOneOf(files, EXTENSION_FILES);
}

/**
 * Whether a pull request that changes `files` runs the upgrade test: a file of UPGRADE_FILES, or
 * `jobChanged`, the lines of the job `docker` in ci.yml.
 */
export function runsUpgrade(files, { jobChanged = false } = {}) {
  return jobChanged || changesOneOf(files, UPGRADE_FILES);
}

/** Whether one of `files` matches one of `globs`. */
const changesOneOf = (files, globs) =>
  files.some((file) => globs.some((glob) => path.posix.matchesGlob(file, glob)));

/** The turbo filters that select exactly these packages: `--filter=<name>` each. */
export const filterOf = (names) => names.map((name) => `--filter=${name}`).join(" ");

/** The scope of a pull request that changes `files` (paths relative to the repository root). */
export function scopeOf(files, reads) {
  const { pinned, inputs } = reads;
  const isPinned = (file) =>
    pinned.some((name) => (name.endsWith("/") ? file.startsWith(name) : file === name));
  const isInput = (file) => inputs.some((glob) => path.posix.matchesGlob(file, glob));
  let scope = 0;
  for (const file of files) {
    if (isInput(file)) return "full";
    // A root file outside the packages runs everything, also one a package's turbo.json names
    // (`LICENSE` for the VS Code extension's tests).
    if (!isCovered(file) && !isDoc(file)) return "full";
    if (readersOf([file], reads).length > 0) {
      scope = 1;
      continue;
    }
    if (isDoc(file) && !isPinned(file)) continue;
    scope = 1;
  }
  return SCOPES[scope];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const event = process.argv[2];
  if (!event) {
    console.error("Usage: node scripts/ci-scope.mjs <event name>");
    process.exit(2);
  }
  if (event !== "pull_request") {
    console.log("scope=full");
    console.log("kubernetes=true");
    console.log("extension=true");
    console.log("upgrade=true");
  } else {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      }).trim();
    const base = git("rev-parse", "HEAD^1");
    const files = git("diff", "--name-only", "--no-renames", base, "HEAD")
      .split("\n")
      .filter(Boolean);
    // The base's files, so that a deleted or renamed file a test reads still counts (-z: unquoted).
    const baseFiles = git("ls-tree", "-r", "-z", "--name-only", base).split("\0").filter(Boolean);
    const reads = testReads(root, { baseFiles });
    const scope = scopeOf(files, reads);
    const readers = scope === "affected" ? readersOf(files, reads) : [];
    console.error(`ci-scope: ${files.length} changed file(s) against ${base}: ${scope}`);
    const workflow = ".github/workflows/ci.yml";
    const atBase = baseFiles.includes(workflow) ? git("show", `${base}:${workflow}`) : "";
    const atHead = existsSync(path.join(root, workflow))
      ? readFileSync(path.join(root, workflow), "utf8")
      : "";
    const jobChanged = (id) => jobLines(atBase, id) !== jobLines(atHead, id);
    console.log(`scope=${scope}`);
    console.log(`base=${base}`);
    if (readers.length > 0) console.log(`filter=${filterOf(readers)}`);
    console.log(`kubernetes=${runsKubernetes(files, { jobChanged: jobChanged("kubernetes") })}`);
    console.log(`extension=${runsExtension(files, { jobChanged: jobChanged("extension") })}`);
    console.log(`upgrade=${runsUpgrade(files, { jobChanged: jobChanged("docker") })}`);
  }
}
