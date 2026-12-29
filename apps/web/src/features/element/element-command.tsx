import { useNavigate } from "@tanstack/react-router";
import { defaultFilter, useCommandState } from "cmdk";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { VIEWS } from "../../components/shell/navigation";
import { CommandGroup, CommandItem, CommandItemHint } from "../../components/ui/command";
import { useLocale } from "../../i18n/use-locale";
import { type Areas, areaOfKind, useAreas } from "../../lib/areas";
import { useAudience } from "../../preferences/audience-provider";
import { useCompiled } from "../views/compiled";
import { enumLabel, usePlainT } from "../views/text";
import {
  type CategoryLabel,
  FULL_TEXT_RANK,
  type PaletteElement,
  type PaletteMatch,
  type PaletteTarget,
  paletteElements,
  rankPaletteElements,
} from "./palette-elements";

function viewIcon(id: (typeof VIEWS)[number]["id"]) {
  const view = VIEWS.find((entry) => entry.id === id);
  if (view === undefined) throw new Error(`no navigation entry ${id}`);
  return view.icon;
}

/**
 * Each entry shows the icon of the navigation entry whose page it opens: Architektur, Prozesse,
 * Stammdaten, Kennzahlen.
 */
const ICONS = {
  element: viewIcon("architecture"),
  process: viewIcon("processes"),
  masterData: viewIcon("masterData"),
  kpi: viewIcon("kpis"),
} as const satisfies Record<PaletteTarget["page"], unknown>;

const NO_ELEMENTS: readonly PaletteElement[] = [];
const ELEMENTS = new WeakMap<object, Map<string, readonly PaletteElement[]>>();
const RANKINGS = new WeakMap<
  readonly PaletteElement[],
  { readonly search: string; readonly ranked: PaletteMatch[] }
>();

/** The keys of the elements the palette lists for a search, by name or by another text. */
export function usePaletteElementKeys(currentRef: string, search: string): ReadonlySet<string> {
  const elements = usePaletteElements(currentRef);
  return useMemo(
    () => new Set(sharedRanking(elements, search).map(({ element }) => element.key)),
    [elements, search],
  );
}

function usePaletteElements(currentRef: string): readonly PaletteElement[] {
  const plainT = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const areas = useAreas(currentRef);
  const model = useCompiled(currentRef).data?.model;
  const categoryLabel = useCallback<CategoryLabel>(
    (set, value) => enumLabel(plainT, set, value),
    [plainT],
  );
  return useMemo(
    () =>
      model === undefined
        ? NO_ELEMENTS
        : sharedElements(model, locale, audience, categoryLabel, areas),
    [model, locale, audience, categoryLabel, areas],
  );
}

/** The palette elements of a model, built once for both groups (the label follows the locale). */
function sharedElements(
  model: Parameters<typeof paletteElements>[0],
  locale: Parameters<typeof paletteElements>[1],
  audience: Parameters<typeof paletteElements>[2],
  categoryLabel: CategoryLabel,
  areas: Areas,
): readonly PaletteElement[] {
  let byKey = ELEMENTS.get(model);
  if (byKey === undefined) {
    byKey = new Map();
    ELEMENTS.set(model, byKey);
  }
  const key = `${locale}|${audience}|${areas.off}`;
  let elements = byKey.get(key);
  if (elements === undefined) {
    elements = paletteElements(model, locale, audience, categoryLabel).filter(({ kind }) =>
      areas.isOn(areaOfKind(kind)),
    );
    byKey.set(key, elements);
  }
  return elements;
}

/** The ranking of a search, computed once for both groups. */
function sharedRanking(elements: readonly PaletteElement[], search: string): PaletteMatch[] {
  const cached = RANKINGS.get(elements);
  if (cached?.search === search) return cached.ranked;
  const ranked = rankPaletteElements(elements, search);
  RANKINGS.set(elements, { search, ranked });
  return ranked;
}

/**
 * The start of a full-text match's cmdk value: a private-use character no search
 * contains, then the match's position. `paletteFilter` reads it; cmdk's own score never sees it.
 * It is part of the value, not of the keywords: cmdk takes new keywords only with a new value.
 */
const FULL_TEXT_MARK = "\uE000";

/**
 * The score of the first full-text match: positive, so cmdk counts and renders it (and does not
 * say "Keine Treffer"), and below any score of cmdk's own filter.
 */
const FULL_TEXT_SCORE = 1e-9;

/** The cmdk value of an entry something else than cmdk chose, at `index` of its group (see {@link paletteFilter}). */
export function chosenValue(index: number, value: string): string {
  return `${FULL_TEXT_MARK}${index} ${value}`;
}

/**
 * The palette's cmdk filter: cmdk's own, except for a full-text match, which
 * `rankPaletteElements` already chose and which scores `FULL_TEXT_SCORE`, less for each later
 * one, so cmdk keeps them in their order.
 */
export function paletteFilter(value: string, search: string, keywords?: string[]): number {
  if (!value.startsWith(FULL_TEXT_MARK)) return defaultFilter(value, search, keywords);
  return FULL_TEXT_SCORE / (1 + Number.parseInt(value.slice(FULL_TEXT_MARK.length), 10));
}

/**
 * The palette's element groups: `names` is "Elemente" (Main design: first, above
 * "Ansichten"), the elements of the compiled model at `currentRef` (`paletteElements`) whose
 * name or path matches the search (`rankPaletteElements`, ranks 0-2); `fullText` is "Weitere
 * Elemente", last in the palette, those found only by a description, vendor, category,
 * tag or property value (rank 3), in the same rows. None while the search is empty, so the
 * palette opens with its pages and actions as before, and none while the model loads or fails.
 * cmdk orders the entries inside a group by its own score but keeps the groups in the DOM order
 * (cmdk 1.1.1 looks a group up by its `data-value`, which holds the heading, not the id it sorts
 * by), and Enter takes the first entry: so a full-text match sits in a group after every view
 * and action, where it never takes the highlight from them. An entry's cmdk value starts with its
 * name, so cmdk's score mostly agrees with `rankPaletteElements`; the key after it keeps it
 * unique. A full-text match's value carries the mark `paletteFilter` scores in our order. `run`
 * closes the palette first.
 */
export function ElementCommandGroup(props: {
  readonly currentRef: string;
  readonly part: "names" | "fullText";
  readonly run: (action: () => void) => () => void;
}) {
  const { t } = useTranslation();
  const plainT = usePlainT();
  const navigate = useNavigate();
  const search = useCommandState((state) => state.search);
  const elements = usePaletteElements(props.currentRef);
  const ranked = useMemo(() => sharedRanking(elements, search), [elements, search]);
  const fullText = props.part === "fullText";
  const matches = ranked.filter(({ rank }) => (rank === FULL_TEXT_RANK) === fullText);
  if (matches.length === 0) return null;

  const ref = props.currentRef;
  const open = (target: PaletteTarget) => {
    switch (target.page) {
      case "element":
        void navigate({ to: "/r/$ref/e/$key", params: { ref, key: target.key } });
        return;
      case "kpi":
        void navigate({ to: "/r/$ref/kpis/$key", params: { ref, key: target.key } });
        return;
      case "process":
        void navigate({ to: "/r/$ref/process/$id", params: { ref, id: target.id } });
        return;
      case "masterData":
        void navigate({ to: "/r/$ref/masterdata/$id", params: { ref, id: target.id } });
        return;
    }
  };

  return (
    <CommandGroup heading={t(fullText ? "shell.palette.moreElements" : "shell.palette.elements")}>
      {matches.map(({ element }, index) => {
        const Icon = ICONS[element.target.page];
        return (
          <CommandItem
            key={element.key}
            value={
              fullText
                ? chosenValue(index, `${element.name} ${element.key}`)
                : `${element.name} ${element.key}`
            }
            keywords={fullText ? [] : [...element.keywords]}
            onSelect={props.run(() => open(element.target))}
          >
            <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            <b>{element.name}</b>
            <CommandItemHint>
              {plainT(`shell.palette.elementHints.${element.hint.key}`, {
                kind: enumLabel(
                  plainT,
                  "elementKind",
                  element.kind === "attributeGroup" ? "group" : element.kind,
                ),
                ...element.hint.params,
              })}
            </CommandItemHint>
          </CommandItem>
        );
      })}
    </CommandGroup>
  );
}
