// Tiny value streams for the maturity tests (#396): the Order-to-Cash of the C4V-VS rule tests
// (stages angebot 0, auftrag 1, versand 2) and helpers that read one dimension of its maturity.
import type { ProcessRuleContext } from "../../../src/analysis/journey";
import {
  type MaturityDimension,
  type MaturityDimensionId,
  type ValueStreamMaturity,
  valueStreamMaturity,
} from "../../../src/analysis/value-stream-maturity";
import type { CompanyModel } from "../../../src/model";

export { DATA, O2C, proc, withStream } from "../../rules/vs/fixture";

/** The maturity of `valueStream:o2c`, which the test model must have and be able to score. */
export function assessed(
  model: CompanyModel,
  context: ProcessRuleContext = {},
): Extract<ValueStreamMaturity, { assessable: true }> {
  const maturity = valueStreamMaturity(model, "valueStream:o2c", context);
  if (maturity?.assessable !== true) throw new Error("o2c is not assessable");
  return maturity;
}

/** One dimension of `valueStream:o2c`. */
export function dimensionOf(
  model: CompanyModel,
  dimension: MaturityDimensionId,
  context: ProcessRuleContext = {},
): MaturityDimension {
  const found = assessed(model, context).dimensions.find((entry) => entry.dimension === dimension);
  if (found === undefined) throw new Error(`no dimension ${dimension}`);
  return found;
}

/** A criterion's counts as `[criterion, met, total]`. */
export function counts(dimension: MaturityDimension): [string, number, number][] {
  return dimension.criteria.map((entry) => [entry.criterion, entry.met, entry.total]);
}
