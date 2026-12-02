// Who adds commits to a proposal: its creator or a reviewer (ADR-0023), to an interview
// proposal a reviewer only (ADR-0017: after submit the participant reads and comments only,
// an Expert amends the files). `isAuthorOrReviewer` is the one check of every channel: the
// service's append, authorizeAppend and refresh (REST commits, the editor, uploads, MCP
// `propose_change` with a proposal) and the push rules for `proposal/<n>`. The channels:
// interview-proposal-access.test.ts (REST, uploads, refresh, and the push rules judged directly
// with a KeyUser principal over git, since the git route itself takes expert and admin tokens
// only) and mcp-proposals.test.ts (MCP).
import type { Origin } from "@c4visual/api-contract";
import { expect, test } from "vitest";
import { principalFromAuth } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { isAuthorOrReviewer } from "../src/proposals/proposal-service.ts";

const CREATOR = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

const principal = (userId: string, role: Role | null) =>
  principalFromAuth({ userId, role, departments: role === "keyuser" ? ["vertrieb"] : [] }, "rest");

test.each<[string, Origin, string, Role | null, boolean]>([
  ["the creator of a form proposal", "form", CREATOR, "keyuser", true],
  ["the creator of a pushed proposal", "git", CREATOR, "expert", true],
  ["a colleague of the creator", "form", OTHER, "keyuser", false],
  [
    "the self-started KeyUser creator of an interview proposal",
    "interview",
    CREATOR,
    "keyuser",
    false,
  ],
  ["the role-less invitee of an interview proposal", "interview", CREATOR, null, false],
  ["a viewer who created an interview proposal", "interview", CREATOR, "viewer", false],
  ["an Expert amending an interview proposal", "interview", OTHER, "expert", true],
  ["an admin amending an interview proposal", "interview", OTHER, "admin", true],
  ["an Expert who created an interview proposal", "interview", CREATOR, "expert", true],
])("%s", (_, origin, userId, role, allowed) => {
  expect(isAuthorOrReviewer({ createdBy: CREATOR, origin }, principal(userId, role))).toBe(allowed);
});
