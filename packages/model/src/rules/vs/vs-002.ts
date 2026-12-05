import { compareDiagnostics } from "../../diagnostic";
import type { StageKey, ValueStreamKey } from "../../keys";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-002 (warning): a process placed on two stages of one value stream (spec §13, spec 1.3).
 * The first `stage` written counts; one finding per further stage of that stream, at the process.
 * A stage that does not resolve (C4V-REF-001/002) is not counted, and the counted stage written
 * again is no second stage.
 */
export const vs002: Rule = {
  code: "C4V-VS-002",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "process")
      .flatMap((process) => {
        const first = new Map<ValueStreamKey, StageKey>();
        return process.stages.flatMap((key) => {
          const stage = model.elements[key];
          if (stage === undefined) return [];
          const counted = first.get(stage.parent);
          if (counted === undefined) {
            first.set(stage.parent, stage.key);
            return [];
          }
          if (counted === stage.key) return [];
          return [
            finding(vs002, process, {
              process: process.key,
              stage: stage.key,
              firstStage: counted,
              valueStream: stage.parent,
            }),
          ];
        });
      })
      .sort(compareDiagnostics);
  },
};
