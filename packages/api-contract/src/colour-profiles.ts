import { z } from "zod";
import { boundedRecord, IsoDateTime } from "./primitives";

// Colour profiles (ADR-0039): which palette colour the landscape's "Einfärben nach" gives each
// value of a property. App settings in PostgreSQL, never architecture facts (invariant 1) and
// never a permission: presentation only.

/**
 * The fixed palette: ten colours, each a fill tint, a
 * border and a text token per theme in `packages/diagram-ui`'s `tokens.css`
 * (`--c4v-palette-<colour>-tint|border|text`). No free colour value. Pinned to the tokens and to
 * the export palette by `apps/web/test/colour-palette.test.ts`.
 */
export const PALETTE_COLOURS = [
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "indigo",
  "violet",
  "pink",
  "grey",
] as const;
export const PaletteColour = z.enum(PALETTE_COLOURS);
export type PaletteColour = z.infer<typeof PaletteColour>;

/** The id of the built-in profile „Standard“: today's colours, never edited or deleted. */
export const STANDARD_COLOUR_PROFILE = "standard";

/** A profile's id: `standard` for the built-in one, a uuid for one an admin saved. */
export const ColourProfileId = z.union([z.literal(STANDARD_COLOUR_PROFILE), z.uuid()]);
export type ColourProfileId = z.infer<typeof ColourProfileId>;

/** The longest profile name. */
export const COLOUR_PROFILE_NAME_MAX = 60;

/** A profile's name: 1–60 characters after trimming, no control characters. */
export const ColourProfileName = z
  .string()
  .trim()
  .min(1)
  .max(COLOUR_PROFILE_NAME_MAX)
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
  .regex(/^[^\u0000-\u001f\u007f]*$/u, "No control characters");
export type ColourProfileName = z.infer<typeof ColourProfileName>;

/** Properties one profile colours at most, and values per property. */
export const COLOUR_PROFILE_MAX_PROPERTIES = 100;
export const COLOUR_PROFILE_MAX_VALUES = 100;

/** A property key or one of its values as the model spells them (`hosting`, `saas`, `hoch`). */
const PropertyText = z.string().min(1).max(200);

/**
 * One property's colours: value → palette colour. A value left out keeps its Standard look. The
 * values are counted before they are read.
 */
export const PropertyColours = boundedRecord(
  z.record(PropertyText, PaletteColour),
  COLOUR_PROFILE_MAX_VALUES,
  `At most ${COLOUR_PROFILE_MAX_VALUES} values per property`,
);
export type PropertyColours = z.infer<typeof PropertyColours>;

/**
 * A profile's colours: property key → value → palette colour. A property or value left out keeps
 * the Standard look; "nicht angegeben" (no value) and "gemischt" never take a colour. The
 * properties are counted before they are read.
 */
export const ProfileColours = boundedRecord(
  z.record(PropertyText, PropertyColours),
  COLOUR_PROFILE_MAX_PROPERTIES,
  `At most ${COLOUR_PROFILE_MAX_PROPERTIES} properties per profile`,
);
export type ProfileColours = z.infer<typeof ProfileColours>;

/** A profile an admin saved. */
export const ColourProfile = z.object({
  id: z.uuid(),
  name: ColourProfileName,
  colours: ProfileColours,
  updatedAt: IsoDateTime,
});
export type ColourProfile = z.infer<typeof ColourProfile>;

/**
 * Answer of `listColourProfiles`: the saved profiles by name (the built-in „Standard“ is not
 * listed: every client knows it), and the company default (`standard` until an admin picks one).
 */
export const ColourProfilesResponse = z.object({
  defaultProfile: ColourProfileId,
  profiles: z.array(ColourProfile),
});
export type ColourProfilesResponse = z.infer<typeof ColourProfilesResponse>;

/** `:id` of the profile routes: `standard` is refused by the handlers (`conflict`). */
export const ColourProfileParams = z.strictObject({ id: ColourProfileId });

/** Creates a profile. */
export const SaveColourProfileRequest = z.strictObject({
  name: ColourProfileName,
  colours: ProfileColours,
});
export type SaveColourProfileRequest = z.infer<typeof SaveColourProfileRequest>;

/**
 * Name and colours of a saved profile. With `seen`, both as the admin saw them, only what they changed is written, the name and each value's colour for itself (#1047, `mergeSeen`): a new
 * name takes back no colour. Without it both are replaced as a whole.
 */
export const UpdateColourProfileRequest = SaveColourProfileRequest.extend({
  seen: SaveColourProfileRequest.optional(),
});
export type UpdateColourProfileRequest = z.infer<typeof UpdateColourProfileRequest>;

/** Each value's colour by one name for property and value; {@link coloursByName} reads it back. */
export const flatColours = (colours: ProfileColours): Record<string, PaletteColour> =>
  Object.fromEntries(
    Object.entries(colours).flatMap(([property, values]) =>
      Object.entries(values).map(([value, colour]) => [colourName(property, value), colour]),
    ),
  );

export const colourName = (property: string, value: string) => JSON.stringify([property, value]);
export const colourOfName = (name: string) => JSON.parse(name) as [property: string, value: string];

/** The colours {@link flatColours} made flat; a property without one is left out. */
export function coloursByName(flat: Readonly<Record<string, PaletteColour>>): ProfileColours {
  const properties = new Map<string, [string, PaletteColour][]>();
  for (const [name, colour] of Object.entries(flat)) {
    const [property, value] = colourOfName(name);
    properties.set(property, [...(properties.get(property) ?? []), [value, colour]]);
  }
  return Object.fromEntries(
    [...properties].map(([property, values]) => [property, Object.fromEntries(values)]),
  );
}

/** "Als Unternehmensstandard festlegen": the profile everyone sees until they pick another. */
export const SetDefaultColourProfileRequest = z.strictObject({ profile: ColourProfileId });
export type SetDefaultColourProfileRequest = z.infer<typeof SetDefaultColourProfileRequest>;

/** What a `colour-profile` audit event did: saved anew, changed, deleted, made the default. */
export const COLOUR_PROFILE_ACTIONS = ["create", "update", "delete", "default"] as const;
export const ColourProfileAction = z.enum(COLOUR_PROFILE_ACTIONS);
export type ColourProfileAction = z.infer<typeof ColourProfileAction>;
