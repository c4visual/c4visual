import { z } from "zod";

// The demo company: `POST /api/v1/admin/demo` loads Muster
// Maschinenbau with a snapshot and a scenario onto an empty repository. Admins only; refused once
// any ref exists or a push mirror is configured. There is no remove action: starting over means
// new volumes.

/** The languages the demo company can exist in (#1027). German is its source. */
export const DEMO_LANGUAGES = ["de", "en"] as const;

export const DemoLanguage = z.enum(DEMO_LANGUAGES);

export type DemoLanguage = z.infer<typeof DemoLanguage>;

/** What `loadDemo` and `loadDemoRefs` may be told. Without a body, as before there was a choice, or without a language: German. */
export const LoadDemoRequest = z.strictObject({ language: DemoLanguage.optional() }).nullish();

export type LoadDemoRequest = z.infer<typeof LoadDemoRequest>;

/** The languages this install can load the demo company in: only those its demo has completely. */
export const DemoLanguagesResponse = z.object({ languages: z.array(DemoLanguage).min(1) });

export type DemoLanguagesResponse = z.infer<typeof DemoLanguagesResponse>;

/**
 * Why a demo load is refused (`conflict`, `details.reason`): `not-empty`, the repository has a
 * ref already (a branch, a tag or an archive ref); `mirror-configured`, a push mirror is set
 * (`C4V_MIRROR_URL`), which would publish the demo company to the company's git host; `language`,
 * the demo company of this install does not have that language, or not completely.
 */
export const DEMO_REFUSAL_REASONS = ["not-empty", "mirror-configured", "language"] as const;

export const DemoRefusalReason = z.enum(DEMO_REFUSAL_REASONS);

export type DemoRefusalReason = z.infer<typeof DemoRefusalReason>;

/**
 * `details` of a refused demo load (`conflict`, before anything is written). Every `conflict` of
 * `loadDemo` carries them; a failing step answers its own code (`ref_changed`, ...).
 */
export const DemoRefusedDetails = z.strictObject({ reason: DemoRefusalReason });

export type DemoRefusedDetails = z.infer<typeof DemoRefusedDetails>;

// The demo beside real data (ADR-0035): `POST /api/v1/admin/demo-refs` writes the same
// demo company as read-only refs `refs/demo/<slug>` (`demo/main`, `demo/ist-2026-q3`,
// `demo/soll-2027`), next to the company's own refs, which it never touches. Admins only; refused
// once a demo ref exists and on a repository without refs (an empty install loads the demo with
// `loadDemo`). No route moves or deletes a demo ref.

/**
 * Why loading the demo beside real data is refused (`conflict`, `details.reason`):
 * `demo-present`, a ref below `refs/demo/` exists already (the demo was loaded before); `empty`,
 * the repository has no ref at all, so the demo belongs on `main` (`loadDemo`), which demo refs
 * would block for good, as `loadDemo` refuses once any ref exists; `language`, as for `loadDemo`.
 */
export const DEMO_REFS_REFUSAL_REASONS = ["demo-present", "empty", "language"] as const;

export const DemoRefsRefusalReason = z.enum(DEMO_REFS_REFUSAL_REASONS);

export type DemoRefsRefusalReason = z.infer<typeof DemoRefsRefusalReason>;

/** `details` of a refused `loadDemoRefs` (`conflict`, nothing is written then). */
export const DemoRefsRefusedDetails = z.strictObject({ reason: DemoRefsRefusalReason });

export type DemoRefsRefusedDetails = z.infer<typeof DemoRefsRefusedDetails>;
