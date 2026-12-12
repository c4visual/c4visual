import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  contextPack,
  contextPackJson,
  contextPackMarkdown,
  exportDbt,
} from "@c4visual/context-pack";
import { getResources, type Locale } from "@c4visual/i18n";
import { dwhSystems, elementsOfKind, parseElementKey } from "@c4visual/model";
import {
  contextArrangement,
  deriveView,
  type LabelText,
  landscapeColorProperties,
  layoutView,
  type ViewGraph,
  type ViewRequest,
  ViewRequestError,
} from "@c4visual/views";
import { renderViewSvg } from "@c4visual/views/export";
import type { Command, CommandContext } from "../context";
import { CliError, EXIT_CODES } from "../errors";
import {
  CONTEXT_EXPORT,
  type ContextExportArguments,
  DBT_EXPORT,
  type DbtExportArguments,
  type ViewExportArguments,
} from "../export-options";
import { localIsoDate, write, writeLines } from "../io";
import { resolveArgument } from "../paths";
import { ioErrorParams } from "../workspace";
import { type CompiledFolder, compileFolder, humanReport } from "./compile-folder";

/** CLI boundary for the same namespace/plural labels as the browser's view worker. */
export function viewLabelText(locale: Locale): LabelText {
  return (label) => {
    if ("text" in label) return label.text;
    const params = label.params ?? {};
    const key =
      params.count === undefined
        ? label.key
        : `${label.key}_${params.count === 1 ? "one" : "other"}`;
    const resource = getResources(locale, params.ns === "enums" ? "enums" : "ui");
    const template = key
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          typeof node === "object" && node !== null && Object.hasOwn(node, part)
            ? (node as Record<string, unknown>)[part]
            : undefined,
        resource,
      );
    if (typeof template !== "string") {
      if (typeof params.defaultValue === "string") return params.defaultValue;
      throw new Error(`Missing export resource ${key}`);
    }
    return template.replace(/\{\{(\w+)\}\}/gu, (_, name: string) => String(params[name]));
  };
}
function requestOf(options: ViewExportArguments, ref: string): ViewRequest {
  const common = {
    audience: options.audience ?? "management",
    filters: {},
    ref,
    ...(options.focus === undefined ? {} : { focus: options.focus }),
  };
  switch (options.view) {
    case "landscape":
      return {
        ...common,
        type: "landscape",
        level: options.level ?? "L0",
        grouping: options.grouping ?? "department",
        collapsed: options.collapsed === "none" ? [] : (options.collapsed ?? "auto"),
        ...(options.parts === undefined ? {} : { parts: options.parts }),
        ...(options.colorProperty === undefined
          ? {}
          : { colorBy: "property", property: options.colorProperty }),
      };
    case "processJourney":
      return { ...common, type: "processJourney" };
    case "masterDataMap":
      return { ...common, type: "masterDataMap" };
    case "capabilityHeatmap":
      return {
        ...common,
        type: "capabilityHeatmap",
        ...(options.colorBy === undefined ? {} : { colorBy: options.colorBy }),
        ...(options.property === undefined ? {} : { property: options.property }),
      };
    case "dataModel":
      return {
        ...common,
        type: "dataModel",
        ...(options.dataModelColorBy === undefined ? {} : { colorBy: options.dataModelColorBy }),
      };
    case "lineage":
      return {
        ...common,
        type: "lineage",
        ...(options.lineageColorBy === undefined ? {} : { colorBy: options.lineageColorBy }),
      };
    case "processMap":
      // `--stream` (default: the first value stream) and `--area` (default: every department).
      return {
        ...common,
        type: "processMap",
        ...(options.valueStream === undefined ? {} : { valueStream: options.valueStream }),
        ...(options.area === undefined ? {} : { area: options.area }),
        ...(options.processMapColorBy === undefined ? {} : { colorBy: options.processMapColorBy }),
      };
  }
}

/** The CLI compiles once, derives/layouts once, and uses exactly the web's pure SVG renderer. */
export const exportCommand: Command = async (dir, options, context) => {
  const selected = options.exportView;
  if (selected === undefined) throw new Error("Missing parsed export arguments");
  const compiled = await compileFolder(dir, options, context);
  // Pipelines must not publish a picture of a compiler-error/unsupported-version partial model.
  if (!compiled.outcome.valid) {
    await writeLines(context.io.stderr, humanReport(compiled, context));
    return EXIT_CODES.errors;
  }
  if (selected.view === CONTEXT_EXPORT)
    return writeExport(
      contextText(compiled, selected),
      "cli.export.wroteContext",
      compiled,
      options.out,
      context,
    );
  if (selected.view === DBT_EXPORT)
    return writeExport(
      dbtText(compiled, selected),
      "cli.export.wroteDbt",
      compiled,
      options.out,
      context,
    );
  // The keys the web's landscape select offers: another one would colour nothing there.
  if (selected.colorProperty !== undefined) {
    const allowed = landscapeColorProperties(compiled.result.model);
    if (!allowed.includes(selected.colorProperty))
      throw new CliError(
        "cli.error.exportOption",
        { option: "--color-by", value: selected.colorProperty, allowed: allowed.join(", ") },
        { usage: true },
      );
  }
  const { git } = compiled.workspace;
  const ref = git?.ref ?? "workspace";
  const labelText = viewLabelText(compiled.locale);
  let graph: ViewGraph;
  try {
    const request = requestOf(selected, ref);
    // The canvas's arrangement: a system's context centred, every other view layered.
    const arrangement = contextArrangement(request);
    graph = await layoutView(
      deriveView(compiled.result.model, request, compiled.result.diagnostics, {
        stepSequences: compiled.result.stepSequences,
      }),
      { labelText, ...(arrangement === "centred" ? { arrangement } : {}) },
    );
  } catch (error) {
    if (error instanceof ViewRequestError)
      throw new CliError(
        error.code === "propertyRequired"
          ? "cli.error.exportProperty"
          : selected.view === "lineage"
            ? "cli.error.lineageNotFound"
            : selected.view === "processMap"
              ? "cli.error.processMapNotFound"
              : "cli.error.exportFocus",
        {
          focus:
            selected.view === "processMap"
              ? [selected.valueStream, selected.area].filter((key) => key !== undefined).join(", ")
              : (selected.focus ?? ""),
        },
        { cause: error, usage: true },
      );
    throw error;
  }
  const ui = getResources(compiled.locale, "ui");
  const titles = {
    landscape: ui.shell.pages.landscape,
    processJourney: ui.shell.pages.processJourney,
    masterDataMap: ui.nav.masterData,
    capabilityHeatmap: ui.shell.pages.capabilities,
    dataModel: ui.explore.masterData.tabs.dataModel,
    // „Herkunft der Zahl“ of a KPI, „Herkunft der Zahlen“ of a report.
    lineage: ui.explore.lineage.title.measure,
    processMap: ui.explore.processMap.title,
  };
  const focus =
    selected.focus === undefined ? undefined : compiled.result.model.elements[selected.focus];
  if (selected.view === "lineage" && focus?.kind === "report")
    titles.lineage = ui.explore.lineage.title.report;
  const date = options.today ?? localIsoDate((context.io.now ?? (() => new Date()))());
  const exported = renderViewSvg(graph, {
    metadata: {
      company: elementsOfKind(compiled.result.model, "company")[0]?.name ?? "C4visual",
      view: `${titles[selected.view]}${focus === undefined ? "" : ` · ${focus.name}`}`,
      ref,
      commit: git?.commit ?? "workspace",
      date,
      asOf: ui.export.asOf,
    },
    labelText,
    theme: selected.theme,
  });
  return writeExport(exported.svg, "cli.export.wrote", compiled, options.out, context);
};

/**
 * The AI context pack: exactly `packages/context-pack`'s text of the compiled model in
 * the compile's language, as MCP `get_context_pack` returns it. A git ref names its full commit;
 * a folder has none (the pack names no time, user, path or ref).
 */
function contextText(compiled: CompiledFolder, selected: ContextExportArguments): string {
  const commit = compiled.workspace.git?.commit;
  const pack = contextPack(compiled.result.model, {
    locale: compiled.locale,
    ...(commit === undefined ? {} : { commit }),
  });
  return selected.format === "json" ? contextPackJson(pack) : contextPackMarkdown(pack);
}

/**
 * The dbt file: exactly `packages/context-pack`'s `exportDbt` of the compiled
 * model for the DWH system `--system` names, in the compile's language, as the web's „Exportieren“
 * menu builds it. A git ref names its full commit; a folder has none. The target is one of the
 * model's DWH systems (`dwhSystems`, the web picker's choice), given by id (`bi`) or key
 * (`element:bi`); anything else is a usage error that lists them.
 */
function dbtText(compiled: CompiledFolder, selected: DbtExportArguments): string {
  const { model } = compiled.result;
  const targets = dwhSystems(model);
  const given = selected.system;
  const target = targets.find((key) => key === given || key === `element:${given}`);
  if (target === undefined)
    throw new CliError(
      targets.length === 0 ? "cli.error.dbtNoDwh" : "cli.error.dbtSystem",
      {
        system: given,
        systems: targets.map((key) => parseElementKey(key)?.path ?? key).join(", "),
      },
      { usage: targets.length > 0 },
    );
  const commit = compiled.workspace.git?.commit;
  return exportDbt(model, {
    system: target,
    locale: compiled.locale,
    ...(commit === undefined ? {} : { commit }),
    ...(selected.prefix === undefined ? {} : { prefix: selected.prefix }),
    ...(selected.metricPrefix === undefined ? {} : { metricPrefix: selected.metricPrefix }),
  });
}

/**
 * `--out` absent or `-`: only the text on stdout, the report on stderr. A file (its folders
 * created): the report and the written path on stdout.
 */
async function writeExport(
  text: string,
  wrote: "cli.export.wrote" | "cli.export.wroteContext" | "cli.export.wroteDbt",
  compiled: CompiledFolder,
  target: string | undefined,
  context: CommandContext,
): Promise<typeof EXIT_CODES.ok> {
  if (target === undefined || target === "-") {
    await write(context.io.stdout, text);
    await writeLines(context.io.stderr, humanReport(compiled, context));
    return EXIT_CODES.ok;
  }
  const out = resolveArgument(context.io.cwd, target);
  try {
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, text, "utf8");
  } catch (error) {
    throw new CliError("cli.error.write", ioErrorParams(error, out, context.show), {
      cause: error,
    });
  }
  await writeLines(context.io.stdout, [
    ...humanReport(compiled, context),
    compiled.messages.text(wrote, { path: context.show(out) }),
  ]);
  return EXIT_CODES.ok;
}
