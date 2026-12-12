import { processHandOffs, valueStreamsInOrder } from "../../analysis/process-handoffs";
import {
  declaresTarget,
  stageTarget,
  targetFit,
  valueStreamHasTarget,
} from "../../analysis/value-stream-targets";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { compareStrings } from "../../keys";
import { activeProcesses } from "../../portfolio";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-010 (info): a step of an active process placed on a stage runs in a system the stage's
 * target does not expect, or one it avoids (spec §13, spec 1.4). The target of a stage is its own
 * `expects`, else its stream's, and the `avoids` of both (`stageTarget`). One finding per step with
 * a system, at the process, for its first place (in the value streams' order) that misses; never
 * on a value stream without `expects` or `avoids`. A local system whose category is expected is no
 * finding (the maturity score counts it as a miss).
 *
 * Params: `process`, `step`, `stage`, `system` (modules collapse to their system), `targetMiss`
 * (`outside` or `avoided`) and `targets`: for `outside` the expected categories (as written) and
 * systems (keys), for `avoided` the avoided system and category the system matches.
 */
export const vs010: Rule = {
  code: "C4V-VS-010",
  severity: "info",
  check(model) {
    const streams = new Map(
      valueStreamsInOrder(model)
        .filter(valueStreamHasTarget)
        .map((stream) => [stream.valueStream.key, stream]),
    );
    if (streams.size === 0) return [];
    const handOffs = processHandOffs(model);
    const findings: Diagnostic[] = [];
    for (const process of activeProcesses(model)) {
      const reported = new Set<string>();
      for (const place of handOffs[process.key]?.places ?? []) {
        const stream = streams.get(place.valueStream);
        const stage = stream?.stages.find((entry) => entry.key === place.stage);
        if (stream === undefined || stage === undefined) continue;
        const target = stageTarget(stream.valueStream, stage);
        if (!declaresTarget(target)) continue;
        for (const step of process.steps) {
          if (step.system === undefined || reported.has(step.id)) continue;
          const fit = targetFit(model, target, step.system);
          if (fit === undefined || (fit.fit !== "outside" && fit.fit !== "avoided")) continue;
          reported.add(step.id);
          findings.push(
            finding(vs010, process, {
              process: process.key,
              step: step.id,
              stage: stage.key,
              system: fit.system,
              targetMiss: fit.fit,
              // Sorted as a whole, so a rename's diagnostics delta maps it onto the same list
              // (#432): the delta keeps a sorted key list sorted under the new names.
              targets: (fit.fit === "avoided"
                ? [...fit.avoidedSystems, ...fit.avoidedCategories]
                : [...target.expectsCategories, ...target.expectsSystems]
              ).sort(compareStrings),
            }),
          );
        }
      }
    }
    return findings.sort(compareDiagnostics);
  },
};
