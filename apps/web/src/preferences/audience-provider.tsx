import type { Audience } from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { useSession } from "../lib/api";
import {
  ANONYMOUS_USER,
  loadAudience,
  readUserPreferencesForWrite,
  resolveAudience,
  saveAudience,
  saveUserPreferences,
  userPreferencesQuery,
} from "./audience";

interface AudienceContextValue {
  readonly audience: Audience;
  readonly setAudience: (audience: Audience) => void;
}

const AudienceContext = createContext<AudienceContextValue | null>(null);

/** One write of a user's audience mode: whose, and the mode chosen. */
interface AudienceWrite {
  readonly user: string;
  readonly audience: Audience;
}

/**
 * The current user's audience mode: the choice stored with their preferences on the server,
 * else this browser's last choice, else the default of the user's role. Until the session is known
 * (or without one) it is the mode of the anonymous user, in this browser only. So is the mode of
 * a public demo's visitor (`session.visitor`, ADR-0037): that account is everyone's, so nothing
 * of it is read from or stored on the server.
 */
export function AudienceProvider({ children }: { readonly children: ReactNode }) {
  const session = useSession();
  const signedIn = session.data?.visitor === true ? undefined : session.data?.user.id;
  const userId = signedIn ?? ANONYMOUS_USER;
  const role = session.data?.role;
  const queryClient = useQueryClient();
  const preferences = useQuery({
    ...userPreferencesQuery(userId),
    enabled: signedIn !== undefined,
  });
  // Choices made in this page, per user; the server and this browser's storage hold them across
  // pages.
  const [chosen, setChosen] = useState<Readonly<Record<string, Audience>>>({});

  const audience =
    chosen[userId] ??
    resolveAudience({ stored: preferences.data?.audience, local: loadAudience(userId), role });

  // One write at a time, in the order chosen: the last choice is the one stored. A failed write
  // keeps the choice in this page and this browser.
  const { mutate } = useMutation({
    // The route replaces the whole set, so a write starts from the user's preferences as the
    // server stores them now (`readUserPreferencesForWrite`): it shares a read still under way and
    // otherwise reads again, also after a recent read (another tab may have changed them). Without
    // a read nothing is written, since `{ audience }` alone would clear a stored language and theme.
    mutationFn: async ({ user, audience }: AudienceWrite) => {
      const stored = await readUserPreferencesForWrite(queryClient, user);
      return saveUserPreferences({ ...stored, audience });
    },
    scope: { id: "user-preferences" },
    onSuccess: (stored, { user }) => {
      queryClient.setQueryData(userPreferencesQuery(user).queryKey, stored);
    },
  });

  const setAudience = useCallback(
    (next: Audience) => {
      saveAudience(userId, next);
      setChosen((current) => ({ ...current, [userId]: next }));
      if (signedIn !== undefined) mutate({ user: signedIn, audience: next });
    },
    [userId, signedIn, mutate],
  );

  const value = useMemo(() => ({ audience, setAudience }), [audience, setAudience]);
  return <AudienceContext value={value}>{children}</AudienceContext>;
}

export function useAudience(): AudienceContextValue {
  const value = useContext(AudienceContext);
  if (value === null) throw new Error("useAudience needs an <AudienceProvider>");
  return value;
}

/**
 * The audience mode, or `undefined` outside an `<AudienceProvider>`: for a component that also
 * renders on its own (the export menu in its tests), where no mode means none of the Expert extras.
 */
export function useOptionalAudience(): Audience | undefined {
  return useContext(AudienceContext)?.audience;
}
