import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { compile } from "@c4visual/engine";
import { getResources } from "@c4visual/i18n";
import { contextArrangement, deriveView, layoutView, type ViewRequest } from "@c4visual/views";
import { renderViewSvg } from "@c4visual/views/export";
import { FolderWorkspace, GitWorkspace } from "@c4visual/workspace";
import { beforeAll, expect, test } from "vitest";
import { parseCommandLine } from "../src/args";
import { viewLabelText } from "../src/commands/export";
import { EXPORT_VIEW_NAMES } from "../src/export-options";
import { importHistory } from "./git-fixture";
import { CLEAN_FILES, EXAMPLE, EXAMPLE_ARG, runCli, tempDir, tempWorkspace } from "./helpers";

const example = new FolderWorkspace(EXAMPLE).readFiles().then(compile);
beforeAll(async () => {
  const dir = await tempWorkspace(CLEAN_FILES);
  expect((await runCli(["export", "landscape", dir])).code).toBe(0);
});
type Themes = readonly ("light" | "dark")[];
/** Name of the golden file, the web's request, the CLI flags and the themes compared. */
const cases: readonly [string, ViewRequest, readonly string[], Themes?][] = [
  [
    "landscape",
    {
      type: "landscape",
      level: "L0",
      grouping: "department",
      collapsed: "auto",
      audience: "management",
      filters: {},
      ref: "workspace",
    },
    [],
  ],
  [
    "processJourney",
    {
      type: "processJourney",
      focus: "process:o2c",
      audience: "management",
      filters: {},
      ref: "workspace",
    },
    ["--focus", "process:o2c"],
  ],
  [
    "masterDataMap",
    {
      type: "masterDataMap",
      focus: "data:material",
      audience: "management",
      filters: {},
      ref: "workspace",
    },
    ["--focus", "data:material"],
  ],
  [
    "capabilityHeatmap",
    { type: "capabilityHeatmap", audience: "management", filters: {}, ref: "workspace" },
    [],
  ],
  // The web landscape page's request for "Colour by: Lifecycle"; one theme is enough here.
  [
    "landscape-lifecycle",
    {
      type: "landscape",
      level: "L0",
      grouping: "department",
      collapsed: "auto",
      colorBy: "property",
      property: "lifecycle",
      audience: "management",
      filters: {},
      ref: "workspace",
    },
    ["--color-by", "lifecycle"],
    ["light"],
  ],
  // The data model diagram: the overview and the star of a record.
  ["dataModel", { type: "dataModel", audience: "management", filters: {}, ref: "workspace" }, []],
  [
    "dataModel-rechnungsposition",
    {
      type: "dataModel",
      focus: "data:rechnungsposition",
      audience: "management",
      filters: {},
      ref: "workspace",
    },
    ["--focus", "data:rechnungsposition"],
    ["light"],
  ],
  // The lineage diagram: a report's and a KPI's, coloured by system.
  [
    "lineage-monatsbericht",
    {
      type: "lineage",
      focus: "report:monatsbericht",
      audience: "management",
      filters: {},
      ref: "workspace",
    },
    ["--report", "monatsbericht"],
    ["light"],
  ],
  [
    "lineage-nettoumsatz",
    {
      type: "lineage",
      focus: "measure:nettoumsatz",
      colorBy: "system",
      audience: "expert",
      filters: {},
      ref: "workspace",
    },
    ["--measure", "measure:nettoumsatz", "--color-by", "system", "--audience", "expert"],
    ["light", "dark"],
  ],
  // The process map: the first value stream for every department, and one area of a named
  // stream as a key user sees it (with the hint counts).
  ["processMap", { type: "processMap", audience: "management", filters: {}, ref: "workspace" }, []],
  [
    "processMap-vertrieb",
    {
      type: "processMap",
      valueStream: "valueStream:auftragsabwicklung",
      area: "org:vertrieb",
      audience: "keyUser",
      filters: {},
      ref: "workspace",
    },
    ["--stream", "auftragsabwicklung", "--area", "org:vertrieb", "--audience", "keyUser"],
    ["light"],
  ],
];
for (const [name, request, flags, themes = ["light", "dark"] satisfies Themes] of cases)
  for (const theme of themes) {
    test(`${name} ${theme} reuses the shared renderer over the actual example`, async () => {
      const result = await runCli([
        "export",
        EXPORT_VIEW_NAMES[request.type],
        EXAMPLE_ARG,
        "--format",
        "svg",
        "--theme",
        theme,
        "--lang",
        "en",
        "--today",
        "2026-11-15",
        ...flags,
      ]);
      expect(result.code).toBe(0);
      expect(result.stdout.startsWith('<?xml version="1.0"')).toBe(true);
      expect(result.stderr).toContain("0 errors");
      await expect(result.stdout).toMatchFileSnapshot(`./golden/export/${name}-${theme}.svg`);
      const compiled = await example;
      const labelText = viewLabelText("en");
      const arrangement = contextArrangement(request);
      const graph = await layoutView(
        deriveView(compiled.model, request, compiled.diagnostics, {
          stepSequences: compiled.stepSequences,
        }),
        { labelText, ...(arrangement === "centred" ? { arrangement } : {}) },
      );
      const ui = getResources("en", "ui");
      const titles = {
        landscape: ui.shell.pages.landscape,
        processJourney: ui.shell.pages.processJourney,
        masterDataMap: ui.nav.masterData,
        capabilityHeatmap: ui.shell.pages.capabilities,
        dataModel: ui.explore.masterData.tabs.dataModel,
        lineage: ui.explore.lineage.title.measure,
        processMap: ui.explore.processMap.title,
      };
      const focus =
        request.focus === undefined ? undefined : compiled.model.elements[request.focus];
      if (focus?.kind === "report") titles.lineage = ui.explore.lineage.title.report;
      expect(result.stdout).toBe(
        renderViewSvg(graph, {
          metadata: {
            company: "Muster Fertigung GmbH",
            view: `${titles[request.type]}${focus === undefined ? "" : ` · ${focus.name}`}`,
            ref: "workspace",
            commit: "workspace",
            date: "2026-11-15",
            asOf: "As of",
          },
          labelText,
          theme,
        }).svg,
      );
    });
  }

test("landscape --color-by draws the property's legend and refuses a key the web does not offer", async () => {
  const coloured = await runCli([
    "export",
    "landscape",
    EXAMPLE_ARG,
    "--color-by",
    "criticality",
    "--lang",
    "en",
  ]);
  expect(coloured.code).toBe(0);
  expect(coloured.stdout).toContain("data-legend-heading");
  for (const [lang, text] of [
    ["en", "--color-by: vendor is invalid; allowed: lifecycle, criticality, hosting, disposition."],
    [
      "de",
      "--color-by: vendor ist ungültig; erlaubt: lifecycle, criticality, hosting, disposition.",
    ],
  ] as const) {
    const result = await runCli([
      "export",
      "landscape",
      EXAMPLE_ARG,
      "--color-by",
      "vendor",
      "--lang",
      lang,
    ]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(text);
  }
});

test("data-model colours by leading system, writes the same SVG twice and refuses a focus that is no record", async () => {
  const coloured = ["export", "data-model", EXAMPLE_ARG, "--color-by", "leadingSystem"];
  const first = await runCli([...coloured, "--lang", "en", "--today", "2026-11-15"]);
  expect(first.code).toBe(0);
  expect(first.stdout).toContain("data-legend-heading");
  expect(first.stdout).toContain("Leading system");
  const second = await runCli([...coloured, "--lang", "en", "--today", "2026-11-15"]);
  expect(second.stdout).toBe(first.stdout);
  const star = await runCli([...coloured, "--focus", "data:rechnung", "--lang", "en"]);
  expect(star.code).toBe(0);
  expect(star.stdout).toContain("Data model · Ausgangsrechnung");
  const refused = await runCli([
    "export",
    "data-model",
    EXAMPLE_ARG,
    "--focus",
    "data:kunde",
    "--lang",
    "en",
  ]);
  expect(refused.code).toBe(2);
  expect(refused.stdout).toBe("");
  expect(refused.stderr).toContain("data:kunde");
});

test("process-map --color-by colours the cards as the web does, with the legend (#402)", async () => {
  const flags = ["--lang", "de", "--today", "2026-11-15", "--audience", "keyUser"];
  for (const colorBy of ["reviewStatus", "lifecycle", "department"] as const) {
    const args = ["export", "process-map", EXAMPLE_ARG, "--color-by", colorBy, ...flags];
    const result = await runCli(args);
    expect(result.code, colorBy).toBe(0);
    expect(result.stdout).toContain("data-legend-heading");
    expect((await runCli(args)).stdout).toBe(result.stdout);
    const compiled = await example;
    const request: ViewRequest = {
      type: "processMap",
      colorBy,
      audience: "keyUser",
      filters: {},
      ref: "workspace",
    };
    const graph = await layoutView(deriveView(compiled.model, request, compiled.diagnostics), {
      labelText: viewLabelText("de"),
    });
    const heading = { reviewStatus: "Status", lifecycle: "Lebenszyklus", department: "Abteilung" };
    expect(graph.propertyColoring).toBeDefined();
    expect(result.stdout).toContain(heading[colorBy]);
  }
  const plain = await runCli(["export", "process-map", EXAMPLE_ARG, ...flags]);
  expect(plain.stdout).not.toContain("data-legend-heading");
});

test("dated output file is UTF8 deterministic and stdout stays a report", async () => {
  const dir = await tempDir();
  const out = join(dir, "nested", "picture.svg");
  const first = await runCli([
    "export",
    "landscape",
    EXAMPLE_ARG,
    "--out",
    out,
    "--lang",
    "de",
    "--today",
    "2030-02-20",
  ]);
  expect(first.code).toBe(0);
  expect(first.stderr).toBe("");
  expect(first.stdout).toContain("SVG geschrieben:");
  const bytes = await readFile(out);
  expect(bytes.toString("utf8")).toContain("2030-02-20");
  await runCli([
    "export",
    "landscape",
    EXAMPLE_ARG,
    "--out",
    out,
    "--lang",
    "de",
    "--today",
    "2030-02-20",
  ]);
  expect(await readFile(out)).toEqual(bytes);
});

test("actual bare-Git ref exports only that immutable commit and names its full hash", async () => {
  const dir = await tempDir();
  const git = await GitWorkspace.init(join(dir, "company.git"));
  const ids = await importHistory(git, {
    base: {
      branch: "main",
      parent: null,
      upsert: { "c4visual.json": '{"dslVersion":"0","defaultLocale":"en"}', ...CLEAN_FILES },
    },
    future: {
      branch: "scenario/future",
      parent: "base",
      upsert: {
        "catalog/tool.c4v": 'system tool "Future Tool" { owner it category custom_stack }\n',
      },
    },
  });
  const result = await runCli([
    "export",
    "landscape",
    git.gitDir,
    "--ref",
    "scenario/future",
    "--collapsed",
    "none",
    "--today",
    "2026-11-15",
  ]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain(ids.future);
  expect(result.stdout).toContain("scenario/future");
  expect(result.stdout).toContain("Future Tool");
  expect(result.stdout).toContain("custom_stack");
  expect(result.stdout).not.toContain("systemCategory.custom_stack");
  expect(await git.resolve("main")).toBe(ids.base);
});

test("invalid CLI view options fail before writing, and compiler errors write no misleading diagram", async () => {
  for (const args of [
    [],
    ["unknown"],
    ["landscape", "--format", "png"],
    ["landscape", "--theme", "sepia"],
    ["landscape", "--focus", "../erp"],
    ["processJourney", "--level", "L2"],
    ["capabilityHeatmap", "--color-by", "magic"],
    ["processJourney", "--color-by", "lifecycle"],
    ["landscape", "--property", "lifecycle"],
    ["dataModel"],
    ["data-model", "--color-by", "lifecycle"],
    ["data-model", "--level", "L2"],
    ["lineage"],
    ["lineage", "--measure", "nettoumsatz", "--report", "monatsbericht"],
    ["lineage", "--focus", "measure:nettoumsatz"],
    ["lineage", "--measure", "nettoumsatz", "--color-by", "leadingSystem"],
    ["process-map", "--color-by", "leadingSystem"],
    ["landscape", "--measure", "nettoumsatz"],
    ["context", "--report", "monatsbericht"],
  ]) {
    const result = await runCli(["export", ...args, "--lang", "en"]);
    expect(result.code, args.join(" ")).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("Unexpected");
  }
  const dir = await tempWorkspace({ ...CLEAN_FILES, "catalog/bad.c4v": "system {" });
  const out = join(dir, "bad.svg");
  expect((await runCli(["export", "landscape", dir, "--out", out])).code).toBe(1);
  await expect(stat(out)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await runCli(["export", "processJourney", EXAMPLE_ARG, "--lang", "de"])).code).toBe(2);
  const unknown = await runCli(["export", "lineage", EXAMPLE_ARG, "--measure", "gibtsnicht"]);
  expect(unknown.code).toBe(2);
  expect(unknown.stderr).toContain("measure:gibtsnicht");
});

test("export options are documented canonical values, retain ref/folder, and do not widen other commands", () => {
  expect(
    parseCommandLine([
      "export",
      "landscape",
      "workspace-dir",
      "--ref",
      "main",
      "--level",
      "L2",
      "--focus",
      "element:erp",
      "--audience",
      "expert",
      "--format",
      "svg",
    ]),
  ).toEqual({
    kind: "run",
    command: "export",
    dir: "workspace-dir",
    options: {
      json: false,
      ref: "main",
      exportView: {
        view: "landscape",
        format: "svg",
        audience: "expert",
        focus: "element:erp",
        level: "L2",
      },
    },
  });
  expect(parseCommandLine(["export", "landscape", "--color-by", "lifecycle"])).toMatchObject({
    kind: "run",
    options: { exportView: { view: "landscape", colorProperty: "lifecycle" } },
  });
  expect(parseCommandLine(["validate", "--theme", "dark"]).kind).toBe("error");
});
