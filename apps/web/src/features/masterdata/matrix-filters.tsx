/**
 * The Datenhoheitsmatrix's filters at company size, in the panel's header row as the
 * process × system matrix has its select there: the search field for the rows (object and data
 * group, by name or DSL path) and the compact Filter button with "Nur führende Systeme"
 * and the column order (most leading groups first, the default, or by ID), each set filter a
 * chip. The rule itself is `filterMasterDataMatrix` of `@c4visual/views`; the filters live in the
 * URL (`matrix-search.ts`), as the interface catalogue's do.
 */
import {
  MATRIX_COLUMN_ORDERS,
  type MasterDataMatrixFilter,
  type MatrixColumnOrder,
} from "@c4visual/views";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { MAX_TEXT } from "../catalog/tables-search";
import { type ActiveFilter, FilterMenu } from "../landscape/filter-menu";
import { FilterSelect } from "../proposals/proposal-list-page";

/** The filter with only what is set: no empty text, no default order, no unset switch. */
export function matrixFilter(filter: MasterDataMatrixFilter): MasterDataMatrixFilter {
  return {
    ...(filter.text === undefined || filter.text.trim() === "" ? {} : { text: filter.text }),
    ...(filter.leadingOnly === true ? { leadingOnly: true } : {}),
    ...(filter.order === undefined || filter.order === "leading" ? {} : { order: filter.order }),
  };
}

export function MatrixFilters(props: {
  readonly filter: MasterDataMatrixFilter;
  readonly onChange: (filter: MasterDataMatrixFilter) => void;
}) {
  const { t } = useTranslation();
  const searchId = useId();
  const { filter } = props;
  // The field keeps what is typed (a blank text too); the URL keeps the filter (`matrixFilter`).
  // A change from outside (a chip, the reset, Back) replaces it.
  const [query, setQuery] = useState(filter.text ?? "");
  useEffect(() => {
    setQuery((current) =>
      matrixFilter({ text: current }).text === filter.text ? current : (filter.text ?? ""),
    );
  }, [filter.text]);
  const change = (next: Partial<MasterDataMatrixFilter>) =>
    props.onChange(matrixFilter({ ...filter, ...next }));
  const active: ActiveFilter[] = [];
  if (filter.leadingOnly === true) {
    active.push({
      id: "leadingOnly",
      label: t("views.matrix.filter.leadingOnly"),
      onRemove: () => change({ leadingOnly: undefined }),
    });
  }
  if (filter.order !== undefined && filter.order !== "leading") {
    active.push({
      id: "order",
      label: t("views.matrix.filter.order.label"),
      value: t(`views.matrix.filter.order.${filter.order}`),
      onRemove: () => change({ order: undefined }),
    });
  }
  if (filter.text !== undefined && filter.text.trim() !== "") {
    active.push({
      id: "text",
      label: t("views.matrix.filter.search"),
      value: filter.text,
      onRemove: () => change({ text: undefined }),
    });
  }
  return (
    <>
      <label htmlFor={searchId} className="sr-only">
        {t("views.matrix.filter.search")}
      </label>
      <input
        id={searchId}
        type="search"
        value={query}
        // The URL keeps no longer text (`MasterDataMatrixSearch.q`): a longer one would empty it.
        maxLength={MAX_TEXT}
        placeholder={t("views.matrix.filter.search")}
        onChange={(event) => {
          const text = event.currentTarget.value;
          setQuery(text);
          change({ text });
        }}
        className="min-h-10 w-full max-w-[280px] rounded-lg border border-border-control bg-surface px-3 font-normal text-sm text-text placeholder:text-text-muted"
      />
      <FilterMenu active={active} onReset={() => props.onChange({})}>
        <label className="flex min-h-10 items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={filter.leadingOnly === true}
            onChange={(event) =>
              change({ leadingOnly: event.currentTarget.checked ? true : undefined })
            }
          />
          {t("views.matrix.filter.leadingOnly")}
        </label>
        <FilterSelect<MatrixColumnOrder>
          stacked
          label={t("views.matrix.filter.order.label")}
          value={filter.order ?? "leading"}
          options={MATRIX_COLUMN_ORDERS.map((order) => ({
            value: order,
            label: t(`views.matrix.filter.order.${order}`),
          }))}
          parse={(value) => MATRIX_COLUMN_ORDERS.find((order) => order === value)}
          onChange={(order) => change({ order })}
        />
      </FilterMenu>
    </>
  );
}
