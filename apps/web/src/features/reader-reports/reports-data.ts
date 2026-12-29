/**
 * Reports of readers (ADR-0052, #572): the queries and writes. **Sending loads nothing**: a request right after it would stand in
 * the server's log with the user id and the time, and tell who had just reported. So `useSendReport` only counts up what the
 * page already has, and the help text comes with the page's own query, never with the dialog.
 */
import {
  type CreateReaderReportRequest,
  type OpenReaderReports,
  type ReaderReport,
  type ReaderReportState,
  ROUTES,
  reportPlace,
  roleAllows,
  type Session,
  takesReports,
} from "@c4visual/api-contract";
import type { ElementKey, OrgKey } from "@c4visual/model";
import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { callApi, refQueryKey, useSession } from "../../lib/api";
import { refreshWaiting } from "../waiting/queries";

/** An element, or a step of a process. */
export interface ReportPlace {
  readonly element: ElementKey;
  readonly step?: string | undefined;
}

/** Last part of the key of {@link openReportsQuery}. */
const OPEN_REPORTS = "open-reader-reports";

/** What is open is asked anew, in every version. */
export const reloadOpenReports = (client: QueryClient) =>
  client.invalidateQueries({ predicate: ({ queryKey }) => queryKey.at(-1) === OPEN_REPORTS });

/** How many are open at each place of a version, and the help of the dialog: one request for all places. */
export const openReportsQuery = (ref: string) =>
  queryOptions({
    queryKey: [...refQueryKey(ref), OPEN_REPORTS],
    queryFn: ({ signal }) => callApi(ROUTES.openReaderReports, { params: { ref }, signal }),
    staleTime: 30_000,
  });

const REPORTS_KEY = ["reader-reports"] as const;

/** The reports the caller may read, of one version or (`undefined`) of all. */
export const readerReportsQuery = (ref: string | undefined) =>
  queryOptions({
    queryKey: [...REPORTS_KEY, ref ?? null],
    queryFn: ({ signal }) =>
      callApi(ROUTES.listReaderReports, { query: ref === undefined ? {} : { ref }, signal }),
  });

/** Whether readers can report here: a version that can be corrected, a person with a role, no public demo. */
export function mayReport(session: Session | undefined, ref: string): boolean {
  return (
    session !== undefined &&
    session.role !== null &&
    session.publicDemo !== true &&
    takesReports(ref)
  );
}

export function useMayReport(ref: string): boolean {
  return mayReport(useSession().data, ref);
}

/** What is open at `places` together; `undefined` without any. */
export function openAt(
  open: readonly OpenReaderReports[],
  matches: (place: ReportPlace) => boolean,
): { readonly count: number; readonly latest: string } | undefined {
  let count = 0;
  let latest = "";
  for (const place of open) {
    if (!matches(place)) continue;
    count += place.count;
    if (place.latest > latest) latest = place.latest;
  }
  return count === 0 ? undefined : { count, latest };
}

export function useOpenReports(ref: string, matches: (place: ReportPlace) => boolean) {
  const { data } = useQuery({ ...openReportsQuery(ref), enabled: useMayReport(ref) });
  return openAt(data?.open ?? [], matches);
}

/** The reports of a version the caller may read; empty for whoever may read none. */
export function useReaderReports(ref: string | undefined, enabled = true): readonly ReaderReport[] {
  const session = useSession().data;
  const reads =
    roleAllows(ROUTES.listReaderReports.role, session?.role) &&
    session?.publicDemo !== true &&
    (ref === undefined || takesReports(ref));
  return useQuery({ ...readerReportsQuery(ref), enabled: reads && enabled }).data?.reports ?? [];
}

const today = () => new Date().toISOString().slice(0, 10);

/** Sends a report and counts it on this page, without asking the server for anything. */
export function useSendReport(ref: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReaderReportRequest) =>
      callApi(ROUTES.createReaderReport, { params: { ref }, body }),
    onSuccess: (_, sent) => {
      client.setQueryData(openReportsQuery(ref).queryKey, (known) => {
        if (known === undefined) return known;
        const place = reportPlace(sent);
        const before = known.open.find((open) => reportPlace(open) === place);
        const now: OpenReaderReports = {
          element: sent.element,
          ...(sent.step === undefined ? {} : { step: sent.step }),
          count: (before?.count ?? 0) + 1,
          latest: today(),
        };
        return { ...known, open: [...known.open.filter((open) => open !== before), now] };
      });
    },
  });
}

/** What those who read a report do with it; each loads the lists and the counts again, also after a refusal. */
export function useReportWrites() {
  const client = useQueryClient();
  const onSettled = () =>
    Promise.all([
      refreshWaiting(client),
      client.invalidateQueries({ queryKey: REPORTS_KEY }),
      reloadOpenReports(client),
    ]);
  const setState = useMutation({
    mutationFn: ({ id, state }: { readonly id: string; readonly state: ReaderReportState }) =>
      callApi(ROUTES.setReaderReportState, { params: { id }, body: { state } }),
    onSettled,
  });
  const pass = useMutation({
    mutationFn: ({ id, department }: { readonly id: string; readonly department: OrgKey | null }) =>
      callApi(ROUTES.passReaderReport, { params: { id }, body: { department } }),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: (id: string) => callApi(ROUTES.deleteReaderReport, { params: { id } }),
    onSettled,
  });
  const answer = useMutation({
    mutationFn: ({
      id,
      ...made
    }: { readonly id: string } & ({ readonly proposal: number } | { readonly commit: string })) =>
      callApi(ROUTES.answerReaderReport, { params: { id }, body: made }),
    onSettled,
  });
  return { setState, pass, remove, answer };
}
