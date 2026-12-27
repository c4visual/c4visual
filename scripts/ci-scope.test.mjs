// The scope of a CI run (scripts/ci-scope.mjs): which pull requests run only the affected
// packages, which skip docker and e2e, and which run everything; and which packages a PR's changes to
// files outside them select.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  EXTENSION_FILES,
  filterOf,
  jobLines,
  readersOf,
  runsExtension,
  runsKubernetes,
  runsUpgrade,
  scopeOf,
  testReads,
  UPGRADE_FILES,
} from "./ci-scope.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const reads = testReads(root);
const scope = (...files) => scopeOf(files, reads);
const filter = (...files) => filterOf(readersOf(files, reads));

test("the files tests read from outside their package come from scripts/ and the turbo.json files", () => {
  expect(reads.pinned).toEqual(
    expect.arrayContaining([
      "CLAUDE.md",
      "README.md",
      "docs/adr/",
      "docs/operate/install.md",
      "docs/process/workflow.md",
      "docs/product/try-it.md",
    ]),
  );
  // The root turbo.json's inputs are read by every package's tests, the packages' own by theirs.
  expect(reads.inputs).toEqual(expect.arrayContaining(["examples/**"]));
  expect(reads.inputs).not.toContain("docs/reference/language-specification.md");
  expect(reads.readers).toMatchObject({
    "docs/reference/language-specification.md": [
      "@c4visual/context-pack",
      "@c4visual/dsl",
      "@c4visual/engine",
      "@c4visual/i18n",
      "@c4visual/server",
    ],
    "docs/reference/glossary.md": ["@c4visual/i18n"],
    "docs/model/import.md": ["@c4visual/import"],
    "docs/model/tutorial.md": ["@c4visual/cli"],
  });
  expect(Object.keys(reads.readers)).not.toContain("examples/**");
  // A glob a root input matches selects no package: apps/cli's `examples/muster-fertigung/**`.
  expect(Object.keys(reads.readers).some((glob) => glob.startsWith("examples/"))).toBe(false);
});

test("a pull request that changes only docs no test reads has the scope docs", () => {
  expect(scope("docs/process/ci-runner.md")).toBe("docs");
  expect(scope("docs/design/README.md", "packages/model/CLAUDE.md", "apps/web/README.md")).toBe(
    "docs",
  );
  expect(scope("docs/design/interview.md")).toBe("docs");
  // docs-labels.test.mjs reads every guide and runs in the scope docs too.
  expect(scope("docs/use/review-and-decide.md")).toBe("docs");
  expect(scope()).toBe("docs");
});

test("a doc a test in scripts/ pins is not docs only, but needs no full run", () => {
  expect(scope("CLAUDE.md")).toBe("affected");
  expect(scope("docs/process/workflow.md", "docs/process/ci-runner.md")).toBe("affected");
  expect(scope("docs/adr/0030-something.md")).toBe("affected");
  expect(scope("docs/operate/install.md")).toBe("affected");
  // The guides' screenshots, which the e2e job compares (e2e.test.mjs names the folder).
  expect(scope("docs/img/landscape-de.png")).toBe("affected");
});

test("Markdown a package reads, and help pages the docker and e2e jobs open, are not docs only", () => {
  // The VS Code extension packs its README (apps/vscode/packaging); its own tests check the .vsix.
  expect(reads.pinned).toContain("apps/vscode/README.md");
  expect(scope("apps/vscode/README.md")).toBe("affected");
  // A package's CLAUDE.md and notes/ are read by no code.
  expect(scope("apps/vscode/CLAUDE.md", "packages/model/notes/fixture.md")).toBe("docs");
  // apps/web/e2e opens /help/operate/accessibility; docker-smoke reads both read-the-architecture pages.
  for (const page of [
    "docs/operate/accessibility.md",
    "docs/operate/ai-assistant.md",
    "docs/use/read-the-architecture.md",
    "docs/de/use/read-the-architecture.md",
    // help.spec.ts follows the sidebar to `${prefix}use/faq` in both languages.
    "docs/use/faq.md",
    "docs/de/use/faq.md",
  ]) {
    expect(reads.pinned).toContain(page);
    expect(scope(page)).toBe("affected");
  }
});

test("deleting or renaming a file a package or the stack jobs read is not docs only", () => {
  // A checkout in which the pull request deleted the README and the help page: only its base has them.
  const fixture = mkdtempSync(path.join(tmpdir(), "c4v-ci-scope-"));
  try {
    const write = (file, text) => {
      mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true });
      writeFileSync(path.join(fixture, file), text);
    };
    write("turbo.json", "{}\n");
    write("scripts/.keep", "");
    write("packages/x/package.json", '{ "name": "x" }\n');
    write("packages/x/src/pack.ts", 'export const README = "README.md";\n');
    write("apps/web/package.json", '{ "name": "web" }\n');
    write(
      "apps/web/e2e/help.spec.ts",
      // help.spec.ts's template literal `${prefix}use/faq$`, spelled without a placeholder here.
      [
        'await page.goto("/help/operate/accessibility");',
        ["expect(new RegExp(`$", "{prefix}use/faq$`));"].join(""),
        "",
      ].join("\n"),
    );
    const deleted = ["packages/x/README.md", "docs/operate/accessibility.md", "docs/de/use/faq.md"];
    const before = testReads(fixture, { baseFiles: deleted });
    for (const file of deleted) {
      expect(before.pinned).toContain(file);
      // `--no-renames`: a rename lists the old path as deleted.
      expect(scopeOf([file], before)).toBe("affected");
    }
    // Without the base, a name that is no file stays unpinned: no false positives from fixtures.
    expect(testReads(fixture).pinned).not.toContain("packages/x/README.md");
    expect(testReads(fixture).pinned).not.toContain("docs/operate/accessibility.md");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("changes in packages, apps, scripts/ and .github/ test the affected packages", () => {
  expect(scope("packages/model/src/index.ts")).toBe("affected");
  expect(scope("apps/web/src/app.tsx", "docs/product/views.md")).toBe("affected");
  // The tokens live in diagram-ui, whose dependents turbo --affected tests.
  expect(scope("packages/diagram-ui/src/theme/tokens.css")).toBe("affected");
  expect(scope("scripts/e2e.mjs", ".github/workflows/ci.yml")).toBe("affected");
});

test("a file the root turbo.json names as an input runs everything", () => {
  expect(scope("examples/muster-fertigung/README.md")).toBe("full");
  expect(scope("examples/muster-fertigung/catalog/systems.c4v")).toBe("full");
  expect(
    scope("examples/muster-fertigung/README.md", "docs/reference/language-specification.md"),
  ).toBe("full");
  expect(scope("scripts/normalize-eol.mjs")).toBe("full");
});

test("a file a package's own turbo.json names tests that package, not the full suite", () => {
  // The spec: engine compiles its example, context-pack its dbt sentence, dsl its grammar summary, i18n checks the diagnostics table, the server its sections.
  expect(scope("docs/reference/language-specification.md")).toBe("affected");
  expect(filter("docs/reference/language-specification.md")).toBe(
    "--filter=@c4visual/context-pack --filter=@c4visual/dsl --filter=@c4visual/engine --filter=@c4visual/i18n --filter=@c4visual/server",
  );
  // The glossary: i18n's tests only.
  expect(scope("docs/reference/glossary.md")).toBe("affected");
  expect(filter("docs/reference/glossary.md")).toBe("--filter=@c4visual/i18n");
  expect(scope("docs/reference/glossary.md", "packages/i18n/src/de.ts")).toBe("affected");
  // Several such files select every package that names one, each once.
  expect(
    filter(
      "docs/reference/glossary.md",
      "docs/model/tutorial.md",
      "docs/reference/language-specification.md",
    ),
  ).toBe(
    "--filter=@c4visual/cli --filter=@c4visual/context-pack --filter=@c4visual/dsl --filter=@c4visual/engine --filter=@c4visual/i18n --filter=@c4visual/server",
  );
  // A doc or a package file selects nothing beyond turbo --affected.
  expect(filter("docs/process/ci-runner.md", "packages/model/src/index.ts")).toBe("");
});

test("root files outside the packages run everything", () => {
  for (const file of [
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "package.json",
    "turbo.json",
    "tsconfig.base.json",
    ".node-version",
    "Dockerfile",
    "compose.yaml",
    "LICENSE",
  ]) {
    expect(scope("packages/model/src/index.ts", file), file).toBe("full");
  }
  // Also one a package's own turbo.json names: the VS Code extension's tests read LICENSE.
  expect(reads.readers.LICENSE).toEqual(["c4visual-vscode"]);
  expect(scope("LICENSE")).toBe("full");
});

test("every run that is not a pull request runs everything", () => {
  const script = fileURLToPath(new URL("./ci-scope.mjs", import.meta.url));
  for (const event of ["push", "workflow_dispatch"]) {
    const result = spawnSync(process.execPath, [script, event], { encoding: "utf8" });
    expect(result.status, event).toBe(0);
    expect(result.stdout, event).toBe(
      "scope=full\nkubernetes=true\nextension=true\nupgrade=true\n",
    );
  }
  expect(spawnSync(process.execPath, [script], { encoding: "utf8" }).status).toBe(2);
});

test("a pull request runs the job kubernetes when it changes the base, the image, compose or the job", () => {
  for (const file of [
    "deploy/kubernetes/base/c4visual.yaml",
    "deploy/kubernetes/base/config.env",
    "Dockerfile",
    ".dockerignore",
    "compose.yaml",
    "compose.quickstart.yaml",
    "compose.build.yaml",
    "ci-images/kustomize/Dockerfile",
    "ci-images/kubeconform/Dockerfile",
    "scripts/k8s-smoke.mjs",
    "scripts/compose-stack.mjs",
  ]) {
    expect(runsKubernetes(["packages/model/src/index.ts", file]), file).toBe(true);
  }
  for (const file of [
    "packages/model/src/index.ts",
    "apps/server/src/main.ts",
    "docs/operate/install.md",
    "scripts/docker-smoke.mjs",
    ".github/workflows/ci.yml",
    "apps/web/e2e/compose.oidc.yaml",
  ]) {
    expect(runsKubernetes([file]), file).toBe(false);
  }
  // ci.yml counts only when the job's own lines change.
  expect(runsKubernetes([".github/workflows/ci.yml"], { jobChanged: true })).toBe(true);
});

test("a pull request runs the extension's smoke test when it changes what the .vsix holds, the example or the job", () => {
  for (const file of [
    "apps/vscode/src/language-server.ts",
    "apps/vscode/smoke/extension-host.mjs",
    "packages/dsl/src/lsp/lsp-module.ts",
    "packages/diagram-ui/src/index.ts",
    "examples/muster-fertigung/catalog/systems.c4v",
    "patches/vscode-languageclient@11.0.0.patch",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
  ])
    expect(runsExtension(["docs/use/faq.md", file]), file).toBe(true);
  for (const file of [
    "apps/web/src/main.tsx",
    "apps/server/src/main.ts",
    "examples/demo-company/README.md",
    "docs/operate/install.md",
    "scripts/release.mjs",
    ".github/workflows/ci.yml",
  ])
    expect(runsExtension([file]), file).toBe(false);
  expect(runsExtension([".github/workflows/ci.yml"], { jobChanged: true })).toBe(true);
  // What the packer reads outside its folder: the files the extension's build names in its turbo.json.
  const { tasks } = JSON.parse(readFileSync(path.join(root, "apps/vscode/turbo.json"), "utf8"));
  const packed = tasks.build.inputs
    .filter((input) => input.startsWith("$TURBO_ROOT$/"))
    .map((input) => input.slice("$TURBO_ROOT$/".length));
  expect(packed).toEqual(expect.arrayContaining(["LICENSE", "CHANGELOG.md", "scripts/sbom.mjs"]));
  for (const file of packed) expect(runsExtension([file]), file).toBe(true);
  // Every entry names something that exists: a moved folder would silently stop the test.
  for (const glob of EXTENSION_FILES) {
    const file = fileURLToPath(new URL(`../${glob.replace(/\/\*\*$/, "")}`, import.meta.url));
    expect(existsSync(file), glob).toBe(true);
  }
});

test("a pull request runs the upgrade test when it changes the database, its readers, the deployment or the job", () => {
  for (const file of [
    "apps/server/drizzle/0057_next.sql",
    "apps/server/drizzle/meta/_journal.json",
    "apps/server/src/db/schema.ts",
    "apps/server/src/ai/interview-submission-recovery.ts",
    "apps/server/src/proposals/proposal-service.ts",
    // The schemas and readers of stored data outside the server's ai/ and proposals/.
    "packages/api-contract/src/edits.ts",
    "packages/api-contract/src/process-description.ts",
    "packages/api-contract/src/process-draft-summary.ts",
    "packages/api-contract/src/interview-proposals.ts",
    "packages/api-contract/src/value-stream-reports.ts",
    "packages/api-contract/src/ai-settings.ts",
    "packages/model/src/validate-process-description.ts",
    "packages/workspace/src/git/refs.ts",
    "apps/server/src/auth/sessions.ts",
    "packages/engine/src/apply-operations.ts",
    "packages/engine/src/plan-hash.ts",
    "packages/dsl/src/edit/index.ts",
    "Dockerfile",
    "compose.yaml",
    "scripts/docker-smoke.mjs",
    "scripts/upgrade-from.mjs",
    "scripts/upgrade-data.mjs",
    "apps/server/src/mail/duties.ts",
  ]) {
    expect(runsUpgrade(["packages/model/src/index.ts", file]), file).toBe(true);
    // The step needs the job's image, which a docs-only pull request does not build.
    expect(scope(file), file).not.toBe("docs");
  }
  for (const file of [
    "packages/model/src/index.ts",
    "apps/server/src/routes/health.ts",
    "apps/server/test/migration-journal.test.ts",
    "packages/api-contract/test/edits.test.ts",
    "apps/web/src/main.tsx",
    "docs/operate/install.md",
    "compose.quickstart.yaml",
    "CHANGELOG.md",
    ".github/workflows/ci.yml",
  ]) {
    expect(runsUpgrade([file]), file).toBe(false);
  }
  expect(runsUpgrade([".github/workflows/ci.yml"], { jobChanged: true })).toBe(true);
  // Every entry names something that exists: a moved folder would silently stop the test.
  for (const glob of UPGRADE_FILES) {
    const file = fileURLToPath(new URL(`../${glob.replace(/\/\*\*$/, "")}`, import.meta.url));
    expect(existsSync(file), glob).toBe(true);
  }
});

test("the job's own lines: from its key to the next job or comment, line endings aside", () => {
  const workflow = [
    "jobs:",
    "  e2e:",
    "    runs-on: x",
    "",
    "  # The Kubernetes job.",
    "  kubernetes:",
    "    name: K",
    "    steps:",
    "      - run: a",
    "",
    "  # Windows.",
    "  windows:",
    "    runs-on: y",
    "",
  ].join("\n");
  expect(jobLines(workflow, "kubernetes")).toBe(
    "  kubernetes:\n    name: K\n    steps:\n      - run: a",
  );
  expect(jobLines(workflow.replaceAll("\n", "\r\n"), "kubernetes")).toBe(
    jobLines(workflow, "kubernetes"),
  );
  // A changed comment of another job is no change of this one; a missing job has no lines.
  expect(jobLines(workflow.replace("# Windows.", "# Windows, changed."), "kubernetes")).toBe(
    jobLines(workflow, "kubernetes"),
  );
  expect(jobLines(workflow, "missing")).toBe("");
  // The real workflow has the job.
  const ci = readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  expect(jobLines(ci, "kubernetes")).toMatch(/^ {2}kubernetes:\n {4}name: /);
});
