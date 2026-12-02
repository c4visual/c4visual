/**
 * The landscape's place in the URL (`/r/$ref/landscape?level=L2&focus=element%3Aerp`), so every
 * drill-down step is a deep link and the browser's back button goes up a level.
 */
import { type ElementKey, isElementKey } from "@c4visual/model";
import {
  type CollapsedGroups,
  LANDSCAPE_GROUPINGS,
  LANDSCAPE_LEVELS,
  type LandscapeGrouping,
  type LandscapeLevel,
  SYSTEM_PARTS,
  type SystemParts,
  type ViewGraph,
} from "@c4visual/views";
import { searchFlag } from "../scenarios/change-overlay";
import { parseCompare } from "../scenarios/ref-search";
import { type FilterSearch, parseFilterSearch } from "./filters";

/** The filters (`site`, `department`, `category`, `tag`, `origin`) are in `FilterSearch`. */
export interface LandscapeSearch extends FilterSearch {
  /** Default `L0`. L1–L3 need a `focus`; without one the page shows L0. */
  readonly level?: LandscapeLevel;
  /** A department or site (L1), a system or one of its parts (L2, L3). */
  readonly focus?: ElementKey;
  /** Default `isa95` (the Management design's layout). */
  readonly grouping?: LandscapeGrouping;
  /** L3: modules (`functional`) or containers (`technical`); default by audience. */
  readonly parts?: SystemParts;
  /**
   * The ref this one is compared with ("Vergleichen" on a snapshot row of the ref switcher),
   * shown by the scenario diff view; a ref name or a commit id.
   */
  readonly compare?: string;
  /** "Änderungen zeigen": the change overlay of the comparison on the landscape. */
  readonly changes?: boolean;
  /** The side list of the comparison (the chip "Szenario · N Änderungen …" opens it). */
  readonly changeList?: boolean;
  /**
   * The collapsed groups: `all`, `none`, or their ids without the `group:` prefix,
   * comma-separated (`org:vertrieb,level:ot,external`). Absent: the audience's default
   * (`collapsed: "auto"` of the view request).
   */
  readonly collapsed?: string;
  /**
   * „Einfärben nach“: heatmap tints for an ordered system property (`property` with `property`),
   * or `standard`, no colours. Absent: Lebenszyklus, the landscape's start; an
   * explicit `standard` keeps a link uncoloured.
   */
  readonly colorBy?: "property" | "standard";
  readonly property?: string;
  /** Current-view neighbourhood, bounded to one (default) or two edges. */
  readonly around?: ElementKey;
  readonly steps?: 1 | 2;
}

/** The comparison's params of a landscape search, which every step on the landscape keeps. */
export type ComparisonSearch = Pick<LandscapeSearch, "compare" | "changes" | "changeList">;

/** The comparison's params of `search` that are set: a drill-down or the eyebrow keeps them. */
export function comparisonSearch(search: LandscapeSearch): ComparisonSearch {
  return {
    ...(search.compare === undefined ? {} : { compare: search.compare }),
    ...(search.changes === true ? { changes: true } : {}),
    ...(search.changeList === true ? { changeList: true } : {}),
  };
}

/** The property the landscape colours by when the URL names none. */
export const DEFAULT_COLOR_PROPERTY = "lifecycle";

/**
 * The colour-by params of `search` when set: a drill-down, the breadcrumb and filters keep
 * them, an explicit Standard too; the neighbourhood (`around`, `steps`) belongs to one view
 * and is not carried along.
 */
export function colorSearch(
  search: LandscapeSearch,
): Pick<LandscapeSearch, "colorBy" | "property"> {
  if (search.colorBy === "standard") return { colorBy: "standard" };
  return search.colorBy === "property" && search.property !== undefined
    ? { colorBy: "property", property: search.property }
    : {};
}

/** A group id without its `group:` prefix, as the `collapsed` param lists it. */
const GROUP_PARAM = /^[A-Za-z0-9_.:~-]+$/;
const GROUP_PREFIX = "group:";

/** The well-formed `collapsed` param: `all`, `none` or a list of group ids; else nothing. */
function parseCollapsed(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  if (value === "all" || value === "none") return value;
  const ids = [...new Set(value.split(","))];
  return ids.every((id) => GROUP_PARAM.test(id)) ? ids.join(",") : undefined;
}

/** The `collapsed` param of `search` when set: a drill-down, the breadcrumb and filters keep it. */
export function collapsedSearch(search: LandscapeSearch): Pick<LandscapeSearch, "collapsed"> {
  return search.collapsed === undefined ? {} : { collapsed: search.collapsed };
}

/** The view request's `collapsed` for the param: absent is the audience's default. */
export function collapsedRequest(collapsed: string | undefined): CollapsedGroups {
  if (collapsed === undefined) return "auto";
  if (collapsed === "all") return "all";
  if (collapsed === "none") return [];
  return collapsed.split(",").map((id) => `${GROUP_PREFIX}${id}`);
}

/** The param that collapses exactly the groups `ids` (`ViewGroup.id`s): `none` for no group. */
export function collapsedParam(ids: readonly string[]): string {
  if (ids.length === 0) return "none";
  return [...ids]
    .sort()
    .map((id) => (id.startsWith(GROUP_PREFIX) ? id.slice(GROUP_PREFIX.length) : id))
    .join(",");
}

/**
 * The param after the chevron of group `id` was pressed on `graph`: the groups drawn collapsed
 * (whatever made them so: the default, `all` or a list), with `id` added or taken out.
 */
export function toggledCollapsed(graph: ViewGraph, id: string): string {
  const collapsed = graph.groups
    .filter((group) => group.collapsed !== undefined)
    .map((group) => group.id);
  return collapsedParam(
    collapsed.includes(id) ? collapsed.filter((other) => other !== id) : [...collapsed, id],
  );
}

/**
 * The param under another grouping: `all` and `none` stay; of a list, the groups that grouping
 * also draws (the external group everywhere; the shop-floor band by department and by ISA-95
 * level; the other bands, departments, sites, "ohne Eigentümer" and "standortübergreifend" under
 * their own grouping; `orgKind` names an org unit's kind). With none left the default applies
 * again.
 */
export function collapsedForGrouping(
  collapsed: string | undefined,
  grouping: LandscapeGrouping,
  orgKind: (key: string) => string | undefined,
): string | undefined {
  if (collapsed === undefined || collapsed === "all" || collapsed === "none") return collapsed;
  const kept = collapsed.split(",").filter((id) => {
    if (id === "external") return true;
    if (id === "level:ot") return grouping !== "site";
    if (id.startsWith("level:")) return grouping === "isa95";
    if (id === "unowned") return grouping === "department";
    if (id === "companyWide") return grouping === "site";
    return orgKind(id) === grouping;
  });
  return kept.length === 0 ? undefined : kept.join(",");
}

function oneOf<T extends string>(values: readonly T[], value: unknown): T | undefined {
  return typeof value === "string" && (values as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

/** Keeps the known, well-formed params and drops the rest. */
export function parseLandscapeSearch(search: Record<string, unknown>): LandscapeSearch {
  const level = oneOf(LANDSCAPE_LEVELS, search.level);
  const focus =
    typeof search.focus === "string" && isElementKey(search.focus) ? search.focus : undefined;
  const grouping = oneOf(LANDSCAPE_GROUPINGS, search.grouping);
  const parts = oneOf(SYSTEM_PARTS, search.parts);
  const compare = parseCompare(search.compare);
  const collapsed = parseCollapsed(search.collapsed);
  const property =
    search.colorBy === "property" &&
    typeof search.property === "string" &&
    search.property.trim().length > 0 &&
    search.property.length <= 200 &&
    !Array.from(search.property).some((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 32 || code === 127;
    })
      ? search.property
      : undefined;
  const around =
    typeof search.around === "string" && isElementKey(search.around) ? search.around : undefined;
  const steps =
    search.steps === 2 || search.steps === "2"
      ? 2
      : search.steps === 1 || search.steps === "1"
        ? 1
        : undefined;
  return {
    ...(level === undefined ? {} : { level }),
    ...(focus === undefined ? {} : { focus }),
    ...(grouping === undefined ? {} : { grouping }),
    ...(parts === undefined ? {} : { parts }),
    ...(compare === undefined ? {} : { compare }),
    ...(searchFlag(search.changes) ? { changes: true } : {}),
    ...(searchFlag(search.changeList) ? { changeList: true } : {}),
    ...(collapsed === undefined ? {} : { collapsed }),
    ...(property !== undefined
      ? { colorBy: "property", property }
      : search.colorBy === "standard"
        ? { colorBy: "standard" }
        : {}),
    ...(around === undefined ? {} : { around, ...(steps === undefined ? {} : { steps }) }),
    ...parseFilterSearch(search),
  };
}

export const DEFAULT_GROUPING: LandscapeGrouping = "isa95";

/** The level actually shown: L1–L3 without a focus fall back to L0. */
export function effectiveLevel(search: LandscapeSearch): LandscapeLevel {
  const level = search.level ?? "L0";
  return level !== "L0" && search.focus === undefined ? "L0" : level;
}
