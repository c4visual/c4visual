import type { AdminApiToken, RoleAssignment, RoleMapping } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { parsePeopleSearch, personRoles, personTokens } from "../src/features/admin/person-access";

// The rules of "Administration · Personen": the search param, a person's roles from both
// sources and their tokens.

const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const AT = "2026-11-05T13:20:00.000Z";
const user = (n: number) => ({
  id: UUID(n),
  displayName: `Person ${n}`,
  email: null,
  lastLoginAt: null,
  local: false,
});

const direct = (
  n: number,
  owner: number,
  role: RoleAssignment["role"],
  department: string | null = null,
) =>
  ({
    id: UUID(10 + n),
    user: user(owner),
    role,
    department,
    createdAt: AT,
  }) satisfies RoleAssignment;

const mapped = (
  n: number,
  group: string,
  role: RoleMapping["role"],
  department: string | null = null,
) => ({ id: UUID(30 + n), group, role, department, createdAt: AT }) satisfies RoleMapping;

describe("parsePeopleSearch", () => {
  test("a user id, else nothing", () => {
    expect(parsePeopleSearch({ user: UUID(1) })).toEqual({ user: UUID(1) });
    expect(parsePeopleSearch({})).toEqual({});
    expect(parsePeopleSearch({ user: "anna" })).toEqual({ user: undefined });
  });
});

describe("personRoles", () => {
  test("the person's direct roles and the mapped ones, the role that counts first", () => {
    const rows = personRoles(
      UUID(1),
      [
        direct(1, 1, "keyuser", "vertrieb"),
        direct(2, 2, "admin"),
        direct(3, 1, "keyuser", "einkauf"),
      ],
      [
        mapped(1, "Z-Gruppe", "keyuser", "einkauf"),
        mapped(2, "Alle", "viewer"),
        mapped(3, "A", "expert"),
      ],
    );
    expect(
      rows.map((row) => [
        row.source,
        row.role,
        row.department,
        row.source === "group" ? row.mapping.group : row.assignment.id,
      ]),
    ).toEqual([
      ["group", "expert", null, "A"],
      // Same role and department: the direct one first, then by group.
      ["direct", "keyuser", "einkauf", UUID(13)],
      ["group", "keyuser", "einkauf", "Z-Gruppe"],
      ["direct", "keyuser", "vertrieb", UUID(11)],
      ["group", "viewer", null, "Alle"],
    ]);
  });

  test("none for a person without roles", () => {
    expect(personRoles(UUID(3), [direct(1, 1, "admin")], [])).toEqual([]);
  });
});

describe("personTokens", () => {
  test("only the person's tokens, by name", () => {
    const token = (n: number, name: string, owner: number): AdminApiToken => {
      const { local: _local, ...rest } = user(owner);
      return {
        id: UUID(50 + n),
        name,
        scopes: ["read"],
        createdAt: AT,
        expiresAt: null,
        lastUsedAt: null,
        owner: rest,
      };
    };
    const tokens = [
      token(1, "laptop", 1),
      token(2, "Büro", 2),
      token(3, "CI", 1),
      token(4, "ärger", 1),
    ];
    expect(personTokens(tokens, UUID(1), "de").map((item) => item.name)).toEqual([
      "ärger",
      "CI",
      "laptop",
    ]);
  });
});
