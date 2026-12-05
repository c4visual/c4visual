import { valueStreamsInOrder } from "../../analysis/process-handoffs";
import { compareDiagnostics } from "../../diagnostic";
import { finding, type Rule } from "../rule";

/** C4V-VS-008 (warning): a value stream without stages (spec §13, spec 1.3). At the value stream. */
export const vs008: Rule = {
  code: "C4V-VS-008",
  severity: "warning",
  check(model) {
    return valueStreamsInOrder(model)
      .filter(({ stages }) => stages.length === 0)
      .map(({ valueStream }) => finding(vs008, valueStream, { valueStream: valueStream.key }))
      .sort(compareDiagnostics);
  },
};
