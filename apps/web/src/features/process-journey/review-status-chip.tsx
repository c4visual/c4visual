/**
 * The process page's status chip (#402, ADR-0046) beside „Kernprozess“ and „BPMN-Diagramm“: the
 * review status (Entwurf, In Abstimmung, Abgestimmt, Überarbeitung nötig, „ohne Status“) in
 * Standard's colour. For who may set it here (`mayReviewStatus`: Experts, admins and the
 * KeyUsers of the process's department, on `main` or a scenario, not on an archived process) the
 * chip is a menu button: the four values and „Status entfernen“, by keyboard too. A choice commits
 * directly (`setProcessReviewStatus`, no proposal); a short line confirms it with „Rückgängig“ for
 * `UNDO_MS` (a second commit with the old status). A refusal shows in the edit forms' words.
 * Choosing „Abgestimmt“ while the process has open comments (#401, ADR-0044) first asks
 * „n offene Kommentare – trotzdem abstimmen?“.
 */
import { EditableRef, ROUTES, type SetProcessReviewStatusResponse } from "@c4visual/api-contract";
import { PALETTE_CLASSES } from "@c4visual/diagram-ui";
import {
  type CompanyModel,
  isReviewStatus,
  type Process,
  processReviewStatus,
  REVIEW_STATUSES,
  type ReviewStatus,
} from "@c4visual/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useLocale } from "../../i18n/use-locale";
import { callApi, refQueryKey, refsQuery, useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { editProblem, editProblemText } from "../edit/errors";
import { processCommentCountsQuery } from "../process-comments/comments-data";
import { mayReviewStatus, reviewStatusColour, reviewStatusText } from "./review-status";

/** How long „Rückgängig“ stays after a change. */
export const UNDO_MS = 10_000;

const CHIP =
  "inline-flex items-center gap-1 rounded border px-2 py-[2px] text-xs leading-[18px] border-transparent";

/** The prefix of a process's „Statusverlauf“ (under its ref: a commit refreshes it). */
export function reviewHistoryKey(ref: string, process: string) {
  return [...refQueryKey(ref), "review-history", process] as const;
}

interface Changed {
  readonly answer: SetProcessReviewStatusResponse;
  /** The change was a „Rückgängig“. */
  readonly undo: boolean;
}

export function ReviewStatusChip(props: {
  readonly model: CompanyModel;
  readonly process: Process;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const session = useSession().data;
  const queryClient = useQueryClient();
  const { model, process, currentRef } = props;
  const status = processReviewStatus(model, process);
  const editable = mayReviewStatus({
    role: session?.role,
    scope: session?.departments ?? [],
    ref: currentRef,
    audience,
    model,
    process,
  });
  const [changed, setChanged] = useState<Changed | undefined>(undefined);
  // The open comments of the process (#401): „Abgestimmt“ asks first while there are any.
  const counts = useQuery({ ...processCommentCountsQuery, enabled: editable });
  const openComments = counts.data?.open[process.key] ?? 0;
  const [confirming, setConfirming] = useState(false);
  const mutation = useMutation({
    mutationFn: (input: { readonly status: ReviewStatus | null; readonly undo: boolean }) =>
      callApi(ROUTES.setProcessReviewStatus, {
        params: { ref: EditableRef.parse(currentRef), key: process.key },
        body: { status: input.status },
      }),
    onSuccess: (answer, input) => {
      setChanged(answer.commit === null ? undefined : { answer, undo: input.undo });
      if (answer.commit !== null) {
        void queryClient.invalidateQueries({ queryKey: refQueryKey(currentRef) });
        void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
        // A value stream's AI reviews judge `main`: its move marks them „veraltet“ (#422).
        if (currentRef === "main")
          void queryClient.invalidateQueries({ queryKey: ["valueStreamReports"] });
      }
    },
    onError: () => setChanged(undefined),
  });
  // The line and „Rückgängig“ for a while after a change; an undo itself offers no second one.
  useEffect(() => {
    if (changed === undefined) return;
    const timer = setTimeout(() => setChanged(undefined), UNDO_MS);
    return () => clearTimeout(timer);
  }, [changed]);

  const colour = reviewStatusColour(status);
  const look =
    colour === undefined
      ? "bg-track text-text-2"
      : cn(PALETTE_CLASSES[colour].fill, PALETTE_CLASSES[colour].text);
  const label = t("explore.reviewStatus.chip", { status: reviewStatusText(t, status) });
  const choose = (next: ReviewStatus | null) => {
    if (next === (status ?? null)) return;
    if (next === "approved" && openComments > 0) {
      setChanged(undefined);
      setConfirming(true);
      return;
    }
    setConfirming(false);
    mutation.mutate({ status: next, undo: false });
  };
  const problem =
    mutation.error === null
      ? undefined
      : editProblemText(
          editProblem(mutation.error, {
            role: session?.role ?? null,
            technical: audience === "expert",
            ref: currentRef,
            operations: [],
            department: process.department,
          }),
          { t, locale, audience: audience === "expert" ? "expert" : "keyuser", model },
        );

  return (
    <>
      {editable ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(CHIP, look, "cursor-pointer hover:underline")}
              aria-label={t("explore.reviewStatus.change", { status: reviewStatusText(t, status) })}
              disabled={mutation.isPending}
              data-review-status={status ?? "none"}
            >
              {label}
              <ChevronDownIcon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>{t("explore.reviewStatus.menu")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={status ?? ""}
              onValueChange={(value) => choose(value as ReviewStatus)}
            >
              {REVIEW_STATUSES.map((value) => (
                <DropdownMenuRadioItem key={value} value={value} data-review-choice={value}>
                  {reviewStatusText(t, value)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={status === undefined}
              onSelect={() => choose(null)}
              data-review-choice="remove"
            >
              {t("explore.reviewStatus.remove")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className={cn(CHIP, look)} data-review-status={status ?? "none"}>
          {label}
        </span>
      )}
      {confirming && (
        <span
          role="alert"
          className="inline-flex items-center gap-2 text-text-2 text-xs"
          data-review-status-confirm=""
        >
          {t("explore.reviewStatus.openComments", { count: openComments })}
          <button
            type="button"
            // biome-ignore lint/a11y/noAutofocus: the question asks for this answer now
            autoFocus
            className="cursor-pointer border-0 bg-transparent p-0 text-accent text-xs underline hover:text-accent-hover"
            onClick={() => {
              setConfirming(false);
              mutation.mutate({ status: "approved", undo: false });
            }}
          >
            {t("explore.reviewStatus.approveAnyway")}
          </button>
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent p-0 text-text-3 text-xs underline hover:text-text"
            onClick={() => setConfirming(false)}
          >
            {t("explore.reviewStatus.cancel")}
          </button>
        </span>
      )}
      {(mutation.isPending || changed !== undefined || problem !== undefined) && (
        <span
          role="status"
          className={cn(
            "inline-flex items-center gap-2 text-xs",
            problem === undefined ? "text-text-3" : "text-error-text",
          )}
          data-review-status-line=""
        >
          {mutation.isPending
            ? t("explore.reviewStatus.saving")
            : problem !== undefined
              ? problem
              : changed !== undefined && (
                  <>
                    {changed.answer.new === null
                      ? t("explore.reviewStatus.removed")
                      : t("explore.reviewStatus.set", {
                          status: reviewStatusText(t, changed.answer.new),
                        })}
                    {!changed.undo &&
                      (changed.answer.old === null || isReviewStatus(changed.answer.old)) && (
                        <button
                          type="button"
                          className="cursor-pointer border-0 bg-transparent p-0 text-accent text-xs underline hover:text-accent-hover"
                          onClick={() => {
                            const old = changed.answer.old;
                            mutation.mutate({
                              status: isReviewStatus(old) ? old : null,
                              undo: true,
                            });
                          }}
                        >
                          {t("explore.reviewStatus.undo")}
                        </button>
                      )}
                  </>
                )}
        </span>
      )}
    </>
  );
}
