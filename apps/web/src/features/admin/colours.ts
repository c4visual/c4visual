import {
  type ColourProfile,
  type ColourProfileId,
  coloursByName,
  flatColours,
  type PaletteColour,
  type ProfileColours,
  ROUTES,
  type SaveColourProfileRequest,
} from "@c4visual/api-contract";
import {
  activeProcesses,
  type CompanyModel,
  compareElementKeys,
  propertyScaleOf,
  REVIEW_STATUSES,
} from "@c4visual/model";
import {
  DATA_MODEL_COLOR_PROPERTY,
  dataModelColorValues,
  landscapeColorProperties,
  landscapeColorValues,
  PROCESS_MAP_DEPARTMENT_PROPERTY,
  type ViewPropertyFacet,
} from "@c4visual/views";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError, callApi, isOutcomeUnknown } from "../../lib/api";
import { ChangedMeanwhile, type LostSave, saveSeen } from "../../lib/changed-meanwhile";
import { colourProfilesQuery } from "../../preferences/colour-profile";
import { AUDIT_QUERY_KEY } from "./queries";

// Administration · Farben (ADR-0039): the saved colour profiles of „Einfärben nach“, their
// colours as a draft until „Speichern“, and the writes.

/** After a write: the list (and every page's profile select) and the audit log reload. */
function useInvalidate() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: colourProfilesQuery.queryKey });
    void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
  };
}

export function useCreateColourProfile() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: SaveColourProfileRequest) => callApi(ROUTES.createColourProfile, { body }),
    onSettled: invalidate,
  });
}

function listed(client: QueryClient, stored: ColourProfile) {
  client.setQueryData(colourProfilesQuery.queryKey, (list) =>
    list === undefined
      ? list
      : {
          ...list,
          profiles: list.profiles.map((profile) => (profile.id === stored.id ? stored : profile)),
        },
  );
}

async function storedProfile(id: string): Promise<ColourProfile> {
  const { profiles } = await callApi(ROUTES.listColourProfiles, {});
  const profile = profiles.find((one) => one.id === id);
  if (profile === undefined) throw new Error("The profile is gone");
  return profile;
}

/** Name and colours of a profile, each by its name. */
type FlatProfile = Readonly<Record<string, string>>;
export const flatProfile = ({ name, colours }: SaveColourProfileRequest): FlatProfile => ({
  ...{ name, ...flatColours(colours) },
});
export const profileOf = ({ name = "", ...colours }: FlatProfile): SaveColourProfileRequest => ({
  ...{ name, colours: coloursByName(colours as Record<string, PaletteColour>) },
});
export type LostProfile = LostSave<FlatProfile>;

interface UpdateProfile {
  readonly id: string;
  readonly said: SaveColourProfileRequest;
  readonly seen: SaveColourProfileRequest;
  /** The save before, when nobody knows yet whether it came in. */
  readonly lost: LostProfile | undefined;
  readonly onLost: (lost: LostProfile) => void;
  readonly onKnown: (seen: SaveColourProfileRequest) => void;
}

/** Saves what was changed against what was seen (#1047). */
export function useUpdateColourProfile() {
  const client = useQueryClient();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, said, seen, lost, onLost, onKnown }: UpdateProfile) =>
      saveSeen<FlatProfile, ColourProfile>({
        ...{ said: flatProfile(said), seen: flatProfile(seen), lost, onLost },
        onKnown: (known) => onKnown(profileOf(known)),
        put: (against) =>
          callApi(ROUTES.updateColourProfile, {
            ...{ params: { id }, body: { ...said, seen: profileOf(against) } },
          }),
        load: () => storedProfile(id),
        valuesOf: flatProfile,
      }),
    // The stored profile replaces the listed one at once, so the saved draft is no draft any more
    // while the list reloads (the save bar and the leave guard read it).
    onSuccess: (stored) => listed(client, stored),
    onError: (error) => {
      if (error instanceof ChangedMeanwhile) listed(client, error.now as ColourProfile);
    },
    onSettled: invalidate,
  });
}

export function useDeleteColourProfile() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => callApi(ROUTES.deleteColourProfile, { params: { id } }),
    onSettled: invalidate,
  });
}

export function useSetDefaultColourProfile() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (profile: ColourProfileId) =>
      callApi(ROUTES.setDefaultColourProfile, { body: { profile } }),
    onSettled: invalidate,
  });
}

/** Why a save was refused: the name is taken (409), the profile is gone (404), or anything else. */
export type ProfileProblem = "taken" | "gone" | "unknown" | "failed";

export function profileProblem(error: unknown): ProfileProblem {
  if (error instanceof ApiRequestError && error.code === "conflict") return "taken";
  if (error instanceof ApiRequestError && error.code === "not_found") return "gone";
  if (isOutcomeUnknown(error)) return "unknown";
  return "failed";
}

/** One property of the editor: its key, the facets of its values in scale order. */
export interface ColourProperty {
  readonly key: string;
  readonly values: readonly ViewPropertyFacet[];
}

/**
 * The properties „Einfärben nach“ offers (`landscapeColorProperties`) with their values, then the
 * data model's leading system (`DATA_MODEL_COLOR_PROPERTY`: the systems a record is
 * created in or a Stammdaten group is led by) when the model has one, then the process map's
 * review status and its departments (#402, `PROCESS_MAP_DEPARTMENT_PROPERTY`), then the properties and
 * values the profile colours that the model does not have (a scale since removed), so they can be
 * reset. Without a model: the four decided fields with their built-in values.
 */
export function colourProperties(
  model: Pick<CompanyModel, "propertyScales"> | CompanyModel | undefined,
  colours: ProfileColours,
): readonly ColourProperty[] {
  const source = model ?? { propertyScales: {} };
  const systems = "elements" in source ? dataModelColorValues(source as CompanyModel) : [];
  const departments = "elements" in source ? processDepartmentValues(source as CompanyModel) : [];
  const known = [
    // An own `propertyScale review_status` is one of them too: listed once, below (#424).
    ...landscapeColorProperties(source)
      .filter((key) => key !== "review_status")
      .map((key) => ({
        key,
        values: landscapeColorValues(source, key),
      })),
    ...(systems.length === 0 ? [] : [{ key: DATA_MODEL_COLOR_PROPERTY, values: systems }]),
    // The process map's colourings (#402): the review status, then the departments.
    { key: "review_status", values: reviewStatusValues(source) },
    ...(departments.length === 0
      ? []
      : [{ key: PROCESS_MAP_DEPARTMENT_PROPERTY, values: departments }]),
  ];
  const withExtra = known.map((property) => {
    const extra = Object.keys(colours[property.key] ?? {})
      .filter((value) => !property.values.some((facet) => facet.value === value))
      .sort();
    return extra.length === 0
      ? property
      : {
          ...property,
          values: [
            ...property.values,
            ...extra.map((value): ViewPropertyFacet => ({ value, label: { text: value } })),
          ],
        };
  });
  const gone = Object.keys(colours)
    .filter((key) => !known.some((property) => property.key === key))
    .sort()
    .map((key) => ({
      key,
      values: Object.keys(colours[key] ?? {})
        .sort()
        .map((value): ViewPropertyFacet => ({ value, label: { text: value } })),
    }));
  return [...withExtra, ...gone];
}

/**
 * The review status's values (#402): the workspace's own `propertyScale review_status` as written,
 * else the four built-in ones with their labels.
 */
function reviewStatusValues(
  model: Pick<CompanyModel, "propertyScales">,
): readonly ViewPropertyFacet[] {
  const scale = propertyScaleOf(model, "review_status");
  if (scale !== undefined)
    return [...new Set(scale.values)].map((value) => ({ value, label: { text: value } }));
  return REVIEW_STATUSES.map((value) => ({
    value,
    label: { key: `review_status.${value}`, params: { ns: "enums" } },
  }));
}

/** The departments with an active process (#402), by key, named as the map names them. */
function processDepartmentValues(model: CompanyModel): readonly ViewPropertyFacet[] {
  const keys = new Set(activeProcesses(model).map((process) => process.department));
  return [...keys]
    .sort(compareElementKeys)
    .map((key) => ({ value: key, label: { text: model.elements[key]?.name ?? key } }));
}

/** The draft with `value` of `property` set to `colour`, or back at Standard (`undefined`). */
export function withColour(
  colours: ProfileColours,
  property: string,
  value: string,
  colour: PaletteColour | undefined,
): ProfileColours {
  const { [value]: _old, ...others } = colours[property] ?? {};
  const values = colour === undefined ? others : { ...others, [value]: colour };
  const { [property]: _property, ...rest } = colours;
  return Object.keys(values).length === 0 ? rest : { ...rest, [property]: values };
}

/** „Zurücksetzen“ of one property: all its values back at Standard. */
export function withoutProperty(colours: ProfileColours, property: string): ProfileColours {
  const { [property]: _property, ...rest } = colours;
  return rest;
}

/** Whether two drafts colour the same values the same. */
export function sameColours(a: ProfileColours, b: ProfileColours): boolean {
  const keys = (colours: ProfileColours) =>
    Object.entries(colours)
      .flatMap(([property, values]) =>
        Object.entries(values).map(([value, colour]) => `${property}\u0000${value}\u0000${colour}`),
      )
      .sort()
      .join("\u0001");
  return keys(a) === keys(b);
}

interface ColourChange {
  /** What the value had when it was changed first; `undefined`: Standard. */
  readonly seen: PaletteColour | undefined;
  readonly to: PaletteColour | undefined;
}

/** What somebody has changed of a profile and not saved yet, each value by its name (`flatColours`). All the rest shows what is stored, also when another admin has just saved it. */
export type ColourChanges = ReadonlyMap<string, ColourChange>;
export const NO_CHANGES: ColourChanges = new Map();

/** The stored colours, with what stands in the form for what was changed, or with what was seen of it. */
export function withChanges(
  stored: ProfileColours,
  changes: ColourChanges,
  which: keyof ColourChange,
): ProfileColours {
  const flat = new Map(Object.entries(flatColours(stored)));
  for (const [name, change] of changes) {
    const colour = change[which];
    if (colour === undefined) flat.delete(name);
    else flat.set(name, colour);
  }
  return coloursByName(Object.fromEntries(flat));
}

/** The changes once the form shows `next`. What is as it was seen is no change any more, and shows what is stored. */
export function changedTo(
  stored: ProfileColours,
  changes: ColourChanges,
  next: ProfileColours,
  /** As long as nobody knows whether it came in, what it changed stays a change, also when it is chosen back. */
  lost?: LostProfile,
): ColourChanges {
  const isOpen = (name: string) => lost !== undefined && lost.seen[name] !== lost.said[name];
  const shown = flatColours(withChanges(stored, changes, "to"));
  const wanted = flatColours(next);
  const held = flatColours(stored);
  // What is stored just as it was chosen is no change any more: the save came in although its answer got lost, and the next click is said against that.
  const now = new Map([...changes].filter(([name, { to }]) => held[name] !== to || isOpen(name)));
  for (const name of new Set([...Object.keys(shown), ...Object.keys(wanted)])) {
    if (shown[name] === wanted[name]) continue;
    const change = { seen: (now.get(name) ?? { seen: shown[name] }).seen, to: wanted[name] };
    if (change.seen === change.to && !isOpen(name)) now.delete(name);
    else now.set(name, change);
  }
  return now;
}

/** The changes against what counts as seen from here on; what is as it was seen is none. */
export function changesFrom(changes: ColourChanges, seen: ProfileColours): ColourChanges {
  const flat = flatColours(seen);
  return new Map(
    [...changes].flatMap(([name, { to }]) =>
      flat[name] === to ? [] : [[name, { seen: flat[name], to }] as const],
    ),
  );
}

/** After a refusal: what somebody else has changed to something else, by name, and the changes from here on, when they have been seen. */
export function changesSince(now: ProfileColours, changes: ColourChanges, seen: ProfileColours) {
  const [flat, before] = [flatColours(now), flatColours(seen)];
  return {
    clashes: [...changes].flatMap(([name, { to }]) =>
      flat[name] === before[name] || flat[name] === to
        ? []
        : [{ name, before: before[name], now: flat[name] }],
    ),
    changes: new Map([...changes].map(([name, { to }]) => [name, { seen: flat[name], to }])),
  };
}
export type ColourClash = ReturnType<typeof changesSince>["clashes"][number];

/** The duplicate's suggested name, unique among the profiles: "X (Kopie)", "X (Kopie 2)", … */
export function copyName(
  profiles: readonly Pick<ColourProfile, "name">[],
  copy: (n: number) => string,
): string {
  const taken = new Set(profiles.map((profile) => profile.name.toLowerCase()));
  for (let n = 1; ; n += 1) {
    const candidate = copy(n);
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
