import {
  compareElementKeys,
  type DataKey,
  type DocumentKey,
  type ElementKey,
  type LandscapeKey,
  type OrgKey,
  type ProcessKey,
  type StageKey,
  type ValueStreamKey,
} from "../keys";
import { type CompanyModel, propertyScaleOf } from "../model";
import {
  activeProcesses,
  isApprovedProcess,
  processOwner,
  processReviewStatus,
} from "../portfolio";
import type { ModelDocument } from "../types/document";
import type { Process } from "../types/process";
import { documentFacts } from "./document-facts";
import { documentsByElement } from "./documents";
import { type ProcessRuleContext, relatedData, type StepSequences } from "./journey";
import { type ProcessHandOffs, processHandOffs, valueStreamsInOrder } from "./process-handoffs";
import { factChain } from "./semantic-model";
import { type DataWay, type WorkProblem, workProblems } from "./value-stream-problems";
import { instructionWarningsOf, processesWithoutInstruction } from "./work-instructions";

// What helps a value stream next (#727, #826): at most three real problems, chosen by fixed rules, and where each of its processes stands, in six checks. An entry
// that is missing is no problem; how many are is said beside them. It neither reads nor changes the maturity score. Pure and deterministic: the same input gives
// the same steps; no clock, no text for people.

/** The checks of a process, in the order in which it gets there. */
export const NEXT_STEP_CHECKS = [
  "described",
  "responsible",
  "agreed",
  "instruction",
  "instructionApproved",
  "stillRight",
] as const;
export type NextStepCheck = (typeof NEXT_STEP_CHECKS)[number];

/** `unknown`: what it rests on could not be loaded. It counts as neither met nor open. */
export type NextStepCheckState = "met" | "open" | "notApplicable" | "unknown";

/**
 * Why a check is not judged by itself: the instruction lies in another system (`elsewhere`), there is none yet (`noInstruction`), the department is never
 * told about missing ones, so instructions are not judged there, also one it has (`notChecked`), or the company has words of its own for the review status (`ownStatusWords`).
 */
export type NextStepReason = "elsewhere" | "noInstruction" | "notChecked" | "ownStatusWords";

/**
 * The rules in their order: what was right and is no longer; data handed over by hand; local tools that wait for a review, and data nothing brings to
 * where it is needed; a missing instruction; a stage nobody works on.
 */
export const NEXT_STEP_RULES = [
  "instructionChanged",
  "reportOpen",
  "rework",
  "handover",
  "localTool",
  "undelivered",
  "writeInstruction",
  "placeProcess",
] as const;
export type NextStepRule = (typeof NEXT_STEP_RULES)[number];

/** How the text of a document stands, as the app knows it. */
export interface DocumentStanding {
  /** `proposed`: a proposal waits that adds or changes it. */
  readonly state: "approved" | "taken-over" | "proposed";
  /** A step or system it describes is another one since. */
  readonly changed: boolean;
}

/** The open reports of readers at a process, one of its steps or a document: how many and the day of the last one, which is all a reader is told (ADR-0052). */
export interface OpenReports {
  readonly step?: string | undefined;
  readonly count: number;
  /** `2027-03-03`. */
  readonly latest: string;
}

export interface NextStepsInput extends ProcessRuleContext {
  /** By document; left out: they could not be loaded. A document that is not in it has no text that can be read. */
  readonly documents?: ReadonlyMap<DocumentKey, DocumentStanding>;
  /** By element, a step's under its process; left out: not known. */
  readonly reports?: ReadonlyMap<ElementKey, readonly OpenReports[]>;
  /** The marks ({@link NextStep.marks}) of steps somebody has put aside. */
  readonly putAside?: ReadonlySet<string>;
}

export interface ProcessStanding {
  readonly process: ProcessKey;
  readonly department: OrgKey;
  readonly stage: StageKey;
  readonly checks: Readonly<Record<NextStepCheck, NextStepCheckState>>;
  /** Of every check that is `notApplicable`, and of an approval that is `open` because there is nothing to approve. Checks with the same reason are one matter. */
  readonly reasons: Readonly<Partial<Record<NextStepCheck, NextStepReason>>>;
  /** No check is open and none is unknown. */
  readonly complete: boolean;
}

/** One place a step is about. */
export interface NextStepPlace {
  /** Missing for a stage without a process. */
  readonly process?: ProcessKey;
  readonly stage: StageKey;
  /** The step of the process where it shows, by its id. */
  readonly step?: string;
  /** The instruction it is about. */
  readonly document?: DocumentKey;
  /** The local tool that waits for its review. */
  readonly tool?: LandscapeKey;
  /** Whose it is; missing: IT's alone. */
  readonly department?: OrgKey;
}

/** One thing to do. What has the same cause, or is the same for several places, is one step. */
export interface NextStep {
  readonly rule: NextStepRule;
  /** At least one, in the order of the flow. */
  readonly places: readonly NextStepPlace[];
  /** `handover` and `undelivered`: which data goes from where to where. */
  readonly ways: readonly DataWay[];
  /** `handover`: what else one of its systems should get and no interface brings. */
  readonly besides: readonly DataWay[];
  /** `handover`: the local tool the data goes into or comes out of. */
  readonly tool?: LandscapeKey;
  /**
   * What the step rests on, at least one per finding. A mark changes when that does, so that a step that was put aside comes back, and one that has got
   * more to it comes back with what is new; that something is gone brings nothing back. Holds keys, digests, numbers and days, no names.
   */
  readonly marks: readonly string[];
}

/** What is not entered yet, and at how many processes. */
export interface MissingEntries {
  readonly described: number;
  readonly responsible: number;
  /** Without those that are to be reworked: that is a step. */
  readonly agreed: number;
  /** Those whose instruction is here and not approved. */
  readonly instructionApproved: number;
}

export interface NextSteps {
  /** In the order of the stages and, within one, of the flow. */
  readonly processes: readonly ProcessStanding[];
  /** The stages without a process, in their order. */
  readonly emptyStages: readonly StageKey[];
  /** At most {@link MAX_NEXT_STEPS}. */
  readonly steps: readonly NextStep[];
  /** The others that are not put aside, in the same order. */
  readonly more: readonly NextStep[];
  readonly missing: MissingEntries;
  /** How many steps are put aside just now. */
  readonly putAside: number;
  /**
   * What is to be remembered of {@link NextStepsInput.putAside} from now on: without what is settled, as far as that is known, so that it is a new one should
   * it come up again; and of reports what is open now, so that the next one is noticed when some have been answered.
   */
  readonly kept: readonly string[];
  /** What nobody could load: the standing of the instructions, the reports, or both. */
  readonly unknown: boolean;
}

export const MAX_NEXT_STEPS = 3;

/** `undefined` when the model has no such value stream. */
export function valueStreamNextSteps(
  model: CompanyModel,
  valueStream: ValueStreamKey,
  input: NextStepsInput = {},
): NextSteps | undefined {
  const stream = valueStreamsInOrder(model).find((entry) => entry.valueStream.key === valueStream);
  if (stream === undefined) return undefined;
  const handOffs = processHandOffs(model);
  const documents = documentsByElement(model);
  const without = new Set(processesWithoutInstruction(model).map(({ process }) => process));
  const facts: Facts[] = [];
  const emptyStages: StageKey[] = [];
  for (const { key: stage } of stream.stages) {
    const placed = activeProcesses(model).filter((process) =>
      handOffs[process.key]?.places.some((place) => place.stage === stage),
    );
    if (placed.length === 0) emptyStages.push(stage);
    for (const process of inFlow(placed, handOffs)) {
      const hasInstruction = !without.has(process.key);
      facts.push(factsOf(model, process, { stage, hasInstruction }, documents, input));
    }
  }

  const stageOf = new Map(facts.map(({ process, standing }) => [process, standing.stage]));
  const findings = [
    ...facts.flatMap((one) => brokenOf(model, one, input)),
    ...workProblems(
      model,
      facts.map(({ process }) => process),
      input,
    ).map((problem) => problemOf(problem, stageOf.get(problem.process) as StageKey)),
    ...facts
      .filter(({ standing }) => standing.checks.instruction === "open")
      .map((one) => findingAt("writeInstruction", one)),
    ...emptyStages.map(
      (stage): Finding => ({
        ...{ rule: "placeProcess", cause: "", place: { stage } },
        mark: `placeProcess ${stage}`,
      }),
    ),
  ];
  // One text may be the instruction of several processes: seeing to it once is enough.
  const marks = new Set<string>();
  const once = findings.filter(({ mark }) => !marks.has(mark) && marks.add(mark) !== undefined);
  const putAside = [...(input.putAside ?? [])];
  const isAside = ({ mark, more = [], reports }: Finding) =>
    reports === undefined
      ? [mark, ...more].every((one) => input.putAside?.has(one) === true)
      : putAside.some((one) => coversReports(one, reports) === true);
  const open = once.filter((finding) => !isAside(finding));
  const steps = stepsOf(model, open);
  // A place that is shown is not put aside as well: one more report there says the same as those before it.
  const shown = new Set(open.map(saidBy));
  const aside = once.filter((finding) => isAside(finding) && !shown.has(saidBy(finding)));
  const missing = (check: NextStepCheck) =>
    facts.filter(
      ({ standing: { checks, reasons }, status }) =>
        checks[check] === "open" &&
        reasons[check] === undefined &&
        !(check === "agreed" && status === "rework"),
    ).length;
  // Also beside something that is known to be open: what is missing here may be of steps that were put aside.
  const unknown = facts.some(
    ({ standing: { checks, reasons }, texts }) =>
      Object.values(checks).includes("unknown") ||
      input.reports === undefined ||
      (reasons.instruction !== "notChecked" &&
        texts.some(({ standing }) => standing === undefined)),
  );
  // Data that a step of its own says is missing is missing still.
  const alive = new Set([
    ...once.flatMap(marksOf),
    ...once.flatMap(({ rule, way }) =>
      rule === "undelivered" && way !== undefined ? [besidesMark(way)] : [],
    ),
  ]);
  const kept = putAside.flatMap((mark) => {
    if (!mark.startsWith("reportOpen ")) return unknown || alive.has(mark) ? [mark] : [];
    if (input.reports === undefined) return [mark];
    const now = once.find(
      ({ reports }) => reports !== undefined && coversReports(mark, reports) !== undefined,
    );
    return now === undefined ? [] : [isAside(now) ? now.mark : mark];
  });
  return {
    processes: facts.map(({ standing }) => standing),
    emptyStages,
    steps: steps.slice(0, MAX_NEXT_STEPS),
    more: steps.slice(MAX_NEXT_STEPS),
    missing: {
      described: missing("described"),
      responsible: missing("responsible"),
      agreed: missing("agreed"),
      instructionApproved: missing("instructionApproved"),
    },
    putAside: stepsOf(model, aside).length,
    kept: [...new Set(kept)],
    unknown,
  };
}

/** One thing that was found, at one place. */
interface Finding {
  readonly rule: NextStepRule;
  /** Those of one rule with the same cause are one step. */
  readonly cause: string;
  readonly place: NextStepPlace;
  readonly way?: DataWay;
  /** What the step reads where the way leads. */
  readonly reads?: readonly DataKey[];
  readonly besides?: readonly DataWay[];
  readonly tool?: LandscapeKey;
  /** What tells it from every other one. */
  readonly mark: string;
  /** What else it rests on, each by itself, so that only what comes along is something new (#983). It is put aside when all of them are. */
  readonly more?: readonly string[];
  /** `reportOpen`: put aside is what is no more than what was put aside ({@link coversReports}). */
  readonly reports?: ReportsAt;
}

type ReportsAt = OpenReports & { readonly at: ElementKey };

const marksOf = ({ mark, more = [] }: Finding): string[] => [mark, ...more];

/** What a person reads of it. */
const saidBy = ({ rule, place, way }: Finding) => JSON.stringify([rule, place, way]);

/** By rule; within one, the cause that comes first in the flow. */
function stepsOf(model: CompanyModel, findings: readonly Finding[]): NextStep[] {
  const steps = new Map<string, Finding[]>();
  for (const rule of NEXT_STEP_RULES)
    for (const finding of findings)
      if (finding.rule === rule) {
        const key = `${rule} ${finding.cause}`;
        const known = steps.get(key);
        if (known === undefined) steps.set(key, [finding]);
        else known.push(finding);
      }
  return [...steps.values()].map((all) => {
    const [{ rule, tool }] = all as [Finding];
    const ways = distinct(all.flatMap(({ way }) => way ?? []));
    const readsOf = (one: DataWay) =>
      new Set(
        all.flatMap(({ way, reads = [] }) =>
          way?.data === one.data && way.from === one.from && way.to === one.to ? reads : [],
        ),
      );
    return {
      ...{ rule, places: distinct(all.map(({ place }) => place)) },
      ways: withoutLines(model, withoutRepeats(model, ways, readsOf)),
      besides: withoutRepeats(
        model,
        all.flatMap(({ besides = [] }) => besides),
      ),
      ...(tool === undefined ? {} : { tool }),
      marks: all.flatMap(marksOf),
    };
  });
}

/**
 * A whole object and its parts on the way into the same system are the same thing said twice. The object is enough where nothing of it is there: a step reads
 * the whole of it, or every part of it is missing. Otherwise it only stands for the parts that are read, and these are named; so they are when they come from
 * different systems, which the object cannot say. Where neither says everything, both stay. `readsOf`: what the steps read there, or what is carried there by hand; left out:
 * nothing is there.
 */
function withoutRepeats(
  model: CompanyModel,
  ways: readonly DataWay[],
  readsOf?: (way: DataWay) => ReadonlySet<DataKey>,
): DataWay[] {
  const repeated = ways.flatMap((whole) => {
    const parts = relatedData(model)(whole.data).filter((key) => key !== whole.data);
    const named = ways.filter(
      ({ data, from, to }) =>
        // A part that comes from elsewhere than the object is another way, unless nobody can say where the object comes from.
        to === whole.to &&
        parts.includes(data) &&
        (from === whole.from || whole.from === undefined),
    );
    if (model.elements[whole.data]?.kind !== "masterData" || named.length === 0) return [];
    const reads = readsOf?.(whole);
    const isNamed = (part: DataKey) => named.some(({ data }) => data === part);
    if (reads === undefined) return named;
    const isNothingThere =
      reads.has(whole.data) || parts.every((part) => reads.has(part) || isNamed(part));
    if (isNothingThere && whole.from !== undefined) return named;
    return parts.every(isNamed) || [...reads].every(isNamed) ? [whole] : [];
  });
  return ways.filter((way) => !repeated.includes(way));
}

/** A line comes along with its header on the same way: the header is enough (#938). */
function withoutLines(model: CompanyModel, ways: readonly DataWay[]): DataWay[] {
  const headersOf = ({ data }: DataWay) => factChain(model, data).slice(1);
  return ways.filter(
    (way, at) =>
      !ways.some(
        (header, before) =>
          header.to === way.to &&
          header.from === way.from &&
          headersOf(way).includes(header.data) &&
          // Of a circle, the first one stays.
          (before < at || !headersOf(header).includes(way.data)),
      ),
  );
}

/** Built the same way, equal ones have the same text. */
const distinct = <T>(all: readonly T[]): T[] => [
  ...new Map(all.map((one) => [JSON.stringify(one), one])).values(),
];

/** What one process shows, and what its step needs of it. */
interface Facts {
  readonly process: Process;
  readonly standing: ProcessStanding;
  /** Its instructions whose text is here, by key. */
  readonly texts: readonly Text[];
  /** What readers have reported: at the process, a step of it or one of its instructions. */
  readonly reported: readonly ReportsAt[];
  readonly status: string | undefined;
}

interface Text {
  readonly document: ModelDocument;
  readonly standing: DocumentStanding | undefined;
}

function factsOf(
  model: CompanyModel,
  process: Process,
  { stage, hasInstruction }: { readonly stage: StageKey; readonly hasInstruction: boolean },
  documents: ReturnType<typeof documentsByElement>,
  input: NextStepsInput,
): Facts {
  // Those `processesWithoutInstruction` counts: of the process, of its steps, and of a process one of its steps calls.
  const described = [process.key, ...process.steps.flatMap(({ calls }) => calls ?? [])];
  const keys = new Set(
    described.flatMap((key) => (documents[key] ?? []).map((one) => one.document)),
  );
  const instructions = [...keys].sort(compareElementKeys).flatMap((key) => {
    const document = model.elements[key];
    return document?.documentKind === "work_instruction" ? [document] : [];
  });
  // One that lies in another system is judged there.
  const texts = instructions
    .filter(({ url }) => url === undefined)
    .map((document): Text => ({ document, standing: input.documents?.get(document.key) }));
  const reported = [process.key, ...instructions.map(({ key }) => key)].flatMap((at) =>
    (input.reports?.get(at) ?? []).map((open) => ({ ...open, at })),
  );
  const { checks, reasons } = checksOf(
    model,
    process,
    hasInstruction,
    texts,
    reported.length > 0,
    input,
  );
  return {
    ...{ process, texts, reported, status: processReviewStatus(model, process) },
    standing: {
      ...{ process: process.key, department: process.department, stage, checks, reasons },
      complete: !Object.values(checks).some((state) => state === "open" || state === "unknown"),
    },
  };
}

function checksOf(
  model: CompanyModel,
  process: Process,
  hasInstruction: boolean,
  texts: readonly Text[],
  isReported: boolean,
  input: NextStepsInput,
): Pick<ProcessStanding, "checks" | "reasons"> {
  const state = (isMet: boolean): NextStepCheckState => (isMet ? "met" : "open");
  const isOwnScale = propertyScaleOf(model, "review_status") !== undefined;
  const base = {
    described: state(process.bpmnFile !== undefined || process.steps.length > 0),
    responsible: state(processOwner(process) !== undefined),
    // With words of its own nobody can say which of them means agreed.
    agreed: isOwnScale ? "notApplicable" : state(isApprovedProcess(model, process)),
  } as const;
  const own: ProcessStanding["reasons"] = isOwnScale ? { agreed: "ownStatusWords" } : {};
  // What a reader has reported counts everywhere: nobody can rely on what somebody has just called wrong.
  // Nothing reported and nobody knows what was reported are two things, also where there is no instruction to judge.
  const elsewhere = isReported ? "open" : input.reports === undefined ? "unknown" : "notApplicable";
  if (instructionWarningsOf(model, process.department) === "never")
    return {
      checks: {
        ...base,
        ...{ instruction: "notApplicable", instructionApproved: "notApplicable" },
        stillRight: elsewhere,
      },
      reasons: {
        ...{ ...own, instruction: "notChecked", instructionApproved: "notChecked" },
        ...(elsewhere === "notApplicable" ? { stillRight: "notChecked" } : {}),
      },
    };
  if (hasInstruction && texts.length === 0)
    return {
      checks: {
        ...base,
        ...{ instruction: "met", instructionApproved: "notApplicable" },
        stillRight: elsewhere,
      },
      reasons: {
        ...{ ...own, instructionApproved: "elsewhere" },
        ...(elsewhere === "notApplicable" ? { stillRight: "elsewhere" } : {}),
      },
    };
  const hasUnread = texts.some(({ standing }) => standing === undefined);
  const isApproved = texts.every(({ standing }) => standing?.state === "approved");
  const isWaiting = texts.some(
    ({ standing }) => standing !== undefined && standing.state !== "approved",
  );
  const isChanged = texts.some(({ standing }) => standing?.changed === true);
  const stillRight =
    isChanged || isReported
      ? "open"
      : hasUnread || input.reports === undefined
        ? "unknown"
        : hasInstruction
          ? "met"
          : "notApplicable";
  return {
    checks: {
      ...base,
      instruction: state(hasInstruction),
      instructionApproved: !hasInstruction || isWaiting ? "open" : isApproved ? "met" : "unknown",
      stillRight,
    },
    reasons: {
      ...own,
      ...(hasInstruction ? {} : { instructionApproved: "noInstruction" }),
      ...(stillRight === "notApplicable" ? { stillRight: "noInstruction" } : {}),
    },
  };
}

/** About the process as a whole; it changes when the process does. */
const findingAt = (rule: NextStepRule, { process, standing, status }: Facts): Finding => ({
  ...{ rule, cause: "" },
  place: { process: process.key, stage: standing.stage, department: process.department },
  mark: `${rule} ${process.key} ${digest([status, processOwner(process), contentOf(process)])}`,
});

/** What was right at a process and is no longer: with its texts and with the process itself. */
function brokenOf(
  model: CompanyModel,
  facts: Facts,
  { stepSequences = {} }: NextStepsInput,
): Finding[] {
  const { standing, status } = facts;
  const rework =
    status === "rework" && standing.checks.agreed === "open" ? [findingAt("rework", facts)] : [];
  return [...brokenTextsOf(model, facts, stepSequences), ...rework];
}

/** What is wrong with the texts of a process: each change and each report by itself, so that none hides behind another that was put aside (#951). */
function brokenTextsOf(model: CompanyModel, facts: Facts, stepSequences: StepSequences): Finding[] {
  const { texts, reported } = facts;
  const { place } = findingAt("rework", facts);
  const ofDocument = (document: ModelDocument | undefined): NextStepPlace => ({
    ...place,
    ...(document === undefined ? {} : { document: document.key }),
    ...(document?.department === undefined ? {} : { department: document.department }),
  });
  // Where instructions are not judged, a change in one is not either; what a reader reports counts everywhere.
  const judged = facts.standing.reasons.instruction === "notChecked" ? [] : texts;
  return [
    ...judged
      .filter(({ standing: now }) => now?.changed === true)
      .map(
        ({ document, standing: now }): Finding => ({
          ...{ rule: "instructionChanged", cause: "", place: ofDocument(document) },
          // Of the text, not of the process: it is one thing to do, however many processes it serves.
          mark: `instructionChanged ${document.key} ${digest([
            document.content,
            now?.state,
            documentFacts(model, stepSequences, document),
          ])}`,
        }),
      ),
    ...reported.map(
      (reports): Finding => ({
        ...{ rule: "reportOpen", cause: "", reports },
        place: ofDocument(
          reports.at.startsWith("document:")
            ? model.elements[reports.at as DocumentKey]
            : undefined,
        ),
        mark: `${reportsPlace(reports)}${reports.count}:${reports.latest}`,
      }),
    ),
  ];
}

const reportsPlace = ({ at, step = "" }: ReportsAt) => `reportOpen ${at} ${step}:`;

/**
 * Whether what is open now was there when `mark` was put aside: no more reports, and none of a later day. `undefined`: it is about something else. That one was
 * answered and another one came on the same day cannot be told from this, and a reader is not told more (ADR-0052).
 */
function coversReports(mark: string, now: ReportsAt): boolean | undefined {
  const place = reportsPlace(now);
  const [, count, latest = ""] =
    (mark.startsWith(place) && /^(\d+):(\d{4}-\d\d-\d\d)$/.exec(mark.slice(place.length))) || [];
  return count === undefined ? undefined : now.count <= Number(count) && now.latest <= latest;
}

/** Without the handover, since it moves to another one when an earlier one comes or goes: who has put it aside there does not hear of it again. */
const besidesMark = ({ data, to }: DataWay) => `besides ${data} ${to}`;

function problemOf(problem: WorkProblem, stage: StageKey): Finding {
  const { rule, cause, process, step, way, reads, besides, tool, basis } = problem;
  const about = [process.key, step, way?.from, way?.data, way?.to, tool].filter(Boolean).join(" ");
  return {
    ...{ rule, cause },
    place: {
      ...{ process: process.key, stage, step, department: process.department },
      ...(rule === "localTool" && tool !== undefined ? { tool } : {}),
    },
    ...(way === undefined ? {} : { way }),
    ...(reads === undefined ? {} : { reads }),
    besides,
    ...(rule === "handover" && tool !== undefined ? { tool } : {}),
    mark: `${rule} ${about} ${digest(basis)}`,
    more: besides.map(besidesMark),
  };
}

/** What a person would call another process: its name, its drawing and what its steps are. */
const contentOf = ({ name, bpmnFile, steps }: Process) => [
  name,
  bpmnFile,
  steps.map((step) => [step.id, step.name, step.system, step.performer, step.calls, step.manual]),
];

/** A short number of any content, the same for the same (FNV-1a, 32 bits, twice). It only has to tell a change, not to withstand anybody. */
function digest(content: unknown): string {
  const text = JSON.stringify(content);
  return [0x811c9dc5, 0x1000193]
    .map((start) => {
      let sum = start;
      for (let at = 0; at < text.length; at++)
        sum = Math.imul(sum ^ text.charCodeAt(at), 0x01000193) >>> 0;
      return sum.toString(36);
    })
    .join("");
}

/** Those of one stage: a predecessor before its follow-up, else by key; a circle is cut at its first key. */
function inFlow(
  processes: readonly Process[],
  handOffs: Readonly<Record<ProcessKey, ProcessHandOffs>>,
): Process[] {
  const left = new Map(
    [...processes]
      .sort((a, b) => compareElementKeys(a.key, b.key))
      .map((process) => [process.key, process]),
  );
  const sorted: Process[] = [];
  while (left.size > 0) {
    const free = [...left.values()].find(
      ({ key }) => !handOffs[key]?.predecessors.some((one) => one !== key && left.has(one)),
    );
    const next = free ?? ([...left.values()][0] as Process);
    left.delete(next.key);
    sorted.push(next);
  }
  return sorted;
}
