import { describe, expect, test } from "vitest";
import { principalFromAuth, type Transport } from "../src/auth/permissions.ts";
import { refusalMessage, scenarioRefusalMessage } from "../src/auth/refusal-messages.ts";
import { ApiProblem } from "../src/errors.ts";
import { authorizeCommit } from "../src/write/commit-changes.ts";
import { authorizePlan } from "../src/write/edits.ts";
import { authorizeScenario } from "../src/write/scenarios.ts";

// every `authorizeChange` refusal of a write names its reason in English, as the upload's
// does, for API-token clients that read the message.
describe("refusalMessage", () => {
  test("names each reason of an upload as the upload always did", () => {
    const commit = { action: "commit", target: "main" } as const;
    expect(refusalMessage("role", "upload", commit)).toBe(
      "Your role may not commit an upload to main",
    );
    expect(refusalMessage("department", "upload", { action: "propose", target: "main" })).toBe(
      "The upload changes files outside your departments",
    );
    expect(refusalMessage("token-scope", "upload", commit)).toBe(
      "The API token lacks the scope commit",
    );
    expect(refusalMessage("ref", "upload", { action: "commit", target: "proposal/3" })).toBe(
      "proposal/3 takes no commit of an upload",
    );
    expect(refusalMessage("ref", "upload", { action: "propose", target: "snapshot/v1" })).toBe(
      "snapshot/v1 takes no proposal of an upload",
    );
    expect(refusalMessage("path", "upload", commit)).toBe(
      "The upload names a path outside the workspace",
    );
    expect(refusalMessage("transport", "upload", commit)).toBe("An upload is not committed here");
    expect(refusalMessage("transport", "upload", { action: "propose", target: "main" })).toBe(
      "An upload is not proposed here",
    );
  });

  test("names each reason of an edit", () => {
    const propose = { action: "propose", target: "main" } as const;
    expect(refusalMessage("role", "edit", propose)).toBe(
      "Your role may not propose an edit to main",
    );
    expect(refusalMessage("role", "edit", { action: "propose", target: undefined })).toBe(
      "Your role may not propose an edit",
    );
    expect(refusalMessage("department", "edit", propose)).toBe(
      "The edit changes files outside your departments",
    );
    expect(refusalMessage("token-scope", "edit", propose)).toBe(
      "The API token lacks the scope propose",
    );
    expect(refusalMessage("ref", "edit", { action: "commit", target: undefined })).toBe(
      "The ref takes no commit of an edit",
    );
    expect(refusalMessage("path", "edit", propose)).toBe(
      "The edit names a path outside the workspace",
    );
    expect(refusalMessage("transport", "edit", { action: "commit", target: "main" })).toBe(
      "An edit is not committed here",
    );
  });

  test("names each reason of a proposal action", () => {
    const merge = { action: "merge", target: "main" } as const;
    expect(refusalMessage("role", "proposal", merge)).toBe(
      "Your role may not merge the proposal into main",
    );
    expect(refusalMessage("department", "proposal", { action: "read", target: undefined })).toBe(
      "The proposal reads files outside your departments",
    );
    expect(refusalMessage("department", "proposal", { action: "propose", target: "main" })).toBe(
      "The proposal changes files outside your departments",
    );
    expect(refusalMessage("token-scope", "proposal", merge)).toBe(
      "The API token lacks the scope commit",
    );
    expect(refusalMessage("ref", "proposal", { action: "merge", target: "snapshot/v1" })).toBe(
      "snapshot/v1 takes no merge of a proposal",
    );
    expect(refusalMessage("path", "proposal", merge)).toBe(
      "The proposal names a path outside the workspace",
    );
    expect(refusalMessage("transport", "proposal", merge)).toBe("A proposal is not merged here");
    // A proposal's own propose (its creation, a commit to it) names no object.
    const propose = { action: "propose", target: "main" } as const;
    expect(refusalMessage("role", "proposal", propose)).toBe("Your role may not propose to main");
    expect(refusalMessage("role", "proposal", { action: "read", target: undefined })).toBe(
      "Your role may not read the proposal",
    );
    expect(refusalMessage("ref", "proposal", { action: "propose", target: "proposal/1" })).toBe(
      "proposal/1 takes no proposal",
    );
    expect(refusalMessage("transport", "proposal", propose)).toBe("Proposals are not sent here");
  });

  test("names each reason of an editor's change set", () => {
    const commit = { action: "commit", target: "main" } as const;
    expect(refusalMessage("role", "change set", commit)).toBe(
      "Your role may not commit a change set to main",
    );
    expect(refusalMessage("department", "change set", commit)).toBe(
      "The change set changes files outside your departments",
    );
    expect(refusalMessage("token-scope", "change set", commit)).toBe(
      "The API token lacks the scope commit",
    );
    expect(refusalMessage("ref", "change set", { action: "commit", target: "proposal/3" })).toBe(
      "proposal/3 takes no commit of a change set",
    );
    expect(refusalMessage("path", "change set", commit)).toBe(
      "The change set names a path outside the workspace",
    );
    expect(refusalMessage("transport", "change set", commit)).toBe(
      "A change set is not committed here",
    );
  });
});

describe("scenarioRefusalMessage", () => {
  test("names each reason of a scenario write", () => {
    expect(scenarioRefusalMessage("role", "create", "scenario/soll")).toBe(
      "Your role may not create scenario/soll",
    );
    expect(scenarioRefusalMessage("department", "archive", "scenario/soll")).toBe(
      "You may not archive scenario/soll outside your departments",
    );
    expect(scenarioRefusalMessage("token-scope", "refresh", "scenario/soll")).toBe(
      "The API token lacks the scope commit",
    );
    expect(scenarioRefusalMessage("ref", "create", "snapshot/v1")).toBe(
      "snapshot/v1 takes no commit",
    );
    expect(scenarioRefusalMessage("path", "create", "scenario/../x")).toBe(
      "scenario/../x is outside the workspace",
    );
    expect(scenarioRefusalMessage("transport", "create", "scenario/soll")).toBe(
      "Scenarios are not created here",
    );
    expect(scenarioRefusalMessage("transport", "archive", "scenario/soll")).toBe(
      "Scenarios are not archived here",
    );
    expect(scenarioRefusalMessage("transport", "refresh", "scenario/soll")).toBe(
      "Scenarios are not refreshed here",
    );
  });
});

/** The message and details of the 403 `forbidden` that `run` throws. */
function forbidden(run: () => void): { readonly message: string; readonly details: unknown } {
  try {
    run();
  } catch (error) {
    if (error instanceof ApiProblem && error.code === "forbidden") {
      return { message: error.message, details: error.details };
    }
    throw error;
  }
  throw new Error("the write was allowed");
}

describe("authorizeCommit", () => {
  const SYSTEMS = "catalog/systems.c4v";
  const expert = { userId: "u1", role: "expert", departments: [] } as const;
  const commit = (source: Parameters<typeof principalFromAuth>[0], ref: string, path = SYSTEMS) =>
    forbidden(() =>
      authorizeCommit(principalFromAuth(source, "rest"), ref, {
        upsert: [{ path, content: "" }],
        delete: [],
      }),
    );

  test("names each refusal reason of an editor's commit, with the reason in the details", () => {
    expect(commit({ ...expert, role: "keyuser" }, "main")).toEqual({
      message: "Your role may not commit a change set to main",
      details: { reason: "role" },
    });
    expect(commit({ ...expert, scopes: ["read", "propose"] }, "main")).toEqual({
      message: "The API token lacks the scope commit",
      details: { reason: "token-scope", scope: "commit" },
    });
    expect(commit(expert, "proposal/3")).toEqual({
      message: "proposal/3 takes no commit of a change set",
      details: { reason: "ref" },
    });
    expect(commit(expert, "main", "../outside.c4v")).toEqual({
      message: "The change set names a path outside the workspace",
      details: { reason: "path" },
    });
  });
});

describe("authorizeScenario", () => {
  const expert = { userId: "u1", role: "expert", departments: [] } as const;
  const write = (
    source: Parameters<typeof principalFromAuth>[0],
    ref: string,
    verb: Parameters<typeof authorizeScenario>[3],
    transport: Transport = "rest",
  ) =>
    forbidden(() => authorizeScenario(principalFromAuth(source, transport), transport, ref, verb));

  test("names each refusal reason of a scenario write, with the reason in the details", () => {
    expect(write({ ...expert, role: "keyuser" }, "scenario/soll", "create")).toEqual({
      message: "Your role may not create scenario/soll",
      details: { reason: "role" },
    });
    expect(write({ ...expert, scopes: ["read"] }, "scenario/soll", "archive")).toEqual({
      message: "The API token lacks the scope commit",
      details: { reason: "token-scope", scope: "commit" },
    });
    expect(write(expert, "snapshot/v1", "create")).toEqual({
      message: "snapshot/v1 takes no commit",
      details: { reason: "ref" },
    });
    expect(write(expert, "scenario/soll", "refresh", "mcp")).toEqual({
      message: "Scenarios are not refreshed here",
      details: { reason: "transport" },
    });
  });
});

describe("authorizePlan", () => {
  const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
  const keyuser = { userId: "u1", role: "keyuser", departments: ["vertrieb"] } as const;

  function refusal(
    source: Parameters<typeof principalFromAuth>[0],
    request: Parameters<typeof authorizePlan>[1],
    paths: readonly string[],
    transport: Transport = "rest",
  ): { readonly message: string; readonly details: unknown } {
    try {
      authorizePlan(principalFromAuth(source, transport), request, { paths }, transport, []);
    } catch (error) {
      if (error instanceof ApiProblem && error.code === "forbidden") {
        return { message: error.message, details: error.details };
      }
      throw error;
    }
    throw new Error("the plan was allowed");
  }

  test("names each refusal reason in its message, with the reason in the details", () => {
    const propose = { action: "propose", target: "main" } as const;
    expect(refusal({ ...keyuser, role: "viewer" }, propose, [VERTRIEB])).toEqual({
      message: "Your role may not propose an edit to main",
      details: { reason: "role", paths: [VERTRIEB] },
    });
    expect(refusal(keyuser, propose, [VERTRIEB, "catalog/systems.c4v"])).toEqual({
      message: "The edit changes files outside your departments",
      details: { reason: "department", paths: ["catalog/systems.c4v"] },
    });
    expect(refusal({ ...keyuser, scopes: ["read"] }, propose, [VERTRIEB])).toEqual({
      message: "The API token lacks the scope propose",
      details: { reason: "token-scope", paths: [VERTRIEB], scope: "propose" },
    });
    expect(
      refusal({ ...keyuser, role: "expert" }, { action: "commit", target: undefined }, [VERTRIEB]),
    ).toEqual({
      message: "The ref takes no commit of an edit",
      details: { reason: "ref", paths: [VERTRIEB] },
    });
    expect(refusal(keyuser, propose, ["../outside.c4v"])).toEqual({
      message: "The edit names a path outside the workspace",
      details: { reason: "path", paths: ["../outside.c4v"] },
    });
    expect(
      refusal(
        { ...keyuser, role: "expert" },
        { action: "commit", target: "main" },
        [VERTRIEB],
        "mcp",
      ),
    ).toEqual({
      message: "An edit is not committed here",
      details: { reason: "transport", paths: [VERTRIEB] },
    });
  });
});
