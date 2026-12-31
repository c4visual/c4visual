import { describe, expect, test } from "vitest";
import {
  AUDIT_EVENT_TYPES,
  AUDIT_KINDS,
  AuditEntry,
  COLOUR_PROFILE_MAX_PROPERTIES,
  COLOUR_PROFILE_MAX_VALUES,
  ColourProfileParams,
  ColourProfilesResponse,
  coloursByName,
  flatColours,
  PALETTE_COLOURS,
  ROUTES,
  SaveColourProfileRequest,
  SetDefaultColourProfileRequest,
  UpdateUserPreferencesRequest,
  UserPreferences,
} from "../src/index";

const ID = "0b6a7f8e-2f5e-4d9a-9a52-3f1d2c4b5a69";

describe("colour profiles contract (ADR-0039)", () => {
  test("the routes: every reader lists them; admins save them from a session", () => {
    const shape = (name: keyof typeof ROUTES) => {
      const route = ROUTES[name];
      return [route.method, route.path, route.role, route.tokenScope, route.status];
    };
    expect({
      listColourProfiles: shape("listColourProfiles"),
      createColourProfile: shape("createColourProfile"),
      updateColourProfile: shape("updateColourProfile"),
      deleteColourProfile: shape("deleteColourProfile"),
      setDefaultColourProfile: shape("setDefaultColourProfile"),
    }).toEqual({
      listColourProfiles: ["GET", "/api/v1/colour-profiles", "viewer", "read", 200],
      createColourProfile: ["POST", "/api/v1/admin/colour-profiles", "admin", "none", 201],
      updateColourProfile: ["PUT", "/api/v1/admin/colour-profiles/:id", "admin", "none", 200],
      deleteColourProfile: ["DELETE", "/api/v1/admin/colour-profiles/:id", "admin", "none", 204],
      setDefaultColourProfile: [
        "PUT",
        "/api/v1/admin/colour-profile-default",
        "admin",
        "none",
        200,
      ],
    });
  });

  test("the palette is the ten decided colours, in their order", () => {
    expect(PALETTE_COLOURS).toEqual([
      "red",
      "orange",
      "amber",
      "green",
      "teal",
      "blue",
      "indigo",
      "violet",
      "pink",
      "grey",
    ]);
  });

  test("a profile takes a name and palette colours per property value", () => {
    const body = SaveColourProfileRequest.parse({
      name: "  Cloud-Strategie  ",
      colours: { hosting: { saas: "red", on_premises: "green" }, "Reife Grad": { hoch: "teal" } },
    });
    expect(body.name).toBe("Cloud-Strategie");
    expect(SaveColourProfileRequest.safeParse({ name: "Leer", colours: {} }).success).toBe(true);
  });

  test("free colour values, empty or overlong names, control characters and extra keys are refused", () => {
    const refused = [
      { name: "X", colours: { hosting: { saas: "#ff0000" } } },
      { name: "X", colours: { hosting: { saas: "crimson" } } },
      { name: "", colours: {} },
      { name: "   ", colours: {} },
      { name: "x".repeat(61), colours: {} },
      { name: "a\u0007b", colours: {} },
      { name: "X", colours: {}, id: ID },
      { name: "X", colours: { "": { saas: "red" } } },
      { name: "X", colours: { hosting: { "": "red" } } },
    ];
    for (const body of refused) {
      expect(SaveColourProfileRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  test("a profile has at most 100 properties of at most 100 values each", () => {
    const values = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`v${i}`, "red"]));
    const properties = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, { a: "red" }]));
    const ok = (colours: unknown) =>
      SaveColourProfileRequest.safeParse({ name: "X", colours }).success;
    expect(ok({ hosting: values(COLOUR_PROFILE_MAX_VALUES) })).toBe(true);
    expect(ok({ hosting: values(COLOUR_PROFILE_MAX_VALUES + 1) })).toBe(false);
    expect(ok(properties(COLOUR_PROFILE_MAX_PROPERTIES))).toBe(true);
    expect(ok(properties(COLOUR_PROFILE_MAX_PROPERTIES + 1))).toBe(false);
  });

  test("ids: `standard` or a uuid, in the params, the default and the preference", () => {
    expect(ColourProfileParams.safeParse({ id: "standard" }).success).toBe(true);
    expect(ColourProfileParams.safeParse({ id: ID }).success).toBe(true);
    expect(ColourProfileParams.safeParse({ id: "Standard" }).success).toBe(false);
    expect(SetDefaultColourProfileRequest.safeParse({ profile: "standard" }).success).toBe(true);
    expect(SetDefaultColourProfileRequest.safeParse({ profile: "cloud" }).success).toBe(false);
    expect(UpdateUserPreferencesRequest.parse({ colourProfile: ID })).toEqual({
      colourProfile: ID,
    });
    expect(UserPreferences.safeParse({ colourProfile: "nope" }).success).toBe(false);
  });

  test("the list: the default and the saved profiles", () => {
    expect(
      ColourProfilesResponse.safeParse({
        defaultProfile: ID,
        profiles: [
          {
            id: ID,
            name: "Cloud",
            colours: { hosting: { saas: "red" } },
            updatedAt: "2026-11-16T10:00:00.000Z",
          },
        ],
      }).success,
    ).toBe(true);
    expect(ColourProfilesResponse.safeParse({ defaultProfile: "standard" }).success).toBe(false);
  });

  test("audit: one event type and kind, with the action, id and name only", () => {
    expect(AUDIT_EVENT_TYPES).toContain("colour-profile");
    expect(AUDIT_KINDS).toContain("colour-profiles");
    const entry = {
      id: "7",
      at: "2026-11-16T10:00:00.000Z",
      type: "colour-profile",
      actor: { id: ID, displayName: "Admin", deleted: false },
      token: null,
      transport: "rest",
      origin: null,
      ref: null,
      old: null,
      new: null,
      paths: [],
      pathCount: 0,
      proposal: null,
      apiToken: null,
      roleMapping: null,
      roleAssignment: null,
      redaction: null,
      sessions: null,
      comment: null,
      colourProfile: { action: "default", id: "standard", name: "Standard" },
    };
    expect(AuditEntry.safeParse(entry).success).toBe(true);
    expect(
      AuditEntry.safeParse({ ...entry, colourProfile: { action: "paint", id: ID, name: "X" } })
        .success,
    ).toBe(false);
  });
});

test("the colours by one name for property and value come back as they were (#1047)", () => {
  const colours = { hosting: { saas: "red" }, 'a","b': { "[]": "blue", "": "grey" } } as const;
  expect(coloursByName(flatColours(colours))).toEqual(colours);
  expect(Object.keys(flatColours(colours))).toHaveLength(3);
  expect(coloursByName(flatColours({ hosting: {} }))).toEqual({});
});
