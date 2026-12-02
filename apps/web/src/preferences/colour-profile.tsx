/**
 * The colour profile of „Einfärben nach“ (ADR-0039) per user: which saved profile the landscape's
 * property colouring uses. A presentation preference like the audience mode, never a permission.
 *
 * Stored with the user's preferences on the server (`colourProfile`), and in this browser's
 * `localStorage` keyed by user id as the fallback while the server cannot answer (and for the
 * public demo's visitor, whose account is everyone's: nothing of it goes to the server). Once the
 * server has answered, its answer counts: no `colourProfile` there means the company default, also
 * when this browser still holds an older choice. Picking the company default stores no choice:
 * the user then follows the default, also when an admin changes it later. A choice that
 * names no saved profile any more (deleted) falls back to the company default, and that to
 * „Standard“. This module is the only place that knows where the choice lives.
 */
import {
  type ColourProfile,
  ColourProfileId,
  type ColourProfilesResponse,
  ROUTES,
  roleAllows,
  STANDARD_COLOUR_PROFILE,
  type UserPreferences,
} from "@c4visual/api-contract";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { callApi, useSession } from "../lib/api";
import {
  ANONYMOUS_USER,
  readUserPreferencesForWrite,
  saveUserPreferences,
  userPreferencesQuery,
} from "./audience";
import { readPreference, removePreference, writePreference } from "./storage";

/** The saved profiles and the company default (`listColourProfiles`). */
export const colourProfilesQuery = queryOptions({
  queryKey: ["colour-profiles"],
  queryFn: ({ signal }) => callApi(ROUTES.listColourProfiles, { signal }),
  staleTime: 5 * 60_000,
});

function storageKey(userId: string): string {
  return `colourProfile.${userId}`;
}

/** The profile picked last in this browser, if any. */
export function loadColourProfile(userId: string): ColourProfileId | undefined {
  const stored = ColourProfileId.safeParse(readPreference(storageKey(userId)));
  return stored.success ? stored.data : undefined;
}

function saveColourProfile(userId: string, profile: ColourProfileId | undefined): void {
  if (profile === undefined) removePreference(storageKey(userId));
  else writePreference(storageKey(userId), profile);
}

/** The preferences with `profile` as the choice, or without one (the company default). */
function withColourProfile(
  preferences: UserPreferences,
  profile: ColourProfileId | undefined,
): UserPreferences {
  const { colourProfile: _old, ...others } = preferences;
  return profile === undefined ? others : { ...others, colourProfile: profile };
}

/**
 * The profile a user sees: their choice while it names „Standard“ or a saved profile, else the
 * company default while that is saved, else „Standard“.
 */
export function resolveColourProfile(input: {
  readonly chosen: ColourProfileId | undefined;
  readonly list: ColourProfilesResponse | undefined;
}): ColourProfileId {
  const known = (id: ColourProfileId | undefined): id is ColourProfileId =>
    id === STANDARD_COLOUR_PROFILE ||
    (id !== undefined && input.list?.profiles.some((profile) => profile.id === id) === true);
  if (known(input.chosen)) return input.chosen;
  const fallback = input.list?.defaultProfile;
  return known(fallback) ? fallback : STANDARD_COLOUR_PROFILE;
}

export interface ColourProfileChoice {
  /** The saved profiles, by name (none while they load or cannot be read). */
  readonly profiles: readonly ColourProfile[];
  /** The company default. */
  readonly defaultProfile: ColourProfileId;
  /** The profile the user sees. */
  readonly active: ColourProfileId;
  /** The active profile's colours; `undefined` for „Standard“. */
  readonly colours: ColourProfile["colours"] | undefined;
  /** Pins `profile`; `undefined` stores no choice: the user follows the company default. */
  readonly choose: (profile: ColourProfileId | undefined) => void;
}

const STANDARD_CHOICE: ColourProfileChoice = {
  profiles: [],
  defaultProfile: STANDARD_COLOUR_PROFILE,
  active: STANDARD_COLOUR_PROFILE,
  colours: undefined,
  choose: () => {},
};

const ColourProfileContext = createContext<ColourProfileChoice>(STANDARD_CHOICE);

/** One write of a user's choice: whose, and the profile chosen (`undefined`: none). */
interface ProfileWrite {
  readonly user: string;
  readonly profile: ColourProfileId | undefined;
}

/** The current user's colour profile for every page inside (Standard without a session). */
export function ColourProfileChoiceProvider({ children }: { readonly children: ReactNode }) {
  const session = useSession();
  // Every reading role lists the profiles; a user without a role yet sees „Standard“.
  const canRead = roleAllows(ROUTES.listColourProfiles.role, session.data?.role);
  const stored = session.data?.visitor === true ? undefined : session.data?.user.id;
  const userId = stored ?? ANONYMOUS_USER;
  const queryClient = useQueryClient();
  const list = useQuery({ ...colourProfilesQuery, enabled: canRead });
  const preferences = useQuery({ ...userPreferencesQuery(userId), enabled: stored !== undefined });
  // Choices made in this page, per user (`null`: the company default); the server and this
  // browser's storage hold them across pages.
  const [chosenHere, setChosenHere] = useState<Readonly<Record<string, ColourProfileId | null>>>(
    {},
  );

  const chosen = Object.hasOwn(chosenHere, userId)
    ? (chosenHere[userId] ?? undefined)
    : preferences.data !== undefined
      ? preferences.data.colourProfile
      : loadColourProfile(userId);
  const active = resolveColourProfile({ chosen, list: list.data });

  // As the audience mode's write: the route replaces the whole set, so a write starts from
  // the preferences as stored, in the same queue as the mode's writes.
  const { mutate } = useMutation({
    mutationFn: async ({ user, profile }: ProfileWrite) => {
      const current = await readUserPreferencesForWrite(queryClient, user);
      return saveUserPreferences(withColourProfile(current, profile));
    },
    scope: { id: "user-preferences" },
    onSuccess: (saved, { user }) => {
      queryClient.setQueryData(userPreferencesQuery(user).queryKey, saved);
    },
  });

  const choose = useCallback(
    (profile: ColourProfileId | undefined) => {
      saveColourProfile(userId, profile);
      setChosenHere((current) => ({ ...current, [userId]: profile ?? null }));
      if (stored !== undefined) mutate({ user: stored, profile });
    },
    [userId, stored, mutate],
  );

  const value = useMemo<ColourProfileChoice>(
    () => ({
      profiles: list.data?.profiles ?? [],
      defaultProfile: list.data?.defaultProfile ?? STANDARD_COLOUR_PROFILE,
      active,
      colours: list.data?.profiles.find((profile) => profile.id === active)?.colours,
      choose,
    }),
    [list.data, active, choose],
  );
  return <ColourProfileContext value={value}>{children}</ColourProfileContext>;
}

/** The user's colour profile; „Standard“ outside a `ColourProfileChoiceProvider`. */
export function useColourProfile(): ColourProfileChoice {
  return useContext(ColourProfileContext);
}
