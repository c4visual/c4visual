import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { useAudience } from "../../preferences/audience-provider";
import { Segmented } from "../views/ui/panel";

/** The pages of "Architektur": the catalog and its tables (Datenquellen). */
export type ArchitectureTab =
  "overview" | "interfaces" | "dataSources" | "processMatrix" | "comments";

const ROUTES = {
  overview: "/r/$ref/e",
  interfaces: "/r/$ref/e/interfaces",
  dataSources: "/r/$ref/e/data-sources",
  processMatrix: "/r/$ref/e/process-matrix",
  comments: "/r/$ref/e/comments",
} as const satisfies Record<ArchitectureTab, string>;

/**
 * The tabs of "Architektur" under the page header, as the tabs of "Prüfung" (`ReviewTabs`): a
 * segmented control "Überblick | Schnittstellen | Datenquellen | Prozesse × Systeme". Each tab has
 * its own route at the same ref; switching leaves the other tab's filters behind. Every audience
 * sees them, „Datenquellen“ only Experts: its tables are named by their physical
 * names, as the palette lists tables in Expert mode only. „Kommentare“ (ADR-0044) only Experts
 * and admins, whatever the mode: it is their analysis of the reviews. A page, opened by its
 * address in another mode, keeps the tab shown as the active one.
 */
export function ArchitectureTabs(props: {
  readonly currentRef: string;
  readonly active: ArchitectureTab;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { audience } = useAudience();
  const role = useSession().data?.role;
  const areas = useAreas(props.currentRef);
  const tabs = (Object.keys(ROUTES) as ArchitectureTab[]).filter(
    (tab) =>
      props.active === tab ||
      (tab === "dataSources"
        ? audience === "expert"
        : tab === "comments"
          ? areas.isOn("processComments") && (role === "expert" || role === "admin")
          : true),
  );
  return (
    <div className="self-start">
      <Segmented<ArchitectureTab>
        label={t("nav.architecture")}
        options={tabs.map((tab) => ({ value: tab, label: t(`explore.catalog.tabs.${tab}`) }))}
        value={props.active}
        onChange={(tab) => {
          if (tab === props.active) return;
          void navigate({ to: ROUTES[tab], params: { ref: props.currentRef } });
        }}
      />
    </div>
  );
}
