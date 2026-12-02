/**
 * Links from an element to the views that show it: a system's context (landscape L2), a
 * department's landscape (L1), a process journey, a Stammdaten map, a record's page (transaction
 * data and its fields, not in Management mode), the capability map. On an element page they are the
 * header's buttons with an icon (`ElementHeaderActions`), each the sidebar icon of the
 * section it opens; the side panel beside a diagram keeps its buttons without one.
 */
import type { DataKey, LandscapeKey, ModelElement } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import {
  CodeIcon,
  DatabaseIcon,
  LayersIcon,
  LayoutGridIcon,
  type LucideIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useAudience } from "../../preferences/audience-provider";
import { useCompiled } from "../views/compiled";
import { dslPath } from "../views/text";
import { HeaderButtonIcon } from "./element-rail";

const LINK = "no-underline hover:text-text";

/** The sidebar icon of the section a link opens, on an element page's header button. */
type IconOf = (icon: LucideIcon) => ReactNode;
const NO_ICON: IconOf = () => null;
const WITH_ICON: IconOf = (icon) => <HeaderButtonIcon icon={icon} />;

/**
 * An element page's header buttons: the element's view (Landschaft's icon for a
 * system's context or a department's landscape, Prozesse's for a journey, Stammdaten's for a map
 * or a record's page, Fähigkeiten's for the capability map), then on a system's page in Expert
 * mode „In Datenquellen zeigen“ (Architektur's icon) when tables lie in it.
 */
export function ElementHeaderActions(props: {
  readonly element: ModelElement;
  readonly currentRef: string;
  /** „In Datenquellen zeigen“ (a system with tables, Expert mode). */
  readonly dataSources?: ReactNode;
}) {
  return (
    <>
      <ViewLink element={props.element} currentRef={props.currentRef} icon={WITH_ICON} />
      {props.dataSources}
    </>
  );
}

/** „In Datenquellen zeigen“: the Datenquellen list filtered to `system` (and its side). */
export function DataSourcesButton(props: {
  readonly currentRef: string;
  readonly system: LandscapeKey;
  readonly side: "dwh" | undefined;
}) {
  const { t } = useTranslation();
  return (
    <Button asChild>
      <Link
        to="/r/$ref/e/data-sources"
        params={{ ref: props.currentRef }}
        search={{ system: props.system, ...(props.side === undefined ? {} : { side: props.side }) }}
        className="no-underline"
        data-show-in-data-sources=""
      >
        <HeaderButtonIcon icon={CodeIcon} />
        {t("explore.element.showInDataSources")}
      </Link>
    </Button>
  );
}

export function ElementViewLinks(props: {
  readonly element: ModelElement;
  readonly currentRef: string;
  /** Also link to the element's own page (the side panel). */
  readonly details?: boolean;
  /** The link to the element's view; `false` where the panel's primary action opens it. */
  readonly views?: boolean;
}) {
  const { t } = useTranslation();
  const { element, currentRef: ref } = props;
  return (
    <>
      {props.details === true && (
        <Button asChild>
          <Link to="/r/$ref/e/$key" params={{ ref, key: element.key }} className={LINK}>
            {t("explore.element.open")}
          </Link>
        </Button>
      )}
      {props.views !== false && <ViewLink element={element} currentRef={ref} icon={NO_ICON} />}
    </>
  );
}

function ViewLink({
  element,
  currentRef: ref,
  icon,
}: {
  readonly element: ModelElement;
  readonly currentRef: string;
  readonly icon: IconOf;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  // A record's page (Bewegungsdaten) shows in KeyUser and Expert mode.
  const recordLink = (record: string) =>
    audience === "management" ? null : (
      <Button asChild>
        <Link to="/r/$ref/masterdata/$id" params={{ ref, id: dslPath(record) }} className={LINK}>
          {icon(DatabaseIcon)}
          {t("explore.element.links.transactionData")}
        </Link>
      </Button>
    );
  switch (element.kind) {
    case "system":
    case "module":
    case "container":
    case "component":
      return (
        <Button asChild>
          <Link
            to="/r/$ref/landscape"
            params={{ ref }}
            search={{ level: "L2", focus: element.key }}
            className={LINK}
          >
            {icon(LayersIcon)}
            {t("explore.element.links.systemContext")}
          </Link>
        </Button>
      );
    case "department":
    case "site":
      return (
        <Button asChild>
          <Link
            to="/r/$ref/landscape"
            params={{ ref }}
            search={{ level: "L1", focus: element.key }}
            className={LINK}
          >
            {icon(LayersIcon)}
            {t("explore.element.links.landscape")}
          </Link>
        </Button>
      );
    case "process":
      return (
        <Button asChild>
          <Link
            to="/r/$ref/process/$id"
            params={{ ref, id: dslPath(element.key) }}
            className={LINK}
          >
            {icon(WorkflowIcon)}
            {t("explore.element.links.journey")}
          </Link>
        </Button>
      );
    case "masterData":
    case "attributeGroup": {
      const object = element.kind === "attributeGroup" ? element.parent : element.key;
      return (
        <Button asChild>
          <Link to="/r/$ref/masterdata/$id" params={{ ref, id: dslPath(object) }} className={LINK}>
            {icon(DatabaseIcon)}
            {t("explore.element.links.masterData")}
          </Link>
        </Button>
      );
    }
    case "transactionData":
      return recordLink(element.key);
    case "field":
      return (
        <FieldParentLink
          parent={element.parent}
          currentRef={ref}
          recordLink={recordLink}
          icon={icon}
        />
      );
    case "capability":
      return (
        <Button asChild>
          <Link to="/r/$ref/capabilities" params={{ ref }} className={LINK}>
            {icon(LayoutGridIcon)}
            {t("explore.element.links.capabilities")}
          </Link>
        </Button>
      );
    default:
      return null;
  }
}

/** A field's object: its Stammdaten map, or its record's page. */
function FieldParentLink(props: {
  readonly parent: DataKey;
  readonly currentRef: string;
  readonly recordLink: (record: string) => ReactNode;
  readonly icon: IconOf;
}) {
  const { t } = useTranslation();
  const compiled = useCompiled(props.currentRef);
  const parent = compiled.data?.model.elements[props.parent];
  if (parent?.kind === "transactionData") return props.recordLink(parent.key);
  if (parent?.kind !== "masterData") return null;
  return (
    <Button asChild>
      <Link
        to="/r/$ref/masterdata/$id"
        params={{ ref: props.currentRef, id: dslPath(parent.key) }}
        className={LINK}
      >
        {props.icon(DatabaseIcon)}
        {t("explore.element.links.masterData")}
      </Link>
    </Button>
  );
}
