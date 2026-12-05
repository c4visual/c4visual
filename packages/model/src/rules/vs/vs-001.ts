import { valueStreamsInOrder } from "../../analysis/process-handoffs";
import { compareDiagnostics } from "../../diagnostic";
import type { Stage } from "../../types/value-stream";
import { normalizeName } from "../loc/loc-002";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-001 (warning): two stages of one value stream share a display name (spec §13, spec 1.3).
 * Names compare as C4V-LOC-002 normalizes them (case, umlauts, spaces and punctuation ignored); a
 * name that normalizes to nothing is not compared. One finding per later stage (by `order`), at
 * the stage: `otherStage` is the first stage of that name.
 */
export const vs001: Rule = {
  code: "C4V-VS-001",
  severity: "warning",
  check(model) {
    return valueStreamsInOrder(model)
      .flatMap(({ valueStream, stages }) => {
        const first = new Map<string, Stage>();
        return stages.flatMap((stage) => {
          const name = normalizeName(stage.name);
          if (name === "") return [];
          const other = first.get(name);
          if (other === undefined) {
            first.set(name, stage);
            return [];
          }
          return [
            finding(vs001, stage, {
              stage: stage.key,
              otherStage: other.key,
              valueStream: valueStream.key,
            }),
          ];
        });
      })
      .sort(compareDiagnostics);
  },
};
