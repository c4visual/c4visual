/**
 * The sentences of „Was hilft als Nächstes?“ (#826): what happens, what would help and who can do it, from a step of the model. Names stand in quotation
 * marks and never behind an article, whose gender nobody knows. Nothing is said that the model does not know.
 */
import type {
  CompanyModel,
  ElementKey,
  LandscapeKey,
  MissingEntries,
  NextStep,
} from "@c4visual/model";
import { nameOf, type Translate } from "../views/names";

const KEY = "explore.processMap.nextSteps.problem";
/** Which entries are missing, in the order of the table's columns. */
const ENTRIES = ["described", "responsible", "agreed", "instructionApproved"] as const;

export interface StepText {
  readonly title: string;
  readonly help: string;
  readonly who: string;
}

const listOf = (names: readonly string[], locale: string) =>
  new Intl.ListFormat(locale, { type: "conjunction" }).format(names);

export function stepText(
  t: Translate,
  locale: string,
  model: CompanyModel,
  step: NextStep,
): StepText {
  const { rule, places, ways, tool } = step;
  const [place] = places;
  const name = (key: ElementKey | undefined) => (key === undefined ? "" : nameOf(model, key));
  const quoted = (key: ElementKey) =>
    locale.startsWith("de") ? `„${name(key)}“` : `“${name(key)}”`;
  const [way] = ways;
  const isOneWay = ways.every(({ from, to }) => from === way?.from && to === way?.to);
  const isHandover = rule === "handover";
  const isAround = isHandover && !isOneWay;
  const data = [...new Set(ways.map((one) => one.data))];
  const values = {
    count: way === undefined ? places.length : data.length,
    ...{ data: listOf(data.map(quoted), locale), from: name(way?.from), to: name(way?.to) },
    ...{ process: name(place?.process), stage: name(place?.stage) },
    ...{ document: name(place?.document), tool: name(tool ?? place?.tool) },
    owner: name(ownerOf(model, tool ?? place?.tool)),
    other: name(way?.from === tool ? way?.to : way?.from),
  };
  const help = isAround
    ? "handoverAround"
    : isHandover && tool !== undefined
      ? "handoverTool"
      : rule === "undelivered" &&
          way?.from !== undefined &&
          ways.every((one) => one.from === way.from)
        ? "undeliveredFrom"
        : rule;
  return {
    title: t(`${KEY}.step.${isAround ? "handoverAround" : rule}`, values),
    help: t(`${KEY}.help.${help}`, values),
    who: whoOf(t, locale, model, step),
  };
}

/** The department that has brought a local tool in. */
const ownerOf = (model: CompanyModel, tool: LandscapeKey | undefined) =>
  tool === undefined ? undefined : model.elements[tool]?.provenance.department;

/** Whoever does the work decides about it; what lies in the catalog needs the IT as well. */
function whoOf(t: Translate, locale: string, model: CompanyModel, step: NextStep) {
  const { rule, places } = step;
  const departments = [
    ...new Set(
      places.flatMap(({ department, tool = step.tool }) => [
        ...(department === undefined ? [] : [department]),
        ...[ownerOf(model, tool) ?? []].flat(),
      ]),
    ),
  ];
  if (departments.length === 0) return t(`${KEY}.who.it`);
  const names = listOf(
    departments.map((key) => nameOf(model, key)),
    locale,
  );
  const needsIt = rule === "handover" || rule === "localTool" || rule === "undelivered";
  return needsIt ? t(`${KEY}.who.withIt`, { departments: names }) : names;
}

/** The one line about entries that are missing; `undefined` when none is. */
export function missingText(
  t: Translate,
  missing: MissingEntries,
  hasSteps: boolean,
): string | undefined {
  const open = ENTRIES.filter((entry) => missing[entry] > 0);
  if (open.length === 0) return undefined;
  const list = open
    .map((entry, at) =>
      t(`${KEY}.missing.${at === 0 ? "first" : "then"}.${entry}`, { count: missing[entry] }),
    )
    .join(", ");
  return t(`${KEY}.missing.${hasSteps ? "beside" : "alone"}`, { list });
}
