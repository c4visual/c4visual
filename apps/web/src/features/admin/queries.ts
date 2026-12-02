import {
  type AdminApiTokensResponse,
  type AuditEventsResponse,
  type CreateRoleAssignmentRequest,
  type CreateRoleMappingRequest,
  ROUTES,
  type RoleAssignmentsResponse,
  type RoleMappingsResponse,
  type UserAccess,
} from "@c4visual/api-contract";
import {
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { ApiRequestError, callApi, sessionQuery } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { apiTokensQuery } from "../account/queries";
import { type AuditSearch, auditQuery } from "./audit";
import { namedVisitor, namedVisitorUser } from "./role-assignments";

/** Prefix of every page of the audit log: a change on another Administration page reloads it. */
export const AUDIT_QUERY_KEY = ["admin", "audit"] as const;

/** Prefix of every person's access answer: a mapping change or ended sessions reload it. */
export const USER_ACCESS_QUERY_KEY = ["admin", "userAccess"] as const;

/**
 * One person's IdP groups of their last sign-in, the role mappings matching them and their open
 * sessions (`userAccess`, admins only). Dropped with the other answers of a user when
 * someone else signs in.
 */
export function userAccessQuery(userId: string) {
  return queryOptions({
    queryKey: [...USER_ACCESS_QUERY_KEY, userId],
    queryFn: ({ signal }) => callApi(ROUTES.userAccess, { params: { id: userId }, signal }),
  });
}

/**
 * {@link userAccessQuery} with the public demo's visitor named in the UI language, as
 * {@link useRoleAssignments} names it; `enabled` while the page is the admin's and a person is
 * chosen.
 */
export function useUserAccess(userId: string, enabled: boolean) {
  const { t } = useTranslation();
  const name = t("admin.publicDemoVisitor");
  const select = useCallback(
    (data: UserAccess): UserAccess => {
      const user = namedVisitorUser(data.user, name);
      return user === data.user ? data : { ...data, user };
    },
    [name],
  );
  return useQuery({ ...userAccessQuery(userId), enabled, select });
}

/**
 * Every role mapping (`listRoleMappings`, admins only), sorted as the server returns them: group,
 * role, department. Dropped with the other answers of a user when someone else signs in
 * (lib/auth.ts).
 */
export const roleMappingsQuery = queryOptions({
  queryKey: ["admin", "roleMappings"],
  queryFn: ({ signal }) => callApi(ROUTES.listRoleMappings, { signal }),
});

/**
 * After a change: the list reloads (changes show at once), and so does the session, since a
 * mapping may give or take the admin's own role (the page then shows "Nur für Administratoren.").
 * Returned from `onSettled`, so the mutation stays pending until the session has reloaded too:
 * the page cannot tell whether the admin is in the mapping's group, and "Zuordnung …
 * hinzugefügt." must not show on a page the admin may have just lost.
 */
function refresh(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: roleMappingsQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: USER_ACCESS_QUERY_KEY }),
  ]);
}

/** Adds a mapping; a duplicate fails with `conflict` (409). */
export function useCreateRoleMapping() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRoleMappingRequest) => callApi(ROUTES.createRoleMapping, { body }),
    onSettled: (_data, error) =>
      error === null || isForbidden(error) ? refresh(queryClient) : undefined,
  });
}

/**
 * Removes a mapping. The row leaves the list at once, also on a 404 (removed meanwhile), then the
 * list reloads.
 */
export function useDeleteRoleMapping() {
  const queryClient = useQueryClient();
  const drop = (id: string) =>
    queryClient.setQueryData<RoleMappingsResponse>(roleMappingsQuery.queryKey, (data) =>
      data === undefined
        ? data
        : { mappings: data.mappings.filter((mapping) => mapping.id !== id) },
    );
  return useMutation({
    mutationFn: (id: string) => callApi(ROUTES.deleteRoleMapping, { params: { id } }),
    onSettled: (_data, error, id) => {
      if (error === null || isGone(error)) drop(id);
      return refresh(queryClient);
    },
  });
}

/** A remove or revoke answered 404: the mapping or token was removed already. */
export function isGone(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "not_found";
}

/** One page of the audit log, with the `since` its first page counted from the clock. */
export type AuditPage = AuditEventsResponse & { readonly since: string | undefined };

/** Where the next page starts: the cursor, and the first page's `since`. */
type AuditPageParam = { readonly cursor: string; readonly since: string | undefined } | null;

/**
 * The audit log (`listAuditEvents`, admins only), newest first, in pages of the server's default
 * size (`AUDIT_PAGE_DEFAULT`, 50). The first page counts `since` from the clock when it loads;
 * the next pages keep it and follow `nextCursor`.
 */
export function auditEventsQuery(search: AuditSearch) {
  return infiniteQueryOptions({
    queryKey: [...AUDIT_QUERY_KEY, search],
    queryFn: async ({ pageParam, signal }): Promise<AuditPage> => {
      const query = auditQuery(search, Date.now());
      const since = pageParam === null ? query.since : pageParam.since;
      const { since: _since, ...filters } = query;
      const response = await callApi(ROUTES.listAuditEvents, {
        query: {
          ...filters,
          ...(since === undefined ? {} : { since }),
          ...(pageParam === null ? {} : { cursor: pageParam.cursor }),
        },
        signal,
      });
      return { ...response, since };
    },
    initialPageParam: null as AuditPageParam,
    getNextPageParam: (last): AuditPageParam | undefined =>
      last.nextCursor === null ? undefined : { cursor: last.nextCursor, since: last.since },
  });
}

/**
 * The people of the audit log's PERSON filter (`listAuditUsers`, admins only): every user
 * and every actor of a stored event who no longer exists, sorted by name. Dropped with the other
 * answers of a user when someone else signs in.
 */
export const auditUsersQuery = queryOptions({
  queryKey: ["admin", "auditUsers"],
  queryFn: ({ signal }) => callApi(ROUTES.listAuditUsers, { signal }),
});

/**
 * Every user's API tokens (`listAllApiTokens`, admins only), expired ones included until they
 * are revoked. Dropped with the other answers of a user when someone else signs in.
 */
export const allApiTokensQuery = queryOptions({
  queryKey: ["admin", "apiTokens"],
  queryFn: ({ signal }) => callApi(ROUTES.listAllApiTokens, { signal }),
});

/**
 * Revokes (or, for an expired token, removes) any user's token. The row leaves the list at once,
 * also on a 404 (gone already), then the list reloads, and so do the admin's own tokens (theirs
 * are listed here too) and the audit log (the revocation is recorded there).
 */
export function useRevokeAnyApiToken() {
  const queryClient = useQueryClient();
  const drop = (id: string) =>
    queryClient.setQueryData<AdminApiTokensResponse>(allApiTokensQuery.queryKey, (data) =>
      data === undefined ? data : { tokens: data.tokens.filter((token) => token.id !== id) },
    );
  return useMutation({
    mutationFn: (id: string) => callApi(ROUTES.revokeAnyApiToken, { params: { id } }),
    onSettled: (_data, error, id) => {
      if (error === null || isGone(error)) drop(id);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: allApiTokensQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: apiTokensQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY }),
      ]);
    },
  });
}

/**
 * Revokes every token of one person at once (`revokeUserApiTokens`, offboarding).
 * Their rows leave the list at once, also on a 404 (the person is gone, and their tokens with
 * them), then the list, the admin's own tokens and the audit log reload, as after a single revoke.
 */
export function useRevokeUserApiTokens() {
  const queryClient = useQueryClient();
  const drop = (userId: string) =>
    queryClient.setQueryData<AdminApiTokensResponse>(allApiTokensQuery.queryKey, (data) =>
      data === undefined
        ? data
        : { tokens: data.tokens.filter((token) => token.owner.id !== userId) },
    );
  return useMutation({
    mutationFn: (userId: string) => callApi(ROUTES.revokeUserApiTokens, { params: { id: userId } }),
    onSettled: (_data, error, userId) => {
      if (error === null || isGone(error)) drop(userId);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: allApiTokensQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: apiTokensQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY }),
      ]);
    },
  });
}

/**
 * Every direct role assignment with its user, and every known user (`listRoleAssignments`,
 * admins only). Dropped with the other answers of a user when someone else signs in.
 */
export const roleAssignmentsQuery = queryOptions({
  queryKey: ["admin", "roleAssignments"],
  queryFn: ({ signal }) => callApi(ROUTES.listRoleAssignments, { signal }),
});

/**
 * {@link roleAssignmentsQuery} with the public demo's visitor named in the UI language;
 * `enabled` while the page is the admin's.
 */
export function useRoleAssignments(enabled: boolean) {
  const { t } = useTranslation();
  const name = t("admin.publicDemoVisitor");
  const select = useCallback((data: RoleAssignmentsResponse) => namedVisitor(data, name), [name]);
  return useQuery({ ...roleAssignmentsQuery, enabled, select });
}

/**
 * After a change: the list reloads, and so do the session (an assignment may give or take the
 * admin's own role) and the audit log. Returned from `onSettled`, so the mutation stays pending
 * until the session has reloaded too, as after a mapping: the notice must not show on a
 * page the admin may have just lost.
 */
function refreshAssignments(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: roleAssignmentsQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY }),
  ]);
}

/** Assigns a role; a duplicate fails with `conflict` (409), an unknown user with `not_found`. */
export function useCreateRoleAssignment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRoleAssignmentRequest) =>
      callApi(ROUTES.createRoleAssignment, { body }),
    onSettled: (_data, error) =>
      error === null || isForbidden(error) || isGone(error)
        ? refreshAssignments(queryClient)
        : undefined,
  });
}

/**
 * Removes an assignment. The row leaves the list at once, also on a 404 (removed meanwhile), then
 * the list reloads.
 */
export function useDeleteRoleAssignment() {
  const queryClient = useQueryClient();
  const drop = (id: string) =>
    queryClient.setQueryData<RoleAssignmentsResponse>(roleAssignmentsQuery.queryKey, (data) =>
      data === undefined
        ? data
        : { ...data, assignments: data.assignments.filter((item) => item.id !== id) },
    );
  return useMutation({
    mutationFn: (id: string) => callApi(ROUTES.deleteRoleAssignment, { params: { id } }),
    onSettled: (_data, error, id) => {
      if (error === null || isGone(error)) drop(id);
      return refreshAssignments(queryClient);
    },
  });
}

/**
 * Ends every login session of one person (offboarding): their browsers are signed out from
 * the next request on. Reloads the session, the audit log and the person's access (its open
 * sessions). For the admin's own sessions the mutation waits for that reload (the admin is
 * signed out here too, and the notice must not show first); for anyone else's it ends on the server's answer and reloads in the background, so a
 * slow `GET /api/v1/identity` does not hold back the notice.
 */
export function useEndUserSessions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => callApi(ROUTES.endUserSessions, { params: { id: userId } }),
    onSettled: (_data, _error, userId) => {
      const own = queryClient.getQueryData(sessionQuery.queryKey)?.user.id === userId;
      const reloads = Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: USER_ACCESS_QUERY_KEY }),
      ]);
      return own ? reloads : undefined;
    },
  });
}
