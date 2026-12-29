import type { Audience, Session } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type Diagnostic,
  type ElementKey,
  isElementKey,
  systemOf,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAreas } from "../../lib/areas";
import { dataFlowFindingId, MEDIENBRUCH } from "../edit/forms/data-flow";
import { editPanelAccess } from "../edit/panel-access";
import { editSubmitModes } from "../edit/submit";
import type { ProposalAuthor } from "../process-edit/proposal-author";
import { dslPath } from "../views/names";

/** Which elements actually have a review card in the compile of this ref. */
export interface FindingActionContext {
  readonly model: CompanyModel;
  readonly localItems: ReadonlySet<ElementKey>;
  readonly session: Session;
  readonly audience: Audience;
  readonly proposal: ProposalAuthor;
}

export function FindingAction(props: {
  readonly context: FindingActionContext;
  readonly diagnostic: Diagnostic;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const areas = useAreas(props.currentRef);
  const { diagnostic, currentRef: ref } = props;
  const { model, session, audience, proposal, localItems } = props.context;
  const { code, target, params } = diagnostic;
  if (target === undefined || diagnostic.severity === "error") return null;
  const className = "mt-1 block w-fit text-[13px]";
  if (
    code === "C4V-LOC-001" ||
    code === "C4V-LOC-002" ||
    code === "C4V-MD-004" ||
    code === "C4V-KPI-010"
  ) {
    if (audience !== "expert" || editSubmitModes(session.role, ref)?.primary !== "commit")
      return null;
    const item =
      code === "C4V-MD-004" || code === "C4V-KPI-010"
        ? isElementKey(params.system, "element")
          ? systemOf(model, params.system)
          : undefined
        : target;
    if (item === undefined || !localItems.has(item)) return null;
    return (
      <Link className={className} to="/r/$ref/review/local" params={{ ref }} hash={`local-${item}`}>
        {t("review.diagnostics.action.local")}
      </Link>
    );
  }
  if (code !== "C4V-VS-004" && code !== MEDIENBRUCH) return null;
  const process = model.elements[target];
  if (
    process?.kind !== "process" ||
    !isElementKey(process.department, "org") ||
    proposal.interview ||
    !editPanelAccess({
      role: session.role,
      scope: session.departments,
      department: process.department,
      ref,
      audience,
      ownProposal: proposal.author === session.user.id,
    })
  )
    return null;
  if (code === "C4V-VS-004") {
    // The hint it leads to is not on the process's page while value streams are switched off.
    if (
      !areas.isOn("valueStreams") ||
      !isElementKey(params.followUp, "process") ||
      model.elements[params.followUp]?.kind !== "process"
    )
      return null;
    return (
      <Link
        className={className}
        to="/r/$ref/process/$id"
        params={{ ref, id: dslPath(process.key) }}
        hash={`successor-${params.followUp}`}
      >
        {t("review.diagnostics.action.successor")}
      </Link>
    );
  }
  const flow = dataFlowFindingId(diagnostic);
  if (flow === undefined) return null;
  return (
    <Link
      className={className}
      to="/r/$ref/my-area"
      params={{ ref }}
      search={{ department: process.department, flow }}
    >
      {t("explore.myArea.findings.recordDataFlow")}
    </Link>
  );
}
