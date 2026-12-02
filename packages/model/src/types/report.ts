import type { LandscapeKey, MeasureKey, OrgKey } from "../keys";
import type { ElementBase } from "./common";
import type { PerformerKey } from "./process";
import type { Trigger } from "./values";

/**
 * `report` (Bericht, spec §12, spec 1.1): a report a department produces to show its KPIs,
 * declared in its department block. Key `report:<id>` (report ids are global, as process and
 * measure ids); never `local`, never in the catalog (ADR-0040). Only the display name is
 * required.
 */
export interface Report extends ElementBase<"report", "report"> {
  /** The declaring department: the owner of the report. */
  readonly department: OrgKey;
  /** The tool the report runs on (`system`): a system, also a `local` one (C4V-KPI-010). */
  readonly system?: LandscapeKey;
  /** The KPIs it shows (`measures`), in source order. */
  readonly measures: readonly MeasureKey[];
  /** Who receives it (`recipients`): departments, roles and actors, in source order. */
  readonly recipients: readonly PerformerKey[];
  /** Its rhythm (`trigger schedule "monatlich"`), or `trigger ondemand | event | manual`. */
  readonly trigger?: Trigger;
  /** Other names the business uses, in source order. */
  readonly aliases: readonly string[];
}
