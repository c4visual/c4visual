/**
 * Which text somebody has seen last, for „Gilt weiterhin“ (#1046): the list „Zu erledigen“ loads itself again and names only a person and a day, so a text that
 * was changed twice on one day looks the same there. Kept by its seal, in this page only.
 */
import type { DocumentKey } from "@c4visual/model";
import type { QueryClient } from "@tanstack/react-query";

export const SEEN_STANDINGS = ["seen-standings"] as const;
const keyOf = (ref: string, document: DocumentKey) => [...SEEN_STANDINGS, ref, document];

/** The page has shown this text, or named it in the list for the first time. */
export function seesStanding(
  client: QueryClient,
  ref: string,
  document: DocumentKey,
  seal: string,
) {
  client.setQueryData(keyOf(ref, document), seal);
}

export const seenStanding = (client: QueryClient, ref: string, document: DocumentKey) =>
  client.getQueryData<string>(keyOf(ref, document));
