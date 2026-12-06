/**
 * C4V-PR-003 (spec §13, §15): Medienbruch. A step reads data that a writer whose write reaches it
 * (along the BPMN flows, ADR-0030; also along a message flow or over a loop flow, whatever the
 * drawn order) produced on another system, and no interface from that system to the step's
 * system (directly or through middleware) whose protocol is not `manual` carries the data, its
 * object or group, nor does a chain of such interfaces through intermediate systems (an
 * integration hub modelled as two interfaces). Every reaching writer counts: after
 * a join, each branch's last writer gives its own finding. The writer is a step with a system: a
 * step without one (by hand) between the two is passed through, so the paper handover between two
 * systems is found. Found by the process journey. A `protocol manual` interface carrying the data
 * documents the handover but does not resolve it: the finding stays and names it in the hint param
 * `manualInterfaces`.
 */

import { type ProcessRuleContext, processJourney, sequenceOf } from "../../analysis/journey";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { CompanyModel } from "../../model";
import { activeProcesses } from "../../portfolio";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

/**
 * Processes follow `context.stepSequences` (BPMN order and flow), else their written step order.
 */
export const pr003: Rule = {
  code: "C4V-PR-003",
  severity: "warning",
  check(model: CompanyModel, context: ProcessRuleContext = {}): readonly Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    for (const process of activeProcesses(model)) {
      const journey = processJourney(model, process, sequenceOf(context, process.key));
      for (const handover of journey.handovers) {
        if (!handover.medienbruch) continue;
        const reader = journey.steps[handover.toIndex];
        diagnostics.push({
          code: pr003.code,
          severity: pr003.severity,
          params: {
            process: process.key,
            data: handover.data,
            fromStep: handover.fromStep,
            fromSystem: handover.fromSystem,
            toStep: handover.toStep,
            toSystem: handover.toSystem,
            // With a Medienbruch every carrying interface is manual; the journey sorts them by key.
            ...(handover.interfaces.length === 0 ? {} : { manualInterfaces: handover.interfaces }),
          },
          target: process.key,
          source: selectionOf(reader?.provenance ?? process.provenance),
        });
      }
    }
    return diagnostics.sort(compareDiagnostics);
  },
};
