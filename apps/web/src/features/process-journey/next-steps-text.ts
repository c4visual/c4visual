/**
 * The sentences of „Was hilft als Nächstes?“ (#826): what happens, what would help and who can do it, from a step of the model. A name never stands behind
 * an article, whose gender nobody knows, and nothing is said that the model does not know.
 */
import type {
  CompanyModel,
  ElementKey,
  LandscapeKey,
  MissingEntries,
  NextStep,
  NextStepPlace,
} from "@c4visual/model";
import { nameOf, type Translate } from "../views/names";

const KEY = "explore.processMap.nextSteps";
/** Which entries are missing, in the order of the table's columns. */
const ENTRIES = ["described", "responsible", "agreed", "instructionApproved"] as const;

export interface StepText {
  readonly title: string;
  readonly help: string;
  /** What else one of the two systems never gets. */
  readonly besides: readonly string[];
  readonly who: string;
}

export interface TextContext {
  readonly t: Translate;
  readonly locale: string;
  readonly model: CompanyModel;
  /** What is done to a name in a sentence, for a page that sets it apart. */
  readonly mark?: (name: string) => string;
}

const listOf = (names: readonly string[], locale: string) =>
  new Intl.ListFormat(locale, { type: "conjunction" }).format(names);

/** The texts of steps that are read together: two titles never are the same. */
export function stepTexts(context: TextContext, steps: readonly NextStep[]): StepText[] {
  const short = steps.map((step) => titleOf(context, step, false));
  return steps.map((step, at) => {
    const title = short[at] as string;
    const isAlone = short.filter((other) => other === title).length === 1;
    return {
      title: isAlone ? title : titleOf(context, step, true),
      help: helpOf(context, step),
      besides: besidesOf(context, step),
      who: whoOf(context, step),
    };
  });
}

/** Whether the title says already which process or stage it is about. */
export const isPlaceInTitle = ({ rule, places }: NextStep): boolean =>
  places.length === 1 &&
  ["reportOpen", "rework", "writeInstruction", "placeProcess"].includes(rule);

/** Into and out of the same tool, or from several systems: no single way to name. */
const hasOneWay = ({ ways }: NextStep) =>
  ways.every(({ from, to }) => from === ways[0]?.from && to === ways[0]?.to);

function valuesOf({ locale, model, mark = (name) => name }: TextContext, step: NextStep) {
  const { places, ways, tool } = step;
  const name = (key: ElementKey | undefined) => (key === undefined ? "" : mark(nameOf(model, key)));
  const quoted = (key: ElementKey) => (locale === "de" ? `„${name(key)}“` : `“${name(key)}”`);
  const [place] = places;
  const [way] = ways;
  const data = [...new Set(ways.map((one) => one.data))];
  return {
    quoted,
    name,
    values: {
      count: way === undefined ? places.length : data.length,
      ...{ data: listOf(data.map(quoted), locale), from: name(way?.from), to: name(way?.to) },
      ...{ process: name(place?.process), stage: name(place?.stage) },
      ...{ document: name(place?.document), tool: name(tool ?? place?.tool) },
      owner: name(ownerOf(model, tool ?? place?.tool)),
      other: name(way?.from === tool ? way?.to : way?.from),
    },
  };
}

function titleOf(context: TextContext, step: NextStep, isLong: boolean): string {
  const { rule } = step;
  const key =
    rule !== "handover"
      ? rule
      : !hasOneWay(step)
        ? "handoverAround"
        : isLong
          ? "handoverFrom"
          : "handover";
  return context.t(`${KEY}.step.${key}`, valuesOf(context, step).values);
}

function helpOf(context: TextContext, step: NextStep): string {
  const { rule, tool, ways } = step;
  const key =
    rule === "handover" && tool !== undefined
      ? hasOneWay(step)
        ? "handoverTool"
        : "handoverAround"
      : rule === "undelivered" && ways[0]?.from !== undefined && hasOneWay(step)
        ? "undeliveredFrom"
        : rule;
  return context.t(`${KEY}.help.${key}`, valuesOf(context, step).values);
}

/** One sentence per system. */
function besidesOf(context: TextContext, step: NextStep): string[] {
  const { quoted, name } = valuesOf(context, step);
  return [...new Set(step.besides.map(({ to }) => to))].map((to) =>
    context.t(`${KEY}.besides`, {
      to: name(to),
      data: listOf(
        step.besides.filter((one) => one.to === to).map(({ data }) => quoted(data)),
        context.locale,
      ),
    }),
  );
}

/** The department that has brought a local tool in. */
const ownerOf = (model: CompanyModel, tool: LandscapeKey | undefined) =>
  tool === undefined ? undefined : model.elements[tool]?.provenance.department;

/** Whoever does the work decides about it; what lies in the catalog needs the IT as well. */
function whoOf({ t, model }: TextContext, step: NextStep): string {
  const departments = new Set(
    step.places.flatMap(({ department, tool = step.tool }) =>
      [department, ownerOf(model, tool)].flatMap((one) => one ?? []),
    ),
  );
  if (departments.size === 0) return t(`${KEY}.who.it`);
  // With commas alone: a department is often called „Montage und Endprüfung“.
  const names = [...departments].map((key) => nameOf(model, key)).join(", ");
  const needsIt = ["handover", "localTool", "undelivered"].includes(step.rule);
  return needsIt ? t(`${KEY}.who.withIt`, { departments: names }) : names;
}

/** What a place is called: the instruction or the tool, where there are several, and the process with its step. */
export function placeNames(
  model: CompanyModel,
  { places }: NextStep,
  { process: key, step: id, stage, document, tool }: NextStepPlace,
): string[] {
  const process = key === undefined ? undefined : model.elements[key];
  const step = process?.steps.find((one) => one.id === id);
  return [
    ...(places.length === 1
      ? []
      : [document ?? tool ?? []].flat().map((one) => nameOf(model, one))),
    nameOf(model, key ?? stage),
    ...(id === undefined ? [] : [step?.name ?? id]),
  ];
}

/** The one line about entries that are missing; `undefined` when none is. */
export function missingText(
  t: Translate,
  missing: MissingEntries,
  hasSteps: boolean,
): string | undefined {
  const open = ENTRIES.filter((entry) => missing[entry] > 0);
  if (open.length === 0) return undefined;
  const list = open.map((entry, at) =>
    t(`${KEY}.missing.${at === 0 ? "first" : "then"}.${entry}`, { count: missing[entry] }),
  );
  return t(`${KEY}.missing.${hasSteps ? "beside" : "alone"}`, { list: list.join(", ") });
}
