import type { OrgKey } from "../keys";
import type { ElementBase, Usage } from "./common";

/**
 * `role` (spec §12): an internal job role, department-scoped. Key `role:<department>.<id>`.
 * No personal names (GDPR).
 */
export interface Role extends ElementBase<"role", "role"> {
  readonly department: OrgKey;
  /** Number of people in the role. */
  readonly count?: number;
  readonly uses: readonly Usage[];
}
