/**
 * The landscape's filter bar (docs/product/views.md, "Filters"): Werk, Abteilung, Kategorie, Tag,
 * Herkunft, Lebenszyklus and Kritikalität (the systems' well-known properties, in their
 * values' order) as the selects of the Prüfung and Protokoll filters (`FilterSelect`), each with its
 * "all" option, inside the approved compact filter popover. Active filters have removable
 * neutral chips beside its count button. It sits in the header
 * row of the diagram panel. A select whose list would be empty is left out, unless the URL sets
 * it (then it stays, so the filter can be undone).
 *
 * Built from the existing filter controls and popover.
 */
import type { CompanyModel, OrgKey } from "@c4visual/model";
import { isElementKey } from "@c4visual/model";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { portfolioWord } from "../portfolio/portfolio";
import { FilterSelect } from "../proposals/proposal-list-page";
import { enumLabel, findElement, usePlainT } from "../views/text";
import { FilterMenu } from "./filter-menu";
import { FILTER_PARAMS, type FilterOrigin, type FilterSearch, filterOptions } from "./filters";

function orgKey(value: string): OrgKey | undefined {
  return isElementKey(value, "org") ? value : undefined;
}

export function LandscapeFilterBar(props: {
  readonly model: CompanyModel;
  readonly search: FilterSearch;
  readonly onChange: (change: FilterSearch) => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { model, search, onChange } = props;
  const options = useMemo(() => filterOptions(model), [model]);
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const byLabel = (a: { label: string }, b: { label: string }) =>
    collator.compare(a.label, b.label);
  const named = (keys: readonly OrgKey[]) =>
    keys.map((key) => ({ value: key, label: findElement(model, key)?.name ?? key })).sort(byLabel);
  const set = (change: Partial<FilterSearch>) => onChange({ ...search, ...change });

  const active = FILTER_PARAMS.flatMap((id) => {
    const value = search[id];
    if (value === undefined) return [];
    const label = t(`explore.filters.${id}.label`);
    const shown =
      id === "site" || id === "department"
        ? (findElement(model, value)?.name ?? value)
        : id === "category"
          ? enumLabel(pt, "systemCategory", value)
          : id === "origin"
            ? pt(`explore.filters.origin.${value}`)
            : id === "lifecycle" || id === "criticality"
              ? portfolioWord(pt, model, id, value)
              : value;
    return [{ id, label, value: shown, onRemove: () => set({ [id]: undefined }) }];
  });

  return (
    <FilterMenu active={active} onReset={() => onChange({})}>
      {(options.sites.length > 0 || search.site !== undefined) && (
        <FilterSelect<OrgKey>
          stacked
          label={t("explore.filters.site.label")}
          value={search.site}
          allLabel={t("explore.filters.site.all")}
          options={named(options.sites)}
          parse={orgKey}
          onChange={(site) => set({ site })}
        />
      )}
      {(options.departments.length > 0 || search.department !== undefined) && (
        <FilterSelect<OrgKey>
          stacked
          label={t("explore.filters.department.label")}
          value={search.department}
          allLabel={t("explore.filters.department.all")}
          options={named(options.departments)}
          parse={orgKey}
          onChange={(department) => set({ department })}
        />
      )}
      {(options.categories.length > 0 || search.category !== undefined) && (
        <FilterSelect<string>
          stacked
          label={t("explore.filters.category.label")}
          value={search.category}
          allLabel={t("explore.filters.category.all")}
          options={options.categories
            .map((category) => ({
              value: category,
              label: enumLabel(pt, "systemCategory", category),
            }))
            .sort(byLabel)}
          parse={(value) => value}
          onChange={(category) => set({ category })}
        />
      )}
      {(options.tags.length > 0 || search.tag !== undefined) && (
        <FilterSelect<string>
          stacked
          label={t("explore.filters.tag.label")}
          value={search.tag}
          allLabel={t("explore.filters.tag.all")}
          options={options.tags.map((tag) => ({ value: tag, label: tag })).sort(byLabel)}
          parse={(value) => value}
          onChange={(tag) => set({ tag })}
        />
      )}
      {(options.local || search.origin !== undefined) && (
        <FilterSelect<FilterOrigin>
          stacked
          label={t("explore.filters.origin.label")}
          value={search.origin}
          allLabel={t("explore.filters.origin.all")}
          options={[
            { value: "catalog", label: t("explore.filters.origin.catalog") },
            { value: "local", label: t("explore.filters.origin.local") },
          ]}
          parse={(value) => (value === "catalog" || value === "local" ? value : undefined)}
          onChange={(origin) => set({ origin })}
        />
      )}
      {(options.lifecycles.length > 0 || search.lifecycle !== undefined) && (
        <FilterSelect<string>
          stacked
          label={t("explore.filters.lifecycle.label")}
          value={search.lifecycle}
          allLabel={t("explore.filters.lifecycle.all")}
          options={options.lifecycles.map((value) => ({
            value,
            label: portfolioWord(pt, model, "lifecycle", value),
          }))}
          parse={(value) => value}
          onChange={(lifecycle) => set({ lifecycle })}
        />
      )}
      {(options.criticalities.length > 0 || search.criticality !== undefined) && (
        <FilterSelect<string>
          stacked
          label={t("explore.filters.criticality.label")}
          value={search.criticality}
          allLabel={t("explore.filters.criticality.all")}
          options={options.criticalities.map((value) => ({
            value,
            label: portfolioWord(pt, model, "criticality", value),
          }))}
          parse={(value) => value}
          onChange={(criticality) => set({ criticality })}
        />
      )}
    </FilterMenu>
  );
}
