import {
  type ColourProfile,
  type ColourProfileId,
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
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError, callApi, isOutcomeUnknown } from "../../lib/api";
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

export function useUpdateColourProfile() {
  const client = useQueryClient();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { readonly id: string; readonly body: SaveColourProfileRequest }) =>
      callApi(ROUTES.updateColourProfile, { params: { id: input.id }, body: input.body }),
    // The stored profile replaces the listed one at once, so the saved draft is no draft any more
    // while the list reloads (the save bar and the leave guard read it).
    onSuccess: (stored) =>
      client.setQueryData(colourProfilesQuery.queryKey, (list) =>
        list === undefined
          ? list
          : {
              ...list,
              profiles: list.profiles.map((profile) =>
                profile.id === stored.id ? stored : profile,
              ),
            },
      ),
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
