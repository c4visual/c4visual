import { z } from "zod";
import { Audience } from "./audience";
import { ColourProfileId } from "./colour-profiles";

/** The UI languages (ADR-0011), as `@c4visual/i18n` names them. */
export const UI_LOCALES = ["de", "en"] as const;
export const UiLocale = z.enum(UI_LOCALES);
export type UiLocale = z.infer<typeof UiLocale>;

/** The theme a user picked; `system` follows the operating system's `prefers-color-scheme`. */
export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export const ThemePreference = z.enum(THEME_PREFERENCES);
export type ThemePreference = z.infer<typeof ThemePreference>;

/**
 * A user's own presentation preferences: app data in PostgreSQL (invariant 1), never a
 * permission. The audience mode is a presentation preset (ADR-0008): the server decides what a
 * user may see and do whatever it says. A missing field is not stored: the client then takes its
 * default (the audience mode the role's, docs/product/views.md).
 *
 * `mailReview` and `mailActivity` are the switches of Konto → "Benachrichtigungen" (ADR-0036):
 * mails about what waits for a reviewer, and about activity on one's own proposals. Missing means
 * on (the default when the server has mail configured); only `false` turns a kind off.
 *
 * `colourProfile` is the colour profile picked beside „Einfärben nach“ (ADR-0039): missing means
 * the company default; an id no longer saved falls back to it as well.
 */
export const UserPreferences = z.object({
  audience: Audience.optional(),
  locale: UiLocale.optional(),
  theme: ThemePreference.optional(),
  mailReview: z.boolean().optional(),
  mailActivity: z.boolean().optional(),
  colourProfile: ColourProfileId.optional(),
});
export type UserPreferences = z.infer<typeof UserPreferences>;

/**
 * Replaces the caller's preferences as a whole, as `PUT` does: a field left out is cleared (`{}`
 * clears every one). A client that changes one field sends the others it read along. An unknown
 * field is rejected.
 */
export const UpdateUserPreferencesRequest = z.strictObject({
  audience: Audience.optional(),
  locale: UiLocale.optional(),
  theme: ThemePreference.optional(),
  mailReview: z.boolean().optional(),
  mailActivity: z.boolean().optional(),
  colourProfile: ColourProfileId.optional(),
});
export type UpdateUserPreferencesRequest = z.infer<typeof UpdateUserPreferencesRequest>;
