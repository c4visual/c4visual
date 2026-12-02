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
 * - transaction data: its `origin`, and the receiving end of every interface that carries it.
 *
 * Steps without a system and unresolved data references (C4V-REF-001) are skipped.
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
import { systemOf } from "../../analysis/system-of";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { DataKey, LandscapeKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { selectionOf } from "../../source";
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
          if (holders(model, data).some((holder) => systemOf(model, holder) === system)) continue;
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

/** The elements that lead or consume `data` (see the module comment). */
function holders(model: CompanyModel, data: DataKey): readonly LandscapeKey[] {
  const element = model.elements[data];
  switch (element?.kind) {
    case "masterData":
      return [
        ...element.leadingSystems,
        ...element.consumers,
        ...elementsOfKind(model, "attributeGroup")
          .filter((group) => group.parent === data)
          .flatMap((group) => [...group.leadingSystems, ...group.consumers]),
      ];
    case "attributeGroup": {
      const object = model.elements[element.parent];
      return [
        ...element.leadingSystems,
        ...element.consumers,
        ...(object?.kind === "masterData" ? object.consumers : []),
      ];
    }
    case "transactionData":
      return [
        ...(element.origin === undefined ? [] : [element.origin]),
        ...elementsOfKind(model, "interface")
          .filter((carrier) => carrier.carries.includes(data))
          .flatMap((carrier) =>
            carrier.bidirectional ? [carrier.source, carrier.target] : [carrier.target],
          ),
      ];
    default:
      return [];
  }
}
