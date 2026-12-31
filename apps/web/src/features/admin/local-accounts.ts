/**
 * Presentation rules of "Lokale Konten" (ADR-0038; built from the parts of "Direkte Rollen" and
 * the token page): what a row's STATUS says, which actions it offers, how a failed call reads and
 * the queries. No React components.
 */
import {
  type CreateLocalAccountRequest,
  type LocalAccount,
  type LocalAccountsResponse,
  ROUTES,
} from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiRequestError, callApi, isOutcomeUnknown } from "../../lib/api";
import { AUDIT_QUERY_KEY, isGone, roleAssignmentsQuery } from "./queries";

/** How the page names an account's person: the name, else the user name. */
export function accountName(account: Pick<LocalAccount, "displayName" | "username">): string {
  return account.displayName ?? account.username;
}

/**
 * STATUS of a row: `disabled` wins (the account cannot sign in), then `oneTime` (a one-time
 * password waits to be replaced: a new account, or after a reset), else `active`.
 */
export type AccountState = "active" | "oneTime" | "disabled";

export function accountState(
  account: Pick<LocalAccount, "disabled" | "mustChangePassword">,
): AccountState {
  if (account.disabled) return "disabled";
  return account.mustChangePassword ? "oneTime" : "active";
}

/** What an admin does to one account from its row. */
export type AccountAction = "reset" | "disable" | "enable" | "delete";

/**
 * The actions of a row, in order: a reset for an account that can sign in; "Deaktivieren" or
 * "Aktivieren"; "Löschen" only while the account never signed in. The admin's own account
 * (`self`) has none: the server refuses to reset, disable or delete it (a reset would end the
 * login that asks for it); their own password is Konto · Passwort ändern.
 */
export function accountActions(
  account: Pick<LocalAccount, "disabled" | "lastLoginAt">,
  self: boolean,
): readonly AccountAction[] {
  if (self) return [];
  return [
    ...(account.disabled ? [] : (["reset"] as const)),
    ...(account.disabled ? (["enable"] as const) : (["disable"] as const)),
    ...(account.lastLoginAt === null ? (["delete"] as const) : []),
  ];
}

/** Why a create failed: a field the server refused, a taken user name, the setting, or else. */
export type CreateAccountProblem =
  | { readonly kind: "username" }
  | { readonly kind: "displayName" }
  | { readonly kind: "email" }
  | { readonly kind: "department" }
  | { readonly kind: "taken" }
  | { readonly kind: "disabled" }
  /** The answer got lost: the account may be there, and nobody has seen its one-time password. */
  | { readonly kind: "unknown" }
  | { readonly kind: "failed" };

const BadRequestDetails = z.object({
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])) })).optional(),
});

/** The fields of the create body, in the order the dialog shows them. */
const FIELDS = ["username", "displayName", "email", "department"] as const;

/** The problem of a failed `createLocalAccount` call. */
export function createAccountProblem(error: unknown): CreateAccountProblem {
  if (!(error instanceof ApiRequestError)) return { kind: "failed" };
  if (isOutcomeUnknown(error)) return { kind: "unknown" };
  switch (error.code) {
    case "conflict":
      return { kind: "taken" };
    case "local_accounts_disabled":
      return { kind: "disabled" };
    case "bad_request": {
      const details = BadRequestDetails.safeParse(error.details);
      const fields = new Set(
        (details.success ? (details.data.issues ?? []) : []).map((issue) => String(issue.path[0])),
      );
      const field = FIELDS.find((name) => fields.has(name));
      return field === undefined ? { kind: "failed" } : { kind: field };
    }
    default:
      return { kind: "failed" };
  }
}

/** How a failed row action reads: the account is gone, was used meanwhile, the setting, a lost answer, or else. */
export type AccountActionProblem = "gone" | "signedIn" | "disabled" | "unknown" | "failed";

export function accountActionProblem(error: unknown): AccountActionProblem {
  if (isGone(error)) return "gone";
  if (!(error instanceof ApiRequestError)) return "failed";
  if (isOutcomeUnknown(error)) return "unknown";
  if (error.code === "conflict") return "signedIn";
  return error.code === "local_accounts_disabled" ? "disabled" : "failed";
}

/**
 * Every local account with whether local accounts are on (`listLocalAccounts`, admins only).
 * Dropped with the other answers of a user when someone else signs in (lib/auth.ts).
 */
export const localAccountsQuery = queryOptions({
  queryKey: ["admin", "localAccounts"],
  queryFn: ({ signal }) => callApi(ROUTES.listLocalAccounts, { signal }),
});

/**
 * After a change: the list reloads, and so do "Direkte Rollen" (a new account is a known person
 * with a role there) and the audit log.
 */
function useRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: localAccountsQuery.queryKey }),
      queryClient.invalidateQueries({ queryKey: roleAssignmentsQuery.queryKey }),
      queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY }),
    ]);
}

/**
 * Creates an account; its one-time password is only in this answer (show it once). The mutation
 * cache forgets the answer as soon as the dialog lets go of it (`gcTime: 0`).
 */
export function useCreateLocalAccount() {
  const refresh = useRefresh();
  return useMutation({
    gcTime: 0,
    mutationFn: (body: CreateLocalAccountRequest) => callApi(ROUTES.createLocalAccount, { body }),
    // Also after an error: it may be there although its answer got lost.
    onSettled: refresh,
  });
}

/** What a row action answered: a reset carries the new one-time password, shown once. */
export type AccountActionResult =
  | { readonly action: "reset"; readonly account: LocalAccount; readonly password: string }
  | { readonly action: "disable" | "enable"; readonly account: LocalAccount }
  | { readonly action: "delete" };

/**
 * One row action (`resetLocalAccountPassword`, `disableLocalAccount`, `enableLocalAccount`,
 * `deleteLocalAccount`). A deleted account leaves the list at once, also on a 404 (gone
 * meanwhile); then the list reloads. A reset's answer is not kept (`gcTime: 0`).
 */
export function useLocalAccountAction() {
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  const drop = (id: string) =>
    queryClient.setQueryData<LocalAccountsResponse>(localAccountsQuery.queryKey, (data) =>
      data === undefined
        ? data
        : { ...data, accounts: data.accounts.filter((account) => account.id !== id) },
    );
  return useMutation({
    gcTime: 0,
    mutationFn: async (input: {
      readonly action: AccountAction;
      readonly id: string;
    }): Promise<AccountActionResult> => {
      const params = { id: input.id };
      switch (input.action) {
        case "reset": {
          const answer = await callApi(ROUTES.resetLocalAccountPassword, { params });
          return { action: "reset", ...answer };
        }
        case "disable":
          return {
            action: "disable",
            account: await callApi(ROUTES.disableLocalAccount, { params }),
          };
        case "enable":
          return {
            action: "enable",
            account: await callApi(ROUTES.enableLocalAccount, { params }),
          };
        case "delete":
          await callApi(ROUTES.deleteLocalAccount, { params });
          return { action: "delete" };
      }
    },
    onSettled: (_data, error, input) => {
      if ((input.action === "delete" && error === null) || isGone(error)) drop(input.id);
      return refresh();
    },
  });
}
