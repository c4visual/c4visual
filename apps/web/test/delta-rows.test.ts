// The rows of a findings delta (`delta-table.tsx`): a list cut after 50 rows still names the errors.
import type { Diagnostic, Severity } from "@c4visual/model";
import { expect, test } from "vitest";
import { deltaRows } from "../src/features/diagnostics/delta-table";

const finding = (id: number, severity: Severity): Diagnostic => ({
  code: "C4V-DOC-006",
  severity,
  params: { process: `process:p${id}` },
});

test("new errors lead, then the other new findings in their order, then the fixed ones", () => {
  const introduced = [
    finding(1, "warning"),
    finding(2, "info"),
    finding(3, "error"),
    finding(4, "warning"),
    finding(5, "error"),
  ];
  const rows = deltaRows({ introduced, resolved: [finding(6, "warning"), finding(7, "error")] });
  expect(rows.map(({ diagnostic, state }) => `${state} ${diagnostic.params.process}`)).toEqual([
    "introduced process:p3",
    "introduced process:p5",
    "introduced process:p1",
    "introduced process:p2",
    "introduced process:p4",
    "resolved process:p6",
    "resolved process:p7",
  ]);
});
