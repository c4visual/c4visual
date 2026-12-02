import { EditableRef, hasRole, type UserRole } from "@c4visual/api-contract";
import { fixedRefReason } from "../../lib/refs";

/**
 * Why the editor opens read-only: the role (viewers and keyusers read; ADR-0007, ADR-0008) or the
 * ref (a snapshot or a commit id is a fixed state, a `demo/*` ref the read-only demo company of
 * ADR-0035). The role comes first: switching the ref would
 * not help a keyuser. A draft on an older commit of an editable ref stays writable: the
 * "Stand geändert" dialog carries it over.
 */
export type ReadOnlyReason = "viewer" | "keyuser" | "snapshot" | "commit" | "demo";

export type EditorAccess =
  | { readonly writable: true }
  | { readonly writable: false; readonly reason: ReadOnlyReason };

/**
 * What the editor allows at `ref`: experts and admins edit `main`, `scenario/*` and proposal refs
 * (`EditableRef`, the refs the write routes take); everyone else, and every other ref, reads.
 * Every role may open the editor. This only shapes the UI; the server decides (invariant 8).
 * `null` (no role) never gets here: the `/r/$ref` layout shows the no-access page.
 */
export function editorAccess(role: UserRole | null | undefined, ref: string): EditorAccess {
  if (role === null || role === undefined || !hasRole(role, "expert")) {
    return { writable: false, reason: role === "keyuser" ? "keyuser" : "viewer" };
  }
  if (EditableRef.safeParse(ref).success) return { writable: true };
  return { writable: false, reason: fixedRefReason(ref) };
}
