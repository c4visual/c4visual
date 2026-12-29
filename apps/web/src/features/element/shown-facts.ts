// What of an element's facts is shown while an area is switched off (ADR-0055).
import type { CompanyModel } from "@c4visual/model";
import type { ElementFacts, Fact, FactValue } from "@c4visual/views";
import { type Areas, areaOfKind } from "../../lib/areas";
import { findElement } from "../views/names";

/** Whether a value names an element of an area that is off. */
function isOfAreaOff(value: FactValue, model: CompanyModel, areas: Areas): boolean {
  if (value.kind !== "element") return false;
  const element = findElement(model, value.key);
  return element !== undefined && !areas.isOn(areaOfKind(element.kind));
}

/**
 * The facts without those that say nothing but what belongs to an area that is off, such as the capabilities of a process. One that names other elements, too, stays
 * whole: without some of its names it would be wrong. Its names of that area are no links (`element-panel.tsx`).
 */
export function shownFacts(facts: ElementFacts, model: CompanyModel, areas: Areas): ElementFacts {
  if (areas.off === "") return facts;
  const isShown = ({ values }: Fact) =>
    values.length === 0 || !values.every((value) => isOfAreaOff(value, model, areas));
  return {
    ...facts,
    details: facts.details.filter(isShown),
    usage: facts.usage.filter(isShown),
  };
}
