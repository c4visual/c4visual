import { describe, expect, test } from "vitest";
import {
  AUDIENCES,
  ROUTES,
  THEME_PREFERENCES,
  UI_LOCALES,
  UpdateUserPreferencesRequest,
  UserPreferences,
} from "../src/index";

// The caller's own preferences, so the audience mode follows the user from browser to
// browser. Session only, for every signed-in user; PUT replaces the stored set as a whole.

describe("the preferences routes", () => {
  test("read and replace the caller's own preferences, session only, without a role", () => {
    expect(ROUTES.userPreferences).toMatchObject({
      method: "GET",
      path: "/api/v1/me/preferences",
      role: "authenticated",
      tokenScope: "none",
      status: 200,
      response: UserPreferences,
    });
    expect(ROUTES.updateUserPreferences).toMatchObject({
      method: "PUT",
      path: "/api/v1/me/preferences",
      role: "authenticated",
      tokenScope: "none",
      status: 200,
      response: UserPreferences,
    });
    expect(ROUTES.updateUserPreferences.request.body).toBe(UpdateUserPreferencesRequest);
  });
});

describe("UpdateUserPreferencesRequest", () => {
  test("takes each audience mode, UI language and theme, and nothing at all", () => {
    for (const audience of AUDIENCES) {
      expect(UpdateUserPreferencesRequest.parse({ audience })).toEqual({ audience });
    }
    expect(AUDIENCES).toEqual(["management", "keyuser", "expert"]);
    expect(UI_LOCALES).toEqual(["de", "en"]);
    expect(THEME_PREFERENCES).toEqual(["light", "dark", "system"]);
    const all = { audience: "expert", locale: "en", theme: "dark" };
    expect(UpdateUserPreferencesRequest.parse(all)).toEqual(all);
    // A field left out clears it: `{}` is the request that clears every one.
    expect(UpdateUserPreferencesRequest.parse({})).toEqual({});
  });

  test.each([
    ["an unknown audience", { audience: "keyUser" }],
    ["an unknown locale", { locale: "fr" }],
    ["a region tag", { locale: "de-AT" }],
    ["an unknown theme", { theme: "sepia" }],
    ["null for a field", { audience: null }],
    ["an unknown field", { audience: "expert", role: "admin" }],
    ["no object", "expert"],
  ])("rejects %s", (_case, body) => {
    expect(UpdateUserPreferencesRequest.safeParse(body).success).toBe(false);
  });
});

describe("UserPreferences", () => {
  test("answers what is stored, a field missing when none is", () => {
    expect(UserPreferences.parse({})).toEqual({});
    expect(UserPreferences.parse({ audience: "keyuser" })).toEqual({ audience: "keyuser" });
    expect(UserPreferences.safeParse({ audience: "admin" }).success).toBe(false);
  });
});
