// What a push refused by `authorizeChange` prints: the token scope it names is the
// action's (`commit` on main and scenarios, `propose` on a proposal branch), and a role below
// `keyuser` on a proposal branch is `proposal-role`, not `role` (whose text names main and
// scenarios). The rules run on a fake reader: `authorizeChange` refuses before any compile, and
// git's HTTP route never lets such a token or role reach them (ADR-0024), so no server is needed.
import { describe, expect, test } from "vitest";
import { type Principal, principalFromAuth } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { refusalMessages } from "../src/git/push-messages.ts";
import { judgePush, type PushContext, type PushRefusal } from "../src/git/push-policy.ts";
import type { PushedProposal } from "../src/proposals/proposal-service.ts";

const BASE = "a".repeat(40);
const TIP = "b".repeat(40);
const FILE = "departments/vertrieb/vertrieb.c4v";

/** A push context whose reader knows `main` at BASE and a change of FILE from BASE to TIP. */
function context(principal: Principal, stored: PushedProposal | null = null): PushContext {
  return {
    reader: {
      resolve: async (rev) => (rev === "refs/heads/main" ? BASE : null),
      mergeBase: async () => BASE,
      isAncestor: async () => true,
      changedEntries: async () => [{ path: FILE, status: "M" }],
      readCommit: async () => {
        throw new Error("not read: the authorization refuses first");
      },
      readFiles: async () => {
        throw new Error("not read: the authorization refuses first");
      },
      blobSizes: async () => {
        throw new Error("not read: the authorization refuses first");
      },
      documentPaths: async () => {
        throw new Error("not read: the authorization refuses first");
      },
      readBlobs: async () => {
        throw new Error("not read: the authorization refuses first");
      },
    },
    principal,
    limits: { maxBytes: 1_000_000, maxFiles: 100 },
    compileOverlay: async () => {
      throw new Error("not compiled: the authorization refuses first");
    },
    proposals: { pushedProposal: async () => stored },
  };
}

function pusher(role: Role, scopes: Principal["scopes"]): Principal {
  return principalFromAuth(
    { userId: "u-1", role, departments: ["vertrieb"], scopes, tokenId: "t-1" },
    "git",
  );
}

async function refusalOf(ref: string, ctx: PushContext): Promise<PushRefusal> {
  const verdict = await judgePush([{ ref, old: BASE, new: TIP }], ctx);
  expect(verdict.accepted).toBe(false);
  const [refusal] = verdict.accepted ? [] : verdict.refusals;
  return refusal as PushRefusal;
}

/** The refusal's line in English and German. */
function lines(refusal: PushRefusal): [string, string] {
  return [refusalMessages([refusal], "en")[1] ?? "", refusalMessages([refusal], "de")[1] ?? ""];
}

describe("a push refused by authorizeChange", () => {
  test("a token without propose on a proposal branch names propose; on main it names commit", async () => {
    const proposal = await refusalOf(
      "refs/heads/proposal/crm",
      context(pusher("expert", ["read", "commit"])),
    );
    expect(proposal).toEqual({
      ref: "refs/heads/proposal/crm",
      rule: "token-scope",
      scope: "propose",
    });
    expect(lines(proposal)).toEqual([
      "refs/heads/proposal/crm: Your API token lacks the permission “Propose”. (rule token-scope)",
      "refs/heads/proposal/crm: Ihrem API-Token fehlt die Berechtigung „Vorschlagen“. (Regel token-scope)",
    ]);

    const main = await refusalOf("refs/heads/main", context(pusher("expert", ["read", "propose"])));
    expect(main).toEqual({ ref: "refs/heads/main", rule: "token-scope", scope: "commit" });
    expect(lines(main)).toEqual([
      "refs/heads/main: Your API token lacks the permission “Commit”. (rule token-scope)",
      "refs/heads/main: Ihrem API-Token fehlt die Berechtigung „Ändern“. (Regel token-scope)",
    ]);
  });

  test("a role below keyuser on a proposal branch is proposal-role, never the main-and-scenarios text", async () => {
    const viewer = pusher("viewer", ["read", "propose"]);
    // A new proposal, and an existing one whose author is a viewer now: no number in the text,
    // the author may not push either.
    const created = await refusalOf("refs/heads/proposal/crm", context(viewer));
    const existing = await refusalOf(
      "refs/heads/proposal/crm",
      context(viewer, {
        number: 5,
        status: "open",
        target: "main",
        createdBy: "u-1",
        origin: "git",
      }),
    );
    for (const refusal of [created, existing]) {
      expect(refusal).toEqual({ ref: "refs/heads/proposal/crm", rule: "proposal-role" });
      expect(lines(refusal)).toEqual([
        "refs/heads/proposal/crm: Only key users, experts and admins push to proposal branches. (rule proposal-role)",
        "refs/heads/proposal/crm: Auf Vorschlags-Branches pushen nur Key-User, Experten und Admins. (Regel proposal-role)",
      ]);
    }

    // On main the role refusal keeps its own rule and text.
    const main = await refusalOf("refs/heads/main", context(pusher("keyuser", ["read", "commit"])));
    expect(main).toEqual({ ref: "refs/heads/main", rule: "role" });
    expect(lines(main)[0]).toBe(
      "refs/heads/main: Only experts and admins push to main and scenarios. (rule role)",
    );
  });
});
