import { readFileSync } from "node:fs";
import { DBT_EXPORT_PATH, DBT_SUPPORTED_RANGE, exportDbt } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { readDemoCompany } from "./helpers";

// The dbt fixture project `test/dbt-fixture/` (`dbt parse` in CI): the demo company's export
// for its reporting platform `bi`, committed beside stub
// models, a time spine and a yml of the project's own. The file here must be the export as it is
// today, so the fixture that `dbt parse` reads never goes stale. The project has a metric named
// like the demo's measure `nettoumsatz` (a clash case), so the export prefixes its metric and
// measure names (`metricPrefix`). Refresh it with
// `pnpm --filter @c4visual/context-pack exec vitest run test/dbt-fixture.test.ts -u`.

const FIXTURE = new URL("./dbt-fixture/", import.meta.url);

describe("the dbt fixture project", () => {
  test("holds the demo company's current export for bi", async () => {
    const { model } = await compile(readDemoCompany());
    const text = exportDbt(model, { system: "element:bi", locale: "de", metricPrefix: "c4v_" });
    await expect(text).toMatchFileSnapshot(`./dbt-fixture/${DBT_EXPORT_PATH}`);
  });

  test("requires the dbt versions the export is written for", () => {
    const project = readFileSync(new URL("dbt_project.yml", FIXTURE), "utf8");
    const [lower, upper] = DBT_SUPPORTED_RANGE.split(", ");
    expect(project).toContain(`require-dbt-version: ["${lower}", "${upper}"]`);
    // Telemetry off in the project too (ADR-0016, as for the IBM Plex packages).
    expect(project).toMatch(/^flags:\n {2}send_anonymous_usage_stats: false$/m);
  });
});
