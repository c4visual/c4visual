// Keeps the root CLAUDE.md and docs/process/workflow.md in step with main: the architecture
// map shows packages/mcp's dependency on packages/api-contract (ADR-0022), no accepted ADR is
// still marked proposed, and both docs name the options parallel sessions give `pnpm e2e` and
// `pnpm docker-smoke` (scripts/compose-stack.mjs) with the scripts' own defaults.

import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { DEFAULTS as SMOKE_DEFAULTS } from "./docker-smoke.mjs";
import { DEFAULTS as E2E_DEFAULTS } from "./e2e.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const claudeMd = read("CLAUDE.md");
const workflow = read("docs/process/workflow.md");

/** The fenced block after a `## <heading>` line. */
function fencedBlockAfter(markdown, heading) {
  const section = markdown.slice(markdown.indexOf(`\n## ${heading}\n`));
  const start = section.indexOf("```");
  return section.slice(section.indexOf("\n", start) + 1, section.indexOf("\n```", start));
}

test("the architecture map shows packages/mcp -> packages/api-contract, as mcp depends on it", () => {
  const mcp = JSON.parse(read("packages/mcp/package.json"));
  expect(mcp.dependencies["@c4visual/api-contract"]).toBe("workspace:*");
  expect(fencedBlockAfter(claudeMd, "Architecture map")).toMatch(
    /^packages\/mcp ──► packages\/api-contract\b/m,
  );
});

/**
 * The ADR files a markdown text links with a `*(proposed)*` marker after the link: in prose, also
 * across a line break, or in the decisions table's next cell (`| [0025](…) | *(proposed)* … |`).
 */
function proposedAdrLinks(markdown) {
  return [
    ...markdown.matchAll(/\(docs\/adr\/(\d{4}-[^)]+\.md)\)(?:\s*\|)?\s*\*\(proposed\)\*/g),
  ].map(([, file]) => file);
}

test("a *(proposed)* marker counts after an ADR link in prose and in the decisions table's next cell", () => {
  const markdown = [
    "| [0024](docs/adr/0024-api-tokens-and-git-access.md) | *(proposed)* API tokens |",
    "|[0025](docs/adr/0025-bpmn-modeler-saves.md)|*(proposed)* Modeler saves |",
    "See [ADR-0023](docs/adr/0023-change-proposal-workflow.md)",
    "*(proposed)* for proposals.",
    "| [0021](docs/adr/0021-one-write-path.md) | One write path |",
    "| [0022](docs/adr/0022-semantic-edit-operations.md) | Edit operations | *(proposed)* |",
  ].join("\n");
  expect(proposedAdrLinks(markdown)).toEqual([
    "0024-api-tokens-and-git-access.md",
    "0025-bpmn-modeler-saves.md",
    "0023-change-proposal-workflow.md",
  ]);
});

test("no ADR the root CLAUDE.md links is marked proposed once it is accepted", () => {
  const adrs = readdirSync(new URL("../docs/adr/", import.meta.url)).filter((file) =>
    /^\d{4}-.*\.md$/.test(file),
  );
  const marked = proposedAdrLinks(claudeMd);
  for (const file of marked) {
    expect(adrs).toContain(file);
    expect(read(`docs/adr/${file}`), file).not.toMatch(/^- \*\*Status:\*\* Accepted/m);
  }
  expect(read("docs/adr/0025-bpmn-modeler-saves.md")).toMatch(/^- \*\*Status:\*\* Accepted/m);
  expect(proposedAdrLinks(claudeMd)).not.toContain("0025-bpmn-modeler-saves.md");
});

test("the Commands block names --project, --image and --port of pnpm e2e and pnpm docker-smoke", () => {
  const commands = fencedBlockAfter(claudeMd, "Commands");
  expect(commands).toMatch(/^pnpm docker-smoke /m);
  expect(commands).toMatch(/^pnpm e2e /m);
  for (const option of ["--project", "--image", "--port"]) expect(commands).toContain(option);
});

test("docs/process/workflow.md names the same options with the scripts' defaults", () => {
  const paragraph = workflow.slice(workflow.indexOf("- `pnpm e2e` and `pnpm docker-smoke`"));
  const bullet = paragraph.slice(0, paragraph.indexOf("\n- "));
  for (const option of ["--project", "--image", "--port"]) expect(bullet).toContain(option);
  for (const defaults of [E2E_DEFAULTS, SMOKE_DEFAULTS]) {
    expect(bullet).toContain(`\`${defaults.project}\``);
    expect(bullet).toContain(`\`${defaults.image}\``);
    expect(bullet).toContain(String(defaults.port));
  }
});
