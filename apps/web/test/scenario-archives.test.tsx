import type { ArchivedScenarioInfo } from "@c4visual/api-contract";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { apiErrorResponse, currentPath, json, refInfo, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

const COMMIT = "1111111111111111111111111111111111111111";
const ARCHIVES: ArchivedScenarioInfo[] = [
  {
    name: "scenario/erp-2027",
    archiveRef: "refs/archive/scenario/erp-2027",
    commit: COMMIT,
    generation: 1,
    archivedAt: null,
  },
  {
    name: "scenario/erp-2027",
    archiveRef: "refs/archive/scenario/erp-2027.2",
    commit: COMMIT,
    generation: 2,
    archivedAt: "2026-11-15T12:00:00.000Z",
  },
];

async function open(app: Awaited<ReturnType<typeof renderApp>>, locale = "en") {
  await app.user.click(
    screen.getByRole("button", { name: locale === "en" ? /^Version: main/ : /^Stand: main/ }),
  );
  await queriesSettled(app.queryClient);
  return screen.getByRole("dialog", { name: locale === "en" ? "Choose a ref" : "Stand wählen" });
}

describe("private scenario archives", () => {
  test.each(["expert", "admin"] as const)(
    "%s can expand dated generations and open the immutable head",
    async (role) => {
      const app = await renderApp({
        locale: "en",
        refs: [refInfo("main", "main")],
        session: session({ role }),
        routes: ({ url }) =>
          url === "/api/v1/scenarios/archived" ? json(200, { archives: ARCHIVES }) : undefined,
      });
      expect(
        app.fetchMock.mock.calls.some(([url]) => String(url).includes("/scenarios/archived")),
      ).toBe(false);
      const dialog = await open(app);
      expect(within(dialog).getByText("Archive date unknown").closest("[hidden]")).not.toBeNull();
      const disclosure = within(dialog).getByRole("button", { name: "Archived · 2" });
      expect(disclosure.getAttribute("aria-expanded")).toBe("false");
      await app.user.click(disclosure);
      expect(within(dialog).getByText("Archive date unknown")).toBeTruthy();
      expect(within(dialog).getByText("15 Nov 2026")).toBeTruthy();
      await app.user.click(
        within(dialog).getByRole("button", { name: "Open scenario/erp-2027, archive 2" }),
      );
      expect(currentPath(app.router)).toBe(`/r/${COMMIT}/landscape`);
      expect(app.fetchMock.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(
        true,
      );
    },
  );

  test("an opened archive head names its scenario, generations and date in the switcher and the tab", async () => {
    const app = await renderApp({
      url: `/r/${COMMIT}/landscape`,
      locale: "en",
      refs: [refInfo("main", "main")],
      session: session({ role: "expert" }),
      routes: ({ url }) =>
        url === "/api/v1/scenarios/archived" ? json(200, { archives: ARCHIVES }) : undefined,
    });
    await queriesSettled(app.queryClient);
    const name = "scenario/erp-2027 · Archive 1, 2";
    expect(
      await screen.findByRole("button", {
        name: `Version: ${name} · archived on 15 Nov 2026`,
      }),
    ).toBeTruthy();
    expect(document.title).toContain(`· ${name} ·`);
    expect(document.title).not.toContain(COMMIT.slice(0, 7));
  });

  const OTHER: ArchivedScenarioInfo = {
    name: "scenario/alpha",
    archiveRef: "refs/archive/scenario/alpha",
    commit: COMMIT,
    generation: 1,
    archivedAt: "2026-11-14T12:00:00.000Z",
  };
  const MAIN_AT_COMMIT = { ...refInfo("main", "main"), commit: COMMIT };
  test.each([
    [
      "an Expert, for a commit no archive holds",
      "expert",
      "2222222222222222222222222222222222222222",
      ARCHIVES,
      refInfo("main", "main"),
    ],
    ["a KeyUser, without the private index", "keyuser", COMMIT, ARCHIVES, refInfo("main", "main")],
    [
      "an Expert, for a commit two scenarios were archived at",
      "expert",
      COMMIT,
      [OTHER, ...ARCHIVES],
      refInfo("main", "main"),
    ],
    ["an admin, for a commit that is also main's head", "admin", COMMIT, ARCHIVES, MAIN_AT_COMMIT],
  ] as const)(
    "%s, a commit URL stays named by its commit",
    async (_, role, commit, archives, main) => {
      const app = await renderApp({
        url: `/r/${commit}/landscape`,
        locale: "de",
        refs: [main],
        session: session({ role }),
        routes: ({ url }) =>
          url === "/api/v1/scenarios/archived" ? json(200, { archives }) : undefined,
      });
      await queriesSettled(app.queryClient);
      expect(
        screen.getByRole("button", { name: `Stand: ${commit.slice(0, 7)} · Commit` }),
      ).toBeTruthy();
      expect(
        app.fetchMock.mock.calls.some(([url]) => String(url).includes("/scenarios/archived")),
      ).toBe(role !== "keyuser");
    },
  );

  test("restore sends the selected original generation/head and opens the returned active branch", async () => {
    let restored: unknown;
    const app = await renderApp({
      locale: "en",
      refs: [refInfo("main", "main")],
      session: session({ role: "expert" }),
      routes: ({ url, method, body }) => {
        if (url === "/api/v1/scenarios/archived") return json(200, { archives: ARCHIVES });
        if (url === "/api/v1/scenarios/erp-2027/restore" && method === "POST") {
          restored = body;
          return json(201, { ...refInfo("scenario/erp-2027", "scenario"), commit: COMMIT });
        }
      },
    });
    const dialog = await open(app);
    await app.user.click(within(dialog).getByRole("button", { name: "Archived · 2" }));
    await app.user.click(
      within(dialog).getByRole("button", { name: "Restore scenario/erp-2027, archive 2" }),
    );
    await queriesSettled(app.queryClient);
    expect(restored).toEqual({ archiveRef: ARCHIVES[1]?.archiveRef, expectedCommit: COMMIT });
    expect(currentPath(app.router)).toBe("/r/scenario%2Ferp-2027/landscape");
  });

  test("an occupied original name is refused in place; both archived generations stay accessible", async () => {
    const app = await renderApp({
      locale: "en",
      session: session({ role: "expert" }),
      routes: ({ url }) =>
        url === "/api/v1/scenarios/archived"
          ? json(200, { archives: ARCHIVES })
          : url.endsWith("/restore")
            ? apiErrorResponse(409, "conflict", { ref: "scenario/erp-2027" })
            : undefined,
    });
    const dialog = await open(app);
    await app.user.click(within(dialog).getByRole("button", { name: "Archived · 2" }));
    await app.user.click(
      within(dialog).getByRole("button", { name: "Restore scenario/erp-2027, archive 1" }),
    );
    await queriesSettled(app.queryClient);
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "The original scenario name is already in use. Archive it before restoring this generation.",
    );
    expect(
      within(dialog).getAllByRole("button", { name: /^Open scenario\/erp-2027, archive/ }),
    ).toHaveLength(2);
    expect(currentPath(app.router)).toBe("/r/main/landscape");
  });

  test.each(["viewer", "keyuser"] as const)("%s never asks for the private index", async (role) => {
    const app = await renderApp({
      locale: "en",
      session: session({ role }),
      routes: ({ url }) =>
        url === "/api/v1/scenarios/archived" ? json(200, { archives: ARCHIVES }) : undefined,
    });
    const dialog = await open(app);
    expect(within(dialog).queryByRole("button", { name: /Archived/ })).toBeNull();
    expect(
      app.fetchMock.mock.calls.some(([url]) => String(url).includes("/scenarios/archived")),
    ).toBe(false);
  });

  test("German disclosure is collapsed and a failed private index is stated honestly", async () => {
    const app = await renderApp({
      session: session({ role: "expert" }),
      routes: ({ url }) =>
        url === "/api/v1/scenarios/archived" ? apiErrorResponse(500, "internal_error") : undefined,
    });
    const dialog = await open(app, "de");
    expect(
      within(dialog).getByText("Archivierte Szenarien konnten nicht geladen werden."),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Archiviert · 0" })).toBeNull();
  });

  test("a non-main URL in a truly empty install keeps the demo entry and empty-install message", async () => {
    const app = await renderApp({
      url: "/r/scenario%2Ftypo/landscape",
      locale: "en",
      refs: [],
      workspace: "ref_not_found",
      session: session({ role: "admin" }),
    });
    await queriesSettled(app.queryClient);
    expect(screen.getByText(/There is no model at this ref yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Load the demo company" })).toBeTruthy();
    expect(screen.queryByText("Version scenario/typo does not exist.")).toBeNull();
  });

  test("a missing non-main version offers main, without empty-install instructions or upload/import entries", async () => {
    localStorage.setItem("c4v.audience.u-dirk", "expert");
    const app = await renderApp({
      url: "/r/scenario%2Fgone/landscape",
      locale: "en",
      workspace: "ref_not_found",
      session: session({ role: "expert" }),
      preferences: { audience: "expert" },
    });
    await queriesSettled(app.queryClient);
    expect(screen.getByText("Version scenario/gone does not exist.")).toBeTruthy();
    expect(screen.queryByText(/Upload the workspace files to get started/)).toBeNull();
    expect(screen.queryByText(/spreadsheet import/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import from spreadsheet" })).toBeNull();
    expect(app.fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/model"))).toHaveLength(
      1,
    );
    await app.user.click(screen.getByRole("link", { name: "Switch to main" }));
    expect(currentPath(app.router)).toBe("/r/main/landscape");
  });
});
