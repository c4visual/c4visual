import { isDbtPrefix } from "@c4visual/context-pack";
import { type ElementKey, isElementKey, type OrgKey, type ValueStreamKey } from "@c4visual/model";
import {
  AUDIENCES,
  type Audience,
  DATA_MODEL_COLOR_BY,
  type DataModelColorBy,
  HEATMAP_COLOR_BY,
  type HeatmapColorBy,
  LANDSCAPE_GROUPINGS,
  LANDSCAPE_LEVELS,
  type LandscapeGrouping,
  type LandscapeLevel,
  LINEAGE_COLOR_BY,
  type LineageColorBy,
  PROCESS_MAP_COLOR_BY,
  type ProcessMapColorBy,
  SYSTEM_PARTS,
  type SystemParts,
  VIEW_TYPES,
  type ViewType,
} from "@c4visual/views";
import type { ExportTheme } from "@c4visual/views/export";
import type { Message } from "./messages";

export type ExportOptionName =
  | "area"
  | "audience"
  | "collapsed"
  | "colorBy"
  | "focus"
  | "format"
  | "grouping"
  | "level"
  | "measure"
  | "metricPrefix"
  | "parts"
  | "prefix"
  | "property"
  | "report"
  | "stream"
  | "system"
  | "theme";
/** `export context`: the AI context pack instead of a view. */
export const CONTEXT_EXPORT = "context";
/** The context pack's formats, the first the default (`get_context_pack`'s, ADR-0013). */
export const CONTEXT_FORMATS = ["markdown", "json"] as const;
export type ContextFormat = (typeof CONTEXT_FORMATS)[number];

/** `export context`: the pack in a format; the language is `--lang`'s (the compile's locale). */
export interface ContextExportArguments {
  readonly view: typeof CONTEXT_EXPORT;
  readonly format?: ContextFormat;
}

/** `export dbt`: the dbt file of `packages/context-pack` for one DWH system. */
export const DBT_EXPORT = "dbt";

/**
 * `export dbt --system <id> [--prefix <text>] [--metric-prefix <text>]`: the target system as
 * given (an id such as `bi`, or its key `element:bi`), checked against the compiled model by the
 * command; the prefixes checked here (`isDbtPrefix`). The language is `--lang`'s.
 */
export interface DbtExportArguments {
  readonly view: typeof DBT_EXPORT;
  readonly system: string;
  readonly prefix?: string;
  readonly metricPrefix?: string;
}

/** The options only `export dbt` takes. */
const DBT_OPTIONS: readonly ExportOptionName[] = ["system", "prefix", "metricPrefix"];

/** The command line's flag of an export option (`--color-by`, `--metric-prefix`). */
function flagOf(option: ExportOptionName | "today"): string {
  return option === "colorBy"
    ? "--color-by"
    : option === "metricPrefix"
      ? "--metric-prefix"
      : `--${option}`;
}

/** `export <view>`, `export context` or `export dbt`. */
export type ExportArguments = ViewExportArguments | ContextExportArguments | DbtExportArguments;

/**
 * The command line's name of each view: its type, but the data model's is `data-model` (the
 * name docs/product/views.md gives `c4visual export data-model`).
 */
export const EXPORT_VIEW_NAMES = {
  landscape: "landscape",
  processJourney: "processJourney",
  masterDataMap: "masterDataMap",
  capabilityHeatmap: "capabilityHeatmap",
  dataModel: "data-model",
  lineage: "lineage",
  processMap: "process-map",
} as const satisfies Readonly<Record<ViewType, string>>;

/** The options of the view export; none of them but `--format` applies to the context pack. */
const VIEW_OPTIONS: readonly ExportOptionName[] = [
  "audience",
  "collapsed",
  "colorBy",
  "focus",
  "grouping",
  "level",
  "measure",
  "parts",
  "property",
  "report",
  "stream",
  "area",
  "theme",
];

export interface ViewExportArguments {
  readonly view: ViewType;
  readonly format?: "svg";
  readonly audience?: Audience;
  readonly focus?: ElementKey;
  readonly theme?: ExportTheme;
  readonly level?: LandscapeLevel;
  readonly grouping?: LandscapeGrouping;
  readonly parts?: SystemParts;
  readonly collapsed?: "auto" | "all" | "none";
  readonly colorBy?: HeatmapColorBy;
  /** Data model `--color-by standard|leadingSystem`. */
  readonly dataModelColorBy?: DataModelColorBy;
  /** Lineage diagram `--color-by standard|system`. */
  readonly lineageColorBy?: LineageColorBy;
  /** Process map `--color-by standard|reviewStatus|lifecycle|department` (#402). */
  readonly processMapColorBy?: ProcessMapColorBy;
  readonly property?: string;
  /**
   * Landscape `--color-by <property key>`: checked against the compiled model's
   * `landscapeColorProperties` by the command, as the web's select offers them.
   */
  readonly colorProperty?: string;
  /** Process map `--stream <id>`: the value stream (default: the first in the workspace). */
  readonly valueStream?: ValueStreamKey;
  /** Process map `--area <id>`: a department and the departments below it. */
  readonly area?: OrgKey;
}

export function parseExportArguments(
  view: string | undefined,
  value: (name: ExportOptionName | "today") => string | undefined,
): { readonly options: ExportArguments } | { readonly error: Message } {
  if (view === CONTEXT_EXPORT) return parseContextArguments(value);
  if (view === DBT_EXPORT) return parseDbtArguments(value);
  let error: Message | undefined;
  const choose = <T extends string>(
    option: string,
    raw: string | undefined,
    allowed: readonly T[],
  ): T | undefined => {
    if (raw === undefined) return undefined;
    const selected = allowed.find((candidate) => candidate === raw);
    if (selected === undefined)
      error ??= {
        key: "cli.error.exportOption",
        params: { option, value: raw, allowed: allowed.join(", ") },
      };
    return selected;
  };
  const names = VIEW_TYPES.map((type) => EXPORT_VIEW_NAMES[type]);
  const name = choose("view", view, names);
  const type = VIEW_TYPES.find((candidate) => EXPORT_VIEW_NAMES[candidate] === name);
  if (type === undefined)
    return {
      error: error ?? {
        key: "cli.error.exportView",
        params: { views: [...names, CONTEXT_EXPORT, DBT_EXPORT].join(", ") },
      },
    };
  const format = choose("--format", value("format"), ["svg"] as const);
  const audience = choose("--audience", value("audience"), AUDIENCES);
  const theme = choose("--theme", value("theme"), ["light", "dark"] as const);
  const level = choose("--level", value("level"), LANDSCAPE_LEVELS);
  const grouping = choose("--grouping", value("grouping"), LANDSCAPE_GROUPINGS);
  const parts = choose("--parts", value("parts"), SYSTEM_PARTS);
  const collapsed = choose("--collapsed", value("collapsed"), ["auto", "all", "none"] as const);
  // The landscape colours by a property key, the capability map by its colour choices.
  const colorProperty = type === "landscape" ? value("colorBy") : undefined;
  const colorBy =
    type === "capabilityHeatmap"
      ? choose("--color-by", value("colorBy"), HEATMAP_COLOR_BY)
      : undefined;
  const dataModelColorBy =
    type === "dataModel" ? choose("--color-by", value("colorBy"), DATA_MODEL_COLOR_BY) : undefined;
  const lineageColorBy =
    type === "lineage" ? choose("--color-by", value("colorBy"), LINEAGE_COLOR_BY) : undefined;
  const processMapColorBy =
    type === "processMap"
      ? choose("--color-by", value("colorBy"), PROCESS_MAP_COLOR_BY)
      : undefined;
  // The lineage diagram's focus is `--measure <id>` or `--report <id>`, never `--focus`.
  const rawFocus = type === "lineage" ? lineageFocus(value) : value("focus");
  const focus = rawFocus !== undefined && isElementKey(rawFocus) ? rawFocus : undefined;
  if (type === "lineage" && rawFocus === undefined) error ??= { key: "cli.error.lineageFocus" };
  if (rawFocus !== undefined && focus === undefined)
    error ??= { key: "cli.error.exportFocus", params: { focus: rawFocus } };
  const property = value("property");
  // The process map's value stream and area, by id or key (as `--measure`).
  const valueStream = keyOf(value("stream"), "valueStream") as ValueStreamKey | undefined;
  const area = keyOf(value("area"), "org") as OrgKey | undefined;
  const only = (names: readonly ExportOptionName[], required: ViewType) => {
    if (type === required) return;
    for (const option of names)
      if (value(option) !== undefined)
        error ??= {
          key: "cli.error.exportViewOption",
          params: { option: flagOf(option), view: EXPORT_VIEW_NAMES[type] },
        };
  };
  for (const option of DBT_OPTIONS)
    if (value(option) !== undefined)
      error ??= {
        key: "cli.error.exportViewOption",
        params: { option: flagOf(option), view: EXPORT_VIEW_NAMES[type] },
      };
  only(["level", "grouping", "parts", "collapsed"], "landscape");
  only(["measure", "report"], "lineage");
  only(["stream", "area"], "processMap");
  if (type === "lineage") only(["focus"], "landscape");
  if (type !== "landscape" && type !== "dataModel" && type !== "lineage" && type !== "processMap")
    only(["colorBy"], "capabilityHeatmap");
  only(["property"], "capabilityHeatmap");
  if (error !== undefined) return { error };
  return {
    options: {
      view: type,
      ...(format === undefined ? {} : { format }),
      ...(audience === undefined ? {} : { audience }),
      ...(focus === undefined ? {} : { focus }),
      ...(theme === undefined ? {} : { theme }),
      ...(level === undefined ? {} : { level }),
      ...(grouping === undefined ? {} : { grouping }),
      ...(parts === undefined ? {} : { parts }),
      ...(collapsed === undefined ? {} : { collapsed }),
      ...(colorBy === undefined ? {} : { colorBy }),
      ...(dataModelColorBy === undefined ? {} : { dataModelColorBy }),
      ...(lineageColorBy === undefined ? {} : { lineageColorBy }),
      ...(processMapColorBy === undefined ? {} : { processMapColorBy }),
      ...(property === undefined ? {} : { property }),
      ...(colorProperty === undefined ? {} : { colorProperty }),
      ...(valueStream === undefined ? {} : { valueStream }),
      ...(area === undefined ? {} : { area }),
    },
  };
}

/** An id as the key of `kind` (`vertrieb` → `org:vertrieb`); a key of that kind as given. */
function keyOf(id: string | undefined, kind: string): string | undefined {
  if (id === undefined) return undefined;
  return id.startsWith(`${kind}:`) ? id : `${kind}:${id}`;
}

/**
 * The focus of `export lineage`: `--measure <id>` as `measure:<id>`, `--report <id>` as
 * `report:<id>` (a full key of that kind as given); undefined unless exactly one of them is given.
 */
function lineageFocus(
  value: (name: ExportOptionName | "today") => string | undefined,
): string | undefined {
  const measure = value("measure");
  const report = value("report");
  if ((measure === undefined) === (report === undefined)) return undefined;
  const [kind, id] = measure === undefined ? ["report", report] : ["measure", measure];
  return id?.startsWith(`${kind}:`) ? id : `${kind}:${id}`;
}

/**
 * `export context`: `--format markdown|json` only. The view options and `--today` are refused, as
 * the pack draws no view and names no date (the pack's rules, `packages/context-pack`).
 */
function parseContextArguments(
  value: (name: ExportOptionName | "today") => string | undefined,
): { readonly options: ContextExportArguments } | { readonly error: Message } {
  for (const option of [...VIEW_OPTIONS, ...DBT_OPTIONS, "today"] as const)
    if (value(option) !== undefined)
      return {
        error: {
          key: "cli.error.exportViewOption",
          params: { option: flagOf(option), view: CONTEXT_EXPORT },
        },
      };
  const raw = value("format");
  if (raw === undefined) return { options: { view: CONTEXT_EXPORT } };
  const format = CONTEXT_FORMATS.find((candidate) => candidate === raw);
  if (format === undefined)
    return {
      error: {
        key: "cli.error.exportOption",
        params: { option: "--format", value: raw, allowed: CONTEXT_FORMATS.join(", ") },
      },
    };
  return { options: { view: CONTEXT_EXPORT, format } };
}

/**
 * `export dbt`: `--system` required, `--prefix` and `--metric-prefix` optional (each empty or a
 * name start, `isDbtPrefix`). The view options, `--format` and `--today` are refused: the file has
 * one format and names no date (`packages/context-pack`'s rules).
 */
function parseDbtArguments(
  value: (name: ExportOptionName | "today") => string | undefined,
): { readonly options: DbtExportArguments } | { readonly error: Message } {
  for (const option of [...VIEW_OPTIONS, "format", "today"] as const)
    if (value(option) !== undefined)
      return {
        error: {
          key: "cli.error.exportViewOption",
          params: { option: flagOf(option), view: DBT_EXPORT },
        },
      };
  const system = value("system");
  if (system === undefined) return { error: { key: "cli.error.dbtSystemMissing" } };
  const prefix = value("prefix");
  const metricPrefix = value("metricPrefix");
  for (const [option, given] of [
    ["prefix", prefix],
    ["metricPrefix", metricPrefix],
  ] as const)
    if (given !== undefined && !isDbtPrefix(given))
      return {
        error: { key: "cli.error.dbtPrefix", params: { option: flagOf(option), value: given } },
      };
  return {
    options: {
      view: DBT_EXPORT,
      system,
      ...(prefix === undefined ? {} : { prefix }),
      ...(metricPrefix === undefined ? {} : { metricPrefix }),
    },
  };
}
