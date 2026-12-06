import type { BpmnFiles, BpmnSequenceFlow } from "@c4visual/bpmn";
import type { CompileResult } from "@c4visual/engine";
import {
  allElements,
  fieldHolderDepartments,
  type InterviewOperation,
  isArchivedProcess,
  isElementKey,
  type ModelElement,
  type OrgKey,
  type Process,
  type ProcessDraftSummary,
  processJourney,
  type StepFlow,
} from "@c4visual/model";
import type { InterviewSessionOpenPoint } from "../session-types.ts";
import { bpmnFacts } from "./score-bpmn.ts";
import {
  type ClaimLayout,
  literalText,
  matchCandidates,
  type NamedCandidate,
  normalizedName,
  type ScoreFact,
  scoreFacts,
  stableOrder,
} from "./score-matching.ts";
import { type DeclaredTargets, scoreOperationShare } from "./score-operations.ts";

/**
 * /8: a process's place on the value streams (`stages`: process and stage) and its declared
 * follow-ups (`followUps`: process and follow-up), ADR-0017 update 2026-12-06, are two further
 * populations (`VALUE_STREAM_SCORE_CATEGORIES`). The other categories are unchanged.
 * /7: free-text share distinguishes equally named steps by planner ID.
 * /6: the department's KPIs (`measures`) and reports (`reports`) with their business
 * statements, and the fields of the data the key-user field exception (ADR-0041) opens to the
 * department (`fields`), are three further populations (`KPI_SCORE_CATEGORIES`); `measures` and
 * `reports` join the identity matching and `identityCoverage`. The 13 `SCORE_CATEGORIES` the
 * interview quality gates read are unchanged.
 * /5: a step performed by its own department (the interview's department lane for an
 * unknown performer) scores as no performer in `lanePerformers`.
 * /4: descriptions and usage purposes compare whitespace-collapsed (`literalText`).
 * /3: every category keeps its `unmatchedClaims` (the unmatched expected and actual claims
 * by field name, with aliased keys, and the differing fields of same-identity pairs).
 * /2: `integration.d4` is `applied_by_interview_d4` (/1 reports carry `"pending"`).
 */
export const INTERVIEW_SCORE_VERSION = "interview-score/8" as const;
export const SCORE_CATEGORIES = [
  "roles",
  "usages",
  "localSystems",
  "localInterfaces",
  "maintenance",
  "processes",
  "steps",
  "links",
  "lanePerformers",
  "order",
  "branches",
  "gatewayTypes",
  "branchLabels",
] as const;
/**
 * The populations of the focus „Kennzahlen und Berichte“: business statements only, never
 * a KPI's data links (the interview does not draft them, ADR-0017 update 2026-11-28). Their quality
 * gates are binding since interview-d4/8 (`notes/offline-interview-workflow-scoring.md`); since
 * interview-d4/9 their completeness gates bind only with the focus `kpis-and-reports`.
 */
export const KPI_SCORE_CATEGORIES = ["measures", "reports", "fields"] as const;
/**
 * The populations of the focus „Prozesskette und Übergaben“ (`value-stream`, ADR-0017 update
 * 2026-12-06): each stage an own process sits on, and each follow-up it declares (`triggers`).
 * Their completeness gates bind only with that focus (interview-d4/11).
 */
export const VALUE_STREAM_SCORE_CATEGORIES = ["stages", "followUps"] as const;
export const ALL_SCORE_CATEGORIES = [
  ...SCORE_CATEGORIES,
  ...KPI_SCORE_CATEGORIES,
  ...VALUE_STREAM_SCORE_CATEGORIES,
] as const;
export type ScoreCategory = (typeof ALL_SCORE_CATEGORIES)[number];
const layout = (fields: readonly string[], identity: readonly string[]): ClaimLayout => ({
  fields,
  identity,
});
/** The field names of each category's signature array, in the order `populations` writes them. */
export const CLAIM_LAYOUTS: Readonly<Record<ScoreCategory, ClaimLayout>> = {
  roles: layout(["key", "name", "count", "description"], ["key"]),
  usages: layout(["by", "target", "purpose"], ["by", "target"]),
  localSystems: layout(
    [
      "key",
      "name",
      "category",
      "vendor",
      "external",
      "supports",
      "level",
      "owner",
      "sites",
      "description",
    ],
    ["key"],
  ),
  localInterfaces: layout(
    [
      "key",
      "name",
      "source",
      "target",
      "bidirectional",
      "protocol",
      "format",
      "trigger",
      "middleware",
      "carries",
      "owner",
      "description",
    ],
    ["key"],
  ),
  maintenance: layout(["element", "department"], ["element"]),
  processes: layout(["key", "name", "category", "capabilities", "description"], ["key"]),
  steps: layout(["process", "step", "name", "manual", "description"], ["process", "step"]),
  links: layout(["process", "step", "field", "target"], ["process", "step", "field"]),
  lanePerformers: layout(["process", "step", "performer"], ["process", "step"]),
  order: layout(["process", "from", "to"], ["process", "from", "to"]),
  branches: layout(["process", "kind", "steps"], ["process", "kind"]),
  gatewayTypes: layout(["process", "anchor", "type"], ["process", "anchor"]),
  branchLabels: layout(["process", "gateway", "target", "label"], ["process", "gateway", "target"]),
  measures: layout(
    [
      "key",
      "name",
      "description",
      "unit",
      "direction",
      "target",
      "aliases",
      "caveats",
      "questions",
    ],
    ["key"],
  ),
  reports: layout(
    ["key", "name", "description", "system", "measures", "recipients", "trigger", "aliases"],
    ["key"],
  ),
  fields: layout(["key", "name", "description", "values", "aliases", "caveats"], ["key"]),
  stages: layout(["process", "stage"], ["process", "stage"]),
  followUps: layout(["process", "followUp"], ["process", "followUp"]),
};
export interface ScoringPopulation {
  readonly compiled: CompileResult;
  /** Parsed from exactly the files used for compiled; provenance is verified elsewhere. */
  readonly bpmn?: BpmnFiles;
  /** Retained canonical evidence, not inferred findings. May be absent for older runs. */
  readonly processSummaries?: readonly ProcessDraftSummary[];
  readonly openPoints?: readonly InterviewSessionOpenPoint[];
}
export interface InterviewScoringInput {
  readonly department: OrgKey;
  readonly expected: ScoringPopulation;
  readonly actual: ScoringPopulation;
  /** Complete active intent AFTER replacements, never concatenated historical tool calls. */
  readonly activeOperations: readonly InterviewOperation[];
  /**
   * The keys of the id-less declarations among `activeOperations`, read where they were planned
   * (`replayDeclaredTargets`). Without one, such a declaration is matched by name in the actual
   * model.
   */
  readonly declaredTargets?: DeclaredTargets;
  /** Raw caller-provided measurements only; no provider/currency inference. */
  readonly measurements?: Readonly<
    Partial<
      Record<
        | "turns"
        | "calls"
        | "inputTokens"
        | "cacheReadInputTokens"
        | "cacheCreationInputTokens"
        | "outputTokens"
        | "unknownCalls"
        | "callsWithoutKnownUsage",
        number
      >
    >
  >;
}
const json = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(json).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort(stableOrder)
      .map((k) => `${JSON.stringify(k)}:${json(Reflect.get(value, k))}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
};
const sorted = (items: readonly string[]) => [...new Set(items)].sort(stableOrder);
const literal = (value: string | undefined) => (value === undefined ? null : literalText(value));
const literals = (values: readonly string[]) => sorted(values.map(literalText));
/**
 * The department's roles, processes, KPIs, reports and local systems and interfaces. An archived
 * process (`lifecycle end_of_life`, #272) is no interview's work and is left out on both sides: a
 * model without one scores as before, so the version stays /8.
 */
function scopedElements(result: CompileResult, department: OrgKey): ModelElement[] {
  return allElements(result.model).filter((e) =>
    e.kind === "process"
      ? e.department === department && !isArchivedProcess(result.model, e)
      : e.kind === "role" || e.kind === "measure" || e.kind === "report"
        ? e.department === department
        : (e.kind === "system" || e.kind === "interface") &&
          e.provenance.local &&
          e.provenance.department === department,
  );
}
/**
 * The data holders (attribute groups, master data without groups, transaction data) whose fields
 * the key-user field exception (ADR-0041) opens to the department on this model.
 */
function fieldHolders(result: CompileResult, department: OrgKey): string[] {
  const id = department.slice(4);
  return allElements(result.model)
    .filter(
      (e) =>
        (e.kind === "attributeGroup" || e.kind === "masterData" || e.kind === "transactionData") &&
        fieldHolderDepartments(result.model, e.key).includes(id),
    )
    .map((e) => e.key);
}
/** The fields whose holder (the group they are declared in, else their object) is in scope. */
function scopedFields(result: CompileResult, holders: ReadonlySet<string>) {
  return allElements(result.model).flatMap((e) =>
    e.kind === "field" && holders.has(e.group ?? e.parent) ? [e] : [],
  );
}
/** A field matches by key, else by unique normalized name within the same object only. */
const namedField = (e: ReturnType<typeof scopedFields>[number]): NamedCandidate => ({
  id: e.key,
  kind: `field@${e.parent}`,
  name: e.name,
});
const named = (e: ModelElement): NamedCandidate => ({ id: e.key, kind: e.kind, name: e.name });
const stepId = (p: string, id: string) => `${p}/${id}`;
function reachable(flow: StepFlow, from: string, to: string): boolean {
  const seen = new Set<string>(),
    queue = [from];
  for (let node = queue.pop(); node !== undefined; node = queue.pop()) {
    if (seen.has(node)) continue;
    seen.add(node);
    for (const next of flow.successors[node] ?? []) {
      if (next === to) return true;
      queue.push(next);
    }
  }
  return false;
}
function populations(
  result: CompileResult,
  department: OrgKey,
  aliases: ReadonlyMap<string, string>,
  identities: ReadonlySet<string>,
  holders: ReadonlySet<string>,
  bpmnFiles?: BpmnFiles,
) {
  const facts: Record<ScoreCategory, ScoreFact[]> = {
    roles: [],
    usages: [],
    localSystems: [],
    localInterfaces: [],
    maintenance: [],
    processes: [],
    steps: [],
    links: [],
    lanePerformers: [],
    order: [],
    branches: [],
    gatewayTypes: [],
    branchLabels: [],
    measures: [],
    reports: [],
    fields: [],
    stages: [],
    followUps: [],
  };
  const bpmnSemantics: {
    process: string;
    status: "measured" | "not_run";
    reason?: string;
    cycleEdges?: readonly Pick<BpmnSequenceFlow, "id" | "source" | "target">[];
  }[] = [];
  const ref = (key: string) => aliases.get(key) ?? (identities.has(key) ? `unmatched:${key}` : key);
  const add = (category: ScoreCategory, id: string, claim: unknown) =>
    facts[category].push({ id, signature: json(claim) });
  const elements = scopedElements(result, department);
  const names = elements.map(named);
  const structural: {
    process: string;
    status: "dsl_linear" | "bpmn_flow" | "not_run";
    reason?: string;
  }[] = [];
  const coverage: {
    process: string;
    kind: "bpmn" | "dsl_only" | "missing_bpmn";
    total: number;
    mapped: readonly string[];
    unmapped: readonly string[];
    manual: readonly string[];
    manualBpmn: readonly string[] | null;
    mappedManualBpmn: readonly string[] | null;
    unmappedManualBpmn: readonly string[] | null;
    ratio: number | null;
  }[] = [];
  for (const e of elements) {
    const key = ref(e.key),
      name = normalizedName(e.name);
    if (e.kind === "role")
      add("roles", e.key, [key, name, e.count ?? null, literal(e.description)]);
    if (e.kind === "system")
      add("localSystems", e.key, [
        key,
        name,
        e.category ?? null,
        e.vendor ?? null,
        e.external,
        sorted(e.supports.map(ref)),
        e.level,
        e.owner ? ref(e.owner) : null,
        sorted(e.sites.map(ref)),
        literal(e.description),
      ]);
    if (e.kind === "interface")
      add("localInterfaces", e.key, [
        key,
        name,
        ref(e.source),
        ref(e.target),
        e.bidirectional,
        e.protocol ?? null,
        e.format ?? null,
        e.trigger ?? null,
        e.middleware ? ref(e.middleware) : null,
        sorted(e.carries.map(ref)),
        e.owner ? ref(e.owner) : null,
        literal(e.description),
      ]);
    // Business statements only: a KPI's data links (`from`, `aggregation`, `time`, `overTime`,
    // `by`, `where`, `formula`, a unit path) are not the interview's to draft (ADR-0017).
    if (e.kind === "measure")
      add("measures", e.key, [
        key,
        name,
        literal(e.description),
        e.unit === undefined ? null : literalText(e.unit),
        e.direction ?? null,
        literal(e.targetValue),
        literals(e.aliases),
        literals(e.caveats),
        literals(e.questions),
      ]);
    if (e.kind === "report")
      add("reports", e.key, [
        key,
        name,
        literal(e.description),
        e.system ? ref(e.system) : null,
        sorted(e.measures.map(ref)),
        sorted(e.recipients.map(ref)),
        e.trigger === undefined
          ? null
          : e.trigger.kind === "schedule"
            ? ["schedule", literalText(e.trigger.schedule)]
            : [e.trigger.kind],
        literals(e.aliases),
      ]);
    if (e.kind !== "process") continue;
    add("processes", e.key, [
      key,
      name,
      e.category ?? null,
      sorted(e.capabilities.map(ref)),
      literal(e.description),
    ]);
    // The process's place and declared follow-ups (ADR-0043): the stages are catalog keys, a
    // follow-up may be another department's process (both compared by key).
    for (const stage of e.stages) add("stages", `${e.key}/${stage}`, [key, ref(stage)]);
    for (const followUp of e.triggers)
      add("followUps", `${e.key}/${followUp}`, [key, ref(followUp)]);
    const measured = e.bpmnFile ? bpmnFacts(e, bpmnFiles?.get(e.bpmnFile), ref) : null;
    const unsupportedCycle =
      measured?.state.status === "not_run" && measured.state.reason === "unsupported_cycle";
    if (measured) {
      facts.gatewayTypes.push(...measured.gatewayTypes);
      facts.branchLabels.push(...measured.branchLabels);
      bpmnSemantics.push({ process: e.key, ...measured.state });
    }
    const sequence = result.stepSequences[e.key],
      journey = processJourney(result.model, e, sequence);
    for (const step of e.steps) {
      const id = stepId(e.key, step.id),
        canonical = ref(id);
      add("steps", id, [
        key,
        canonical,
        normalizedName(step.name ?? ""),
        step.manual,
        literal(step.description),
      ]);
      if (step.system) add("links", `${id}/system`, [key, canonical, "system", ref(step.system)]);
      for (const field of ["reads", "writes", "via"] as const)
        for (const target of sorted(step[field]))
          add("links", `${id}/${field}/${target}`, [key, canonical, field, ref(target)]);
    }
    // The department as a step's performer is the unknown-performer fallback (the department
    // lane): it equals no performer (the quality gates' interpretation note, interview-score/5).
    for (const step of journey.steps)
      add("lanePerformers", stepId(e.key, step.id), [
        key,
        ref(stepId(e.key, step.id)),
        step.performer && step.performer !== department ? ref(step.performer) : null,
      ]);
    const ids = sorted(e.steps.map((s) => s.id)),
      flow = sequence?.flow;
    const invalidFlow =
      e.bpmnFile &&
      (unsupportedCycle ||
        !flow ||
        flow.unreached.length > 0 ||
        new Set(Object.values(flow.pools)).size !== 1);
    if (invalidFlow)
      structural.push({
        process: e.key,
        status: "not_run",
        reason: unsupportedCycle
          ? "unsupported_cycle"
          : !flow
            ? "missing_flow"
            : "unreached_or_multiple_pools",
      });
    else {
      structural.push({ process: e.key, status: e.bpmnFile ? "bpmn_flow" : "dsl_linear" });
      const sourceOrder = e.steps.map((s) => s.id);
      for (const from of ids)
        for (const to of ids) {
          if (from === to) continue;
          const reaches = flow
            ? reachable(flow, from, to)
            : sourceOrder.indexOf(from) < sourceOrder.indexOf(to);
          if (reaches)
            add("order", `${e.key}/${from}->${to}`, [
              key,
              ref(stepId(e.key, from)),
              ref(stepId(e.key, to)),
            ]);
          else if (stableOrder(from, to) < 0 && flow && !reachable(flow, to, from))
            add("branches", `${e.key}/${from}||${to}`, [
              key,
              "separate",
              sorted([ref(stepId(e.key, from)), ref(stepId(e.key, to))]),
            ]);
        }
      if (flow)
        for (const [node, targets] of Object.entries(flow.successors)) {
          if (targets.length < 2) continue;
          const arms = targets.map((target) =>
            ids
              .filter((id) => id === target || reachable(flow, target, id))
              .map((id) => ref(stepId(e.key, id)))
              .sort(stableOrder),
          );
          add("branches", `${e.key}/split/${node}`, [
            key,
            "fanout",
            arms.map(json).sort(stableOrder),
          ]);
        }
    }
    const bpmn = result.bpmnCoverage.find((c) => c.process === e.key),
      manual = e.steps
        .filter((s) => s.manual)
        .map((s) => s.id)
        .sort(stableOrder);
    const parsed = e.bpmnFile ? bpmnFiles?.get(e.bpmnFile) : undefined;
    const manualBpmn = parsed?.ok
      ? parsed.document.flowNodes
          .filter((n) => n.type === "bpmn:ManualTask")
          .map((n) => n.id)
          .sort(stableOrder)
      : null;
    coverage.push({
      process: e.key,
      kind: bpmn ? "bpmn" : e.bpmnFile ? "missing_bpmn" : "dsl_only",
      total: bpmn?.total ?? e.steps.length,
      mapped: bpmn ? sorted(bpmn.mapped) : e.bpmnFile ? [] : ids,
      unmapped: bpmn ? sorted(bpmn.unmapped) : [],
      manual,
      manualBpmn,
      mappedManualBpmn: manualBpmn?.filter((id) => bpmn?.mapped.includes(id)) ?? null,
      unmappedManualBpmn: manualBpmn?.filter((id) => !bpmn?.mapped.includes(id)) ?? null,
      ratio: bpmn ? (bpmn.total === 0 ? null : bpmn.mapped.length / bpmn.total) : null,
    });
  }
  for (const e of allElements(result.model)) {
    if (
      (e.kind === "department" && e.key === department) ||
      (e.kind === "role" && e.department === department)
    )
      for (const use of e.uses)
        add("usages", `${e.key}/${use.target}/${literal(use.purpose) ?? ""}`, [
          ref(e.key),
          ref(use.target),
          literal(use.purpose),
        ]);
    if (
      (e.kind === "masterData" || e.kind === "attributeGroup") &&
      e.maintainedBy.includes(department)
    )
      add("maintenance", e.key, [ref(e.key), department]);
  }
  // The fields of the data ADR-0041 opens to the department: what a key user may state (name, meaning,
  // code list, aliases, caveats), never `type`, `key`, `unit` or `references`, which stay with IT.
  for (const field of scopedFields(result, holders))
    add("fields", field.key, [
      ref(field.key),
      normalizedName(field.name),
      literal(field.description),
      field.values.map((v) => [
        literalText(v.code),
        v.label === undefined ? null : literalText(v.label),
      ]),
      literals(field.aliases),
      literals(field.caveats),
    ]);
  return {
    facts,
    bpmnSemantics,
    names,
    structural: structural.sort((a, b) => stableOrder(a.process, b.process)),
    coverage: coverage.sort((a, b) => stableOrder(a.process, b.process)),
  };
}
/**
 * The literal claims one department's populations compare (role, local system/interface, process
 * and step descriptions; department and role usage purposes; since /6 a KPI's description, unit,
 * target, aliases, caveats and questions, a report's description, rhythm and aliases, and an ADR-0041
 * field's description, code labels, aliases and caveats), in their `literalText` form. Every one
 * of the golden's appears verbatim in its persona's answers.
 */
export function scoredLiterals(result: CompileResult, department: OrgKey): string[] {
  const values: (string | undefined)[] = [];
  for (const e of scopedElements(result, department)) {
    if (e.kind === "role" || e.kind === "system" || e.kind === "interface")
      values.push(e.description);
    if (e.kind === "process") values.push(e.description, ...e.steps.map((s) => s.description));
    if (e.kind === "measure")
      values.push(e.description, e.unit, e.targetValue, ...e.aliases, ...e.caveats, ...e.questions);
    if (e.kind === "report")
      values.push(
        e.description,
        e.trigger?.kind === "schedule" ? e.trigger.schedule : undefined,
        ...e.aliases,
      );
  }
  for (const field of scopedFields(result, new Set(fieldHolders(result, department))))
    values.push(
      field.description,
      ...field.values.map((v) => v.label),
      ...field.aliases,
      ...field.caveats,
    );
  for (const e of allElements(result.model))
    if (
      (e.kind === "department" && e.key === department) ||
      (e.kind === "role" && e.department === department)
    )
      values.push(...e.uses.map((use) => use.purpose));
  return sorted(values.flatMap((v) => (v === undefined ? [] : [literalText(v)])));
}
/** Private offline measurement only: the caller owns compilation and trusted provenance. */
export function scoreInterview(input: InterviewScoringInput) {
  if (!isElementKey(input.department, "org")) throw new Error("Invalid scoring department");
  if (input.expected.compiled.model.elements[input.department]?.kind !== "department")
    throw new Error("Expected scoring department is missing");
  const actualDepartment = input.actual.compiled.model.elements[input.department];
  if (actualDepartment && actualDepartment.kind !== "department")
    throw new Error("Invalid actual scoring department");
  const expectedElements = scopedElements(input.expected.compiled, input.department),
    actualElements = scopedElements(input.actual.compiled, input.department);
  const elements = matchCandidates(expectedElements.map(named), actualElements.map(named));
  // One field scope for both sides: the ADR-0041 holders on either side, so a field that only one side
  // opens (its process writes the data on that side alone) is a claim missing on the other.
  const holders = new Set([
    ...fieldHolders(input.expected.compiled, input.department),
    ...fieldHolders(input.actual.compiled, input.department),
  ]);
  const expectedFields = scopedFields(input.expected.compiled, holders),
    actualFields = scopedFields(input.actual.compiled, holders);
  const fields = matchCandidates(expectedFields.map(namedField), actualFields.map(namedField));
  const aliases = new Map(
    [...elements.matches, ...fields.matches].map((m) => [m.actual, m.expected]),
  );
  const identities = new Set([
    ...actualElements.map((e) => e.key as string),
    ...actualFields.map((e) => e.key as string),
  ]);
  const stepMatches: ReturnType<typeof matchCandidates>[] = [];
  for (const match of elements.matches) {
    const expected = input.expected.compiled.model.elements[match.expected as Process["key"]],
      actual = input.actual.compiled.model.elements[match.actual as Process["key"]];
    if (expected?.kind !== "process" || actual?.kind !== "process") continue;
    // Put steps in their matched process's identity space, then match exact ids / unique names.
    const e = expected.steps.map((s) => ({
      id: stepId(expected.key, s.id),
      kind: "step",
      name: s.name ?? "",
    }));
    const a = actual.steps.map((s) => ({
      id: stepId(expected.key, s.id),
      kind: "step",
      name: s.name ?? "",
    }));
    const matched = matchCandidates(e, a);
    const realActual = (id: string) => stepId(actual.key, id.slice(expected.key.length + 1));
    stepMatches.push({
      ...matched,
      matches: matched.matches.map((m) => ({ ...m, actual: realActual(m.actual) })),
      ambiguities: matched.ambiguities.map((a) => ({ ...a, actual: a.actual.map(realActual) })),
      unmatchedActual: matched.unmatchedActual.map(realActual),
    });
    for (const m of matched.matches)
      aliases.set(stepId(actual.key, m.actual.slice(expected.key.length + 1)), m.expected);
  }
  for (const p of actualElements)
    if (p.kind === "process") for (const s of p.steps) identities.add(stepId(p.key, s.id));
  const left = populations(
    input.expected.compiled,
    input.department,
    new Map(),
    new Set(),
    holders,
    input.expected.bpmn,
  );
  const right = populations(
    input.actual.compiled,
    input.department,
    aliases,
    identities,
    holders,
    input.actual.bpmn,
  );
  const measurements = input.measurements ?? {};
  for (const value of Object.values(measurements))
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error("Invalid raw scoring measurement");
  const identityCategories = [
    "roles",
    "localSystems",
    "localInterfaces",
    "processes",
    "steps",
    "measures",
    "reports",
  ] as const;
  const identityFacts = (facts: readonly ScoreFact[]) =>
    facts.map((f) => ({
      id: f.id,
      signature: String((JSON.parse(f.signature) as unknown[])[f.id.includes("/") ? 1 : 0]),
    }));
  const orderedEvidence = (population: ScoringPopulation) => ({
    openPoints: [...(population.openPoints ?? [])].sort((a, b) => stableOrder(json(a), json(b))),
    processSummaries: [...(population.processSummaries ?? [])]
      .map((s) => ({
        ...s,
        openPoints: [...s.openPoints].sort((a, b) => stableOrder(json(a), json(b))),
      }))
      .sort((a, b) => stableOrder(a.process, b.process)),
    evidenceStatus: population.processSummaries === undefined ? "not_supplied" : "supplied",
  });
  return {
    version: INTERVIEW_SCORE_VERSION,
    department: input.department,
    categories: Object.fromEntries(
      ALL_SCORE_CATEGORIES.map((c) => [
        c,
        scoreFacts(left.facts[c], right.facts[c], CLAIM_LAYOUTS[c]),
      ]),
    ) as Record<ScoreCategory, ReturnType<typeof scoreFacts>>,
    matching: { elements, steps: stepMatches, fields },
    structure: {
      expected: left.structural,
      actual: right.structural,
      bpmn: { expected: left.bpmnSemantics, actual: right.bpmnSemantics },
      executableConditions: "not_run" as const,
    },
    coverage: { expected: left.coverage, actual: right.coverage },
    identityCoverage: Object.fromEntries(
      identityCategories.map((c) => [
        c,
        scoreFacts(identityFacts(left.facts[c]), identityFacts(right.facts[c])),
      ]),
    ),
    freeText: scoreOperationShare(
      input.activeOperations,
      input.actual.compiled.model,
      input.department,
      input.declaredTargets,
    ),
    evidence: { expected: orderedEvidence(input.expected), actual: orderedEvidence(input.actual) },
    measurements: Object.fromEntries(
      Object.entries(measurements).sort(([a], [b]) => stableOrder(a, b)),
    ),
    integration: {
      workflow: "not_run",
      provenance: "not_run",
      authorization: "not_run",
      gate: "not_run",
      findingsParityAfterMerge: "not_run",
      realModelQuality: "not_run",
      d4: "applied_by_interview_d4",
    } as const,
  };
}
