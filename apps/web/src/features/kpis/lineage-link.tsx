/**
 * „Herkunft als Diagramm“: the link to the lineage diagram of a KPI or report, in
 * the header of the KPI page (beside „Im Datenmodell zeigen“), the report page and the table page,
 * in every mode (Management reads the diagram in business words). It shows on a ref that declares
 * physical tables: without them the diagram has nothing to trace. A secondary button with
 * Kennzahlen's sidebar icon, as the list pages' header buttons.
 */
import { type CompanyModel, elementsOfKind } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { GaugeIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { HeaderButtonIcon } from "../element/element-rail";

/** Whether the model declares physical tables, so the lineage diagram has something to draw. */
export function hasLineage(model: CompanyModel): boolean {
  return elementsOfKind(model, "table").length > 0;
}

export function LineageLink(props: {
  readonly currentRef: string;
  /** The KPI or report (`measure:…`, `report:…`). */
  readonly focus: string;
}) {
  const { t } = useTranslation();
  return (
    <Button asChild>
      <Link
        to="/r/$ref/kpis/$key/lineage"
        params={{ ref: props.currentRef, key: props.focus }}
        className="no-underline"
        data-lineage-link={props.focus}
      >
        <HeaderButtonIcon icon={GaugeIcon} />
        {t("explore.lineage.show")}
      </Link>
    </Button>
  );
}
