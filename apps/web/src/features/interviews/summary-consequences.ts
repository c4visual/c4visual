import type { InterviewDraftPreview } from "@c4visual/api-contract";
import type { OperationSummary, Process, ProcessStep } from "@c4visual/model";
import type { TFunction } from "i18next";
import type { DiagnosticLabels } from "../diagnostics/render";

/** The BPMN lane a step is drawn in (`StepSequence.lanes`), if any. */
function stepLane(
  preview: InterviewDraftPreview,
  process: Process,
  step: ProcessStep,
): string | undefined {
  const sequence = Object.hasOwn(preview.stepSequences, process.key)
    ? preview.stepSequences[process.key]
    : undefined;
  const lanes = sequence?.lanes;
  return lanes !== undefined && Object.hasOwn(lanes, step.id) ? lanes[step.id] : undefined;
}

/** A step's performer as the journey resolves it: its own `role`, else its BPMN lane's performer. */
function stepPerformer(
  preview: InterviewDraftPreview,
  process: Process,
  step: ProcessStep,
): string | undefined {
  if (step.performer !== undefined) return step.performer;
  const lane = stepLane(preview, process, step);
  return lane === undefined ? undefined : process.lanes.find((item) => item.id === lane)?.performer;
}

function processes(preview: InterviewDraftPreview): readonly Process[] {
  return preview.elements.filter((element): element is Process => element.kind === "process");
}

/**
 * What an operation of the confirmation summary does to existing steps, in plain words, when its
 * own summary line does not say it: a renamed role keeps its key, so its steps follow it
 * ("Die Rolle „Einkäufer/in“ heißt jetzt „Strategische Einkäufer“. Ihre 6 Prozessschritte bleiben
 * ihr zugeordnet."); a lane's new performer takes over the lane's steps; a step's own performer.
 * Counted on the frozen draft preview. `undefined` for every other operation.
 */
export function interviewSummaryConsequence(
  summary: OperationSummary,
  preview: InterviewDraftPreview,
  labels: DiagnosticLabels,
  t: TFunction,
): string | undefined {
  const { params } = summary;
  if (summary.op === "updateRole" && typeof params.role === "string") {
    const role = params.role;
    if (typeof params.name !== "string") return undefined;
    const previous = preview.previousNames;
    const from =
      previous !== undefined && Object.hasOwn(previous, role) ? previous[role] : undefined;
    const renamed =
      from !== undefined && from !== params.name
        ? t("interview.summary.roleRenamed", { from, name: params.name })
        : t("interview.summary.roleNamed", { name: params.name });
    const steps = processes(preview).reduce(
      (sum, process) =>
        sum + process.steps.filter((step) => stepPerformer(preview, process, step) === role).length,
      0,
    );
    return steps === 0
      ? renamed
      : `${renamed} ${t("interview.summary.roleSteps", { count: steps })}`;
  }
  if (
    summary.op === "setLanePerformer" &&
    typeof params.performer === "string" &&
    typeof params.process === "string" &&
    typeof params.lane === "string"
  ) {
    const process = processes(preview).find((item) => item.key === params.process);
    if (process === undefined) return undefined;
    const steps = process.steps.filter(
      (step) => step.performer === undefined && stepLane(preview, process, step) === params.lane,
    ).length;
    return steps === 0
      ? undefined
      : t("interview.summary.laneSteps", {
          count: steps,
          performer: labels.element(params.performer),
          process: labels.element(params.process),
        });
  }
  if (
    summary.op === "linkStep" &&
    typeof params.performer === "string" &&
    typeof params.process === "string" &&
    typeof params.step === "string"
  )
    return t("interview.summary.stepPerformer", {
      performer: labels.element(params.performer),
      step: labels.step(params.process, params.step),
    });
  return undefined;
}
