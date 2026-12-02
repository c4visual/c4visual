import { elementKey, type OrgKey, parseElementKey } from "../../keys";
import type { ElementOfKind } from "../../model";

/**
 * The kinds a department may declare `local` (spec §12). Parts of local elements (modules,
 * groups) are reviewed together with their element, so they are not listed.
 */
export const LOCAL_KINDS = ["system", "interface", "masterData", "transactionData"] as const;

export type LocalKind = (typeof LOCAL_KINDS)[number];

export type LocalCapableElement = ElementOfKind<LocalKind>;

/** The declaring department: from the provenance, else the first segment of the local key. */
export function declaringDepartment(element: LocalCapableElement): OrgKey | undefined {
  if (element.provenance.department !== undefined) return element.provenance.department;
  const [first, ...rest] = parseElementKey(element.key)?.segments ?? [];
  return first === undefined || rest.length === 0 ? undefined : elementKey("org", first);
}
