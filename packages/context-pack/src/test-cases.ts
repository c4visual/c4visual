// What the AI reads to draft test cases for a process (#578): the process with its steps and branches, what surrounds
// them, and the texts of its instructions, of the guides to its systems and of the test cases it has. Pure and
// deterministic: the texts come from the caller, and the same compile, texts and locale give the same bytes.

import type { Locale } from "@c4visual/i18n";
import {
  type CompanyModel,
  compareStrings,
  type DataKey,
  type DocumentKey,
  documentsByElement,
  type ElementKey,
  type InterfaceKey,
  isArchivedProcess,
  type LandscapeKey,
  type OrgKey,
  type PerformerKey,
  type ProcessBranch,
  type ProcessBranches,
  type ProcessKey,
  type ProcessRuleContext,
  type ProcessStep,
  processSteps,
  replacePictures,
  sequenceOf,
  stepPerformer,
  systemOf,
  testCaseCoverage,
} from "@c4visual/model";
import {
  compact,
  dataEntries,
  interfaceEntries,
  namesIn,
  type ReviewData,
  type ReviewInterface,
  type ReviewSystem,
  systemEntries,
} from "./context-elements";

/** Rises only when a reader of the JSON would break. */
export const TEST_CASE_CONTEXT_FORMAT = 1 as const;

/**
 * What is over a limit is left out and named: steps and branches as a count, texts one by one, the rest of a description
 * as `…`. Names and the list of documents have none: the caller checks the size of the whole request.
 */
export const TEST_CASE_CONTEXT_LIMITS = {
  steps: 150,
  branches: 150,
  /** The characters of all texts together. */
  text: 120_000,
  /** The characters of one declared description. */
  description: 2_000,
} as const;

/** The compile a context is built from (a `CompileResult` is one). */
export interface TestCaseContextInput extends ProcessRuleContext {
  readonly model: CompanyModel;
}

export interface TestCaseContextOptions {
  /** The language the drafts are written in. */
  readonly locale: Locale;
  /** The stored texts by document. One that is missing here could not be read. */
  readonly texts: Readonly<Partial<Record<DocumentKey, string>>>;
  /** The branches of the process's drawing (`processBranches` in `packages/bpmn`), when it has one that can be read. */
  readonly branches?: ProcessBranches;
  /** Without the instructions of called processes, not even by name. */
  readonly ownOnly?: boolean;
  /** The characters of all texts together, instead of `TEST_CASE_CONTEXT_LIMITS.text`. */
  readonly textLimit?: number;
}

export interface TestCaseStep {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** The innermost branch it stands on. */
  readonly branch?: string;
  readonly performer?: PerformerKey;
  readonly system?: LandscapeKey;
  readonly manual?: true;
  readonly reads?: readonly DataKey[];
  readonly writes?: readonly DataKey[];
  readonly via?: readonly InterfaceKey[];
  /** The process that describes the step in full; of it the context has the name and the work instructions, nothing else. */
  readonly calls?: ProcessKey;
}

/** `instruction`: how a step is done; `guide`: about a system, a module or an interface, such as known errors. */
export type TestCaseSource = "instruction" | "guide" | "testCase";

/** Why a text is not in the context: over the limit, kept in another system, or its file cannot be read. */
export type TestCaseTextMissing = "size" | "elsewhere" | "unreadable";

export interface TestCaseDocument {
  readonly key: DocumentKey;
  readonly name: string;
  readonly source: TestCaseSource;
  /** An instruction of these processes, which steps `call`: without the steps it describes, and never of a process called in turn. */
  readonly calledProcesses?: readonly ProcessKey[];
  /** An instruction or a test case for the process as a whole. */
  readonly wholeProcess?: true;
  /** The steps it describes. */
  readonly steps?: readonly string[];
  /** How many more it describes that the context does not have: over the limit, or gone from the process. */
  readonly stepsNotListed?: number;
  /** The systems, modules and interfaces of the process a guide is about. */
  readonly about?: readonly ElementKey[];
  /** Its text, each picture as its description only. Either this or `missing`. */
  readonly text?: string;
  readonly missing?: TestCaseTextMissing;
}

export interface TestCaseContext {
  readonly format: typeof TEST_CASE_CONTEXT_FORMAT;
  readonly locale: Locale;
  readonly process: {
    readonly key: ProcessKey;
    readonly name: string;
    readonly description?: string;
    readonly department: OrgKey;
    /** In step order. */
    readonly steps: readonly TestCaseStep[];
    readonly stepsCut?: number;
    /** In the drawn order; absent without one. */
    readonly branches?: readonly ProcessBranch[];
    readonly branchesCut?: number;
    /** The process has a drawing that cannot be read, so its branches are not known. */
    readonly branchesUnknown?: true;
  };
  /** What the test cases there are leave open (`testCaseCoverage`), of the steps and branches above. */
  readonly open: {
    readonly steps?: readonly string[];
    /** Branches without a step of their own. */
    readonly uncheckedBranches?: readonly string[];
  };
  readonly systems: readonly ReviewSystem[];
  readonly interfaces: readonly ReviewInterface[];
  readonly data: readonly ReviewData[];
  /** Instructions, then guides, then test cases, each by key, then the instructions of called processes. Every one is named, also without its text. */
  readonly documents: readonly TestCaseDocument[];
  /** The name of every element key above. */
  readonly names: Readonly<Record<string, string>>;
}

const SOURCES: readonly TestCaseSource[] = ["instruction", "guide", "testCase"];

/**
 * The documents a context for `process` names, without their texts: the instructions and test cases of the process and
 * its steps, and the guides to the systems and modules its steps run in and the interfaces they use. A guide to a module
 * no step names is not among them. Behind them the work instructions of the processes its steps call, but not of an archived one (#695).
 */
export function testCaseDocuments(model: CompanyModel, process: ProcessKey): TestCaseDocument[] {
  const element = model.elements[process];
  if (element?.kind !== "process") return [];
  const described = documentsByElement(model);
  const found = new Map<
    DocumentKey,
    { source: TestCaseSource; whole: boolean; steps: string[]; about: ElementKey[] }
  >();
  const add = (key: DocumentKey, source: TestCaseSource) => {
    const entry = found.get(key) ?? { source, whole: false, steps: [], about: [] };
    found.set(key, entry);
    return entry;
  };
  for (const { document, step } of described[process] ?? []) {
    const kind = model.elements[document]?.documentKind;
    if (kind !== "work_instruction" && kind !== "test_case") continue;
    const entry = add(document, kind === "test_case" ? "testCase" : "instruction");
    if (step === undefined) entry.whole = true;
    else entry.steps.push(step);
  }
  const used = new Set<ElementKey>();
  for (const { system, via } of element.steps) {
    for (const key of via) used.add(key);
    // The module and everything it is a part of.
    for (let key = system; key !== undefined && !used.has(key); ) {
      used.add(key);
      const at: object | undefined = model.elements[key];
      key = (at as { readonly parent?: LandscapeKey } | undefined)?.parent;
    }
  }
  for (const key of [...used].sort(compareStrings))
    for (const { document } of described[key] ?? []) add(document, "guide").about.push(key);

  const own = [...found]
    .map(([key, { source, whole, steps, about }]) =>
      compact<TestCaseDocument>({
        key,
        name: model.elements[key]?.name ?? key,
        source,
        wholeProcess: whole ? true : undefined,
        steps,
        about,
      }),
    )
    .sort(
      (a, b) =>
        SOURCES.indexOf(a.source) - SOURCES.indexOf(b.source) || compareStrings(a.key, b.key),
    );
  const called = new Map<DocumentKey, ProcessKey[]>();
  const calls = new Set(element.steps.flatMap(({ calls }) => (calls === undefined ? [] : [calls])));
  for (const key of [...calls].sort(compareStrings)) {
    const target = model.elements[key];
    // An archived process is called by mistake (C4V-PR-011), and what it says no longer holds.
    if (key === process || target?.kind !== "process" || isArchivedProcess(model, target)) continue;
    for (const { document } of described[key] ?? []) {
      // What describes this process as well is one of its own.
      if (model.elements[document]?.documentKind !== "work_instruction" || found.has(document))
        continue;
      const processes = called.get(document) ?? [];
      if (!processes.includes(key)) called.set(document, [...processes, key]);
    }
  }
  return [
    ...own,
    ...[...called]
      .sort(([a], [b]) => compareStrings(a, b))
      .map(
        ([key, calledProcesses]): TestCaseDocument => ({
          key,
          name: model.elements[key]?.name ?? key,
          source: "instruction",
          calledProcesses,
        }),
      ),
  ];
}

/**
 * The context of `process` on `compiled`, or `undefined` when there is no such process. The texts are taken in the order
 * of `documents`, each whole or not at all, while they fit the limit: the instructions first, because the expected
 * results come from them, then the guides and the test cases, whose names and steps already say what exists. Those of
 * the called processes come last: they never take the place of an own text.
 */
export function testCaseContext(
  compiled: TestCaseContextInput,
  process: ProcessKey,
  {
    locale,
    texts,
    branches,
    ownOnly = false,
    textLimit = TEST_CASE_CONTEXT_LIMITS.text,
  }: TestCaseContextOptions,
): TestCaseContext | undefined {
  const { model } = compiled;
  const element = model.elements[process];
  if (element?.kind !== "process") return undefined;
  const sequence = sequenceOf(compiled, process);
  const coverage = testCaseCoverage(model, element, {
    ...(sequence === undefined ? {} : { sequence }),
    ...(branches === undefined ? {} : { branches }),
  });
  const declared = new Map<string, ProcessStep>(
    element.steps.toReversed().map((step) => [step.id, step]),
  );

  const systems = new Set<LandscapeKey>();
  const interfaces = new Set<InterfaceKey>();
  const data = new Set<DataKey>();
  const all = processSteps(element, sequence);
  const kept = all.slice(0, TEST_CASE_CONTEXT_LIMITS.steps);
  const keptSteps = new Set(kept.map(({ id }) => id));
  const branchIds = keptBranches(
    coverage.branches,
    kept.map(({ id }) => branchOf(branches, id)),
  );
  const keptBranch = (id: string | undefined) =>
    id !== undefined && branchIds.has(id) ? id : undefined;
  const branchList = coverage.branches
    .filter(({ id }) => branchIds.has(id))
    .map((branch) => compact<ProcessBranch>({ ...branch, within: keptBranch(branch.within) }));
  const steps = kept.map(({ id, name }) => {
    const step = declared.get(id);
    if (step?.system !== undefined) systems.add(step.system).add(systemOf(model, step.system));
    for (const key of step?.via ?? []) interfaces.add(key);
    for (const key of [...(step?.reads ?? []), ...(step?.writes ?? [])]) data.add(key);
    return compact<TestCaseStep>({
      id,
      name,
      description: described(step?.description),
      branch: keptBranch(branchOf(branches, id)),
      performer: stepPerformer(element, id, step, sequence),
      system: step?.system,
      manual: step?.manual ? true : undefined,
      reads: [...(step?.reads ?? [])],
      writes: [...(step?.writes ?? [])],
      via: [...(step?.via ?? [])],
      calls:
        step?.calls !== undefined && model.elements[step.calls]?.kind === "process"
          ? step.calls
          : undefined,
    });
  });

  let left = textLimit;
  const wanted = testCaseDocuments(model, process).filter(
    ({ calledProcesses }) => !ownOnly || calledProcesses === undefined,
  );
  const documents = wanted.map((found): TestCaseDocument => {
    const listed = (found.steps ?? []).filter((id) => keptSteps.has(id));
    const others = (found.steps ?? []).length - listed.length;
    const document = compact<TestCaseDocument>({
      ...found,
      steps: listed,
      stepsNotListed: others > 0 ? others : undefined,
    });
    const missing = (reason: TestCaseTextMissing) => ({ ...document, missing: reason });
    const stored = Object.hasOwn(texts, document.key) ? texts[document.key] : undefined;
    if (stored === undefined)
      return missing(model.elements[document.key]?.file === undefined ? "elsewhere" : "unreadable");
    // A picture's address says nothing to the AI, and it gets no picture.
    const text = replacePictures(stored, ({ alt, title }) => `![${alt}](picture${title})`);
    if (text.length > left) return missing("size");
    left -= text.length;
    return { ...document, text };
  });

  const interfaceList = interfaceEntries(model, interfaces, systems, data);
  const body = {
    format: TEST_CASE_CONTEXT_FORMAT as typeof TEST_CASE_CONTEXT_FORMAT,
    locale,
    process: {
      ...compact<TestCaseContext["process"]>({
        key: process,
        name: element.name,
        description: described(element.description),
        department: element.department,
        steps,
        stepsCut: all.length > steps.length ? all.length - steps.length : undefined,
        branches: branchList,
        branchesCut:
          coverage.branches.length > branchList.length
            ? coverage.branches.length - branchList.length
            : undefined,
        branchesUnknown: coverage.branchesKnown ? undefined : true,
      }),
      // Always there, also when there is none.
      steps,
    },
    open: compact<TestCaseContext["open"]>({
      steps: coverage.untested.map(({ id }) => id).filter((id) => keptSteps.has(id)),
      uncheckedBranches: coverage.uncheckedBranches.filter((id) => branchIds.has(id)),
    }),
    systems: systemEntries(model, systems),
    interfaces: interfaceList,
    data: dataEntries(model, data),
    documents,
  };
  return { ...body, names: namesIn(model, body) };
}

function branchOf(branches: ProcessBranches | undefined, step: string): string | undefined {
  return branches !== undefined && Object.hasOwn(branches.nodes, step)
    ? branches.nodes[step]
    : undefined;
}

/** The branches within the limit: first those the steps stand on, with the ones around them, then the others as drawn. */
function keptBranches(
  all: readonly ProcessBranch[],
  ofSteps: readonly (string | undefined)[],
): ReadonlySet<string> {
  const outer = new Map(all.map(({ id, within }) => [id, within]));
  const kept = new Set<string>();
  const add = (id: string) => {
    if (kept.size < TEST_CASE_CONTEXT_LIMITS.branches) kept.add(id);
  };
  for (const branch of ofSteps)
    for (let at = branch; at !== undefined && !kept.has(at); at = outer.get(at)) {
      if (kept.size >= TEST_CASE_CONTEXT_LIMITS.branches) break;
      add(at);
    }
  for (const { id } of all) add(id);
  return kept;
}

function described(text: string | undefined): string | undefined {
  const limit = TEST_CASE_CONTEXT_LIMITS.description;
  return text !== undefined && text.length > limit ? `${text.slice(0, limit)} …` : text;
}

/** The context as compact JSON text, what the provider reads. */
export function testCaseContextJson(context: TestCaseContext): string {
  return JSON.stringify(context);
}
