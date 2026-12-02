/**
 * "Berichte" (`/r/$ref/kpis/reports`): the report inventory of the
 * ref in the Schnittstellen table's look. One row per report: name, owning department, the tool it
 * runs on (a local one with the warning chip „lokal“: reporting in Excel or another tool IT does
 * not know), the KPIs it shows, its recipients and its rhythm; Experts also see the DSL path and
 * the source link. The rows come from `@c4visual/views` (`deriveReportInventory`,
 * `filterReportInventory`), sorted by name in the page's language.
 */
import type { CompanyModel, Trigger } from "@c4visual/model";
import {
  deriveReportInventory,
  filterReportInventory,
  type ReportInventoryRow,
  reportInventoryLabels,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useContentLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { SourceLink } from "../editor/source-link";
import { TableExportMenu } from "../export/export-menu";
import { useCompiled } from "../views/compiled";
import { dslPath, enumLabel, nameOf, type Translate, usePlainT } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import {
  CELL,
  FIRST,
  HEAD,
  KpiFilters,
  KpiLink,
  KpiLinks,
  LAST,
  labelTexts,
  MIDDLE,
} from "./kpi-table";
import { KpiTabs } from "./kpi-tabs";
import { type ReportsSearch, reportsFilter, reportsSearch } from "./kpis-search";
import { hasLineage } from "./lineage-link";

/** Rhythmus: a schedule's own text („monatlich, 3. Werktag“), else the trigger in words. */
export function rhythmText(t: Translate, trigger: Trigger | undefined): string {
  if (trigger === undefined) return "";
  return trigger.kind === "schedule" ? trigger.schedule : enumLabel(t, "trigger", trigger.kind);
}

export function ReportsPage(props: {
  readonly currentRef: string;
  readonly search: ReportsSearch;
  readonly onSearchChange: (search: ReportsSearch) => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const headingId = useId();
  const { currentRef, search, onSearchChange } = props;
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const inventory = useMemo(
    () => (model === undefined ? undefined : deriveReportInventory(model, collator.compare)),
    [model, collator],
  );
  const shown = useMemo(
    () => (inventory === undefined ? [] : filterReportInventory(inventory, reportsFilter(search))),
    [inventory, search],
  );
  const set = (change: Partial<ReportsSearch>) =>
    onSearchChange(reportsSearch({ ...search, ...change }));

  let body: ReactNode = null;
  if (inventory !== undefined && model !== undefined) {
    if (inventory.rows.length === 0) {
      body = <PanelMessage>{t("explore.kpis.reports.empty")}</PanelMessage>;
    } else if (shown.length === 0) {
      body = (
        <PanelMessage
          action={<Button onClick={() => onSearchChange({})}>{t("explore.filters.reset")}</Button>}
        >
          <span role="status">{t("explore.kpis.reports.emptyFiltered")}</span>
        </PanelMessage>
      );
    } else {
      body = (
        <ReportTable
          rows={shown}
          model={model}
          currentRef={currentRef}
          technical={technical}
          label={t("explore.kpis.reports.title")}
          t={pt}
        />
      );
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={t("nav.kpis")}
        title={t("explore.kpis.reports.title")}
        subtitle={t("explore.kpis.reports.subtitle")}
        actions={
          <TableExportMenu
            compiled={compiled.data}
            currentRef={currentRef}
            title={t("explore.kpis.reports.title")}
            fileName={t("explore.kpis.reports.fileName")}
            rows={
              inventory === undefined
                ? undefined
                : labelTexts(pt, reportInventoryLabels(inventory, shown, technical))
            }
            disabled={shown.length === 0}
          />
        }
      />
      <div className="flex flex-col gap-4">
        <KpiTabs
          currentRef={currentRef}
          active="reports"
          origin={model !== undefined && hasLineage(model)}
        />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {inventory !== undefined && model !== undefined && (
          <section
            aria-labelledby={headingId}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
              <h2 id={headingId} className="font-semibold text-base">
                {t("explore.kpis.reports.title")}
              </h2>
              <span className="text-[13px] text-text-3" data-count={shown.length}>
                {countText(pt, shown, inventory.rows.length)}
              </span>
              <span className="flex-1" />
            </div>
            {inventory.rows.length > 0 && (
              <KpiFilters
                model={model}
                departments={inventory.rows.map((row) => row.department)}
                q={search.q}
                department={search.department}
                searchLabel={t("explore.kpis.reports.filter.search")}
                flags={[]}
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

/** "2 Berichte · 1 lokal", filtered "1 von 2 Berichten · 1 lokal". */
function countText(t: Translate, shown: readonly ReportInventoryRow[], total: number): string {
  const local = shown.filter((row) => row.local).length;
  const count =
    shown.length === total
      ? t("explore.kpis.reports.count", { count: total })
      : t("explore.kpis.reports.countOf", { shown: shown.length, count: total });
  return local === 0
    ? count
    : `${count} · ${t("explore.kpis.reports.localCount", { count: local })}`;
}

function ReportTable(props: {
  readonly rows: readonly ReportInventoryRow[];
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
      {t(`views.table.reports.column.${name}`)}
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
            {column("report", FIRST)}
            {column("department", MIDDLE)}
            {column("tool", MIDDLE)}
            {column("measures", MIDDLE)}
            {column("recipients", MIDDLE)}
            {column("rhythm", technical ? MIDDLE : LAST)}
            {technical && technicalColumn("path", MIDDLE)}
            {technical && technicalColumn("source", LAST)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.report}
              className="border-border border-b last:border-b-0"
              data-report={row.report}
            >
              <td className={cn(CELL, FIRST)}>
                <Link
                  to="/r/$ref/kpis/$key"
                  params={{ ref: currentRef, key: row.report }}
                  lang={content}
                  className="font-semibold text-text no-underline hover:underline"
                >
                  {row.name}
                </Link>
              </td>
              <td className={cn(CELL, MIDDLE)} lang={content}>
                {nameOf(model, row.department)}
              </td>
              <td className={cn(CELL, MIDDLE)}>
                {row.tool !== undefined && (
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <KpiLink model={model} currentRef={currentRef} element={row.tool} />
                    {row.local && (
                      <Chip tone="warning" className="whitespace-nowrap py-0.5">
                        {t("explore.kpis.reports.local")}
                      </Chip>
                    )}
                  </span>
                )}
              </td>
              <td className={cn(CELL, MIDDLE)}>
                <KpiLinks model={model} currentRef={currentRef} elements={row.measures} />
              </td>
              <td className={cn(CELL, MIDDLE)}>
                <KpiLinks model={model} currentRef={currentRef} elements={row.recipients} />
              </td>
              <td
                className={cn(CELL, technical ? MIDDLE : LAST)}
                lang={row.trigger?.kind === "schedule" ? content : undefined}
              >
                {rhythmText(t, row.trigger)}
              </td>
              {technical && (
                <td className={cn(CELL, MIDDLE, "whitespace-nowrap font-mono text-xs leading-5")}>
                  {dslPath(row.report)}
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
