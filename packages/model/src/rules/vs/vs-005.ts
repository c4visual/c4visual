import { processHandOffs, valueStreamsInOrder } from "../../analysis/process-handoffs";
import { compareDiagnostics } from "../../diagnostic";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-005 (info): a stage no process is placed on (spec §13, spec 1.3): no process's counted
 * place (its first `stage` of the stream) is the stage. At the stage.
 */
export const vs005: Rule = {
  code: "C4V-VS-005",
  severity: "info",
  check(model) {
    const placed = new Set<string>(
      Object.values(processHandOffs(model)).flatMap((handOffs) =>
        handOffs.places.map((place) => place.stage),
      ),
    );
    return valueStreamsInOrder(model)
      .flatMap(({ valueStream, stages }) =>
        stages
          .filter((stage) => !placed.has(stage.key))
          .map((stage) =>
            finding(vs005, stage, { stage: stage.key, valueStream: valueStream.key }),
          ),
      )
      .sort(compareDiagnostics);
  },
};
