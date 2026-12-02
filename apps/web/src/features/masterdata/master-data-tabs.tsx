import type { Audience } from "@c4visual/api-contract";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAudience } from "../../preferences/audience-provider";
import { Segmented } from "../views/ui/panel";

/**
 * The tabs of "Stammdaten": Datenhoheit (today's page: the matrix and the
 * object pages), Bewegungsdaten (the records and their pages) and Datenmodell (the bus matrix and
 * the coverage).
 */
export type MasterDataTab = "ownership" | "transactions" | "dataModel";

/**
 * Each tab's route. Every segment holds a hyphen, which no DSL id does, so no tab shadows the page
 * of a data id at `/r/$ref/masterdata/$id`.
 */
export const MASTER_DATA_TAB_ROUTES = {
  ownership: "/r/$ref/masterdata/data-ownership",
  transactions: "/r/$ref/masterdata/transaction-data",
  dataModel: "/r/$ref/masterdata/data-model",
} as const satisfies Record<MasterDataTab, string>;

/**
 * The tabs' older segments (`/r/$ref/masterdata/matrix`, `/r/$ref/masterdata/transactions`): such
 * an address reaches `/r/$ref/masterdata/$id`, which shows the data of that id
 * when there is one and otherwise sends to the tab, so old links and bookmarks keep working.
 */
export function formerTabSegment(id: string): MasterDataTab | undefined {
  if (id === "matrix") return "ownership";
  if (id === "transactions") return "transactions";
  return undefined;
}

/** The modes each tab shows in: Bewegungsdaten and Datenmodell not in Management. */
const AUDIENCES: Record<MasterDataTab, readonly Audience[]> = {
  ownership: ["management", "keyuser", "expert"],
  transactions: ["keyuser", "expert"],
  dataModel: ["keyuser", "expert"],
};

/** The tabs `audience` shows, in order. */
export function masterDataTabsFor(audience: Audience): MasterDataTab[] {
  return (Object.keys(MASTER_DATA_TAB_ROUTES) as MasterDataTab[]).filter((tab) =>
    AUDIENCES[tab].includes(audience),
  );
}

/**
 * The tabs under the page header, as the tabs of "Kennzahlen": a segmented control
 * „Datenhoheit | Bewegungsdaten | Datenmodell“, each tab its own route at the same ref. A mode that shows only
 * one tab (Management) shows no control.
 */
export function MasterDataTabs(props: {
  readonly currentRef: string;
  readonly active: MasterDataTab;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { audience } = useAudience();
  const tabs = masterDataTabsFor(audience);
  if (tabs.length < 2) return null;
  return (
    <div className="self-start">
      <Segmented<MasterDataTab>
        label={t("nav.masterData")}
        options={tabs.map((tab) => ({
          value: tab,
          label: t(`explore.masterData.tabs.${tab}`),
        }))}
        value={props.active}
        onChange={(tab) => {
          if (tab === props.active) return;
          void navigate({ to: MASTER_DATA_TAB_ROUTES[tab], params: { ref: props.currentRef } });
        }}
      />
    </div>
  );
}
