import { z } from "zod";

// The demo company: `POST /api/v1/admin/demo` loads Muster
// Maschinenbau with a snapshot and a scenario onto an empty repository. Admins only; refused once
// any ref exists or a push mirror is configured. There is no remove action: starting over means
// new volumes.

/**
 * Why a demo load is refused (`conflict`, `details.reason`): `not-empty`, the repository has a
 * ref already (a branch, a tag or an archive ref); `mirror-configured`, a push mirror is set
 * (`C4V_MIRROR_URL`), which would publish the demo company to the company's git host.
 */
export const DEMO_REFUSAL_REASONS = ["not-empty", "mirror-configured"] as const;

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
 * would block for good, as `loadDemo` refuses once any ref exists.
 */
export const DEMO_REFS_REFUSAL_REASONS = ["demo-present", "empty"] as const;

export const DemoRefsRefusalReason = z.enum(DEMO_REFS_REFUSAL_REASONS);

export type DemoRefsRefusalReason = z.infer<typeof DemoRefsRefusalReason>;

/** `details` of a refused `loadDemoRefs` (`conflict`, nothing is written then). */
export const DemoRefsRefusedDetails = z.strictObject({ reason: DemoRefsRefusalReason });

export type DemoRefsRefusedDetails = z.infer<typeof DemoRefsRefusedDetails>;
