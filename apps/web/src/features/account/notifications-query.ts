import { ROUTES, type UserPreferences } from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import {
  readUserPreferencesForWrite,
  saveUserPreferences,
  userPreferencesQuery,
} from "../../preferences/audience";

/** Whether the server sends mails, and the caller's own address from sign-in (`myMail`). */
export const myMailQuery = queryOptions({
  queryKey: ["account", "mail"],
  queryFn: ({ signal }) => callApi(ROUTES.myMail, { signal }),
});

/** The two switches of Konto → "Benachrichtigungen" (ADR-0036). */
export type MailSwitch = "mailReview" | "mailActivity";

/** A switch is on unless the user turned it off: missing means on. */
export function mailSwitchOn(preferences: UserPreferences | undefined, key: MailSwitch): boolean {
  return preferences?.[key] !== false;
}

/**
 * Turns one switch on or off. The route replaces the whole set, so the write starts from the
 * user's preferences as the server stores them (the audience mode's rule) and shares its
 * scope: one preference write at a time. "On" is stored as the missing field, the default.
 */
export function useSetMailSwitch(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, on }: { readonly key: MailSwitch; readonly on: boolean }) => {
      const stored = await readUserPreferencesForWrite(client, userId);
      const { [key]: _dropped, ...rest } = stored;
      return saveUserPreferences(on ? rest : { ...rest, [key]: false });
    },
    scope: { id: "user-preferences" },
    onSuccess: (stored) => {
      client.setQueryData(userPreferencesQuery(userId).queryKey, stored);
    },
  });
}
