// The scope of a CI run (scripts/ci-scope.mjs): which pull requests run only the affected
// packages, which skip docker and e2e, and which run everything; and which packages a PR's changes to
// files outside them select.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { filterOf, readersOf, scopeOf, testReads } from "./ci-scope.mjs";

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
      "@c4visual/engine",
      "@c4visual/i18n",
      "@c4visual/server",
    ],
    "docs/reference/glossary.md": ["@c4visual/i18n"],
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
  ]) {
    expect(reads.pinned).toContain(page);
    expect(scope(page)).toBe("affected");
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
  // The spec: engine compiles its example, context-pack its dbt sentence, i18n checks the diagnostics table, the server its sections.
  expect(scope("docs/reference/language-specification.md")).toBe("affected");
  expect(filter("docs/reference/language-specification.md")).toBe(
    "--filter=@c4visual/context-pack --filter=@c4visual/engine --filter=@c4visual/i18n --filter=@c4visual/server",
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
    "--filter=@c4visual/cli --filter=@c4visual/context-pack --filter=@c4visual/engine --filter=@c4visual/i18n --filter=@c4visual/server",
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
    expect(result.stdout, event).toBe("scope=full\n");
  }
  expect(spawnSync(process.execPath, [script], { encoding: "utf8" }).status).toBe(2);
});
