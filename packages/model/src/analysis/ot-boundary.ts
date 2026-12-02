/**
 * OT boundary ([spec §11](../../../../docs/reference/language-specification.md#11-shop-floor-ot)): interfaces that
 * cross ISA-95 levels, and the ones that connect the shop floor (level ≤ 2) directly to a level-4
 * system, bypassing level 3 and the zone boundary (C4V-OT-001). Feeds the ISA-level layout of the
 * landscape view.
 */

import type { InterfaceKey, LandscapeKey } from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import { defaultAssetLevel, type IsaLevel } from "../types/values";
import { systemOf } from "./system-of";

/** The OT element and the level-4 system an interface connects directly (C4V-OT-001). */
export interface LevelBypass {
  /** Asset or system at level ≤ 2. */
  readonly element: LandscapeKey;
  readonly level: IsaLevel;
  /** System at level 4. */
  readonly system: LandscapeKey;
}

/** An interface whose ends (or middleware) are at different ISA-95 levels. */
export interface LevelCrossing {
  readonly interface: InterfaceKey;
  /** The source collapsed to its system (assets stay): the element whose level counts. */
  readonly source: LandscapeKey;
  readonly sourceLevel: IsaLevel;
  readonly target: LandscapeKey;
  readonly targetLevel: IsaLevel;
  readonly middleware?: LandscapeKey;
  readonly middlewareLevel?: IsaLevel;
  /**
   * Present when a hop of the interface joins an OT element at level ≤ 2 and a level-4 system, in
   * either direction. Without middleware the hop is source ↔ target; with one, the hops are
   * source ↔ middleware and middleware ↔ target. So a level-3 middleware (an MES, an integration
   * layer at level 3) keeps the shop floor away from level 4, while a level-4 middleware is itself
   * the system the OT element connects to directly.
   */
  readonly bypass?: LevelBypass;
}

/**
 * The ISA-95 level of a landscape element: a system's level (the builder has applied the category
 * default of spec §7), an asset's declared level or else its kind default (spec §11). Parts have
 * their system's level. Actors, zones, assets without a level and unresolved keys have none.
 */
export function isaLevelOf(model: CompanyModel, key: LandscapeKey): IsaLevel | undefined {
  const element = model.elements[systemOf(model, key)];
  switch (element?.kind) {
    case "system":
      return element.level;
    case "asset":
      return element.level ?? defaultAssetLevel(element.assetKind);
    default:
      return undefined;
  }
}

/**
 * Every interface whose source and target have ISA-95 levels that differ (or whose middleware is at
 * yet another level), sorted by interface key. Interfaces with an end without a level (actors,
 * unresolved keys) are not crossings.
 */
export function otBoundary(model: CompanyModel): readonly LevelCrossing[] {
  const crossings: LevelCrossing[] = [];
  for (const element of elementsOfKind(model, "interface")) {
    const source = end(model, element.source);
    const target = end(model, element.target);
    if (source === undefined || target === undefined) continue;
    const middleware =
      element.middleware === undefined ? undefined : end(model, element.middleware);
    const levels = new Set([source.level, target.level, middleware?.level]);
    levels.delete(undefined);
    if (levels.size < 2) continue;

    const hops: readonly (readonly [End, End])[] =
      middleware === undefined
        ? [[source, target]]
        : [
            [source, middleware],
            [middleware, target],
          ];
    const bypass = hops
      .map(([a, b]) => bypassOf(model, a, b) ?? bypassOf(model, b, a))
      .find((found) => found !== undefined);
    crossings.push({
      interface: element.key,
      source: source.key,
      sourceLevel: source.level,
      target: target.key,
      targetLevel: target.level,
      ...(middleware === undefined
        ? {}
        : { middleware: middleware.key, middlewareLevel: middleware.level }),
      ...(bypass === undefined ? {} : { bypass }),
    });
  }
  return crossings;
}

interface End {
  readonly key: LandscapeKey;
  readonly level: IsaLevel;
}

function end(model: CompanyModel, key: LandscapeKey): End | undefined {
  const level = isaLevelOf(model, key);
  return level === undefined ? undefined : { key: systemOf(model, key), level };
}

/** `ot` is an OT element at level ≤ 2 and `it` a level-4 system. */
function bypassOf(model: CompanyModel, ot: End, it: End): LevelBypass | undefined {
  if (ot.level > 2 || it.level !== 4 || model.elements[it.key]?.kind !== "system") {
    return undefined;
  }
  return { element: ot.key, level: ot.level, system: it.key };
}
