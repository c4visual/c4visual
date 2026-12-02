/**
 * "Kennzahlen" (`/r/$ref/kpis`): the KPI catalogue of the ref in the
 * Schnittstellen table's look. One row per KPI: name, owning department, unit, target, the reports
 * that show it, whether it is linked to data and its findings; Experts also see the DSL path and
 * the source link. The filters live in the URL (`kpis-search.ts`); the rows come from
 * `@c4visual/views` (`deriveMeasureCatalog`, `filterMeasureCatalog`), sorted by name in the page's
 * language. The header offers the Kennzahlenhandbuch (the import template's `.xlsx`, ADR-0032
 * update 2026-11-28), for Experts the import, and the export of the shown table.
 */
import { type CompanyModel, fieldPathText } from "@c4visual/model";
import {
  deriveMeasureCatalog,
  filterMeasureCatalog,
  type MeasureCatalogRow,
  measureCatalogLabels,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { DownloadIcon } from "lucide-react";
import { type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { currentLocale } from "../../i18n";
import { useContentLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { findingTexts } from "../catalog/table-texts";
import { SourceLink } from "../editor/source-link";
import { TableExportMenu } from "../export/export-menu";
import { useImport } from "../import/import-provider";
import { templateUrl } from "../import/templates";
import { useCompiled } from "../views/compiled";
import { dslPath, nameOf, type Translate, usePlainT } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { CELL, FIRST, HEAD, KpiFilters, KpiLinks, LAST, labelTexts, MIDDLE } from "./kpi-table";
import { KpiTabs } from "./kpi-tabs";
import { type MeasuresSearch, measuresFilter, measuresSearch } from "./kpis-search";
import { hasLineage } from "./lineage-link";

export function MeasuresPage(props: {
  readonly currentRef: string;
  readonly search: MeasuresSearch;
  readonly onSearchChange: (search: MeasuresSearch) => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const headingId = useId();
  const { currentRef, search, onSearchChange } = props;
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const diagnostics = compiled.data?.diagnostics;
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const catalog = useMemo(
    () =>
      model === undefined
        ? undefined
        : deriveMeasureCatalog(model, diagnostics ?? [], collator.compare),
    [model, diagnostics, collator],
  );
  const shown = useMemo(
    () => (catalog === undefined ? [] : filterMeasureCatalog(catalog, measuresFilter(search))),
    [catalog, search],
  );
  const set = (change: Partial<MeasuresSearch>) =>
    onSearchChange(measuresSearch({ ...search, ...change }));

  let body: ReactNode = null;
  if (catalog !== undefined && model !== undefined) {
    if (catalog.rows.length === 0) {
      body = <PanelMessage>{t("explore.kpis.measures.empty")}</PanelMessage>;
    } else if (shown.length === 0) {
      body = (
        <PanelMessage
          action={<Button onClick={() => onSearchChange({})}>{t("explore.filters.reset")}</Button>}
        >
          <span role="status">{t("explore.kpis.measures.emptyFiltered")}</span>
        </PanelMessage>
      );
    } else {
      body = (
        <MeasureTable
          rows={shown}
          model={model}
          currentRef={currentRef}
          technical={technical}
          label={t("explore.kpis.measures.title")}
          t={pt}
        />
      );
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={t("nav.kpis")}
        title={t("explore.kpis.measures.title")}
        subtitle={t("explore.kpis.measures.subtitle")}
        actions={
          <>
            <HandbookButton currentRef={currentRef} />
            <CatalogImportButton />
            <TableExportMenu
              compiled={compiled.data}
              currentRef={currentRef}
              title={t("explore.kpis.measures.title")}
              fileName={t("explore.kpis.measures.fileName")}
              rows={
                catalog === undefined
                  ? undefined
                  : labelTexts(pt, measureCatalogLabels(catalog, shown, technical))
              }
              disabled={shown.length === 0}
            />
          </>
        }
      />
      <div className="flex flex-col gap-4">
        <KpiTabs
          currentRef={currentRef}
          active="measures"
          origin={model !== undefined && hasLineage(model)}
        />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {catalog !== undefined && model !== undefined && (
          <section
            aria-labelledby={headingId}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
              <h2 id={headingId} className="font-semibold text-base">
                {t("explore.kpis.measures.title")}
              </h2>
              <span className="text-[13px] text-text-3" data-count={shown.length}>
                {countText(pt, shown, catalog.rows.length)}
              </span>
              <span className="flex-1" />
            </div>
            {catalog.rows.length > 0 && (
              <KpiFilters
                model={model}
                departments={catalog.rows.map((row) => row.department)}
                q={search.q}
                department={search.department}
                searchLabel={t("explore.kpis.measures.filter.search")}
                flags={[
                  {
                    id: "withoutData",
                    label: t("explore.kpis.measures.filter.withoutData"),
                    checked: search.withoutData === true,
                    onChange: (checked) => set({ withoutData: checked ? true : undefined }),
                  },
                ]}
                collator={collator}
                onSearch={(q) => set({ q })}
                onDepartment={(department) => set({ department })}
                onReset={() => onSearchChange({})}
              />
            )}
            {body}
          </section>
        )}
      </div>
    </>
  );
}

/**
 * „Kennzahlenhandbuch herunterladen (.xlsx)“: the import template of the open ref,
 * headers in the UI language, whose sheet „Kennzahlen“ is the handbook (ADR-0032 update
 * 2026-11-28: one writer, the read-scoped template route). A plain same-origin link: the server
 * answers the file as an attachment, so every reader downloads it with the session cookie.
 */
function HandbookButton(props: { readonly currentRef: string }) {
  const { t, i18n } = useTranslation();
  return (
    <Button asChild>
      <a href={templateUrl(props.currentRef, "xlsx", "measures", currentLocale(i18n))}>
        <DownloadIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        {t("explore.kpis.measures.handbook")}
      </a>
    </Button>
  );
}

/**
 * „Aus Tabelle übernehmen“, the existing import entry and dialog, for Experts only:
 * the catalog import reads the handbook; a KeyUser's department import ignores it (ADR-0032 update
 * 2026-11-28), so its entry is not offered here. The Datenquellen tab offers it too (its sheet
 * „Tabellen“ is the catalog import's).
 */
export function CatalogImportButton() {
  const { t } = useTranslation();
  const { available, local, open } = useImport();
  if (!available || local) return null;
  return <Button onClick={open}>{t("import.action")}</Button>;
}

/** "3 Kennzahlen · 3 ohne Daten", filtered "1 von 3 Kennzahlen · 1 ohne Daten". */
function countText(t: Translate, shown: readonly MeasureCatalogRow[], total: number): string {
  const missing = shown.filter((row) => !row.linked).length;
  const count =
    shown.length === total
      ? t("explore.kpis.measures.count", { count: total })
      : t("explore.kpis.measures.countOf", { shown: shown.length, count: total });
  return missing === 0
    ? count
    : `${count} · ${t("explore.kpis.measures.withoutDataCount", { count: missing })}`;
}

/**
 * The Einheit cell: the literal unit, or for `unit <field path>` the field the path ends at (the
 * unit is given row by row); Experts read the path as written, in Plex Mono.
 */
function UnitText(props: {
  readonly row: MeasureCatalogRow;
  readonly model: CompanyModel;
  readonly technical: boolean;
}) {
  const path = props.row.unitPath;
  if (path === undefined) return <>{props.row.unit ?? ""}</>;
  if (props.technical) return <span className="font-mono text-xs">{fieldPathText(path)}</span>;
  const end = path[path.length - 1];
  return <>{end === undefined ? "" : nameOf(props.model, end)}</>;
}

function MeasureTable(props: {
  readonly rows: readonly MeasureCatalogRow[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly label: string;
  readonly t: Translate;
}) {
  const { rows, model, currentRef, technical, t } = props;
  const content = useContentLocale();
  const column = (name: string, padding: string) => (
    <th scope="col" className={cn(HEAD, padding)}>
      {t(`views.table.measures.column.${name}`)}
    </th>
  );
  const technicalColumn = (name: string, padding: string) => (
    <th scope="col" className={cn(HEAD, padding)}>
      {t(`views.table.column.${name}`)}
    </th>
  );
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table
        aria-label={props.label}
        className={cn(
          "w-full border-collapse text-[13px]",
          technical ? "min-w-[1200px]" : "min-w-[880px]",
        )}
      >
        <thead>
          <tr className="border-border border-b">
            {column("measure", FIRST)}
            {column("department", MIDDLE)}
            {column("unit", MIDDLE)}
            {column("target", MIDDLE)}
            {column("reports", MIDDLE)}
            {column("data", MIDDLE)}
            {column("findings", technical ? MIDDLE : LAST)}
            {technical && technicalColumn("path", MIDDLE)}
            {technical && technicalColumn("source", LAST)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.measure}
              className="border-border border-b last:border-b-0"
              data-measure={row.measure}
            >
              <td className={cn(CELL, FIRST)}>
                <Link
                  to="/r/$ref/kpis/$key"
                  params={{ ref: currentRef, key: row.measure }}
                  lang={content}
                  className="font-semibold text-text no-underline hover:underline"
                >
                  {row.name}
                </Link>
              </td>
              <td className={cn(CELL, MIDDLE)} lang={content}>
                {nameOf(model, row.department)}
              </td>
              <td className={cn(CELL, MIDDLE)} lang={content}>
                <UnitText row={row} model={model} technical={technical} />
              </td>
              <td className={cn(CELL, MIDDLE)} lang={content}>
                {row.targetValue ?? ""}
              </td>
              <td className={cn(CELL, MIDDLE)}>
                <KpiLinks model={model} currentRef={currentRef} elements={row.reports} />
              </td>
              {/* A state, not a finding: no severity colour ("manuell" in Schnittstellen). */}
              <td
                className={cn(CELL, MIDDLE, "whitespace-nowrap", !row.linked && "text-text-3")}
                data-linked={row.linked}
              >
                {t(`views.table.measures.data.${row.linked ? "linked" : "missing"}`)}
              </td>
              <td className={cn(CELL, technical ? MIDDLE : LAST)}>
                <span
                  className="inline-flex flex-wrap gap-1.5"
                  title={technical ? row.codes?.join(", ") : undefined}
                >
                  {findingTexts(t, row).map((finding) => (
                    <Chip
                      key={finding.severity}
                      tone={finding.severity}
                      className="whitespace-nowrap py-0.5"
                    >
                      {finding.text}
                    </Chip>
                  ))}
                </span>
              </td>
              {technical && (
                <td className={cn(CELL, MIDDLE, "whitespace-nowrap font-mono text-xs leading-5")}>
                  {dslPath(row.measure)}
                </td>
              )}
              {technical && (
                <td
                  className={cn(
                    CELL,
                    LAST,
                    "whitespace-nowrap font-mono text-text-3 text-xs leading-5",
                  )}
                >
                  <SourceLink
                    source={row.declaredAt}
                    currentRef={currentRef}
                    className="leading-5"
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
