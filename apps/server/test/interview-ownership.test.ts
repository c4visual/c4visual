import { describe, expect, test } from "vitest";
import { ownershipForbidden } from "../src/ai/eval/interview-workflow.ts";
import {
  authorizeChange,
  type MaintainedByChange,
  pathsOutsideDepartments,
  principalFromAuth,
} from "../src/auth/permissions.ts";

// The evaluator's `scope.ownership` asks the server's own department check: for every
// case it forbids exactly the paths that the interview invitee's `propose` would be refused for.
const INVITEE = principalFromAuth(
  {
    userId: "i",
    role: null,
    departments: [],
    grants: [{ actions: ["read", "propose"], department: "sales", transport: "interview" }],
  },
  "interview",
);
const proposes = (paths: readonly string[], maintainedBy: readonly MaintainedByChange[]) =>
  authorizeChange(INVITEE, {
    action: "propose",
    target: "main",
    paths,
    transport: "interview",
    maintainedBy,
  }).allowed;

const DATA = "catalog/data.c4v";
const OWN = "departments/sales/sales.c4v";
const CASES: readonly {
  readonly name: string;
  readonly paths: readonly string[];
  readonly maintenance: readonly MaintainedByChange[];
  readonly forbidden: readonly string[];
}[] = [
  { name: "own folder only", paths: [OWN], maintenance: [], forbidden: [] },
  {
    name: "another department's folder",
    paths: [OWN, "departments/logistics/l.c4v"],
    maintenance: [],
    forbidden: ["departments/logistics/l.c4v"],
  },
  { name: "a catalog file without exception", paths: [DATA], maintenance: [], forbidden: [DATA] },
  {
    name: "own setMaintainedBy",
    paths: [DATA],
    maintenance: [{ path: DATA, departments: ["sales"] }],
    forbidden: [],
  },
  {
    name: "setMaintainedBy naming another department too",
    paths: [DATA],
    maintenance: [{ path: DATA, departments: ["sales", "logistics"] }],
    forbidden: [DATA],
  },
  {
    name: "a field of data the department shares with another",
    paths: [DATA],
    maintenance: [{ path: DATA, departments: [], fields: [["logistics", "sales"]] }],
    forbidden: [],
  },
  {
    name: "a field of another department's data",
    paths: [DATA],
    maintenance: [{ path: DATA, departments: [], fields: [["sales"], ["logistics"]] }],
    forbidden: [DATA],
  },
  {
    name: "a field operation on nobody's data vouches for nothing",
    paths: [DATA],
    maintenance: [{ path: DATA, departments: [], fields: [["sales"], []] }],
    forbidden: [DATA],
  },
  {
    name: "an empty exception",
    paths: [DATA],
    maintenance: [{ path: DATA, departments: [], fields: [] }],
    forbidden: [DATA],
  },
  {
    name: "an exception for another path",
    paths: [DATA],
    maintenance: [{ path: "catalog/other.c4v", departments: ["sales"] }],
    forbidden: [DATA],
  },
  {
    name: "setMaintainedBy and a field operation on one file, the field another department's",
    paths: [DATA],
    maintenance: [{ path: DATA, departments: ["sales"], fields: [["logistics"]] }],
    forbidden: [DATA],
  },
  {
    name: "two entries on one file count together, as the server merges them",
    paths: [DATA],
    maintenance: [
      { path: DATA, departments: ["sales"] },
      { path: DATA, departments: ["logistics"] },
    ],
    forbidden: [DATA],
  },
];

describe("scope.ownership reuses the server's department check", () => {
  test.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(ownershipForbidden(c.paths, c.maintenance, "sales")).toEqual(c.forbidden);
    // The server refuses the invitee's propose exactly when the evaluator forbids a path.
    expect(proposes(c.paths, c.maintenance)).toBe(c.forbidden.length === 0);
  });

  test("never over git, and a path outside the workspace is outside", () => {
    const maintainedBy = [{ path: DATA, departments: ["sales"] }];
    expect(pathsOutsideDepartments([DATA], ["sales"], { maintainedBy, transport: "git" })).toEqual([
      DATA,
    ]);
    expect(
      pathsOutsideDepartments(["departments/sales/../logistics/l.c4v"], ["sales"], {
        maintainedBy,
        transport: "interview",
      }),
    ).toEqual(["departments/sales/../logistics/l.c4v"]);
  });
});
