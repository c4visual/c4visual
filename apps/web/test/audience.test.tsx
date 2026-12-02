import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  defaultAudience,
  isAudience,
  loadAudience,
  resolveAudience,
  saveAudience,
} from "../src/preferences/audience";
import { apiCalls, renderApp, session } from "./helpers";

function pressed(): string[] {
  const group = screen.getByRole("group", { name: "Ansichtsmodus" });
  return within(group)
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent ?? "");
}

describe("mode switcher", () => {
  test("starts in the mode of the user's role", async () => {
    await renderApp({ session: session({ role: "keyuser" }) });

    expect(await screen.findByRole("button", { name: "Key-User", pressed: true })).toBeTruthy();
    expect(pressed()).toEqual(["Key-User"]);
    for (const button of within(screen.getByRole("group", { name: "Ansichtsmodus" })).getAllByRole(
      "button",
    )) {
      expect(button.classList.contains("c4v-segment")).toBe(true);
    }
  });

  test("the picked mode persists for the user", async () => {
    const first = await renderApp({ session: session({ role: "viewer" }) });
    await screen.findByRole("button", { name: /Angemeldet als/ });
    expect(pressed()).toEqual(["Management"]);

    await first.user.click(screen.getByRole("button", { name: "Expert" }));
    expect(pressed()).toEqual(["Expert"]);
    expect(loadAudience("u-dirk")).toBe("expert");
    first.unmount();

    await renderApp({ session: session({ role: "viewer" }) });
    expect(await screen.findByRole("button", { name: "Expert", pressed: true })).toBeTruthy();
  });

  test("modes are stored per user", async () => {
    saveAudience("u-other", "expert");

    await renderApp({ session: session({ user: { id: "u-dirk", displayName: "Dirk" } }) });
    await screen.findByRole("button", { name: /Angemeldet als/ });

    expect(pressed()).toEqual(["Management"]);
  });

  // The mode follows the user, not the browser.
  test("the mode chosen in one browser is the user's default in another after login", async () => {
    const first = await renderApp({
      session: session({ role: "viewer" }),
      preferences: { locale: "en" },
    });
    await screen.findByRole("button", { name: /Angemeldet als/ });
    await first.user.click(screen.getByRole("button", { name: "Expert" }));
    // The route replaces the whole set: the other preferences go along.
    await waitFor(() =>
      expect(first.storedPreferences()).toEqual({ locale: "en", audience: "expert" }),
    );
    expect(apiCalls(first.fetchMock)).toContain("PUT /api/v1/me/preferences");
    const stored = first.storedPreferences();
    first.unmount();

    // Another browser: nothing in its storage, the server has the user's choice.
    localStorage.clear();
    await renderApp({ session: session({ role: "viewer" }), preferences: stored });
    expect(await screen.findByRole("button", { name: "Expert", pressed: true })).toBeTruthy();
    expect(pressed()).toEqual(["Expert"]);
  });

  test("the server's choice wins over this browser's older one", async () => {
    saveAudience("u-dirk", "keyuser");
    await renderApp({
      session: session({ role: "expert" }),
      preferences: { audience: "management" },
    });
    expect(await screen.findByRole("button", { name: "Management", pressed: true })).toBeTruthy();
  });

  test("the role's default applies when nothing is stored", async () => {
    await renderApp({ session: session({ role: "expert" }), preferences: {} });
    expect(await screen.findByRole("button", { name: "Expert", pressed: true })).toBeTruthy();
    expect(pressed()).toEqual(["Expert"]);
  });

  test("without an answer from the server, this browser's choice applies and is kept", async () => {
    saveAudience("u-dirk", "keyuser");
    const app = await renderApp({ session: session({ role: "viewer" }), preferences: 500 });
    expect(await screen.findByRole("button", { name: "Key-User", pressed: true })).toBeTruthy();

    await app.user.click(screen.getByRole("button", { name: "Expert" }));
    expect(pressed()).toEqual(["Expert"]);
    expect(loadAudience("u-dirk")).toBe("expert");
  });

  // The route replaces the whole set, so a write needs the stored preferences first.
  test("a mode chosen before the preferences are read keeps the stored language and theme", async () => {
    const read = Promise.withResolvers<void>();
    const app = await renderApp({
      session: session({ role: "viewer" }),
      preferences: { locale: "en", theme: "dark" },
      preferencesRead: read.promise,
    });
    await screen.findByRole("button", { name: /Angemeldet als/ });

    // The choice applies in the page and this browser at once; the write waits for the read.
    await app.user.click(screen.getByRole("button", { name: "Expert" }));
    expect(pressed()).toEqual(["Expert"]);
    expect(loadAudience("u-dirk")).toBe("expert");
    expect(apiCalls(app.fetchMock)).not.toContain("PUT /api/v1/me/preferences");

    read.resolve();
    await waitFor(() =>
      expect(app.storedPreferences()).toEqual({ locale: "en", theme: "dark", audience: "expert" }),
    );
    expect(pressed()).toEqual(["Expert"]);
  });

  test("two modes chosen before the preferences are read: the last one is stored, with the rest", async () => {
    const read = Promise.withResolvers<void>();
    const app = await renderApp({
      session: session({ role: "viewer" }),
      preferences: { locale: "en", theme: "dark" },
      preferencesRead: read.promise,
    });
    await screen.findByRole("button", { name: /Angemeldet als/ });

    await app.user.click(screen.getByRole("button", { name: "Expert" }));
    await app.user.click(screen.getByRole("button", { name: "Key-User" }));
    read.resolve();

    await waitFor(() =>
      expect(app.storedPreferences()).toEqual({ locale: "en", theme: "dark", audience: "keyuser" }),
    );
    expect(pressed()).toEqual(["Key-User"]);
  });

  test("a mode chosen after another tab changed the preferences keeps that change", async () => {
    const app = await renderApp({
      session: session({ role: "viewer" }),
      preferences: { locale: "en", mailReview: true },
    });
    await screen.findByRole("button", { name: /Angemeldet als/ });
    await waitFor(() =>
      expect(app.queryClient.getQueryData(["preferences", "u-dirk"])).toEqual({
        locale: "en",
        mailReview: true,
      }),
    );
    // Another tab turns the review mails off; this page's read is younger than its staleTime.
    await fetch("/api/v1/me/preferences", {
      method: "PUT",
      body: JSON.stringify({ locale: "en", mailReview: false }),
    });

    await app.user.click(screen.getByRole("button", { name: "Expert" }));

    await waitFor(() =>
      expect(app.storedPreferences()).toEqual({
        locale: "en",
        mailReview: false,
        audience: "expert",
      }),
    );
  });

  test("after a failed read the choice reads again and writes nothing without an answer", async () => {
    const app = await renderApp({ session: session({ role: "viewer" }), preferences: 500 });
    await screen.findByRole("button", { name: /Angemeldet als/ });
    const reads = () =>
      apiCalls(app.fetchMock).filter((call) => call === "GET /api/v1/me/preferences").length;
    await waitFor(() => expect(reads()).toBe(1));

    await app.user.click(screen.getByRole("button", { name: "Expert" }));

    const writes = () =>
      app.queryClient
        .getMutationCache()
        .getAll()
        .filter((mutation) => mutation.options.scope?.id === "user-preferences")
        .map((mutation) => mutation.state.status);
    await waitFor(() => expect(writes()).toEqual(["error"]));
    expect(reads()).toBe(2);
    // `{ audience }` alone would replace, and so clear, a language and theme the server has.
    expect(apiCalls(app.fetchMock)).not.toContain("PUT /api/v1/me/preferences");
    expect(pressed()).toEqual(["Expert"]);
    expect(loadAudience("u-dirk")).toBe("expert");
  });
});

describe("resolveAudience", () => {
  test("server, then this browser, then the role", () => {
    expect(resolveAudience({ stored: "keyuser", local: "expert", role: "viewer" })).toBe("keyuser");
    expect(resolveAudience({ stored: undefined, local: "expert", role: "viewer" })).toBe("expert");
    expect(resolveAudience({ stored: undefined, local: undefined, role: "keyuser" })).toBe(
      "keyuser",
    );
    expect(resolveAudience({ stored: undefined, local: undefined, role: null })).toBe("management");
  });
});

describe("audience preferences", () => {
  test("default mode by role (docs/product/views.md)", () => {
    expect(defaultAudience("viewer")).toBe("management");
    expect(defaultAudience("admin")).toBe("management");
    expect(defaultAudience("keyuser")).toBe("keyuser");
    expect(defaultAudience("expert")).toBe("expert");
    expect(defaultAudience(null)).toBe("management");
    expect(defaultAudience(undefined)).toBe("management");
  });

  test("stored values are validated", () => {
    expect(loadAudience("u1")).toBeUndefined();
    localStorage.setItem("c4v.audience.u1", "admin");
    expect(loadAudience("u1")).toBeUndefined();
    saveAudience("u1", "keyuser");
    expect(loadAudience("u1")).toBe("keyuser");
    expect(["management", "keyuser", "expert", "keyUser"].map(isAudience)).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });
});
