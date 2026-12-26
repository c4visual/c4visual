import {
  allElements,
  type CompanyModel,
  compareDiagnostics,
  type Diagnostic,
  diagnosticsDelta,
  type ElementKey,
  type FileSet,
  isDocumentFinding,
  isElementKey,
  type OrgKey,
  parseElementKey,
  type RenamedKeys,
  type SourceRange,
} from "@c4visual/model";
import type { IdentityMatch, IdentityMatching } from "./score-matching.ts";
import { stableOrder } from "./score-matching.ts";

/** The value-stream findings (spec 1.3) the parity leaves out, by their code prefix. */
const VALUE_STREAM_CODE = "C4V-VS-";

/** C4V-REF-001: a reference that resolves to nothing. */
const UNRESOLVED_REFERENCE = "C4V-REF-001";

/** The bare step-id params of the process findings (C4V-PR-003, C4V-PR-005, C4V-PR-006), sorted. */
const STEP_PARAMS = ["fromStep", "step", "toStep"] as const;

/**
 * A step-id param of an expected finding, rewritten from the golden step ID to the matched actual
 * step ID of the finding's `params.process` before the delta. A key rename alone maps the
 * process (`process:o2c` → `process:order_to_cash`) but not the bare step IDs it names.
 */
export interface RemappedStepParam {
  readonly code: string;
  /** The golden process the finding names (`params.process`). */
  readonly process: ElementKey;
  readonly param: (typeof STEP_PARAMS)[number];
  /** The golden step ID, e.g. `Task_Angebot`. */
  readonly from: string;
  /** The matched actual step ID, e.g. `angebot_erstellen`. */
  readonly to: string;
}

/**
 * A foreign-department reference to a hidden golden ID, rewritten to the matched actual ID in the
 * parity-only copy of the merged tree. The scored files are never changed.
 */
export interface AliasedForeignReference {
  readonly file: string;
  readonly range: SourceRange;
  /** The hidden golden reference text, e.g. `logistik.lager`. */
  readonly from: string;
  /** The matched actual reference text, e.g. `logistik.lagermitarbeiter`. */
  readonly to: string;
  readonly expected: ElementKey;
  readonly actual: ElementKey;
}

/**
 * A finding about a KPI (`measure`) or report of the evaluated department, left out of the parity
 * on its side. Such a finding is either about a statement the interview drafts (a
 * definition, C4V-KPI-001; a name or alias, C4V-KPI-008; the tool of a report, C4V-KPI-010), which
 * the binding `measures` and `reports` gates already score claim by claim (interview-score/6,
 * interview-d4/8), or about a data link the interview never drafts (C4V-KPI-002 and the
 * others; ADR-0017, update of 2026-11-28). Parity would count the first twice and the second
 * against the interview.
 */
export interface LeftOutKpiFinding {
  /** `expected`: the golden expectation; `merged`: the compared (merged or aliased) tree. */
  readonly side: "expected" | "merged";
  /** The evaluated department's KPI or report the finding is about. */
  readonly subject: ElementKey;
  readonly diagnostic: Diagnostic;
}

export interface FindingsParity {
  /** Findings of the (aliased) merged tree without a match in the independent expectation. */
  readonly introduced: readonly Diagnostic[];
  /** Expected findings without a match in the (aliased) merged tree. */
  readonly missing: readonly Diagnostic[];
  /** The disclosed population of foreign references rewritten for parity only, sorted. */
  readonly aliasedForeignReferences: readonly AliasedForeignReference[];
  /** The disclosed population of expected step-id params remapped through the step matches. */
  readonly remappedStepParams: readonly RemappedStepParam[];
  /** The disclosed population of findings about the department's KPIs and reports, left out. */
  readonly leftOutKpiFindings: readonly LeftOutKpiFinding[];
  /**
   * The disclosed population of value-stream findings (C4V-VS-*, spec 1.3), left out on both
   * sides: the scorer measures a process's place and follow-ups directly (`stages`, `followUps`,
   * interview-score/8), and a general interview asks about them only briefly, so an unplaced
   * process or a hint is no failure of the parity (ADR-0017 update 2026-12-06). Sorted.
   */
  readonly leftOutValueStreamFindings: readonly Diagnostic[];
  /** The tree the parity compared: the merged tree, or its aliased copy when references moved. */
  readonly parityFiles: FileSet;
}

const sameFinding = (a: Diagnostic, b: Diagnostic) =>
  a.code === b.code &&
  a.source?.file === b.source?.file &&
  a.params.reference === b.params.reference;

function offsetOf(text: string, line: number, character: number): number | undefined {
  let offset = 0;
  for (let current = 0; current < line; current++) {
    const next = text.indexOf("\n", offset);
    if (next < 0) return undefined;
    offset = next + 1;
  }
  const end = text.indexOf("\n", offset);
  const length = (end < 0 ? text.length : end) - offset;
  return character <= length ? offset + character : undefined;
}

/** A scorer step identity `<process key>/<step id>` (`interview-score.ts`), split. */
function splitStepIdentity(identity: string): { process: string; step: string } | undefined {
  const slash = identity.indexOf("/");
  return slash < 0
    ? undefined
    : { process: identity.slice(0, slash), step: identity.slice(slash + 1) };
}

/**
 * The expected findings with their step-id params rewritten through the step matches of their
 * `params.process`, and the original finding of every rewritten copy (so `missing` reports the
 * expected finding as authored). The process param itself is left to the delta's `renamedKeys`.
 */
function remapStepParams(
  expected: readonly Diagnostic[],
  steps: readonly IdentityMatching[],
): {
  readonly diagnostics: readonly Diagnostic[];
  readonly originals: ReadonlyMap<Diagnostic, Diagnostic>;
  readonly remapped: readonly RemappedStepParam[];
} {
  const byProcess = new Map<string, Map<string, string>>();
  for (const matching of steps)
    for (const match of matching.matches) {
      const from = splitStepIdentity(match.expected),
        to = splitStepIdentity(match.actual);
      if (!from || !to || !isElementKey(from.process, "process")) continue;
      const ids = byProcess.get(from.process) ?? new Map<string, string>();
      ids.set(from.step, to.step);
      byProcess.set(from.process, ids);
    }
  const originals = new Map<Diagnostic, Diagnostic>();
  const remapped: RemappedStepParam[] = [];
  const diagnostics = expected.map((d) => {
    const process = d.params.process;
    const ids = typeof process === "string" ? byProcess.get(process) : undefined;
    if (!ids || !isElementKey(process, "process")) return d;
    let params: Diagnostic["params"] | undefined;
    for (const param of STEP_PARAMS) {
      const from = d.params[param];
      const to = typeof from === "string" ? ids.get(from) : undefined;
      if (typeof from !== "string" || to === undefined || to === from) continue;
      params = { ...(params ?? d.params), [param]: to };
      remapped.push({ code: d.code, process, param, from, to });
    }
    if (!params) return d;
    const copy: Diagnostic = { ...d, params };
    originals.set(copy, d);
    return copy;
  });
  remapped.sort(
    (a, b) =>
      stableOrder(a.process, b.process) ||
      stableOrder(a.code, b.code) ||
      stableOrder(a.param, b.param) ||
      stableOrder(a.from, b.from) ||
      stableOrder(a.to, b.to),
  );
  return { diagnostics, originals, remapped };
}

/** The keys of the KPIs (`measure`) and reports a model declares in the department. */
function departmentKpis(model: CompanyModel, department: OrgKey): ElementKey[] {
  return allElements(model).flatMap((e) =>
    (e.kind === "measure" || e.kind === "report") && e.department === department ? [e.key] : [],
  );
}

/**
 * Leaves out of the parity the findings about a KPI or report of the evaluated department:
 * a finding whose target or a param is such a key of the golden or the merged tree (C4V-KPI-008
 * names the other measure of its pair as `otherMeasure`), and on the merged side an unresolved
 * reference (C4V-REF-001) outside the department, already unresolved in the controlled base, whose
 * text is the ID of a golden KPI or report of the department (another department's formula or
 * report naming a KPI the interview did not reproduce under its golden ID).
 */
function kpiFilter(input: {
  readonly own: string;
  readonly baseline: readonly Diagnostic[];
  readonly expectedKpis: readonly ElementKey[];
  readonly mergedKpis: readonly ElementKey[];
}) {
  const subjects = new Set<string>([...input.expectedKpis, ...input.mergedKpis]);
  const goldenIds = new Map<string, ElementKey>();
  for (const key of input.expectedKpis) {
    const parsed = parseElementKey(key);
    if (parsed) goldenIds.set(parsed.path, key);
  }
  const subjectOf = (d: Diagnostic, side: LeftOutKpiFinding["side"]): ElementKey | undefined => {
    if (d.target !== undefined && subjects.has(d.target)) return d.target;
    for (const name of Object.keys(d.params).sort(stableOrder)) {
      const value = d.params[name];
      if (typeof value === "string" && subjects.has(value) && isElementKey(value)) return value;
    }
    const reference = d.params.reference,
      file = d.source?.file;
    if (
      side !== "merged" ||
      d.code !== UNRESOLVED_REFERENCE ||
      typeof reference !== "string" ||
      !file ||
      file.startsWith(input.own) ||
      !input.baseline.some((b) => sameFinding(b, d))
    )
      return undefined;
    return goldenIds.get(reference);
  };
  return (diagnostics: readonly Diagnostic[], side: LeftOutKpiFinding["side"]) => {
    const kept: Diagnostic[] = [],
      leftOut: LeftOutKpiFinding[] = [];
    for (const diagnostic of diagnostics) {
      const subject = subjectOf(diagnostic, side);
      if (subject === undefined) kept.push(diagnostic);
      else leftOut.push({ side, subject, diagnostic });
    }
    return { kept, leftOut };
  };
}

const byLeftOut = (a: LeftOutKpiFinding, b: LeftOutKpiFinding) =>
  stableOrder(a.side, b.side) || compareDiagnostics(a.diagnostic, b.diagnostic);

/**
 * Findings parity of a merged interview result against the independent golden fixture (the
 * interview quality gates, `notes/offline-interview-workflow-scoring.md`).
 *
 * Other departments in the controlled base may reference IDs of the evaluated department that the
 * interview never shows (Muster: `role logistik.lager` and `calls ware_annehmen` in Einkauf). A
 * faithful result with other generated IDs leaves those references unresolved, and remapping
 * element keys cannot resolve a reference written in another department's file. So, for parity
 * only, an unresolved reference (C4V-REF-001) is rewritten to the matched actual ID when it lies outside the evaluated
 * department, was already unresolved in the controlled base (`baseline`), and its text is exactly
 * the path of a golden element that the scorer matched unambiguously to a differently named actual
 * element. The aliased copy is compiled again and compared; the rewrites are returned as their own
 * disclosed population. Anything else, own-department references included, stays a finding.
 *
 * Generated step IDs are remapped too, as the interview quality gates' matching rule says: before the delta, the
 * `step`/`fromStep`/`toStep` params of an expected finding are rewritten through the scorer's step
 * matches of its `params.process` (`matching.steps`), so a Medienbruch between the agent's own
 * steps of a renamed process matches the golden one. The rewrites are disclosed as
 * `remappedStepParams`; an unmatched step keeps its golden ID and its finding stays a difference.
 *
 * Findings about the department's KPIs and reports are left out on both sides: a finding
 * about a drafted statement (C4V-KPI-001, -008, -010) is already scored by the binding `measures`
 * and `reports` gates (interview-score/6, interview-d4/8), and one about a data link
 * (C4V-KPI-002 and the others) is the Expert's modelling, never drafted by the interview (ADR-0017,
 * update of 2026-11-28). A run without the golden's `measure umsatz` would otherwise miss its C4V-KPI-001/-002/-008 and introduce the
 * unresolved `umsatz` of Geschäftsführung's formula and report. The left-out findings are
 * disclosed as `leftOutKpiFindings`. Value-stream findings (C4V-VS-*) are left out on both sides
 * too, as `leftOutValueStreamFindings`: the `stages` and `followUps` populations score a process's
 * place and follow-ups (interview-score/8, ADR-0017 update 2026-12-06). Findings about documents
 * (C4V-DOC-*) are left out on both sides without a list: the interview neither writes a document nor hears
 * of one (ADR-0049 §8), so they say nothing about it. Every other finding is compared as before.
 */
export async function findingsParity(input: {
  readonly department: OrgKey;
  readonly expected: readonly Diagnostic[];
  readonly baseline: readonly Diagnostic[];
  readonly mergedFiles: FileSet;
  readonly merged: readonly Diagnostic[];
  /** The golden model and the merged tree's model: their KPIs and reports of the department. */
  readonly expectedModel: CompanyModel;
  readonly mergedModel: CompanyModel;
  readonly matches: readonly IdentityMatch[];
  /** The scorer's step matches per matched process (`matching.steps`). */
  readonly steps: readonly IdentityMatching[];
  readonly compile: (files: FileSet) => Promise<{ readonly diagnostics: readonly Diagnostic[] }>;
}): Promise<FindingsParity> {
  const renamedEntries: [ElementKey, ElementKey][] = [];
  const aliases = new Map<string, { to: string; expected: ElementKey; actual: ElementKey }[]>();
  for (const match of input.matches) {
    if (!isElementKey(match.expected) || !isElementKey(match.actual)) continue;
    renamedEntries.push([match.expected, match.actual]);
    const from = parseElementKey(match.expected),
      to = parseElementKey(match.actual);
    if (!from || !to || from.namespace !== to.namespace || from.path === to.path) continue;
    const list = aliases.get(from.path) ?? [];
    list.push({ to: to.path, expected: match.expected, actual: match.actual });
    aliases.set(from.path, list);
  }
  const renamedKeys: RenamedKeys = Object.fromEntries(renamedEntries);
  const own = `departments/${input.department.slice(4)}/`;
  const leaveOutKpis = kpiFilter({
    own,
    baseline: input.baseline,
    expectedKpis: departmentKpis(input.expectedModel, input.department),
    mergedKpis: departmentKpis(input.mergedModel, input.department),
  });
  const leaveOut = (diagnostics: readonly Diagnostic[], side: LeftOutKpiFinding["side"]) => {
    const rest: Diagnostic[] = [];
    const valueStream: Diagnostic[] = [];
    for (const d of diagnostics) {
      // An interview neither writes a document nor hears of one (ADR-0049 §8).
      if (isDocumentFinding(d)) continue;
      (d.code.startsWith(VALUE_STREAM_CODE) ? valueStream : rest).push(d);
    }
    return { ...leaveOutKpis(rest, side), valueStream };
  };
  const valueStreamOf = (...sides: readonly { readonly valueStream: readonly Diagnostic[] }[]) =>
    sides.flatMap((side) => side.valueStream).sort(compareDiagnostics);
  const expectedKept = leaveOut(input.expected, "expected"),
    mergedKept = leaveOut(input.merged, "merged");
  const expected = remapStepParams(expectedKept.kept, input.steps);
  const authored = (missing: readonly Diagnostic[]) =>
    missing.map((d) => expected.originals.get(d) ?? d);
  const direct = diagnosticsDelta(expected.diagnostics, mergedKept.kept, { renamedKeys });
  const unchanged: FindingsParity = {
    introduced: direct.introduced,
    missing: authored(direct.resolved),
    aliasedForeignReferences: [],
    remappedStepParams: expected.remapped,
    leftOutKpiFindings: [...expectedKept.leftOut, ...mergedKept.leftOut].sort(byLeftOut),
    leftOutValueStreamFindings: valueStreamOf(expectedKept, mergedKept),
    parityFiles: input.mergedFiles,
  };
  const rewrites: AliasedForeignReference[] = [];
  for (const d of direct.introduced) {
    const reference = d.params.reference,
      file = d.source?.file;
    if (d.code !== UNRESOLVED_REFERENCE || typeof reference !== "string" || !d.source || !file)
      continue;
    if (file.startsWith(own) || !input.baseline.some((b) => sameFinding(b, d))) continue;
    const alias = aliases.get(reference);
    if (alias?.length !== 1 || !alias[0]) continue;
    rewrites.push({ file, range: d.source.range, from: reference, ...alias[0] });
  }
  if (rewrites.length === 0) return unchanged;
  const files = new Map(input.mergedFiles);
  const applied: AliasedForeignReference[] = [];
  for (const path of [...new Set(rewrites.map((r) => r.file))].sort(stableOrder)) {
    let text = input.mergedFiles.get(path);
    if (text === undefined) continue;
    const located = rewrites
      .filter((r) => r.file === path)
      .map((r) => ({
        r,
        start: offsetOf(text ?? "", r.range.start.line, r.range.start.character),
        end: offsetOf(text ?? "", r.range.end.line, r.range.end.character),
      }))
      .filter(
        (x): x is { r: AliasedForeignReference; start: number; end: number } =>
          x.start !== undefined &&
          x.end !== undefined &&
          (text ?? "").slice(x.start, x.end) === x.r.from,
      )
      .sort((a, b) => b.start - a.start);
    let previous = Number.POSITIVE_INFINITY;
    for (const { r, start, end } of located) {
      if (end > previous) continue;
      text = text.slice(0, start) + r.to + text.slice(end);
      previous = start;
      applied.push(r);
    }
    files.set(path, text);
  }
  if (applied.length === 0) return unchanged;
  const aliased = leaveOut((await input.compile(files)).diagnostics, "merged");
  const parity = diagnosticsDelta(expected.diagnostics, aliased.kept, { renamedKeys });
  return {
    introduced: parity.introduced,
    missing: authored(parity.resolved),
    aliasedForeignReferences: applied.sort(
      (a, b) =>
        stableOrder(a.file, b.file) ||
        a.range.start.line - b.range.start.line ||
        a.range.start.character - b.range.start.character,
    ),
    remappedStepParams: expected.remapped,
    leftOutKpiFindings: [...expectedKept.leftOut, ...aliased.leftOut].sort(byLeftOut),
    leftOutValueStreamFindings: valueStreamOf(expectedKept, aliased),
    parityFiles: files,
  };
}
