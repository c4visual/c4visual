// Whose word approves a text (ADR-0049 §7), the one rule behind the record of a write, „Gilt weiterhin“ and what a proposal says
// beforehand. What each channel records in the end: document-approvals.test.ts.
import { describe, expect, test } from "vitest";
import { wordOf } from "../src/documents/confirmations.ts";
import {
  approvesOf,
  givesWord,
  isApprovingRef,
  speaksForOwner,
} from "../src/documents/whose-word.ts";

const EINKAUF = { department: "org:einkauf" } as const;
const CATALOG = {};
const speaker = (role: "keyuser" | "expert" | "admin" | null, ...departments: string[]) => ({
  role,
  departments,
  counts: true,
});

describe("whose word approves", () => {
  test.each([
    ["the department's KeyUser", speaker("keyuser", "einkauf"), true, false],
    ["another department's KeyUser", speaker("keyuser", "vertrieb"), false, false],
    ["an Expert", speaker("expert"), false, true],
    ["an admin", speaker("admin"), false, true],
    ["an Expert who is the department's KeyUser too", speaker("expert", "einkauf"), true, true],
    ["somebody without a role", speaker(null), false, false],
  ])("%s", (_name, person, department, catalog) => {
    expect(speaksForOwner(person, EINKAUF)).toBe(department);
    expect(speaksForOwner(person, CATALOG)).toBe(catalog);
    // Whoever's word does not count approves nothing.
    expect(speaksForOwner({ ...person, counts: false }, EINKAUF)).toBe(false);
    expect(speaksForOwner({ ...person, counts: false }, CATALOG)).toBe(false);
    // „Gilt weiterhin“ goes by the same rule, from a login session.
    const confirming = (document: typeof EINKAUF | typeof CATALOG, via: "session" | "token") =>
      wordOf({ ...person, via }, document, false);
    expect(confirming(EINKAUF, "session")).toBe(department ? "approved" : undefined);
    expect(confirming(CATALOG, "session")).toBe(catalog ? "approved" : undefined);
    expect(confirming(EINKAUF, "token")).toBeUndefined();
    expect(confirming(CATALOG, "token")).toBeUndefined();
  });

  test("an Expert steps in with „Übernommen“ only for a department without a KeyUser", () => {
    const expert = { ...speaker("expert"), via: "session" } as const;
    expect(wordOf(expert, EINKAUF, true)).toBe("taken-over");
    expect(wordOf({ ...expert, role: "keyuser" }, EINKAUF, true)).toBeUndefined();
  });

  test("a login session and a git push give a person's word, a token over REST and MCP do not", () => {
    expect(givesWord({ transport: "rest", tokenId: null })).toBe(true);
    expect(givesWord({ transport: "git", tokenId: "t" })).toBe(true);
    expect(givesWord({ transport: "rest", tokenId: "t" })).toBe(false);
    expect(givesWord({ transport: "mcp", tokenId: "t" })).toBe(false);
    expect(givesWord({ transport: "interview", tokenId: null })).toBe(false);
  });

  test("a client is told the departments by key", () => {
    expect(approvesOf(speaker("expert", "einkauf"))).toEqual({
      departments: ["org:einkauf"],
      catalog: true,
    });
    expect(approvesOf({ ...speaker("expert", "einkauf"), counts: false })).toEqual({
      departments: [],
      catalog: false,
    });
  });

  test("main and the scenarios let a text in", () => {
    expect(["main", "scenario/a", "proposal/1", "snapshot/a"].map(isApprovingRef)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});
