import { describe, expect, test } from "vitest";
import { workspaceLocale } from "../src/locale.ts";
import { workspaceLocaleReader } from "../src/model/workspace-locale.ts";
import { useSeededRepository, writeCommit } from "./git-seed.ts";
import { ADMIN, sessionFor, type TestServer, useTestServer } from "./helpers.ts";

// The workspace language on the session (ADR-0011): `defaultLocale` of `c4visual.json` on
// `main`, which the web app takes after the user's choice and the browser's languages.

const config = (defaultLocale: string) =>
  `${JSON.stringify({ dslVersion: "0", defaultLocale }, null, 2)}\n`;

describe("workspaceLocale", () => {
  test("reads a supported defaultLocale of c4visual.json", () => {
    expect(workspaceLocale(config("en"))).toBe("en");
    expect(workspaceLocale(`﻿${config("de")}`)).toBe("de");
  });

  test.each([
    ["no file", null],
    ["malformed JSON", "{ defaultLocale: en"],
    ["no object", '["en"]'],
    ["no key", '{ "dslVersion": "0" }'],
    ["an unsupported language", config("fr")],
    ["another type", '{ "defaultLocale": 1 }'],
  ])("is undefined for %s", (_case, text) => {
    expect(workspaceLocale(text)).toBeUndefined();
  });
});

describe("workspaceLocaleReader", () => {
  /** A fake model service: `main` at `head`, the file texts by commit; counts the reads. */
  function models(texts: Record<string, string | null>) {
    const state = { head: null as string | null, reads: 0, fail: false };
    return {
      state,
      resolve: async (ref: string) => (ref === "main" ? state.head : null),
      readFile: async (commit: string, path: string) => {
        state.reads++;
        if (state.fail) throw new Error("git failed");
        expect(path).toBe("c4visual.json");
        return texts[commit] ?? null;
      },
    };
  }

  test("reads main's file once per commit of main", async () => {
    const fake = models({ a: config("en"), b: config("de"), c: null });
    const read = workspaceLocaleReader(fake);
    expect(await read()).toBeUndefined();
    expect(fake.state.reads).toBe(0);

    fake.state.head = "a";
    expect(await read()).toBe("en");
    expect(await read()).toBe("en");
    expect(fake.state.reads).toBe(1);

    fake.state.head = "b";
    expect(await read()).toBe("de");
    fake.state.head = "c";
    expect(await read()).toBeUndefined();
    expect(await read()).toBeUndefined();
    expect(fake.state.reads).toBe(3);
  });

  test("a failed read answers undefined and is tried again", async () => {
    const fake = models({ a: config("en") });
    const read = workspaceLocaleReader(fake);
    fake.state.head = "a";
    fake.state.fail = true;
    expect(await read()).toBeUndefined();
    fake.state.fail = false;
    expect(await read()).toBe("en");
    expect(fake.state.reads).toBe(2);
  });
});

describe("the session's defaultLocale", () => {
  // The first app of the process is built in a hook (`warm`), not in the first test's 5 s.
  const startServer = useTestServer({ warm: true });
  const seeded = useSeededRepository([
    { ref: "main", parent: null, files: { "c4visual.json": config("en") } },
  ]);

  async function get(server: TestServer, cookie: string, url: string) {
    const response = await server.app.inject({ method: "GET", url, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    return response.json() as Record<string, unknown>;
  }

  test("is main's defaultLocale on the session and the identity, and follows main", async () => {
    const { repoPath, workspace } = await seeded().copy();
    const server = await startServer({ config: { repoPath }, deps: { workspace } });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);

    expect(await get(server, cookie, "/api/v1/session")).toMatchObject({ defaultLocale: "en" });
    expect(await get(server, cookie, "/api/v1/identity")).toMatchObject({ defaultLocale: "en" });

    await writeCommit(repoPath, {
      ref: "main",
      parent: seeded().commits[0] as string,
      files: { "c4visual.json": config("de") },
    });
    expect(await get(server, cookie, "/api/v1/identity")).toMatchObject({ defaultLocale: "de" });
  });

  test("is absent from the login answer, which reads nothing from git", async () => {
    const { repoPath, workspace } = await seeded().copy();
    const server = await startServer({ config: { repoPath }, deps: { workspace } });
    const response = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: ADMIN,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).not.toHaveProperty("defaultLocale");
  });

  test("is absent for an account without a role", async () => {
    const { repoPath, workspace } = await seeded().copy();
    const server = await startServer({ config: { repoPath }, deps: { workspace } });
    const { cookie } = await sessionFor(server, []);

    const identity = await get(server, cookie, "/api/v1/identity");
    expect(identity.role).toBeNull();
    expect(identity).not.toHaveProperty("defaultLocale");
  });

  test("is absent when main does not set one", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    expect(await get(server, cookie, "/api/v1/session")).not.toHaveProperty("defaultLocale");
  });
});
