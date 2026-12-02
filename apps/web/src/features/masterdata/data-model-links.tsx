/**
 * The ways into the data model diagram: the switch „Diagramm | Busmatrix“ of the
 * Datenmodell tab (the existing segmented control, as Objekt | Matrix of the Datenhoheit tab) and
 * the link „Im Datenmodell zeigen“ of the KPI page (the star of the KPI's record), each record's
 * page (its star) and the „Berichtswesen“ block on Architektur's Überblick (the overview). The
 * links show in every mode: Management reaches the diagram through them, since its
 * Stammdaten show no Datenmodell tab. On the KPI and record pages the link is a secondary button
 * with Stammdaten's sidebar icon (`button`); the overview keeps the text link.
 */
import type { DataKey } from "@c4visual/model";
import { Link, useNavigate } from "@tanstack/react-router";
import { DatabaseIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { HeaderButtonIcon } from "../element/element-rail";
import { Segmented } from "../views/ui/panel";

/** The two pictures of the Datenmodell tab; the diagram is the default. */
export type DataModelView = "diagram" | "busMatrix";

export function DataModelViewSwitch(props: {
  readonly currentRef: string;
  readonly value: DataModelView;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <Segmented<DataModelView>
      label={t("explore.dataModel.views.label")}
      options={[
        { value: "diagram", label: t("explore.dataModel.views.diagram") },
        { value: "busMatrix", label: t("explore.dataModel.views.busMatrix") },
      ]}
      value={props.value}
      onChange={(next) => {
        if (next === props.value) return;
        void navigate({
          to: "/r/$ref/masterdata/data-model",
          params: { ref: props.currentRef },
          search: next === "busMatrix" ? { view: "busMatrix" } : {},
        });
      }}
    />
  );
}

/** „Im Datenmodell zeigen“: the star of `record`, or without one the overview. */
export function DataModelLink(props: {
  readonly currentRef: string;
  readonly record?: DataKey;
  readonly className?: string;
  /** An element page's header button with the icon, not the text link. */
  readonly button?: boolean;
}) {
  const { t } = useTranslation();
  const link = (
    <Link
      to="/r/$ref/masterdata/data-model"
      params={{ ref: props.currentRef }}
      search={props.record === undefined ? {} : { focus: props.record }}
      className={
        props.button === true ? "no-underline" : (props.className ?? "font-semibold text-[13px]")
      }
      data-data-model-link={props.record ?? ""}
    >
      {props.button === true && <HeaderButtonIcon icon={DatabaseIcon} />}
      {t("explore.dataModel.show")}
    </Link>
  );
  return props.button === true ? <Button asChild>{link}</Button> : link;
}
