import { compareDiagnostics, type Diagnostic } from "../diagnostic";
import type { CompanyModel } from "../model";
import { cap001 } from "./cap/cap-001";
import { doc001 } from "./doc/doc-001";
import { doc002 } from "./doc/doc-002";
import { doc003 } from "./doc/doc-003";
import { doc005 } from "./doc/doc-005";
import { doc006 } from "./doc/doc-006";
import { if001 } from "./if/if-001";
import { if002 } from "./if/if-002";
import { if003 } from "./if/if-003";
import { kpi001 } from "./kpi/kpi-001";
import { kpi002 } from "./kpi/kpi-002";
import { kpi003 } from "./kpi/kpi-003";
import { kpi004 } from "./kpi/kpi-004";
import { kpi005 } from "./kpi/kpi-005";
import { kpi006 } from "./kpi/kpi-006";
import { kpi007 } from "./kpi/kpi-007";
import { kpi008 } from "./kpi/kpi-008";
import { kpi009 } from "./kpi/kpi-009";
import { kpi010 } from "./kpi/kpi-010";
import { kpi011 } from "./kpi/kpi-011";
import { kpi012 } from "./kpi/kpi-012";
import { kpi013 } from "./kpi/kpi-013";
import { kpi014 } from "./kpi/kpi-014";
import { kpi015 } from "./kpi/kpi-015";
import { loc001 } from "./loc/loc-001";
import { loc002 } from "./loc/loc-002";
import { md001 } from "./md/md-001";
import { md002 } from "./md/md-002";
import { md003 } from "./md/md-003";
import { md004 } from "./md/md-004";
import { md005 } from "./md/md-005";
import { md006 } from "./md/md-006";
import { md007 } from "./md/md-007";
import { md008 } from "./md/md-008";
import { md009 } from "./md/md-009";
import { md010 } from "./md/md-010";
import { org001 } from "./org/org-001";
import { org002 } from "./org/org-002";
import { ot001 } from "./ot/ot-001";
import { pr003 } from "./pr/pr-003";
import { pr005 } from "./pr/pr-005";
import { pr006 } from "./pr/pr-006";
import { pr009 } from "./pr/pr-009";
import { pr010 } from "./pr/pr-010";
import { pr011 } from "./pr/pr-011";
import type { Rule, RuleContext } from "./rule";
import { src001 } from "./src/src-001";
import { src002 } from "./src/src-002";
import { src003 } from "./src/src-003";
import { src004 } from "./src/src-004";
import { src005 } from "./src/src-005";
import { src006 } from "./src/src-006";
import { src007 } from "./src/src-007";
import { src008 } from "./src/src-008";
import { src009 } from "./src/src-009";
import { src010 } from "./src/src-010";
import { src011 } from "./src/src-011";
import { src012 } from "./src/src-012";
import { src013 } from "./src/src-013";
import { src014 } from "./src/src-014";
import { src015 } from "./src/src-015";
import { src016 } from "./src/src-016";
import { src017 } from "./src/src-017";
import { src018 } from "./src/src-018";
import { src019 } from "./src/src-019";
import { src020 } from "./src/src-020";
import { sys001 } from "./sys/sys-001";
import { sys002 } from "./sys/sys-002";
import { val007 } from "./val/val-007";
import { vs001 } from "./vs/vs-001";
import { vs002 } from "./vs/vs-002";
import { vs003 } from "./vs/vs-003";
import { vs004 } from "./vs/vs-004";
import { vs005 } from "./vs/vs-005";
import { vs006 } from "./vs/vs-006";
import { vs007 } from "./vs/vs-007";
import { vs008 } from "./vs/vs-008";
import { vs009 } from "./vs/vs-009";
import { vs010 } from "./vs/vs-010";

/**
 * Every domain rule, in code order. A plain array: a story adding rules adds its imports and one
 * line per rule here.
 */
export const RULES: readonly Rule[] = [
  // CAP
  cap001,
  // DOC (spec 1.6, ADR-0049; C4V-DOC-004 is a check of `bpmn`, which knows the drawn tasks)
  doc001,
  doc002,
  doc003,
  doc005,
  doc006,
  // IF
  if001,
  if002,
  if003,
  // KPI
  kpi001,
  kpi002,
  kpi003,
  kpi004,
  kpi005,
  kpi006,
  kpi007,
  kpi008,
  kpi009,
  kpi010,
  kpi011,
  kpi012,
  kpi013,
  kpi014,
  kpi015,
  // LOC
  loc001,
  loc002,
  // MD
  md001,
  md002,
  md003,
  md004,
  md005,
  md006,
  md007,
  md008,
  md009,
  md010,
  // ORG
  org001,
  org002,
  // OT
  ot001,
  // PR
  pr003,
  pr005,
  pr006,
  pr009,
  pr010,
  pr011,
  // SRC
  src001,
  src002,
  src003,
  src004,
  src005,
  src006,
  src007,
  src008,
  src009,
  src010,
  src011,
  src012,
  src013,
  src014,
  src015,
  src016,
  src017,
  src018,
  src019,
  src020,
  // SYS
  sys001,
  sys002,
  // VAL (the other VAL codes are checks of `dsl` and the merge)
  val007,
  // VS (spec 1.3, ADR-0043)
  vs001,
  vs002,
  vs003,
  vs004,
  vs005,
  vs006,
  vs007,
  vs008,
  vs009,
  vs010,
];

/**
 * Whether a finding is about a document (C4V-DOC-…). None of them goes to an AI provider or into an
 * interview: they say nothing about the design of a process (ADR-0049 §8).
 */
export function isDocumentFinding({ code }: Pick<Diagnostic, "code">): boolean {
  return code.startsWith("C4V-DOC-");
}

/**
 * Runs `rules` (default: all) on a merged model. `context` carries the BPMN step order for the
 * process rules and the workspace's Markdown files for the document rules. Findings of all rules, sorted.
 */
export function runRules(
  model: CompanyModel,
  rules: readonly Rule[] = RULES,
  context: RuleContext = {},
): Diagnostic[] {
  return rules.flatMap((rule) => rule.check(model, context)).sort(compareDiagnostics);
}
