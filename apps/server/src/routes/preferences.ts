import { ROUTES as API, ColourProfileId, type UserPreferences } from "@c4visual/api-contract";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/access.ts";
import type { Database } from "../db/client.ts";
import { userPreferences } from "../db/schema.ts";
import { addContractRoute } from "./descriptors.ts";

type PreferencesRow = Pick<
  typeof userPreferences.$inferSelect,
  "audience" | "locale" | "theme" | "mailReview" | "mailActivity" | "colourProfile"
>;

const preferenceColumns = {
  audience: userPreferences.audience,
  locale: userPreferences.locale,
  theme: userPreferences.theme,
  mailReview: userPreferences.mailReview,
  mailActivity: userPreferences.mailActivity,
  colourProfile: userPreferences.colourProfile,
};

/** A row as the contract answers it: a field left out where the column is `null`. */
function preferencesOut(row: PreferencesRow | undefined): UserPreferences {
  return {
    ...(row?.audience ? { audience: row.audience } : {}),
    ...(row?.locale ? { locale: row.locale } : {}),
    ...(row?.theme ? { theme: row.theme } : {}),
    ...(typeof row?.mailReview === "boolean" ? { mailReview: row.mailReview } : {}),
    ...(typeof row?.mailActivity === "boolean" ? { mailActivity: row.mailActivity } : {}),
    ...(ColourProfileId.safeParse(row?.colourProfile).success
      ? { colourProfile: row?.colourProfile as ColourProfileId }
      : {}),
  };
}

/**
 * The caller's own preferences: the audience mode, the UI language, the theme, the two
 * mail switches of Konto → "Benachrichtigungen" (ADR-0036; missing means on) and the colour
 * profile picked beside „Einfärben nach“ (ADR-0039; missing means the company default), one
 * `user_preferences` row per user. Every signed-in user reads and replaces their own,
 * from a login session only (`tokenScope: none`); nobody reads another user's. A preference is no
 * permission (ADR-0008) and no architecture fact (invariant 1), so nothing is audited. `PUT`
 * replaces the whole set: a field left out is stored as `null`.
 */
export function registerPreferenceRoutes(app: FastifyInstance, deps: { readonly db: Database }) {
  const { db } = deps;

  addContractRoute(app, API.userPreferences, async (_input, request) => {
    const [row] = await db
      .select(preferenceColumns)
      .from(userPreferences)
      .where(eq(userPreferences.userId, requireAuth(request).userId));
    return preferencesOut(row);
  });

  addContractRoute(app, API.updateUserPreferences, async ({ body }, request) => {
    const userId = requireAuth(request).userId;
    const values = {
      audience: body.audience ?? null,
      locale: body.locale ?? null,
      theme: body.theme ?? null,
      mailReview: body.mailReview ?? null,
      mailActivity: body.mailActivity ?? null,
      colourProfile: body.colourProfile ?? null,
      updatedAt: sql`now()`,
    };
    const [row] = await db
      .insert(userPreferences)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: userPreferences.userId, set: values })
      .returning(preferenceColumns);
    return preferencesOut(row);
  });
}
