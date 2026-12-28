import type { Audience, InterviewSessionResponse } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { isElementKey, type OperationSummary, type ProcessDraftSummary } from "@c4visual/model";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { type DiagnosticLabels, diagnosticLabels, type PreviewNames } from "../diagnostics/render";
import { summaryText } from "../edit/preview-text";
import { Chip } from "../views/ui/panel";
import { drawnLaneName, type InterviewLaneNames } from "./bpmn-lanes";

export type InterviewEvidencePoint = NonNullable<
  InterviewSessionResponse["session"]
>["openPoints"][number];

/** Missing names never turn into technical fallback IDs for a participant. */
export function interviewEvidenceLabels(
  names: PreviewNames,
  audience: Audience,
  t: TFunction,
): DiagnosticLabels {
  const labels = diagnosticLabels(undefined, audience, names);
  if (labels.technical) return labels;
  return {
    technical: false,
    element: (key) =>
      Object.hasOwn(names.names, key)
        ? labels.element(key)
        : t("interview.evidence.unnamedElement"),
    step: (process, step) =>
      process !== undefined &&
      isElementKey(process, "process") &&
      Object.hasOwn(names.steps, process) &&
      Object.hasOwn(names.steps[process] ?? {}, step)
        ? labels.step(process, step)
        : t("interview.evidence.unnamedStep"),
  };
}

/**
 * The original lane label of a process's stored summary: only the summary of that very
 * process names its lanes, never another process's or a later drawing's.
 */
export function interviewLaneName(
  summaries: readonly ProcessDraftSummary[],
  process: string,
  lane: string,
): string | undefined {
  return summaries
    .find((summary) => summary.process === process)
    ?.laneNames?.find((item) => item.id === lane)?.name;
}

/**
 * Participant summaries retain authored names/text but never guess missing reference or lane IDs.
 * A lane is named by its original label in `processSummaries` (the frozen consent's or the stored
 * evidence's), else by its name in that very process's drawing of the draft (`drawnLanes`); a step
 * by its name in the draft. A step or lane without a known name reads without one ("Einen Schritt
 * aus „Sonderbedarf“ entfernen", `summaryText`), never as an id or a placeholder. A role the
 * operation renames reads by its earlier name (`previousNames` of the draft preview), as the
 * editor's preview names a renamed role: "Rolle Einkäufer/in: Name „Strategische Einkäufer“".
 */
export function interviewOperationText(
  summary: OperationSummary,
  current: PreviewNames,
  audience: Audience,
  t: TFunction,
  locale: Locale,
  processSummaries: readonly ProcessDraftSummary[] = [],
  previousNames: Readonly<Record<string, string>> = {},
  drawnLanes: InterviewLaneNames = {},
): string {
  const role = summary.op === "updateRole" ? summary.params.role : undefined;
  const names =
    typeof role === "string" && Object.hasOwn(previousNames, role)
      ? { ...current, names: { ...current.names, [role]: previousNames[role] as string } }
      : current;
  if (audience === "expert") return summaryText(summary, names, { audience, t, locale });
  const elements = new Map(Object.entries(names.names));
  for (const value of Object.values(summary.params))
    for (const item of Array.isArray(value) ? value : [value])
      if (isElementKey(item) && !elements.has(item))
        elements.set(item, t("interview.evidence.unnamedElement"));
  const process = summary.params.process;
  const safe = { ...names, names: Object.fromEntries(elements) };
  if (summary.op === "setProcessBpmn")
    return t(
      Array.isArray(summary.params.removed) && summary.params.removed.includes("bpmn")
        ? "interview.evidence.diagramRemoved"
        : "interview.evidence.diagramLinked",
      {
        process: interviewEvidenceLabels(safe, audience, t).element(
          typeof process === "string" ? process : "",
        ),
      },
    );
  return summaryText(summary, safe, {
    audience,
    t,
    locale,
    laneName: (process, lane) =>
      interviewLaneName(processSummaries, process, lane) ??
      drawnLaneName(drawnLanes, process, lane),
  });
}

/** Authored unsupported statements stay literal; typed references alone use audience labels. */
export function interviewPointText(
  point: InterviewEvidencePoint,
  labels: DiagnosticLabels,
  t: TFunction,
): string {
  if (point.kind === "document")
    return t(`interview.documents.point.${point.reason}`, {
      document: point.documentName,
      process: point.process,
      step: point.step,
    });
  if (point.kind === "unsupported")
    return `${t(`interview.evidence.unsupported.${point.reason}`)}: ${point.statement}`;
  if (point.kind === "approximation")
    return (
      t(
        point.reason === "loop_writers"
          ? "interview.evidence.approximationLoop"
          : point.reason === "parallel_branch_writers"
            ? "interview.evidence.approximationParallel"
            : "interview.evidence.approximation",
        {
          process: labels.element(point.process),
          data: labels.element(point.data),
          writers: point.writers.map((id) => labels.step(point.process, id)).join(", "),
        },
      ) +
      (labels.technical
        ? ` ${t("interview.evidence.branchIds", { split: point.split, join: point.join })}`
        : "")
    );
  return (
    t("interview.evidence.issue", {
      kind: t(`interview.evidence.kind.${point.kind}`),
      reason: labels.technical
        ? point.reason
        : point.reason === "file_exists"
          ? t("edit.errors.invalid.file_exists_plain")
          : point.reason === "invalid_text"
            ? t("edit.errors.invalid.invalid_text_plain")
            : t("interview.evidence.needsClarification"),
    }) +
    (point.operationIndex === undefined
      ? ""
      : ` ${t("interview.evidence.operation", { number: point.operationIndex + 1 })}`) +
    (labels.technical && point.path !== undefined ? ` (${point.path})` : "")
  );
}
export function InterviewOpenPoints(props: {
  readonly points: readonly InterviewEvidencePoint[];
  readonly names: PreviewNames;
  readonly audience: Audience;
}) {
  const { t } = useTranslation();
  const labels = interviewEvidenceLabels(props.names, props.audience, t);
  return props.points.length === 0 ? (
    <p className="text-[13px] text-text-3">{t("interview.evidence.noPoints")}</p>
  ) : (
    <ul className="list-disc space-y-2 break-words pl-5 text-[13px] leading-5">
      {props.points.map((point, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: immutable ordered evidence has no IDs and may repeat statements.
        <li key={`${index}-${point.kind}`} data-point-kind={point.kind}>
          {interviewPointText(point, labels, t)}
        </li>
      ))}
    </ul>
  );
}
/**
 * The open points that belong to no process: a process's own points (its summary's `openPoints`,
 * which the session's and the evidence's `openPoints` list as well) show under that process
 * (`InterviewProcessSummaries`), so each point is shown once. Removed as a multiset: a statement
 * repeated elsewhere stays.
 */
export function generalOpenPoints<T>(
  points: readonly T[],
  summaries: readonly Pick<ProcessDraftSummary, "openPoints">[],
): T[] {
  const owned = new Map<string, number>();
  for (const point of summaries.flatMap((summary) => summary.openPoints)) {
    const key = JSON.stringify(point);
    owned.set(key, (owned.get(key) ?? 0) + 1);
  }
  return points.filter((point) => {
    const key = JSON.stringify(point);
    const count = owned.get(key) ?? 0;
    if (count === 0) return true;
    owned.set(key, count - 1);
    return false;
  });
}

/**
 * „Offene Punkte“: the points that belong to no process, then each process with its own points
 * (`generalOpenPoints`): every point once. "Keine offenen Punkte" only when there is none at all.
 */
export function InterviewPoints(props: {
  readonly points: readonly InterviewEvidencePoint[];
  readonly summaries: readonly ProcessDraftSummary[];
  readonly names: PreviewNames;
  readonly audience: Audience;
}) {
  const general = generalOpenPoints(props.points, props.summaries);
  const none =
    general.length === 0 && props.summaries.every((summary) => summary.openPoints.length === 0);
  return (
    <div className="space-y-4">
      {(none || general.length > 0) && (
        <InterviewOpenPoints points={general} names={props.names} audience={props.audience} />
      )}
      {props.summaries.length > 0 && (
        <InterviewProcessSummaries
          summaries={props.summaries}
          names={props.names}
          audience={props.audience}
        />
      )}
    </div>
  );
}
export function InterviewProcessSummaries(props: {
  readonly summaries: readonly ProcessDraftSummary[];
  readonly names: PreviewNames;
  readonly audience: Audience;
}) {
  const { t } = useTranslation();
  const labels = interviewEvidenceLabels(props.names, props.audience, t);
  return (
    <ul className="space-y-3">
      {props.summaries.map((summary) => (
        <li key={summary.process} className="min-w-0 space-y-2 rounded-lg border border-border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <b className="break-words text-[13px]">{labels.element(summary.process)}</b>
            {(summary.approximate || labels.technical) && (
              <Chip tone={summary.approximate ? "accent" : "neutral"}>
                {t(
                  summary.approximate
                    ? "interview.evidence.approximate"
                    : "interview.evidence.noApproximation",
                )}
              </Chip>
            )}
          </div>
          <p className="text-[13px] text-text-3">
            {t("interview.evidence.counts", {
              tasks: t("interview.evidence.tasks", { count: summary.tasks }),
              lanes: t("interview.evidence.lanes", { count: summary.lanes }),
            })}
          </p>
          {summary.approximate && (
            <p className="text-[13px] leading-5">{t("interview.evidence.limit")}</p>
          )}
          {summary.openPoints.length > 0 && (
            <InterviewOpenPoints
              points={summary.openPoints}
              names={props.names}
              audience={props.audience}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
