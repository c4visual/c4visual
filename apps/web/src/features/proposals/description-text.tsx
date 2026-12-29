import {
  type InterviewProposalReview,
  type ProposalDetail,
  type ProposalOperationBatch,
  ROUTES,
} from "@c4visual/api-contract";
import type { BpmnDocument } from "@c4visual/bpmn";
import type { Locale } from "@c4visual/i18n";
import type { CompanyModel } from "@c4visual/model";
import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { callApi, useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { DEFAULT_REF } from "../../lib/refs";
import { useAudience } from "../../preferences/audience-provider";
import { formatDate } from "../account/api-tokens";
import type { DiagnosticLabels } from "../diagnostics/render";
import { bpmnDocumentQuery } from "../views/compiled";
import { PROPOSALS_QUERY_KEY } from "./queries";

/**
 * The description an interview proposal is created with ("Interview <id>\nDepartment: <id>",
 * `interview-submit.ts`): only its two ids, so the review words it for its reader instead.
 */
const INTERVIEW_DESCRIPTION = /^Interview ([0-9a-f-]{36})\r?\nDepartment: ([a-z0-9_]+)$/;

/** The interview and department ids of an interview proposal's created description. */
export function interviewDescription(
  proposal: Pick<ProposalDetail, "origin" | "description">,
): { readonly interview: string; readonly department: string } | undefined {
  if (proposal.origin !== "interview") return undefined;
  const match = INTERVIEW_DESCRIPTION.exec(proposal.description.trim());
  return match === null
    ? undefined
    : { interview: match[1] as string, department: match[2] as string };
}

/** The key of the interview review's query (`proposalInterview`), per proposal and viewer. */
export function interviewReviewQueryKey(number: number, viewer: string) {
  return [...PROPOSALS_QUERY_KEY, number, "interview", viewer] as const;
}

/**
 * The interview review's query (`proposalInterview`): viewer-bound private evidence that is never
 * kept. Every observer of the key takes these options (the panel that loads it, the description
 * that reads it): a query lives as long as the longest `gcTime` any of its observers set, and an
 * observer that sets none counts as five minutes, so one without `gcTime: 0` would keep the
 * transcript in the cache after the review is left.
 */
export function interviewReviewQuery(number: number, viewer: string) {
  return queryOptions({
    queryKey: interviewReviewQueryKey(number, viewer),
    queryFn: ({ signal }): Promise<InterviewProposalReview> =>
      callApi(ROUTES.proposalInterview, { params: { number }, signal }),
    retry: false,
    gcTime: 0,
  });
}

/**
 * An interview proposal's description in words (live run of 2026-11-17): "Vorschlag aus dem Interview mit
 * Einkauf vom 17.11.2026." and, when the interview panel has loaded its focus, "Schwerpunkt:
 * Prozesse prüfen, Werkzeuge und Excel-Dateien." Experts also read the interview's id; nobody
 * reads the department's id.
 */
export function InterviewDescription(props: {
  readonly proposal: ProposalDetail;
  readonly ids: { readonly interview: string; readonly department: string };
  readonly names: DiagnosticLabels;
  readonly locale: Locale;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const viewer = useSession().data?.user.id ?? "";
  // Read from the cache the interview panel fills: never a request of its own.
  const review = useQuery({
    ...interviewReviewQuery(props.proposal.number, viewer),
    enabled: false,
  });
  // A refused or failed refetch keeps the older data in the query's state, and the panel's
  // `removeQueries` on a 403 notifies no observer: as in the panel, an error shows none of it.
  const areas = review.isError ? [] : (review.data?.focus?.areas ?? []);
  return (
    <div className="flex flex-col gap-1 text-sm leading-[21px]">
      <p>
        {t("proposals.review.description.interview", {
          department: props.names.element(`org:${props.ids.department}`),
          date: formatDate(props.locale, props.proposal.createdAt),
        })}
      </p>
      {areas.length > 0 && (
        <p>
          {t("proposals.review.description.interviewFocus", {
            areas: areas.map((area) => t(`interview.focus.area.${area}`)).join(", "),
          })}
        </p>
      )}
      {audience === "expert" && (
        <p className="font-mono text-text-3 text-xs">
          {t("proposals.review.description.interviewId", { id: props.ids.interview })}
        </p>
      )}
    </div>
  );
}

/**
 * The names the drawings of `commit` give the lanes the operations name, by process key and lane
 * id: what "Disponent/in übernimmt die Lane „Strategischer Einkauf“" reads for readers who are not
 * Experts. A lane whose drawing does not name it (or is still loading) has none.
 */
export function useOperationLaneNames(
  commit: string,
  model: CompanyModel | undefined,
  batches: readonly ProposalOperationBatch[],
): (process: string, lane: string) => string | undefined {
  const files = new Map<string, string>();
  for (const summary of batches.flatMap((batch) => batch.summaries)) {
    const { process, lane } = summary.params;
    if (typeof process !== "string" || typeof lane !== "string" || model === undefined) continue;
    const element = Object.hasOwn(model.elements, process)
      ? model.elements[process as keyof typeof model.elements]
      : undefined;
    if (element?.kind === "process" && element.bpmnFile !== undefined)
      files.set(process, element.bpmnFile);
  }
  const paths = [...new Set(files.values())].sort();
  const drawings = useQueries({
    queries: paths.map((path) => ({
      ...bpmnDocumentQuery(commit, path),
      select: laneNamesOf,
    })),
  });
  return (process, lane) => {
    const path = files.get(process);
    if (path === undefined) return undefined;
    return drawings[paths.indexOf(path)]?.data?.get(lane);
  };
}

/** A drawing's named lanes and pools by id. */
function laneNamesOf(document: BpmnDocument): ReadonlyMap<string, string> {
  return new Map(
    [...document.participants, ...document.lanes].flatMap(({ id, name }) =>
      name === undefined || name.trim() === "" ? [] : [[id, name] as const],
    ),
  );
}

/**
 * The line of an AI proposal's description that links its value stream report (#399,
 * `value-stream-draft.ts`): the text before the app path, the stream's id and the report's id.
 */
const AI_REPORT_LINK = /^(.*?)\/r\/main\/process\?stream=([A-Za-z0-9_-]+)&report=([0-9a-f-]{36})$/;

/**
 * An AI proposal's description (origin `ai`): plain text as written, line by line, with the
 * report's app path as a link to the process map with that report open. Never HTML.
 */
export function AiDescription(props: { readonly description: string }) {
  const hasStreams = useAreas(DEFAULT_REF).isOn("valueStreams");
  return (
    <div className="flex flex-col text-sm leading-[21px]" data-ai-description="">
      {props.description.split(/\r?\n/).map((line, index) => {
        // Without value streams the address leads nowhere: the line stands as it was written.
        const link = hasStreams ? AI_REPORT_LINK.exec(line) : null;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: the description's lines never move.
          <p key={index} className="min-h-[21px] whitespace-pre-wrap">
            {link === null ? (
              line
            ) : (
              <>
                {link[1]}
                <Link
                  to="/r/$ref/process"
                  params={{ ref: "main" }}
                  search={{ stream: link[2] as string, report: link[3] as string }}
                  data-ai-report-link=""
                >
                  {line.slice((link[1] as string).length)}
                </Link>
              </>
            )}
          </p>
        );
      })}
    </div>
  );
}
