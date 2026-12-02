import { ColourProfileId, STANDARD_COLOUR_PROFILE } from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { landscapeColorProperties, type ViewGraph } from "@c4visual/views";
import { useTranslation } from "react-i18next";
import { useColourProfile } from "../../preferences/colour-profile";
import { FilterSelect } from "../proposals/proposal-list-page";
import { enumLabel, usePlainT } from "../views/text";
import { Segmented } from "../views/ui/panel";
import { DEFAULT_COLOR_PROPERTY, type LandscapeSearch } from "./landscape-search";

/**
 * The colouring the page draws: `colorBy`/`property` of the URL only when the select offers that
 * property. Another key in a hand-made link falls back to Standard, so the select and the canvas
 * never disagree. Without `colorBy` the landscape starts coloured by Lebenszyklus, and
 * `colorBy=standard` draws no colours. `c4visual export landscape --color-by` offers the
 * same keys.
 */
export function landscapeColoring(
  model: Pick<CompanyModel, "propertyScales">,
  search: Pick<LandscapeSearch, "colorBy" | "property">,
): { readonly colorBy: "property"; readonly property: string } | undefined {
  if (search.colorBy === "standard") return undefined;
  const property = search.colorBy === "property" ? search.property : DEFAULT_COLOR_PROPERTY;
  return property !== undefined && landscapeColorProperties(model).includes(property)
    ? { colorBy: "property", property }
    : undefined;
}

export function LandscapeColorControl(props: {
  readonly model: CompanyModel;
  readonly search: LandscapeSearch;
  readonly onChange: (search: LandscapeSearch) => void;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const label = t("explore.landscape.colorBy");
  const coloring = landscapeColoring(props.model, props.search);
  const value = coloring === undefined ? "standard" : `property:${coloring.property}`;
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-text-3">
      {label}
      <FilterSelect
        label={label}
        value={value}
        options={[
          { value: "standard", label: t("explore.landscape.standard") },
          ...landscapeColorProperties(props.model).map((key) => ({
            value: `property:${key}`,
            label: enumLabel(pt, "wellKnownProperty", key),
          })),
        ]}
        parse={(choice) => choice}
        onChange={(choice) => {
          if (choice === undefined) return;
          props.onChange({
            ...props.search,
            colorBy: choice.startsWith("property:") ? "property" : "standard",
            property: choice.startsWith("property:") ? choice.slice("property:".length) : undefined,
          });
        }}
      />
    </span>
  );
}

/**
 * „Farbprofil“ beside „Einfärben nach“ (ADR-0039): „Standard“ and the profiles an admin saved,
 * the company default marked; picking that one follows the default instead of pinning it.
 * A presentation preference of the user, never a permission. Only
 * while the cards are coloured by a property and an admin saved a profile.
 */
export function ColourProfileControl(props: {
  readonly model: CompanyModel;
  readonly search: LandscapeSearch;
}) {
  if (landscapeColoring(props.model, props.search) === undefined) return null;
  return <ColourProfileSelect />;
}

/**
 * The select „Farbprofil“ of `ColourProfileControl`, for any page whose cards a property colours
 * (the data model's „Führendes System“): nothing while no profile is saved.
 */
export function ColourProfileSelect() {
  const { t } = useTranslation();
  const choice = useColourProfile();
  if (choice.profiles.length === 0) return null;
  const label = t("explore.landscape.colourProfile");
  const named = (id: string, name: string) =>
    id === choice.defaultProfile ? t("explore.landscape.colourProfileDefault", { name }) : name;
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-text-3">
      {label}
      <FilterSelect
        label={label}
        value={choice.active}
        options={[
          {
            value: STANDARD_COLOUR_PROFILE,
            label: named(STANDARD_COLOUR_PROFILE, t("explore.landscape.colourProfileStandard")),
          },
          ...choice.profiles.map((profile) => ({
            value: profile.id,
            label: named(profile.id, profile.name),
          })),
        ]}
        parse={(value) => {
          const id = ColourProfileId.safeParse(value);
          return id.success ? id.data : undefined;
        }}
        onChange={(profile) => {
          // The entry marked „(Unternehmensstandard)“ stores no choice: the user follows the
          // company default, also when an admin changes it later.
          if (profile !== undefined)
            choice.choose(profile === choice.defaultProfile ? undefined : profile);
        }}
      />
    </span>
  );
}

/** The text buttons of the diagram panel's header row ("Alle aufklappen"). */
const TEXT_BUTTON =
  "cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover";

/**
 * The neighbourhood's row: "1 Schritt" / "2 Schritte" as the existing segments, then
 * "n weitere Karten ausgeblendet · Alle zeigen" in the neutral count style. Only with `around`.
 */
export function NeighbourhoodControls(props: {
  readonly search: LandscapeSearch;
  readonly graph: ViewGraph | undefined;
  readonly onChange: (search: LandscapeSearch) => void;
}) {
  const { t } = useTranslation();
  if (props.search.around === undefined) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-3 text-[13px] text-text-3">
      <Segmented
        label={t("explore.landscape.neighbourhood")}
        value={String(props.search.steps ?? 1)}
        options={[
          { value: "1", label: t("explore.landscape.oneStep") },
          { value: "2", label: t("explore.landscape.twoSteps") },
        ]}
        onChange={(steps) =>
          props.onChange({ ...props.search, steps: steps === "2" ? 2 : undefined })
        }
      />
      <span className="inline-flex items-center gap-1.5">
        {props.graph?.neighbourhood !== undefined && (
          <>
            <span role="status">
              {t("explore.landscape.hidden", { count: props.graph.neighbourhood.hidden })}
            </span>
            <span aria-hidden="true">·</span>
          </>
        )}
        <button
          type="button"
          className={TEXT_BUTTON}
          onClick={() => props.onChange({ ...props.search, around: undefined, steps: undefined })}
        >
          {t("explore.landscape.showAll")}
        </button>
      </span>
    </span>
  );
}
