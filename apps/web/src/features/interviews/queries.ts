import {
  type CreateInterviewInvitationRequest,
  type CreatePendingInterviewInvitationRequest,
  type InterviewDocumentChoicesResponse,
  type InterviewInvitationsResponse,
  type InterviewKnownUsersResponse,
  type PendingInterviewInvitationsResponse,
  ROUTES,
  type StartOwnInterviewRequest,
} from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { callApi, sessionQuery } from "../../lib/api";
import { isForbidden } from "../../lib/auth";

/**
 * Viewer-bound, ref-independent interview data. The participant pages reuse the own-list contract.
 */
export const INTERVIEWS_QUERY_KEY = ["interviews"] as const;
export const INTERVIEW_PAGE_SIZE = 50;
const viewerKey = (viewer: string) => [...INTERVIEWS_QUERY_KEY, viewer] as const;
function nextCursor(last: { nextCursor: string | null }, params: readonly (string | null)[]) {
  return last.nextCursor !== null && !params.includes(last.nextCursor)
    ? last.nextCursor
    : undefined;
}
export function invitationListQuery(viewer: string) {
  return infiniteQueryOptions({
    queryKey: [...viewerKey(viewer), "invitations"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }): Promise<InterviewInvitationsResponse> =>
      callApi(ROUTES.listInterviewInvitations, {
        query: { limit: INTERVIEW_PAGE_SIZE, ...(pageParam === null ? {} : { cursor: pageParam }) },
        signal,
      }),
    getNextPageParam: (last, _pages, _lastParam, params) => nextCursor(last, params),
    staleTime: 30_000,
  });
}
export function knownInterviewUsersQuery(viewer: string) {
  return infiniteQueryOptions({
    queryKey: [...viewerKey(viewer), "known-users"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }): Promise<InterviewKnownUsersResponse> =>
      callApi(ROUTES.listInterviewKnownUsers, {
        query: { limit: INTERVIEW_PAGE_SIZE, ...(pageParam === null ? {} : { cursor: pageParam }) },
        signal,
      }),
    getNextPageParam: (last, _pages, _lastParam, params) => nextCursor(last, params),
    staleTime: 30_000,
  });
}
export function ownInterviewsQuery(viewer: string) {
  return infiniteQueryOptions({
    queryKey: [...viewerKey(viewer), "mine"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }): Promise<InterviewInvitationsResponse> =>
      callApi(ROUTES.myInterviews, {
        query: { limit: INTERVIEW_PAGE_SIZE, ...(pageParam === null ? {} : { cursor: pageParam }) },
        signal,
      }),
    getNextPageParam: (last, _pages, _lastParam, params) => nextCursor(last, params),
    staleTime: 30_000,
  });
}
/** The documents of `department` on `main` an interview can start from, with the size of their texts (#579). */
export function interviewDocumentChoicesQuery(department: OrgKey | undefined) {
  return queryOptions({
    queryKey: [...INTERVIEWS_QUERY_KEY, "documents", department],
    queryFn:
      department === undefined
        ? skipToken
        : ({ signal }): Promise<InterviewDocumentChoicesResponse> =>
            callApi(ROUTES.interviewDocumentChoices, { query: { department }, signal }),
    // The texts of `main` may have changed since the dialog was last open.
    staleTime: 0,
  });
}
export function useCreateInvitation(viewer: string, onForbidden?: () => void) {
  const client = useQueryClient();
  return useMutation({
    onError: (error) => {
      if (isForbidden(error)) onForbidden?.();
    },
    mutationFn: (body: CreateInterviewInvitationRequest) =>
      callApi(ROUTES.createInterviewInvitation, { body }),
    onSettled: (_data, error) =>
      Promise.all([
        client.invalidateQueries({ queryKey: viewerKey(viewer) }),
        ...(isForbidden(error)
          ? [client.invalidateQueries({ queryKey: sessionQuery.queryKey })]
          : []),
      ]),
  });
}
/** Invitations that wait for a person's first sign-in (ADR-0017, update 2026-12-10). */
export function pendingInvitationListQuery(viewer: string) {
  return infiniteQueryOptions({
    queryKey: [...viewerKey(viewer), "pending"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }): Promise<PendingInterviewInvitationsResponse> =>
      callApi(ROUTES.listPendingInterviewInvitations, {
        query: { limit: INTERVIEW_PAGE_SIZE, ...(pageParam === null ? {} : { cursor: pageParam }) },
        signal,
      }),
    getNextPageParam: (last, _pages, _lastParam, params) => nextCursor(last, params),
    staleTime: 30_000,
  });
}
export function useCreatePendingInvitation(viewer: string, onForbidden?: () => void) {
  const client = useQueryClient();
  return useMutation({
    onError: (error) => {
      if (isForbidden(error)) onForbidden?.();
    },
    mutationFn: (body: CreatePendingInterviewInvitationRequest) =>
      callApi(ROUTES.createPendingInterviewInvitation, { body }),
    onSettled: (_data, error) =>
      Promise.all([
        client.invalidateQueries({ queryKey: viewerKey(viewer) }),
        ...(isForbidden(error)
          ? [client.invalidateQueries({ queryKey: sessionQuery.queryKey })]
          : []),
      ]),
  });
}
export function useRevokePendingInvitation(viewer: string, onForbidden?: () => void) {
  const client = useQueryClient();
  return useMutation({
    onError: (error) => {
      if (isForbidden(error)) onForbidden?.();
    },
    mutationFn: (id: string) =>
      callApi(ROUTES.revokePendingInterviewInvitation, { params: { id } }),
    onSettled: (_data, error) =>
      Promise.all([
        client.invalidateQueries({ queryKey: viewerKey(viewer) }),
        ...(isForbidden(error)
          ? [client.invalidateQueries({ queryKey: sessionQuery.queryKey })]
          : []),
      ]),
  });
}
export function useCancelInvitation(viewer: string, onForbidden?: () => void) {
  const client = useQueryClient();
  return useMutation({
    onError: (error) => {
      if (isForbidden(error)) onForbidden?.();
    },
    mutationFn: (id: string) => callApi(ROUTES.cancelInterview, { params: { id } }),
    onSettled: (_data, error) =>
      Promise.all([
        client.invalidateQueries({ queryKey: viewerKey(viewer) }),
        ...(isForbidden(error)
          ? [client.invalidateQueries({ queryKey: sessionQuery.queryKey })]
          : []),
      ]),
  });
}
export function useStartInterview(viewer: string, onForbidden?: () => void) {
  const client = useQueryClient();
  return useMutation({
    onError: (error) => {
      if (isForbidden(error)) onForbidden?.();
    },
    mutationFn: (body: StartOwnInterviewRequest) => callApi(ROUTES.startOwnInterview, { body }),
    onSettled: (_data, error) =>
      Promise.all([
        client.invalidateQueries({ queryKey: viewerKey(viewer) }),
        ...(isForbidden(error)
          ? [client.invalidateQueries({ queryKey: sessionQuery.queryKey })]
          : []),
      ]),
  });
}
