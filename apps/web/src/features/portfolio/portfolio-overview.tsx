/**
 * "Betrieb und Portfolio" on the Architektur overview (spec §5): the table "Systeme nach
 * Lebenszyklus" (each phase opens the landscape filtered by it), the total of `cost_per_year`
 * with how many systems state one, and the date-relative hints for the viewer's current day
 * (vendor support ended, the last day to give notice near or past; each opens its element).
 * Nothing is rendered for a workspace whose systems set none of the keys. Under a contract-end
 * hint (C4V-VAL-009) of a system, the link „Was hängt an diesem System?“ with a count line opens
 * that system's section.
 *
 * No design draws the section, so it uses the overview's existing parts only (the uppercase
 * label, the rows, the muted meta text).
 */
import {
  type CompanyModel,
  currencyOf,
  dependentsOf,
  type ElementKey,
  type LandscapeKey,
  portfolioDateFindings,
  type SemanticModel,
  semanticModel,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { useAudience } from "../../preferences/audience-provider";
import { diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { DEPENDENTS_ID, dependentsSummary } from "../element/system-dependents";
import { type Translate, usePlainT } from "../views/text";
import { Label } from "../views/ui/panel";
import { formatCost, portfolioLabel, portfolioOverview, portfolioWord } from "./portfolio";
import { useToday } from "./today";

/** The contract-end hint (spec §5): the last day to give notice is near or past. */
const CONTRACT_END = "C4V-VAL-009";

const ROW =
  "flex w-full items-baseline rounded-lg px-1.5 py-[3px] text-left text-text-2 no-underline hover:bg-surface-subtle hover:text-text";

export function PortfolioOverviewSection(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const today = useToday();
  const id = useId();
  const { model, currentRef } = props;
  const overview = useMemo(() => portfolioOverview(model), [model]);
  const dated = useMemo(() => portfolioDateFindings(model, today), [model, today]);
  const hasContractEnd = dated.some((finding) => finding.code === CONTRACT_END);
  const semantic = useMemo(
    () => (hasContractEnd ? semanticModel(model) : undefined),
    [model, hasContractEnd],
  );
  if (overview === undefined && dated.length === 0) return null;
  const labels = diagnosticLabels(model, audience);
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1">
      <h3 id={id} className="m-0 px-1.5 font-normal">
        <Label>{t("explore.catalog.overview.portfolio.title")}</Label>
      </h3>
      {overview !== undefined && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] items-start gap-5">
          {overview.lifecycle.length > 0 && (
            <table className="w-full border-collapse">
              <caption className="px-1.5 pb-1 text-left text-text-muted">
                {t("explore.catalog.overview.portfolio.lifecycle")}
              </caption>
              <thead className="sr-only">
                <tr>
                  <th scope="col">{portfolioLabel(pt, "lifecycle")}</th>
                  <th scope="col">{t("explore.catalog.overview.portfolio.systems")}</th>
                </tr>
              </thead>
              <tbody>
                {overview.lifecycle.map((row) => (
                  <tr key={row.value ?? ""}>
                    <th scope="row" className="p-0 text-left font-normal">
                      {row.value === undefined ? (
                        <span className="block px-1.5 py-[3px] text-text-muted">
                          {t("explore.catalog.overview.portfolio.notSet")}
                        </span>
                      ) : (
                        <Link
                          to="/r/$ref/landscape"
                          params={{ ref: currentRef }}
                          search={{ lifecycle: row.value }}
                          className={ROW}
                        >
                          {portfolioWord(pt, model, "lifecycle", row.value)}
                        </Link>
                      )}
                    </th>
                    <td className="w-12 px-1.5 py-[3px] text-right text-text-muted tabular-nums">
                      {row.count}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {overview.cost !== undefined && (
            <dl className="m-0 px-1.5">
              <dt className="pb-1 text-text-muted">
                {t("explore.catalog.overview.portfolio.cost")}
              </dt>
              <dd className="m-0 font-semibold text-[15px] text-text tabular-nums">
                {formatCost(overview.cost.total, currencyOf(model), locale, overview.cost.decimals)}
              </dd>
              <dd className="m-0 text-text-muted">
                {t("explore.catalog.overview.portfolio.costCoverage", {
                  set: overview.cost.set,
                  total: overview.systems,
                })}
              </dd>
            </dl>
          )}
        </div>
      )}
      {dated.length > 0 && (
        <div className="flex flex-col gap-1 pt-2">
          <p className="m-0 px-1.5 text-text-muted">
            {t("explore.catalog.overview.portfolio.dates")}
          </p>
          <ul className="m-0 list-none p-0">
            {dated.map((finding) => (
              <li key={`${finding.code} ${finding.target}`} data-code={finding.code}>
                {finding.target === undefined ? (
                  diagnosticMessage(locale, finding, labels)
                ) : (
                  <Link
                    to="/r/$ref/e/$key"
                    params={{ ref: currentRef, key: finding.target }}
                    className={ROW}
                  >
                    {diagnosticMessage(locale, finding, labels)}
                  </Link>
                )}
                {finding.code === CONTRACT_END && finding.target !== undefined && (
                  <DependentsLink
                    model={model}
                    currentRef={currentRef}
                    system={finding.target}
                    semantic={semantic}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * „Was hängt an diesem System? 2 Berichte, 6 Kennzahlen, 10 Prozessschritte“ under a system's
 * contract-end hint: a link to the section on its page, the count line from the system's dependents
 * (reports, KPIs and steps; without any of them every dependent). Nothing for a key that is no
 * system.
 */
function DependentsLink(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly system: ElementKey;
  readonly semantic: SemanticModel | undefined;
}) {
  const t = usePlainT();
  const { model, currentRef, system, semantic } = props;
  const element = model.elements[system];
  const summary = useMemo(
    () =>
      element?.kind === "system"
        ? dependentsSummary(dependentsOf(model, system as LandscapeKey, { semantic }))
        : undefined,
    [model, system, element, semantic],
  );
  if (summary === undefined) return null;
  return (
    <span className="block px-1.5 py-[3px]" data-dependents-link={system}>
      <Link
        to="/r/$ref/e/$key"
        params={{ ref: currentRef, key: system }}
        hash={DEPENDENTS_ID}
        className="font-semibold text-[13px]"
      >
        {t("explore.element.dependents.title")}
      </Link>{" "}
      <span className="text-text-2">{summaryText(t, summary)}</span>
    </span>
  );
}

function summaryText(t: Translate, summary: ReturnType<typeof dependentsSummary>): string {
  const parts = [
    ...(summary.reports === 0
      ? []
      : [t("explore.element.dependents.summary.reports", { count: summary.reports })]),
    ...(summary.measures === 0
      ? []
      : [t("explore.element.dependents.summary.measures", { count: summary.measures })]),
    ...(summary.steps === 0
      ? []
      : [t("explore.element.dependents.summary.steps", { count: summary.steps })]),
  ];
  return parts.length > 0
    ? parts.join(", ")
    : t("explore.element.dependents.count", { count: summary.total });
}
