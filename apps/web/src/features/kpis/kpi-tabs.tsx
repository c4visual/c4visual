import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Segmented } from "../views/ui/panel";

/**
 * The tabs of "Kennzahlen": the KPI catalogue and the report inventory, on a ref
 * with physical tables also the coverage report „Herkunft“.
 */
export type KpiTab = "measures" | "reports" | "origin";

const ROUTES = {
  measures: "/r/$ref/kpis",
  reports: "/r/$ref/kpis/reports",
  origin: "/r/$ref/kpis/origin",
} as const satisfies Record<KpiTab, string>;

/**
 * The tabs of "Kennzahlen" under the page header, as Architektur's tabs: a segmented
 * control "Kennzahlen | Berichte", with `origin` (a ref that declares physical tables)
 * "Kennzahlen | Berichte | Herkunft". Each tab has its own route at the same ref; switching
 * leaves the other tab's filters behind. Every audience sees them.
 */
export function KpiTabs(props: {
  readonly currentRef: string;
  readonly active: KpiTab;
  readonly origin?: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div className="self-start">
      <Segmented<KpiTab>
        label={t("nav.kpis")}
        options={[
          { value: "measures", label: t("explore.kpis.tabs.measures") },
          { value: "reports", label: t("explore.kpis.tabs.reports") },
          ...(props.origin === true || props.active === "origin"
            ? [{ value: "origin" as const, label: t("explore.kpis.tabs.origin") }]
            : []),
        ]}
        value={props.active}
        onChange={(tab) => {
          if (tab === props.active) return;
          void navigate({ to: ROUTES[tab], params: { ref: props.currentRef } });
        }}
      />
    </div>
  );
}
