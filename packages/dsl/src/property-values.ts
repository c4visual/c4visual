// C4V-VAL-003 (spec §5, §15): a property value outside the declared scale of its property
// (`propertyScale`). The scales come from the merged model (`CompanyModel.propertyScales`: the
// first declaration per property counts, C4V-VAL-004 reports the others), so the check runs on
// the whole linked workspace after the merge, not in the per-file linking checks: a scale in one
// file checks the values of every other file.
//
// C4V-VAL-005 and C4V-VAL-006 (spec §5): the value of a well-known property
// (`WELL_KNOWN_PROPERTIES` of `@c4visual/model`: lifecycle, criticality, contract_end, …) that is
// malformed (no date, no number) or outside the built-in values. A declared scale of the key
// replaces the built-in check, so they are decided here too.

import {
  type CompanyModel,
  type ElementKind,
  PORTFOLIO_CODES,
  propertyScaleOf,
  type WellKnownProperty,
  wellKnownProperty,
  wellKnownValue,
} from "@c4visual/model";
import { type AstNode, AstUtils, GrammarUtils } from "langium";
import type { Diagnostic } from "./diagnostic.js";
import * as ast from "./generated/ast.js";
import type { ParsedFile } from "./parse.js";
import { findingTarget, recoveredNames } from "./recovered-names.js";
import { closestAllowedValue } from "./value-checks.js";

const OUTSIDE_SCALE = "C4V-VAL-003";

/** The element kinds that have well-known properties, by the AST type of their declaration. */
const KIND_OF_TYPE: Readonly<Record<string, ElementKind>> = {
  [ast.System.$type]: "system",
  [ast.Module.$type]: "module",
  [ast.Interface.$type]: "interface",
  [ast.Capability.$type]: "capability",
  [ast.Asset.$type]: "asset",
  // `lifecycle` and `lifecycle_until` (ADR-0009 update 2026-12-06, spec 1.3).
  [ast.Process.$type]: "process",
};

/**
 * The element kind of the block `node` if that kind has well-known properties (a system, module,
 * interface, capability, asset or process), else `undefined`: its `properties` are all free then.
 */
export function wellKnownKindOf(node: AstNode): ElementKind | undefined {
  return KIND_OF_TYPE[node.$type];
}

/**
 * The finding about `value` of a well-known property without a declared scale, `undefined` when
 * the value is fine: C4V-VAL-006 for a `value` key (`expected`: the built-in values;
 * `suggestion`: the closest of them or of their aliases), C4V-VAL-005 for a date, a whole number
 * or a number (`valueFormat`: `date`, `integer` or `number`).
 */
function wellKnownFinding(
  property: WellKnownProperty,
  value: string,
): Pick<Diagnostic, "code" | "params"> | undefined {
  if (wellKnownValue(property, value) !== undefined) return undefined;
  if (property.type !== "value") {
    return {
      code: PORTFOLIO_CODES.format,
      params: { value, property: property.key, valueFormat: property.type },
    };
  }
  const expected = [...(property.values ?? [])];
  const suggestion = closestAllowedValue(value, [
    ...expected,
    ...Object.keys(property.aliases ?? {}),
  ]);
  return {
    code: PORTFOLIO_CODES.value,
    params: {
      value,
      property: property.key,
      expected,
      ...(suggestion === undefined ? {} : { suggestion }),
    },
  };
}

/**
 * The property value findings of the linked files (warnings, at the value, targeting the
 * element; no target inside a made-up identifier, `findingTarget`), for every property value
 * that counts (the first one per key of an element, spec §5):
 *
 * - C4V-VAL-003: the property has a declared scale that does not list the value. Params: `value`
 *   (the value), `property` (the key), `expected` (the scale's values, lowest first) and
 *   `suggestion`, the closest value of the scale if one is close (`hoch ` → `hoch`).
 * - C4V-VAL-005 and C4V-VAL-006 (`wellKnownFinding`): the key is well-known on the element's
 *   kind, the workspace declares no scale for it, and the value is malformed or outside the
 *   built-in values.
 *
 * A department contribution's `properties` do not count (C4V-FILE-004), so they are not checked.
 * In file order, then source order.
 */
export function propertyValueDiagnostics(
  files: readonly Pick<ParsedFile, "file" | "ast">[],
  model: Pick<CompanyModel, "propertyScales">,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const { file, ast: root } of files) {
    const seen = new Map<AstNode, Set<string>>();
    const recovered = recoveredNames(root);
    for (const node of AstUtils.streamAst(root)) {
      if (!ast.isPropertiesStatement(node)) continue;
      const owner = node.$container;
      if (ast.isDepartment(owner) && owner.displayName === undefined) continue;
      const keys = seen.get(owner) ?? new Set<string>();
      seen.set(owner, keys);
      for (const entry of node.entries) {
        const { key, value } = entry;
        if (typeof key !== "string" || typeof value !== "string" || keys.has(key)) continue;
        keys.add(key);
        const scale = propertyScaleOf(model, key);
        let found: Pick<Diagnostic, "code" | "params"> | undefined;
        if (scale === undefined) {
          // A key that is well-known on no kind, or not on the kind of `owner`, is a free property.
          const kind = wellKnownKindOf(owner);
          const property = kind === undefined ? undefined : wellKnownProperty(key, kind);
          if (property === undefined) continue;
          found = wellKnownFinding(property, value);
        } else if (!scale.values.includes(value)) {
          const suggestion = closestAllowedValue(value, scale.values);
          found = {
            code: OUTSIDE_SCALE,
            params: {
              value,
              property: key,
              expected: [...scale.values],
              ...(suggestion === undefined ? {} : { suggestion }),
            },
          };
        }
        if (found === undefined) continue;
        const range = GrammarUtils.findNodeForProperty(entry.$cstNode, "value")?.range;
        if (range === undefined) continue;
        const target = findingTarget(entry, recovered);
        diagnostics.push({
          ...found,
          severity: "warning",
          ...(target === undefined ? {} : { target }),
          source: { file, range: copyRange(range) },
        });
      }
    }
  }
  return diagnostics;
}

/** A plain copy: Langium's ranges belong to the CST. */
function copyRange(range: Diagnostic["source"]["range"]): Diagnostic["source"]["range"] {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}
