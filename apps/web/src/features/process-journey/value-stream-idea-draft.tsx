/**
 * „Als Vorschlag entwerfen“ on an idea of a value stream's AI review report (#399): the AI drafts
 * edit operations for the idea, the server plans them on `main` through the one write path and
 * answers the draft with its impact on every value stream a changed process stands on („betrifft
 * auch“ for every stream but the report's). „Vorschlag erstellen“ makes an ordinary change
 * proposal of it, reviewed by Experts and admins. Experts and admins only; the server decides.
 * The AI's explanation is plain text, never HTML.
 */
import {
  AiBudgetExhaustedDetails,
  AiReportFailedDetails,
  AiUnavailableDetails,
  type CreateValueStreamDraftProposalResponse,
  type CreateValueStreamIdeaDraftResponse,
  ROUTES,
  ValueStreamDraftChangedDetails,
  type ValueStreamIdeaDraft,
  type ValueStreamImpact,
  type ValueStreamReportIdeaDraftState,
} from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { FilePenLineIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, callApi } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { summaryText } from "../edit/preview-text";
import { nameOf } from "../views/text";
import { formatScore } from "./maturity";

/** The text of a failed draft or proposal, by the API's error code and details. */
export function draftErrorText(t: TFunction, error: unknown): string {
  if (!(error instanceof ApiRequestError)) return t("explore.processMap.report.draft.error.failed");
  switch (error.code) {
    case "ai_unavailable": {
      const details = AiUnavailableDetails.safeParse(error.details);
      return t(
        `explore.processMap.report.draft.error.unavailable.${details.success ? details.data.availability : "disabled"}`,
      );
    }
    case "ai_budget_exhausted": {
      const details = AiBudgetExhaustedDetails.safeParse(error.details);
      return t(
        `explore.processMap.report.draft.error.budget.${details.success ? details.data.scope : "report"}`,
      );
    }
    case "ai_report_failed": {
      const details = AiReportFailedDetails.safeParse(error.details);
      return t(
        `explore.processMap.report.draft.error.aiFailed.${details.success ? details.data.reason : "provider"}`,
      );
    }
    case "ref_changed":
      return t("explore.processMap.report.draft.error.changed");
    case "compile_errors":
      return t("explore.processMap.report.draft.error.compileErrors");
    case "invalid_edit":
      return t("explore.processMap.report.draft.error.invalidEdit");
    case "invalid_changes":
      return t("explore.processMap.report.draft.error.noChanges");
    default:
      return t("explore.processMap.report.draft.error.failed");
  }
}

/** The idea's draft actions: draft, show the draft, create the proposal, or its proposal. */
export function IdeaDraft(props: {
  readonly model: CompanyModel;
  readonly reportId: string;
  readonly valueStream: string;
  readonly idea: number;
  readonly state: ValueStreamReportIdeaDraftState | undefined;
  /** Why a new draft cannot start (AI off, no key, a limit); `undefined`: it can. */
  readonly blocked: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const client = useQueryClient();
  const [shown, setShown] = useState<ValueStreamIdeaDraft | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const stored = useQuery({
    queryKey: ["valueStreamIdeaDraft", props.state?.draft],
    queryFn: ({ signal }) =>
      callApi(ROUTES.valueStreamIdeaDraft, {
        params: { id: props.state?.draft ?? "" },
        signal,
      }),
    enabled: open && shown === undefined && props.state !== undefined,
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["valueStreamReports", props.valueStream] });
    void client.invalidateQueries({ queryKey: ["valueStreamReport", props.reportId] });
  };
  const create = useMutation({
    mutationFn: () =>
      callApi(ROUTES.createValueStreamIdeaDraft, {
        params: { id: props.reportId },
        body: { idea: props.idea, locale },
      }),
    onSuccess: (answer: CreateValueStreamIdeaDraftResponse) => {
      setShown(answer.draft);
      setOpen(true);
      refresh();
    },
    // As the report: a proxy may give up while the server still stores the draft (#430).
    onError: refresh,
  });
  const draft = shown ?? stored.data;
  const proposal = draft?.proposal ?? props.state?.proposal ?? null;
  return (
    <div className="flex flex-col gap-1" data-idea-draft={props.idea}>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {proposal !== null ? (
          <Link
            to="/r/$ref/review/proposals/$number"
            params={{ ref: "main", number: String(proposal.number) }}
            data-idea-proposal={proposal.number}
          >
            {t("explore.processMap.report.draft.proposal", {
              number: proposal.number,
              status: t(`explore.processMap.report.draft.status.${proposal.status}`),
            })}
          </Link>
        ) : (
          <Button
            onClick={() => create.mutate()}
            disabled={props.blocked || create.isPending}
            data-idea-draft-start=""
          >
            <FilePenLineIcon aria-hidden="true" className="size-4" />
            {t(
              create.isPending
                ? "explore.processMap.report.draft.running"
                : "explore.processMap.report.draft.action",
            )}
          </Button>
        )}
        {props.state !== undefined && proposal === null && !open && (
          <span className="text-text-3" data-idea-draft-state={props.state.status}>
            {t(
              props.state.status === "ready"
                ? "explore.processMap.report.draft.readyState"
                : "explore.processMap.report.draft.refusedState",
            )}
          </span>
        )}
        {(props.state !== undefined || draft !== undefined) && (
          <button
            type="button"
            className="cursor-pointer text-text-link underline-offset-2 hover:underline"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            data-idea-draft-toggle=""
          >
            {t(
              open
                ? "explore.processMap.report.draft.hide"
                : "explore.processMap.report.draft.show",
            )}
          </button>
        )}
      </span>
      <div role="status" className="text-[13px]">
        {create.isPending && (
          <p className="m-0 text-text-2" data-idea-draft-progress="">
            {t("explore.processMap.report.draft.progress")}
          </p>
        )}
        {create.isError && !create.isPending && (
          <p className="m-0 text-error-text" data-idea-draft-error="">
            {draftErrorText(t, create.error)}
          </p>
        )}
      </div>
      {open && draft !== undefined && (
        <DraftView
          model={props.model}
          draft={draft}
          onChange={(next) => {
            setShown(next);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/** A draft: the AI's explanation, the operations or why it was refused, the impact, the action. */
function DraftView(props: {
  readonly model: CompanyModel;
  readonly draft: ValueStreamIdeaDraft;
  readonly onChange: (draft: ValueStreamIdeaDraft) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const { draft, model } = props;
  const propose = useMutation({
    mutationFn: () =>
      callApi(ROUTES.createValueStreamDraftProposal, {
        params: { id: draft.id },
        body: { planHash: draft.preview?.planHash ?? "" },
      }),
    onSuccess: (answer: CreateValueStreamDraftProposalResponse) => props.onChange(answer.draft),
    onError: (error) => {
      // main moved and the plan or impact changed: show the new draft to confirm.
      if (error instanceof ApiRequestError && error.code === "ref_changed") {
        const details = ValueStreamDraftChangedDetails.safeParse(error.details);
        if (details.success) props.onChange(details.data.draft);
      }
    },
  });
  const { preview, refusal } = draft;
  return (
    <section
      className="flex flex-col gap-2 rounded-md border border-border p-3"
      aria-label={t("explore.processMap.report.draft.title")}
      data-idea-draft-view={draft.status}
    >
      <p className="m-0 text-[12px] text-text-3">
        {t("explore.processMap.report.draft.planned", { commit: draft.baseCommit.slice(0, 7) })}
      </p>
      {draft.explanation !== "" && (
        <p className="m-0 whitespace-pre-line text-[14px]" lang={draft.locale}>
          {draft.explanation}
        </p>
      )}
      {refusal !== null && (
        <p className="m-0 text-[13px] text-error-text" data-idea-draft-refusal={refusal.reason}>
          {t("explore.processMap.report.draft.refused")}{" "}
          {t(`explore.processMap.report.draft.refusal.${refusal.reason}`, {
            op: refusal.op ?? "",
            key: refusal.key === undefined ? "" : nameOf(model, refusal.key as never),
            reason: refusal.edit?.reason ?? "",
          })}
          {refusal.introduced !== undefined && refusal.introduced.length > 0 && (
            <span className="ml-1 font-mono text-[12px]">
              ({[...new Set(refusal.introduced.map((finding) => finding.code))].join(", ")})
            </span>
          )}
        </p>
      )}
      {preview !== null && preview.summaries.length > 0 && (
        <div className="flex flex-col gap-1">
          <h6 className="m-0 font-semibold text-[13px]">
            {t("explore.processMap.report.draft.operations")}
          </h6>
          <ul className="m-0 list-disc pl-5 text-[13px]" data-idea-draft-operations="">
            {preview.summaries.map((summary, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a draft's operations never move.
              <li key={index}>{summaryText(summary, preview, { t, locale, audience, model })}</li>
            ))}
          </ul>
        </div>
      )}
      {draft.impact.length > 0 && (
        <div className="flex flex-col gap-1">
          <h6 className="m-0 font-semibold text-[13px]">
            {t("explore.processMap.report.draft.impact")}
          </h6>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
            {draft.impact.map((stream) => (
              <ImpactItem key={stream.valueStream} model={model} stream={stream} />
            ))}
          </ul>
        </div>
      )}
      {draft.status === "ready" && draft.proposal === null && (
        <div className="flex flex-col gap-1">
          <span>
            <Button
              variant="primary"
              onClick={() => propose.mutate()}
              disabled={propose.isPending}
              data-idea-draft-propose=""
            >
              {t(
                propose.isPending
                  ? "explore.processMap.report.draft.creating"
                  : "explore.processMap.report.draft.create",
              )}
            </Button>
          </span>
          <p className="m-0 text-[12px] text-text-3">
            {t("explore.processMap.report.draft.createHint")}
          </p>
          <div role="status" className="text-[13px]">
            {propose.isError && !propose.isPending && (
              <p className="m-0 text-error-text" data-idea-draft-propose-error="">
                {draftErrorText(t, propose.error)}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** One value stream of the impact: its score before and after, what appears and disappears. */
function ImpactItem(props: { readonly model: CompanyModel; readonly stream: ValueStreamImpact }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { stream, model } = props;
  const name = nameOf(model, stream.valueStream as never);
  const score = (value: number | null) =>
    value === null ? t("explore.processMap.report.draft.noScore") : formatScore(value, locale);
  const edges = (
    key: "followUpsAdded" | "followUpsRemoved" | "hintsAdded" | "hintsRemoved",
    list: readonly { readonly from: string; readonly to: string }[],
  ) =>
    list.length === 0 ? null : (
      <span data-impact-edges={key}>
        {t(`explore.processMap.report.draft.${key}`)}:{" "}
        {list
          .map(
            (edge) => `${nameOf(model, edge.from as never)} → ${nameOf(model, edge.to as never)}`,
          )
          .join(", ")}
      </span>
    );
  const cut = stream.followUps.cut + stream.hints.cut;
  const changes =
    stream.followUps.added.length +
    stream.followUps.removed.length +
    stream.hints.added.length +
    stream.hints.removed.length;
  return (
    <li className="flex flex-col gap-0.5" data-impact={stream.valueStream}>
      <span className="flex flex-wrap items-center gap-x-2">
        <span className="font-semibold">{name}</span>
        {!stream.primary && (
          <span
            className="rounded-full border border-border px-2 text-[12px] text-text-2"
            data-impact-also-affects=""
          >
            {t("explore.processMap.report.draft.alsoAffects", { stream: name })}
          </span>
        )}
        <span className="text-text-2">
          {t("explore.processMap.report.draft.score", {
            before: score(stream.before),
            after: score(stream.after),
          })}
        </span>
      </span>
      {edges("followUpsAdded", stream.followUps.added)}
      {edges("followUpsRemoved", stream.followUps.removed)}
      {edges("hintsAdded", stream.hints.added)}
      {edges("hintsRemoved", stream.hints.removed)}
      {changes === 0 && (
        <span className="text-text-3">{t("explore.processMap.report.draft.noFlowChange")}</span>
      )}
      {cut > 0 && (
        <span className="text-text-3">
          {t("explore.processMap.report.draft.cut", { count: cut })}
        </span>
      )}
    </li>
  );
}
