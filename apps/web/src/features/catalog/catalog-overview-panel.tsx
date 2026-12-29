/**
 * "Überblick": the right column of "Architektur" before an element is chosen. The hint
 * line, the tree's counts per catalog group and department (each reveals its entry in the tree),
 * the open findings as severity chips (each opens Diagnosen filtered by it) and the local elements
 * still to review (C4V-LOC-001, each opens its element page; the heading opens the tab Lokale
 * Elemente of "Prüfung"). Experts also see DSL paths. Between the counts and the findings sits
 * "Betrieb und Portfolio" (`PortfolioOverviewSection`) when systems set the well-known
 * properties, then "Berichtswesen" (`ReportingOverviewSection`) when the
 * workspace has KPIs or reports.
 */
import type { CompanyModel, Diagnostic } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { areaOfKind, useAreas } from "../../lib/areas";
import { useAudience } from "../../preferences/audience-provider";
import { SeverityCountChips } from "../diagnostics/severity";
import { ReportingOverviewSection } from "../kpis/reporting-overview";
import { PortfolioOverviewSection } from "../portfolio/portfolio-overview";
import { dslPath } from "../views/text";
import { Label, Panel } from "../views/ui/panel";
import { catalogOverview } from "./catalog-overview";
import { catalogTree } from "./catalog-tree";
import { GROUP_LABELS, RowMeta } from "./catalog-tree-panel";

const ROW =
  "flex w-full cursor-pointer items-baseline rounded-lg px-1.5 py-[3px] text-left text-text-2 no-underline hover:bg-surface-subtle hover:text-text";

export function CatalogOverviewPanel(props: {
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  readonly currentRef: string;
  /** Shows a catalog group (its id) or a department (its key) in the tree. */
  readonly onReveal: (entry: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const { model, diagnostics, currentRef, onReveal } = props;
  const areas = useAreas(currentRef);
  const overview = useMemo(
    () =>
      catalogOverview(
        catalogTree(model, i18n.language, (kind) => areas.isOn(areaOfKind(kind))),
        model,
        diagnostics,
        i18n.language,
      ),
    [model, diagnostics, i18n.language, areas],
  );
  // The space is a text node, so the row's accessible name keeps it ("Einkauf 3 · 2 lokal einkauf");
  // a margin alone gives none in browsers. With the margin it keeps the 8px gap (a 13px Plex Sans
  // space is 3px).
  const path = (key: string) =>
    technical && (
      <>
        {" "}
        <span className="ml-[5px] font-mono text-text-muted text-xs">{dslPath(key)}</span>
      </>
    );
  return (
    <Panel
      aria-label={t("explore.catalog.overview.title")}
      title={t("explore.catalog.overview.title")}
      className="flex-[999_1_560px]"
      bodyClassName="flex flex-col gap-5 px-[18px] py-4 text-[13px] leading-5"
    >
      <p className="m-0 text-text-2">{t("explore.catalog.hint")}</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-5">
        <Section label={t("explore.catalog.catalog")}>
          <ul className="m-0 list-none p-0">
            {overview.groups.map((group) => (
              <li key={group.id}>
                <button type="button" onClick={() => onReveal(group.id)} className={ROW}>
                  <span className="min-w-0">
                    {t(GROUP_LABELS[group.id])}
                    <RowMeta className="text-text-muted">{group.count}</RowMeta>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
        <Section label={t("explore.catalog.departments")}>
          <ul className="m-0 list-none p-0">
            {overview.departments.map((entry) => (
              <li key={entry.department.key}>
                <button
                  type="button"
                  onClick={() => onReveal(entry.department.key)}
                  className={ROW}
                >
                  <span className="min-w-0">
                    {entry.department.name}
                    <RowMeta className="text-text-muted">{entry.count}</RowMeta>
                    {entry.local > 0 && (
                      <RowMeta className="text-warning-text">
                        {"· "}
                        {t("explore.catalog.local", { count: entry.local })}
                      </RowMeta>
                    )}
                    {path(entry.department.key)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      </div>
      <PortfolioOverviewSection model={model} currentRef={currentRef} />
      <ReportingOverviewSection model={model} currentRef={currentRef} />
      <Section label={t("explore.catalog.overview.findings")}>
        <div className="px-1.5 pt-0.5">
          <SeverityCountChips counts={overview.severities} linkRef={currentRef} />
        </div>
      </Section>
      <Section
        label={`${t("explore.catalog.overview.review")} · ${overview.review.length}`}
        link={(label) => (
          <Link
            to="/r/$ref/review/local"
            params={{ ref: currentRef }}
            className="text-text-muted no-underline decoration-text-muted hover:underline"
          >
            {label}
          </Link>
        )}
      >
        {overview.review.length === 0 ? (
          <p className="m-0 px-1.5 text-text-3">{t("explore.catalog.overview.reviewEmpty")}</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {overview.review.map(({ element, department }) => (
              <li key={element.key}>
                <Link
                  to="/r/$ref/e/$key"
                  params={{ ref: currentRef, key: element.key }}
                  className={ROW}
                >
                  <span className="min-w-0">
                    {element.name}
                    {department !== undefined && (
                      <RowMeta className="text-text-muted">· {department.name}</RowMeta>
                    )}
                    {path(element.key)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </Panel>
  );
}

/**
 * A labelled part of the overview: the tree's uppercase label as its heading; `link` wraps the
 * label in a link to the page that holds the whole list.
 */
function Section(props: {
  readonly label: string;
  readonly link?: (label: ReactNode) => ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  const label = <Label>{props.label}</Label>;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1">
      <h3 id={id} className="m-0 px-1.5 font-normal">
        {props.link === undefined ? label : props.link(label)}
      </h3>
      {props.children}
    </section>
  );
}
