/**
 * „Herkunft der Kennzahlen“ (`/r/$ref/kpis/origin`, „Approve, build it“): the coverage report
 * behind the „Bis zur Quelle belegt“ tile, a third tab „Herkunft“ of Kennzahlen in every mode on a
 * ref that declares physical tables. One row per KPI in the KPI catalogue's look, drawn as the tables are
 * (full width, fixed column shares, no horizontal scrollbar at 1280): Kennzahl · Abteilung ·
 * Berichte · Bis zur Quelle belegt · Gespeichert in. „ja“ is plain text, „nein“ the neutral state
 * chip; a traced KPI's „Gespeichert in“ names its source columns (Expert „ERP ·
 * RECHNUNGSPOS.NETTO“, the other modes the system only), an untraced KPI's the reason in `text-3`
 * with links. The rows come from `@c4visual/views` (`deriveMeasureCoverage`,
 * `filterMeasureCoverage`), untraced first, each by name in the page's language. The filters live
 * in the URL (`kpis-search.ts`): the search, the Filter popover with Abteilung and Bericht, and the
 * segment „Alle | Belegt | Nicht belegt“; the count line counts the rows the search, Abteilung and
 * Bericht leave, the segment narrows only the rows. The header offers the export of the shown table
 * (CSV and Excel).
 */
import { type CompanyModel, semanticModel } from "@c4visual/model";
import {
  type CoverageLine,
  type CoverageReason,
  deriveMeasureCoverage,
  filterMeasureCoverage,
  type MeasureCoverageRow,
  measureCoverageLabels,
  measureCoverageLine,
  type ViewLabel,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useContentLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { TableExportMenu } from "../export/export-menu";
import { DataLink } from "../masterdata/fields-panel";
import { useCompiled } from "../views/compiled";
import { nameOf, type Translate, usePlainT } from "../views/text";
import { Chip, PanelMessage, Segmented } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { CELL, FIRST, HEAD, KpiFilters, KpiLinks, LAST, labelTexts, MIDDLE } from "./kpi-table";
import { KpiTabs } from "./kpi-tabs";
import { type CoverageSearch, coverageFilter, coverageSearch } from "./kpis-search";

/** The column shares: Kennzahl, Abteilung, Berichte, Bis zur Quelle belegt, Gespeichert in. */
const SHARES = ["18%", "13%", "22%", "12%", "35%"] as const;

const CELL_LINK = "no-underline hover:underline";

type Segment = "all" | "yes" | "no";

export function CoveragePage(props: {
  readonly currentRef: string;
  readonly search: CoverageSearch;
  readonly onSearchChange: (search: CoverageSearch) => void;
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
  const coverage = useMemo(
    () =>
      model === undefined
        ? undefined
        : deriveMeasureCoverage(model, semanticModel(model), collator.compare),
    [model, collator],
  );
  // The count line counts what the search, Abteilung and Bericht leave; the segment narrows rows.
  const counted = useMemo(
    () =>
      coverage === undefined ? [] : filterMeasureCoverage(coverage, coverageFilter(search, false)),
    [coverage, search],
  );
  const shown = useMemo(
    () => (coverage === undefined ? [] : filterMeasureCoverage(coverage, coverageFilter(search))),
    [coverage, search],
  );
  const set = (change: Partial<CoverageSearch>) =>
    onSearchChange(coverageSearch({ ...search, ...change }));
  const title = t("explore.kpis.coverage.title");

  let body: ReactNode = null;
  if (coverage !== undefined && model !== undefined) {
    if (coverage.rows.length === 0) {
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
        <CoverageTable
          rows={shown}
          model={model}
          currentRef={currentRef}
          systemsOnly={!technical}
          label={title}
          t={pt}
        />
      );
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={t("nav.kpis")}
        title={title}
        subtitle={t("explore.kpis.coverage.subtitle")}
        actions={
          <TableExportMenu
            compiled={compiled.data}
            currentRef={currentRef}
            title={title}
            fileName={t("explore.kpis.coverage.fileName")}
            rows={
              coverage === undefined
                ? undefined
                : labelTexts(pt, measureCoverageLabels(coverage, shown, technical))
            }
            disabled={shown.length === 0}
          />
        }
      />
      <div className="flex flex-col gap-4">
        <KpiTabs currentRef={currentRef} active="origin" origin />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {coverage !== undefined && model !== undefined && (
          <section
            aria-labelledby={headingId}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
              <h2 id={headingId} className="font-semibold text-base">
                {title}
              </h2>
              <span className="text-[13px] text-text-3" data-count={counted.length}>
                {labelText(pt, measureCoverageLine(counted))}
              </span>
              <span className="flex-1" />
            </div>
            {coverage.rows.length > 0 && (
              <KpiFilters
                model={model}
                departments={coverage.rows.map((row) => row.department)}
                q={search.q}
                department={search.department}
                searchLabel={t("explore.kpis.measures.filter.search")}
                flags={[]}
                report={{
                  reports: coverage.rows.flatMap((row) => row.reports),
                  value: search.report,
                  onChange: (report) => set({ report }),
                }}
                after={
                  <Segmented<Segment>
                    label={t("explore.kpis.coverage.filter.segment")}
                    options={[
                      { value: "all", label: t("explore.kpis.coverage.filter.all") },
                      { value: "yes", label: t("explore.kpis.coverage.filter.sourced") },
                      { value: "no", label: t("explore.kpis.coverage.filter.untraced") },
                    ]}
                    value={search.sourced ?? "all"}
                    onChange={(segment) =>
                      set({ sourced: segment === "all" ? undefined : segment })
                    }
                  />
                }
                collator={collator}
                onSearch={(q) => set({ q })}
                onDepartment={(department) => set({ department })}
                // The segment is no filter of the popover: its reset leaves it.
                onReset={() =>
                  onSearchChange(search.sourced === undefined ? {} : { sourced: search.sourced })
                }
              />
            )}
            {body}
          </section>
        )}
      </div>
    </>
  );
}

function labelText(t: Translate, label: ViewLabel): string {
  return "text" in label ? label.text : t(label.key, label.params);
}

function CoverageTable(props: {
  readonly rows: readonly MeasureCoverageRow[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly systemsOnly: boolean;
  readonly label: string;
  readonly t: Translate;
}) {
  const { rows, model, currentRef, systemsOnly, t } = props;
  const content = useContentLocale();
  const column = (name: string, padding: string) => (
    <th scope="col" className={cn(HEAD, padding)}>
      {t(`views.table.measureCoverage.column.${name}`)}
    </th>
  );
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table aria-label={props.label} className="w-full table-fixed border-collapse text-[13px]">
        <colgroup>
          {SHARES.map((width) => (
            <col key={width} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-border border-b">
            {column("measure", FIRST)}
            {column("department", MIDDLE)}
            {column("reports", MIDDLE)}
            {column("sourced", MIDDLE)}
            {column("storedIn", LAST)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.measure}
              className="border-border border-b last:border-b-0"
              data-measure={row.measure}
              data-sourced={row.sourced}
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
              <td className={cn(CELL, MIDDLE)}>
                <KpiLinks model={model} currentRef={currentRef} elements={row.reports} />
              </td>
              {/* A state, not a finding: no severity colour ("manuell" in Schnittstellen). */}
              <td className={cn(CELL, MIDDLE)}>
                {row.sourced ? (
                  t("views.table.measureCoverage.sourced.yes")
                ) : (
                  <Chip className="whitespace-nowrap py-0.5">
                    {t("views.table.measureCoverage.sourced.no")}
                  </Chip>
                )}
              </td>
              <td className={cn(CELL, LAST)}>
                {row.reason === undefined ? (
                  <SourceLines
                    lines={row.storedIn}
                    model={model}
                    currentRef={currentRef}
                    systemsOnly={systemsOnly}
                  />
                ) : (
                  <span className="text-text-3" lang={content}>
                    <Reason reason={row.reason} model={model} currentRef={currentRef} t={t} />
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A traced KPI's „Gespeichert in“: one line per system, „ERP · RECHNUNGSPOS.NETTO“ (a system's
 * sources joined with commas, a record count's tables by their name). The system links its
 * element page, a source its table's page; `systemsOnly` (every mode but Expert) leaves the
 * physical names out, and with them a line without a system.
 */
function SourceLines(props: {
  readonly lines: readonly CoverageLine[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly systemsOnly: boolean;
}) {
  const content = useContentLocale();
  const { model, currentRef } = props;
  const lines = props.lines.filter((line) => !props.systemsOnly || line.system !== undefined);
  if (lines.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {lines.map((line) => (
        <li key={line.system ?? line.sources[0]?.table} data-system={line.system ?? ""}>
          {line.system !== undefined && (
            <Link
              to="/r/$ref/e/$key"
              params={{ ref: currentRef, key: line.system }}
              lang={content}
              className={CELL_LINK}
            >
              {nameOf(model, line.system)}
            </Link>
          )}
          {!props.systemsOnly && (
            <>
              {line.system !== undefined && <span className="text-text-muted"> · </span>}
              {line.sources.map((source, index) => (
                <Fragment key={source.column ?? source.table}>
                  {index > 0 && ", "}
                  <Link
                    to="/r/$ref/e/data-sources/$key"
                    params={{ ref: currentRef, key: source.table }}
                    className={CELL_LINK}
                  >
                    {/* The table and the column as texts of their own: each is a name of the model. */}
                    {nameOf(model, source.table)}
                    {source.column !== undefined && (
                      <>
                        .<wbr />
                        {nameOf(model, source.column)}
                      </>
                    )}
                  </Link>
                </Fragment>
              ))}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Why a KPI is not traced: „Nettowert (Auftragsposition) in keiner Quelltabelle“,
 * „Lieferscheinposition in keiner Quelltabelle“, „berechnet aus der nicht belegten Kennzahl
 * Bestandswert“ or „ohne Daten“; the record and the operands are links.
 */
function Reason(props: {
  readonly reason: CoverageReason;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly t: Translate;
}): ReactNode {
  const { reason, model, currentRef, t } = props;
  const noSource = t("explore.kpis.page.origin.noStored");
  switch (reason.kind) {
    case "field":
      return (
        <>
          {nameOf(model, reason.field)} (
          <DataLink
            model={model}
            currentRef={currentRef}
            data={reason.data}
            linkRecordsInManagement
          />
          ){` ${noSource}`}
        </>
      );
    case "records":
      return (
        <>
          <DataLink
            model={model}
            currentRef={currentRef}
            data={reason.data}
            linkRecordsInManagement
          />
          {` ${noSource}`}
        </>
      );
    case "formula":
      return (
        <>
          {`${t("explore.kpis.coverage.formula", { count: reason.operands.length })} `}
          <KpiLinks model={model} currentRef={currentRef} elements={reason.operands} />
        </>
      );
    case "withoutData":
      return t("views.table.measures.data.missing");
  }
}
