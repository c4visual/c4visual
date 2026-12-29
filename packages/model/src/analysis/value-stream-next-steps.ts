import {
  compareElementKeys,
  type DocumentKey,
  type ElementKey,
  type LandscapeKey,
  type OrgKey,
  type ProcessKey,
  type RoleKey,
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
import { type ProcessRuleContext, processJourney, sequenceOf, stepPerformer } from "./journey";
import { type ProcessHandOffs, processHandOffs, valueStreamsInOrder } from "./process-handoffs";
import { systemOf } from "./system-of";
import { instructionWarningsOf, processesWithoutInstruction } from "./work-instructions";

// What helps a value stream next (#727): where each of its processes stands, in six checks, and at most three steps, chosen by fixed rules. Beside the
// maturity score, which it neither reads nor changes. Pure and deterministic: the same input gives the same steps; no clock, no text for people.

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

/** The rules in their order: first what was right and is no longer, then what is open, then a stage nobody works on. */
export const NEXT_STEP_RULES = [
  "instructionChanged",
  "reportOpen",
  "rework",
  "describe",
  "nameResponsible",
  "agree",
  "writeInstruction",
  "approveInstruction",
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

/** What it is about just now; it changes only the order within a rule. */
export type NextStepGoal =
  | { readonly goal: "general" }
  /** Processes with a step in this system or its modules come first. */
  | { readonly goal: "system"; readonly system: LandscapeKey }
  /** Processes with a step that a role of one person performs come first. */
  | { readonly goal: "people" };

export interface NextStepsInput extends ProcessRuleContext {
  /** By document; left out: they could not be loaded. A document that is not in it has no text that can be read. */
  readonly documents?: ReadonlyMap<DocumentKey, DocumentStanding>;
  /** Open reports of readers by element, a step's under its process, each as a text that changes with them; left out: not known. */
  readonly reports?: ReadonlyMap<ElementKey, string>;
  readonly goal?: NextStepGoal;
  /** The marks ({@link NextStep.mark}) of steps somebody has put aside. */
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
  /** Why the goal lets it come first: the role of one person, or the system. */
  readonly goal?: RoleKey | LandscapeKey;
}

export interface NextStep {
  readonly rule: NextStepRule;
  /** Missing for a stage without a process. */
  readonly process?: ProcessKey;
  readonly stage: StageKey;
  /** The instruction it is about. */
  readonly document?: DocumentKey;
  /** The instruction waits in a proposal already. */
  readonly proposed?: true;
  /** Whose step it is; missing: IT's. */
  readonly department?: OrgKey;
  readonly goal?: RoleKey | LandscapeKey;
  /** What the step rests on. It changes when that does, so that a step that was put aside comes back. Holds keys and a digest, no names. */
  readonly mark: string;
}

export interface NextSteps {
  /** In the order of the stages and, within one, of the flow. */
  readonly processes: readonly ProcessStanding[];
  /** The stages without a process, in their order. */
  readonly emptyStages: readonly StageKey[];
  /** At most {@link MAX_NEXT_STEPS}. */
  readonly steps: readonly NextStep[];
  /** How many steps are put aside just now. */
  readonly putAside: number;
  /** The marks of all steps there are, also of those that are not shown: any other one is settled. */
  readonly marks: readonly string[];
  /** For the goal `people`: roles on the stream that do not say how many they are. */
  readonly rolesWithoutCount: readonly RoleKey[];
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
  const goal = input.goal ?? { goal: "general" };
  const without = new Set(processesWithoutInstruction(model).map(({ process }) => process));
  const withoutCount = new Set<RoleKey>();
  const facts: Facts[] = [];
  const emptyStages: StageKey[] = [];
  for (const { key: stage } of stream.stages) {
    const placed = activeProcesses(model).filter((process) =>
      handOffs[process.key]?.places.some((place) => place.stage === stage),
    );
    if (placed.length === 0) emptyStages.push(stage);
    for (const process of inFlow(placed, handOffs)) {
      for (const role of rolesOf(model, process, input))
        if (goal.goal === "people" && countOf(model, role) === undefined) withoutCount.add(role);
      const hasInstruction = !without.has(process.key);
      facts.push(factsOf(model, process, { stage, hasInstruction }, documents, input, goal));
    }
  }

  const all = [
    ...facts.flatMap((one, place) => {
      const step = stepOf(model, one, input);
      return step === undefined ? [] : [{ step, place, open: one.open.length }];
    }),
    ...emptyStages.map((stage, at) => ({
      step: { rule: "placeProcess", stage, mark: `placeProcess ${stage}` } as NextStep,
      place: facts.length + at,
      open: 0,
    })),
  ].sort(
    (a, b) =>
      groupOf(a.step) - groupOf(b.step) ||
      Number(b.step.goal !== undefined) - Number(a.step.goal !== undefined) ||
      a.open - b.open ||
      a.place - b.place,
  );
  // One text may be the instruction of several processes: seeing to it once is enough.
  const marks = new Set<string>();
  const each = all.filter(
    ({ step: { mark } }) => !marks.has(mark) && marks.add(mark) !== undefined,
  );
  const shown = each.filter(({ step }) => input.putAside?.has(step.mark) !== true);
  return {
    processes: facts.map(({ standing }) => standing),
    emptyStages,
    steps: shown.slice(0, MAX_NEXT_STEPS).map(({ step }) => step),
    putAside: each.length - shown.length,
    marks: [...marks],
    rolesWithoutCount: [...withoutCount].sort(compareElementKeys),
    unknown: facts.some(({ standing }) => Object.values(standing.checks).includes("unknown")),
  };
}

/** What was right comes before what is open, and that before an empty stage. */
function groupOf({ rule }: NextStep): number {
  if (rule === "placeProcess") return 2;
  return rule === "instructionChanged" || rule === "reportOpen" || rule === "rework" ? 0 : 1;
}

/** What one process shows, and what its step needs of it. */
interface Facts {
  readonly process: Process;
  readonly standing: ProcessStanding;
  readonly open: readonly NextStepCheck[];
  /** Its instructions whose text is here, by key. */
  readonly texts: readonly Text[];
  /** What readers have reported: at the process or at one of its instructions. */
  readonly reported: readonly { readonly at: ElementKey; readonly mark: string }[];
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
  goal: NextStepGoal,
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
  const reported = [process.key, ...instructions.map(({ key }) => key)].flatMap((at) => {
    const mark = input.reports?.get(at);
    return mark === undefined ? [] : [{ at, mark }];
  });
  const { checks, reasons } = checksOf(
    model,
    process,
    hasInstruction,
    texts,
    reported.length > 0,
    input,
  );
  const open = NEXT_STEP_CHECKS.filter((check) => checks[check] === "open");
  const first = goalOf(model, process, input, goal);
  return {
    ...{ process, open, texts, reported, status: processReviewStatus(model, process) },
    standing: {
      ...{ process: process.key, department: process.department, stage, checks, reasons },
      complete: open.length === 0 && !Object.values(checks).includes("unknown"),
      ...(first === undefined ? {} : { goal: first }),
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

/** The one step of a process: what is wrong again, else its first open check. */
function stepOf(
  model: CompanyModel,
  { process, standing, open, texts, reported, status }: Facts,
  { stepSequences = {} }: NextStepsInput,
): NextStep | undefined {
  const about = {
    ...{ process: process.key, stage: standing.stage },
    ...(standing.goal === undefined ? {} : { goal: standing.goal }),
  };
  const step = (rule: NextStepRule, more: Partial<NextStep> = {}): NextStep => ({
    ...{ rule, department: process.department, ...about },
    mark: `${rule} ${process.key} ${digest([status, processOwner(process), contentOf(process)])}`,
    ...more,
  });
  const ofText = (rule: NextStepRule, { document, standing: now }: Text) =>
    step(rule, {
      document: document.key,
      ...(document.department === undefined ? {} : { department: document.department }),
      ...(now?.state === "proposed" ? { proposed: true as const } : {}),
      // Of the text, not of the process: it is one thing to do, however many processes it serves.
      mark: `${rule} ${document.key} ${digest([
        document.content,
        now?.state,
        rule === "instructionChanged" ? documentFacts(model, stepSequences, document) : undefined,
      ])}`,
    });
  const changed = texts.find(({ standing: now }) => now?.changed === true);
  if (standing.checks.stillRight === "open" && changed !== undefined)
    return ofText("instructionChanged", changed);
  const [report] = reported;
  if (standing.checks.stillRight === "open" && report !== undefined) {
    const document = report.at.startsWith("document:")
      ? model.elements[report.at as DocumentKey]
      : undefined;
    return step("reportOpen", {
      ...(document === undefined ? {} : { document: document.key }),
      ...(document?.department === undefined ? {} : { department: document.department }),
      mark: `reportOpen ${report.at} ${report.mark}`,
    });
  }
  if (status === "rework" && standing.checks.agreed === "open") return step("rework");
  switch (open.find((check) => check !== "stillRight")) {
    case "described":
      return step("describe");
    case "responsible":
      return step("nameResponsible");
    case "agreed":
      return step("agree");
    case "instruction":
      return step("writeInstruction");
    case "instructionApproved": {
      const text = texts.find(({ standing: now }) => now !== undefined && now.state !== "approved");
      return text === undefined ? undefined : ofText("approveInstruction", text);
    }
    default:
      return undefined;
  }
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

/** Why the goal lets the process come first. */
function goalOf(
  model: CompanyModel,
  process: Process,
  input: NextStepsInput,
  goal: NextStepGoal,
): RoleKey | LandscapeKey | undefined {
  if (goal.goal === "system") {
    const { steps } = processJourney(model, process, sequenceOf(input, process.key));
    const system = systemOf(model, goal.system);
    return steps.some((step) => step.system === system) ? system : undefined;
  }
  if (goal.goal === "people")
    return rolesOf(model, process, input).find((role) => countOf(model, role) === 1);
  return undefined;
}

const countOf = (model: CompanyModel, role: RoleKey) => model.elements[role]?.count;

/** The roles that perform its steps, also those only drawn in a lane; by key. */
function rolesOf(model: CompanyModel, process: Process, input: NextStepsInput): RoleKey[] {
  const sequence = sequenceOf(input, process.key);
  const steps = new Map(process.steps.map((step) => [step.id, step]));
  const ids = new Set([...steps.keys(), ...Object.keys(sequence?.lanes ?? {})]);
  const roles = new Set<RoleKey>();
  for (const id of ids) {
    const performer = stepPerformer(process, id, steps.get(id), sequence);
    if (performer?.startsWith("role:") && model.elements[performer] !== undefined)
      roles.add(performer as RoleKey);
  }
  return [...roles].sort(compareElementKeys);
}
