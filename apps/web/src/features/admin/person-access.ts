/**
 * Presentation rules of "Administration · Personen" (the person-centred access view for
 * offboarding): the search param, one person's roles from both sources and their tokens. Pure
 * functions; no React.
 */
import {
  type AdminApiToken,
  type RoleAssignment,
  type RoleMapping,
  USER_ROLES,
  type UserRole,
} from "@c4visual/api-contract";
import { z } from "zod";

/** Search params of `/admin/people`: the chosen person (a user id). */
export const PeopleSearch = z.object({
  user: z.uuid().optional().catch(undefined),
});

export type PeopleSearch = z.infer<typeof PeopleSearch>;

export function parsePeopleSearch(search: Record<string, unknown>): PeopleSearch {
  return PeopleSearch.parse(search);
}

/**
 * One row of the panel "Rollen": a direct assignment (removable here) or a role a mapping gives
 * through one of the person's IdP groups (taken away in the IdP, or for everyone under
 * Rollen-Zuordnung).
 */
export type PersonRole =
  | {
      readonly source: "direct";
      readonly role: UserRole;
      readonly department: string | null;
      readonly createdAt: string;
      readonly assignment: RoleAssignment;
    }
  | {
      readonly source: "group";
      readonly role: UserRole;
      readonly department: string | null;
      readonly createdAt: string;
      readonly mapping: RoleMapping;
    };

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The person's roles from both sources: their direct assignments and the mappings of their
 * groups. Sorted by role (Administrator first: the role that counts), then department (none
 * first), then the direct one before the groups, then by group; ties by id.
 */
export function personRoles(
  userId: string,
  assignments: readonly RoleAssignment[],
  mappings: readonly RoleMapping[],
): readonly PersonRole[] {
  const rank = (role: UserRole) => USER_ROLES.indexOf(role);
  const rows: PersonRole[] = [
    ...assignments
      .filter((assignment) => assignment.user.id === userId)
      .map(
        (assignment): PersonRole => ({
          source: "direct",
          role: assignment.role,
          department: assignment.department,
          createdAt: assignment.createdAt,
          assignment,
        }),
      ),
    ...mappings.map(
      (mapping): PersonRole => ({
        source: "group",
        role: mapping.role,
        department: mapping.department,
        createdAt: mapping.createdAt,
        mapping,
      }),
    ),
  ];
  const keyOf = (row: PersonRole) =>
    row.source === "direct" ? ["", row.assignment.id] : [row.mapping.group, row.mapping.id];
  return rows.sort((a, b) => {
    const [groupA = "", idA = ""] = keyOf(a);
    const [groupB = "", idB = ""] = keyOf(b);
    return (
      rank(b.role) - rank(a.role) ||
      byText(a.department ?? "", b.department ?? "") ||
      (a.source === b.source ? 0 : a.source === "direct" ? -1 : 1) ||
      byText(groupA, groupB) ||
      byText(idA, idB)
    );
  });
}

/** The person's tokens, by name in the locale's order, then id (expired ones included). */
export function personTokens(
  tokens: readonly AdminApiToken[],
  userId: string,
  locale: string,
): readonly AdminApiToken[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  return tokens
    .filter((token) => token.owner.id === userId)
    .sort((a, b) => collator.compare(a.name, b.name) || byText(a.id, b.id));
}
