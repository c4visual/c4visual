/**
 * C4V-PR-005 (spec §13, §15): a step reads data that no step's write reaches along the flows
 * (ADR-0030: no reaching definition; a writer of another pool along a
 * message flow, or after the step over a loop flow, counts too), typically master data, or data
 * written only on another branch, on a system that is neither a leading system nor a consumer of
 * it. A writer is a step with a system: a step without one (by hand) is passed through, so data
 * written only by hand counts as never written. When no step writes exactly the data, a step
 * writing its object or one of its groups is the writer (`reachingWriters`). "May"
 * semantics: a path to the step without a writer is not reported while another path has one.
 * Compared at system level. What counts as "leading or consumer":
 *
 * - master data: the leading systems and consumers of the object or any of its groups;
 * - attribute group: its own, plus the object-level consumers ("consumes at least one group");
 * - transaction data: the systems that create it or receive it (`factAvailableIn`, as the other
 *   Datenhoheit rules read it): its `origin`, else its `partOf` header's (a line is created with
 *   its header), and the target, the bidirectional source and the middleware of every interface
 *   that carries it or one of its headers (a header's interface carries its lines).
 *
 * Steps without a system and unresolved data references (C4V-REF-001) are skipped. The lookups
 * (the interfaces, the groups per object) are built once per check, not per read.
 */

import {
  flowReaches,
  type JourneyStep,
  type ProcessRuleContext,
  processJourney,
  reachingWriters,
  relatedData,
  sequenceOf,
} from "../../analysis/journey";
import { factAvailableIn } from "../../analysis/semantic-model";
import { systemOf } from "../../analysis/system-of";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { DataKey, LandscapeKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { selectionOf } from "../../source";
import type { AttributeGroup } from "../../types/data";
import type { Interface } from "../../types/interface";
import type { Rule } from "../rule";

/**
 * Processes follow `context.stepSequences` (BPMN order and flow), else their written step order.
 */
export const pr005: Rule = {
  code: "C4V-PR-005",
  severity: "warning",
  check(model: CompanyModel, context: ProcessRuleContext = {}): readonly Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const related = relatedData(model);
    const holds = holders(model);
    for (const process of elementsOfKind(model, "process")) {
      const sequence = sequenceOf(context, process.key);
      const { steps } = processJourney(model, process, sequence);
      const reaches = flowReaches(sequence?.flow);
      steps.forEach((step: JourneyStep, index) => {
        const system = step.system;
        if (system === undefined || model.elements[system] === undefined) return;
        for (const data of new Set(step.reads)) {
          if (model.elements[data] === undefined) continue;
          if (reachingWriters(steps, index, data, reaches, related).length > 0) continue;
          if (holds(data, system)) continue;
          diagnostics.push({
            code: pr005.code,
            severity: pr005.severity,
            params: { process: process.key, step: step.id, data, system },
            target: process.key,
            source: selectionOf(step.provenance),
          });
        }
      });
    }
    return diagnostics.sort(compareDiagnostics);
  },
};

/**
 * Whether a system (at system level) leads or consumes data (see the module comment). The
 * interfaces and the attribute groups per object are read once, on first use.
 */
function holders(model: CompanyModel): (data: DataKey, system: LandscapeKey) => boolean {
  let interfaces: readonly Interface[] | undefined;
  let groupsOf: Map<DataKey, AttributeGroup[]> | undefined;
  const groups = (object: DataKey): readonly AttributeGroup[] => {
    if (groupsOf === undefined) {
      groupsOf = new Map();
      for (const group of elementsOfKind(model, "attributeGroup")) {
        const list = groupsOf.get(group.parent);
        if (list === undefined) groupsOf.set(group.parent, [group]);
        else list.push(group);
      }
    }
    return groupsOf.get(object) ?? [];
  };
  const any = (keys: readonly LandscapeKey[], system: LandscapeKey): boolean =>
    keys.some((key) => systemOf(model, key) === system);
  return (data, system) => {
    const element = model.elements[data];
    switch (element?.kind) {
      case "masterData":
        return (
          any(element.leadingSystems, system) ||
          any(element.consumers, system) ||
          groups(data).some(
            (group) => any(group.leadingSystems, system) || any(group.consumers, system),
          )
        );
      case "attributeGroup": {
        const object = model.elements[element.parent];
        return (
          any(element.leadingSystems, system) ||
          any(element.consumers, system) ||
          (object?.kind === "masterData" && any(object.consumers, system))
        );
      }
      case "transactionData":
        interfaces ??= elementsOfKind(model, "interface");
        return factAvailableIn(model, interfaces, data, system);
      default:
        return false;
    }
  };
}
