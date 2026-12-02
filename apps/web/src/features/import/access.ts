import {
  type Audience,
  ROUTES,
  roleAllows,
  type UserRole,
  WritableRef,
} from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { showsEditEntries } from "../../preferences/audience";

/**
 * True if the UI offers "Aus Tabelle übernehmen": Experts and admins (the role of
 * `commitImport`, ADR-0032) in Expert mode, on a ref an import writes to (`main` and
 * `scenario/*`; not proposals, snapshots or commit ids). KeyUsers never get the catalog import (the
 * catalog is IT's), nor does Key-User or Management mode. Only hides the entry; the server
 * enforces the role (invariant 8).
 */
export function canImport(
  role: UserRole | null | undefined,
  ref: string,
  audience: Audience,
): boolean {
  return (
    audience === "expert" &&
    roleAllows(ROUTES.commitImport.role, role) &&
    WritableRef.safeParse(ref).success
  );
}

/**
 * Which import "Aus Tabelle übernehmen" opens at `ref`: the catalog import (`canImport`), else a
 * department's import of local tools for a user with KeyUser departments (the role of
 * `proposeLocalImport`), in a mode that shows edit entries (not Management), on `main` or a
 * scenario; `undefined` when neither. Only hides the entry; the server enforces the role and the
 * department scope (invariant 8).
 */
export function importMode(
  role: UserRole | null | undefined,
  departments: readonly OrgKey[],
  ref: string,
  audience: Audience,
): "catalog" | "local" | undefined {
  if (canImport(role, ref, audience)) return "catalog";
  const local =
    showsEditEntries(audience) &&
    departments.length > 0 &&
    roleAllows(ROUTES.proposeLocalImport.role, role) &&
    WritableRef.safeParse(ref).success;
  return local ? "local" : undefined;
}
