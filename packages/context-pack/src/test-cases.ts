// What the AI reads to draft test cases for a process (#578): the process with its steps and branches, what surrounds
// them, and the texts of its instructions, of the guides to its systems and of the test cases it has. Pure and
// deterministic: the texts come from the caller, and the same compile, texts and locale give the same bytes.

import type { Locale } from "@c4visual/i18n";
import {
  type CompanyModel,
  compareStrings,
  type DocumentKey,
  documentsByElement,
  type ElementKey,
  type LandscapeKey,
  type ProcessBranches,
  type ProcessKey,
  replacePictures,
  sequenceOf,
  testCaseCoverage,
} from "@c4visual/model";
import {
  compact,
  namesIn,
  type ReviewData,
  type ReviewInterface,
  type ReviewSystem,
} from "./context-elements";
import { type DescribedProcess, type ProcessContextInput, processContext } from "./process-context";

/** Rises only when a reader of the JSON would break. */
export const TEST_CASE_CONTEXT_FORMAT = 1 as const;

/**
 * Beside those of the process (`PROCESS_CONTEXT_LIMITS`). The list of documents has none: the caller checks the size of the
 * whole request.
 */
export const TEST_CASE_CONTEXT_LIMITS = {
  /** The characters of all texts together; a text that does not fit is left out whole and named. */
  text: 120_000,
} as const;

export interface TestCaseContextOptions {
  /** The language the drafts are written in. */
  readonly locale: Locale;
  /** The stored texts by document. One that is missing here could not be read. */
  readonly texts: Readonly<Partial<Record<DocumentKey, string>>>;
  /** The branches of the process's drawing (`processBranches` in `packages/bpmn`), when it has one that can be read. */
  readonly branches?: ProcessBranches;
  /** The characters of all texts together, instead of `TEST_CASE_CONTEXT_LIMITS.text`. */
  readonly textLimit?: number;
}

/** `instruction`: how a step is done; `guide`: about a system, a module or an interface, such as known errors. */
export type TestCaseSource = "instruction" | "guide" | "testCase";

/** Why a text is not in the context: over the limit, kept in another system, or its file cannot be read. */
export type TestCaseTextMissing = "size" | "elsewhere" | "unreadable";

export interface TestCaseDocument {
  readonly key: DocumentKey;
  readonly name: string;
  readonly source: TestCaseSource;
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
  readonly process: DescribedProcess;
  /** What the test cases there are leave open (`testCaseCoverage`), of the steps and branches above. */
  readonly open: {
    readonly steps?: readonly string[];
    /** Branches without a step of their own. */
    readonly uncheckedBranches?: readonly string[];
  };
  readonly systems: readonly ReviewSystem[];
  readonly interfaces: readonly ReviewInterface[];
  readonly data: readonly ReviewData[];
  /** Instructions, then guides, then test cases, each by key. Every one is named, also without its text. */
  readonly documents: readonly TestCaseDocument[];
  /** The name of every element key above. */
  readonly names: Readonly<Record<string, string>>;
}

const SOURCES: readonly TestCaseSource[] = ["instruction", "guide", "testCase"];

/**
 * The documents a context for `process` names, without their texts: the instructions and test cases of the process and
 * its steps, and the guides to the systems and modules its steps run in and the interfaces they use. A guide to a module
 * no step names is not among them.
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

  return [...found]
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
}

/**
 * The context of `process` on `compiled`, or `undefined` when there is no such process. The texts are taken in the order
 * of `documents`, each whole or not at all, while they fit the limit: the instructions first, because the expected
 * results come from them, and the test cases last, because their names and steps already say what exists.
 */
export function testCaseContext(
  compiled: ProcessContextInput,
  process: ProcessKey,
  { locale, texts, branches, textLimit = TEST_CASE_CONTEXT_LIMITS.text }: TestCaseContextOptions,
): TestCaseContext | undefined {
  const { model } = compiled;
  const element = model.elements[process];
  if (element?.kind !== "process") return undefined;
  const sequence = sequenceOf(compiled, process);
  const coverage = testCaseCoverage(model, element, {
    ...(sequence === undefined ? {} : { sequence }),
    ...(branches === undefined ? {} : { branches }),
  });
  const around = processContext(compiled, process, branches === undefined ? {} : { branches });
  if (around === undefined) return undefined;
  const { process: described, ...surroundings } = around;
  const keptSteps = new Set(described.steps.map(({ id }) => id));
  const branchIds = new Set((described.branches ?? []).map(({ id }) => id));

  let left = textLimit;
  const documents = testCaseDocuments(model, process).map((found): TestCaseDocument => {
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

  const body = {
    format: TEST_CASE_CONTEXT_FORMAT as typeof TEST_CASE_CONTEXT_FORMAT,
    locale,
    process: described,
    open: compact<TestCaseContext["open"]>({
      steps: coverage.untested.map(({ id }) => id).filter((id) => keptSteps.has(id)),
      uncheckedBranches: coverage.uncheckedBranches.filter((id) => branchIds.has(id)),
    }),
    ...surroundings,
    documents,
  };
  return { ...body, names: namesIn(model, body) };
}

/** The context as compact JSON text, what the provider reads. */
export function testCaseContextJson(context: TestCaseContext): string {
  return JSON.stringify(context);
}
