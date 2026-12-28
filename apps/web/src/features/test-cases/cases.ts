/**
 * Test cases drafted for a process (#578) without React: what of a proposal the person reads, and the document it becomes. The
 * text is written by the app's own template from the proposal's data, so every case looks like one written by hand.
 */
import type { ProposedTestCase, TestCaseDraftBasis, TestCaseRow } from "@c4visual/api-contract";
import type { OrgKey, ProcessBranch, ProcessKey } from "@c4visual/model";
import type { TFunction } from "i18next";
import type { DocumentValue } from "../document-editor/document-change";
import type { Block, Inline } from "../documents/markdown-tree";

const text = (value: string): Inline[] => (value === "" ? [] : [{ kind: "text", text: value }]);

/** The lines of a plain text as paragraphs; an empty one to write in when there is none. */
function paragraphs(value: string): Block[] {
  const lines = value.split("\n").flatMap((line) => (line.trim() === "" ? [] : [line.trim()]));
  return (lines.length === 0 ? [""] : lines).map((line) => ({
    kind: "paragraph",
    children: text(line),
  }));
}

/** What must happen, or „Offen: …“ with the question somebody has to answer first. */
export function expectedText({ expected, open }: TestCaseRow, t: TFunction): string {
  if (!open) return expected;
  return t("testCases.open", { question: expected === "" ? t("testCases.openResult") : expected });
}

/** The text of a case, with the headings and the table of the template of #568. */
export function caseTree(proposed: ProposedTestCase, t: TFunction): Block[] {
  const heading = (key: "initial" | "data" | "steps"): Block => ({
    kind: "heading",
    level: 2,
    children: text(t(`documents.write.template.${key}`)),
  });
  return [
    heading("initial"),
    ...paragraphs(proposed.initial),
    heading("data"),
    ...paragraphs(proposed.data),
    heading("steps"),
    {
      kind: "table",
      align: [null, null],
      head: [
        text(t("documents.write.template.step")),
        text(t("documents.write.template.expected")),
      ],
      rows: proposed.rows.map((row) => [text(row.action), text(expectedText(row, t))]),
    },
  ];
}

/** What is saved beside the text: a test case of the process's department that describes the steps it covers. */
export function caseValue(
  proposed: ProposedTestCase,
  process: ProcessKey,
  department: OrgKey,
): DocumentValue {
  return {
    name: proposed.name,
    place: department,
    kind: "test_case",
    targets: proposed.steps.map((step) => ({ target: process, step })),
  };
}

/** A branch in words: „Neuer Lieferant? Ja“. One without a label is told by where it leads. */
export function branchText({ at, name, to }: ProcessBranch, t: TFunction): string {
  const way = name ?? (to === undefined ? undefined : t("testCases.branchTo", { to }));
  return (
    [at?.name, way].filter((part) => part !== undefined).join(" ") || t("testCases.branchUnnamed")
  );
}

/** The branch of a step with those it lies in, the outer one first: „A? Ja, B? Nein“. */
export function branchPath(
  id: string | undefined,
  branches: readonly ProcessBranch[],
  t: TFunction,
): string | undefined {
  const known = new Map(branches.map((branch) => [branch.id, branch]));
  const parts: string[] = [];
  const seen = new Set<string>();
  for (let at = id; at !== undefined && !seen.has(at); at = known.get(at)?.within) {
    seen.add(at);
    const branch = known.get(at);
    if (branch !== undefined) parts.unshift(branchText(branch, t));
  }
  return parts.length === 0 ? undefined : parts.join(", ");
}

/** The way of a case: its steps in order, then the branches it takes. */
export function pathText(
  proposed: Pick<ProposedTestCase, "steps" | "branches">,
  basis: Pick<TestCaseDraftBasis, "steps" | "coverage">,
  t: TFunction,
): string {
  const names = new Map(basis.steps.map(({ id, name }) => [id, name]));
  const steps = proposed.steps.map((id) => names.get(id) ?? id).join(" → ");
  const branches = basis.coverage.branches
    .filter(({ id }) => proposed.branches.includes(id))
    .map((branch) => branchText(branch, t));
  return branches.length === 0 ? steps : `${steps} (${branches.join(", ")})`;
}

export const openResults = ({ rows }: Pick<ProposedTestCase, "rows">): number =>
  rows.filter(({ open }) => open).length;

/** The documents the expected results of a case come from, by name, each once in the order of the rows. */
export function sourceNames(
  { rows }: Pick<ProposedTestCase, "rows">,
  documents: TestCaseDraftBasis["documents"],
): string[] {
  const names = new Map(documents.map(({ key, name }) => [key as string, name]));
  return [
    ...new Set(
      rows.flatMap(({ source }) => (source === undefined ? [] : [names.get(source) ?? source])),
    ),
  ];
}
