/**
 * „Berichtswesen“ on Architektur's „Überblick“: the KPI tiles of
 * the landscape strip („Auf einen Blick“), each a link to where its number is listed: Kennzahlen
 * (the KPI catalogue), Berichte with „davon 1 lokal (Excel)“ (the report inventory) and „Mit Daten
 * verknüpft“ as a share with „3 von 4 Kennzahlen“ (the KPI catalogue, whose Daten column lists
 * it). The counts are the derived business model's (`SemanticModel.coverage`), the
 * same as the Datenmodell tab's coverage line; a local tool is a report's `local` system (C4V-KPI-010).
 * Nothing is rendered for a workspace without KPIs and reports.
 *
 * On a ref that declares physical tables a fourth tile,
 * „Bis zur Quelle belegt“, the share of KPIs whose origin reaches a source column with „15 von 19
 * Kennzahlen“ (`SemanticPhysical.coverage.sourced`: the Datenquellen tab's coverage
 * line), a link to the coverage report „Herkunft der Kennzahlen“ on „Nicht belegt“.
 *
 * „Auf Plattform mit Vertragsende“ follows, when a report's
 * tool is a system with a `contract_end` (`contractEndReports`): the number of
 * those reports, with the platform and its date („Berichte auf Berichtsplattform (BI), Vertrag
 * bis 30.09.2027“), a link to the platform's „Was hängt an diesem System?“; with several
 * platforms their count, a link to the report inventory.
 */
import {
  type CompanyModel,
  contractEndReports,
  elementsOfKind,
  semanticModel,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useId, useMemo } from "react";
import { useLocale } from "../../i18n/use-locale";
import { useAreas } from "../../lib/areas";
import { DEPENDENTS_ID } from "../element/system-dependents";
import { DataModelLink } from "../masterdata/data-model-links";
import { formatIsoDate } from "../portfolio/portfolio";
import { nameOf, type Translate, usePlainT } from "../views/text";
import { Kpi, type KpiTile, Label } from "../views/ui/panel";

/** The numbers of the block. */
export interface ReportingOverview {
  readonly measures: number;
  readonly reports: number;
  /** Reports whose tool is a `local` element (reporting in Excel). */
  readonly localReports: number;
  /** KPIs linked to data (`from` or `formula`). */
  readonly linked: number;
  /**
   * KPIs whose origin reaches a source column (the physical model's coverage); absent on a ref that declares
   * no physical table.
   */
  readonly sourced?: number;
}

/** The block's numbers; `undefined` when the model has neither KPIs nor reports. */
export function reportingOverview(model: CompanyModel): ReportingOverview | undefined {
  const reports = elementsOfKind(model, "report");
  const { coverage, physical } = semanticModel(model);
  if (coverage.measures.length === 0 && reports.length === 0) return undefined;
  return {
    measures: coverage.measures.length,
    reports: reports.length,
    localReports: reports.filter(
      (report) =>
        report.system !== undefined && model.elements[report.system]?.provenance.local === true,
    ).length,
    linked: coverage.linked.length,
    ...(physical.tables.length === 0 ? {} : { sourced: physical.coverage.sourced.length }),
  };
}

/** The linked share as the locale writes a percentage („75 %“, "75%"); none without KPIs. */
export function linkedShare(overview: ReportingOverview, locale: string): string | undefined {
  return share(overview.linked, overview, locale);
}

/** The share reaching a source column, as `linkedShare`; none without KPIs or physical tables. */
export function sourcedShare(overview: ReportingOverview, locale: string): string | undefined {
  return overview.sourced === undefined ? undefined : share(overview.sourced, overview, locale);
}

function share(part: number, overview: ReportingOverview, locale: string): string | undefined {
  if (overview.measures === 0) return undefined;
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(
    part / overview.measures,
  );
}

export function ReportingOverviewSection(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  const t = usePlainT();
  const { locale } = useLocale();
  const id = useId();
  const { model, currentRef } = props;
  const overview = useMemo(() => reportingOverview(model), [model]);
  const contractEnd = useMemo(() => contractEndReports(model), [model]);
  const isShown = useAreas(currentRef).isOn("kpis");
  if (overview === undefined) return null;
  // The way to the data model stands here, and is no part of the KPIs (ADR-0055).
  const dataModel = (
    <p className="m-0 px-1.5 pt-1.5">
      <DataModelLink currentRef={currentRef} />
    </p>
  );
  if (!isShown) return dataModel;
  const share = linkedShare(overview, locale);
  const sourced = sourcedShare(overview, locale);
  const params = { ref: currentRef };
  const toKpis = (tile: KpiTile) => (
    <Link to="/r/$ref/kpis" params={params} className={tile.className}>
      {tile.children}
    </Link>
  );
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1" data-reporting="">
      <h3 id={id} className="m-0 px-1.5 font-normal">
        <Label>{t("explore.catalog.overview.reporting.title")}</Label>
      </h3>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3 px-1.5 pt-0.5">
        <Kpi
          label={t("explore.catalog.overview.reporting.measures")}
          value={overview.measures}
          link={toKpis}
        />
        <Kpi
          label={t("explore.catalog.overview.reporting.reports")}
          value={overview.reports}
          meta={reportsMeta(t, overview)}
          link={(tile) => (
            <Link to="/r/$ref/kpis/reports" params={params} className={tile.className}>
              {tile.children}
            </Link>
          )}
        />
        {share !== undefined && (
          <Kpi
            label={t("explore.catalog.overview.reporting.linked")}
            value={share}
            meta={t("explore.catalog.overview.reporting.linkedMeta", {
              linked: overview.linked,
              count: overview.measures,
            })}
            link={toKpis}
          />
        )}
        {sourced !== undefined && (
          <Kpi
            label={t("explore.catalog.overview.reporting.sourced")}
            value={sourced}
            meta={t("explore.catalog.overview.reporting.sourcedMeta", {
              sourced: overview.sourced,
              count: overview.measures,
            })}
            link={(tile) => (
              <Link
                to="/r/$ref/kpis/origin"
                params={params}
                search={{ sourced: "no" }}
                className={tile.className}
              >
                {tile.children}
              </Link>
            )}
          />
        )}
        {contractEnd.onContractEnd > 0 && (
          <ContractEndTile
            reports={contractEnd}
            model={model}
            currentRef={currentRef}
            locale={locale}
          />
        )}
      </div>
      {/* The data model diagram's overview, in every mode. */}
      {dataModel}
    </section>
  );
}

/** „davon 1 lokal (Excel)“, none without local reports. */
function reportsMeta(t: Translate, overview: ReportingOverview): string | undefined {
  return overview.localReports === 0
    ? undefined
    : t("explore.catalog.overview.reporting.local", { count: overview.localReports });
}

/**
 * „Auf Plattform mit Vertragsende“: the reports whose tool has a contract end; one platform is
 * named with its date and opens its „Was hängt an diesem System?“, several open the report
 * inventory.
 */
function ContractEndTile(props: {
  readonly reports: ReturnType<typeof contractEndReports>;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly locale: string;
}) {
  const t = usePlainT();
  const { reports, model, currentRef, locale } = props;
  const [only, second] = reports.platforms;
  const single = only !== undefined && second === undefined ? only : undefined;
  return (
    <Kpi
      label={t("explore.catalog.overview.reporting.contractEnd")}
      value={reports.onContractEnd}
      meta={
        single === undefined
          ? t("explore.catalog.overview.reporting.contractEndPlatforms", {
              count: reports.platforms.length,
            })
          : t("explore.catalog.overview.reporting.contractEndMeta", {
              count: reports.onContractEnd,
              platform: nameOf(model, single.system),
              date: formatIsoDate(single.contractEnd, locale),
            })
      }
      link={(tile) =>
        single === undefined ? (
          <Link
            to="/r/$ref/kpis/reports"
            params={{ ref: currentRef }}
            className={tile.className}
            data-contract-end-tile=""
          >
            {tile.children}
          </Link>
        ) : (
          <Link
            to="/r/$ref/e/$key"
            params={{ ref: currentRef, key: single.system }}
            hash={DEPENDENTS_ID}
            className={tile.className}
            data-contract-end-tile=""
          >
            {tile.children}
          </Link>
        )
      }
    />
  );
}
