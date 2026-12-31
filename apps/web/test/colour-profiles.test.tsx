// Colour profiles (ADR-0039): Administration · Farben (the tab, „Standard“ read-only, a colour per
// value, „Zurücksetzen“, „Alles auf Standard zurücksetzen“, new profiles, the company default),
// and on the landscape the profile select beside „Einfärben nach“, the cards and the legend in
// the profile's colours, and the choice stored as the user's preference. The save bar and the
// leave guard of a draft, and the company default entry that pins nothing.

import {
  type ColourProfile,
  type ColourProfilesResponse,
  coloursByName,
  flatColours,
  mergeSeen,
  type PaletteColour,
  type SaveColourProfileRequest,
  type UpdateColourProfileRequest,
  type UserPreferences,
} from "@c4visual/api-contract";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { colourProperties } from "../src/features/admin/colours";
import { colourProfilesQuery } from "../src/preferences/colour-profile";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  renderApp,
  session,
  withLostAnswers,
} from "./helpers";
import { holdRequest } from "./hold-request";
import { queriesSettled, viewsSettled } from "./settle";

const LIST = "/api/v1/colour-profiles";
const ADMIN = "/api/v1/admin/colour-profiles";
const DEFAULT = "/api/v1/admin/colour-profile-default";
const CLOUD_ID = "0b6a7f8e-2f5e-4d9a-9a52-3f1d2c4b5a69";
const PHASE_ID = "6f1c3e1a-0d7e-4c55-8d46-2b2f6a9c8e11";

function profile(overrides: Partial<ColourProfile> = {}): ColourProfile {
  return {
    id: CLOUD_ID,
    name: "Cloud-Strategie",
    colours: { hosting: { saas: "red" } },
    updatedAt: "2026-11-16T10:00:00.000Z",
    ...overrides,
  };
}

/** What the server stores of a change; `undefined`: somebody else has changed the same. */
function savedOf(now: ColourProfile, { seen, ...said }: UpdateColourProfileRequest) {
  if (seen === undefined) return said;
  const flat = ({ name, colours }: SaveColourProfileRequest): Record<string, string> => ({
    ...{ name, ...flatColours(colours) },
  });
  const { stored, clashes } = mergeSeen(flat(now), flat(seen), flat(said));
  const { name = "", ...colours } = stored;
  return clashes.length > 0
    ? undefined
    : { name, colours: coloursByName(colours as Record<string, PaletteColour>) };
}

/** A small colour-profile server: the list, and the admin writes as the server answers them. */
function server(initial: ColourProfilesResponse, options: { readonly createStatus?: number } = {}) {
  let list = initial;
  const requests: ApiRequest[] = [];
  const routes = (request: ApiRequest) => {
    if (!request.url.startsWith(LIST) && !request.url.startsWith("/api/v1/admin/colour-profile"))
      return undefined;
    requests.push(request);
    if (request.method === "GET" && request.url === LIST) return json(200, list);
    const body = request.body as SaveColourProfileRequest & { profile?: string };
    if (request.method === "POST" && request.url === ADMIN) {
      if (options.createStatus !== undefined)
        return apiErrorResponse(options.createStatus, "conflict");
      const created = profile({ id: "6f1c3e1a-0d7e-4c55-8d46-2b2f6a9c8e11", ...body });
      list = { ...list, profiles: [...list.profiles, created] };
      return json(201, created);
    }
    if (request.method === "PUT" && request.url.startsWith(`${ADMIN}/`)) {
      const id = request.url.slice(ADMIN.length + 1);
      const now = list.profiles.find((one) => one.id === id) ?? profile();
      const { name } = request.body as UpdateColourProfileRequest;
      if (list.profiles.some((one) => one.id !== id && one.name === name))
        return apiErrorResponse(409, "conflict");
      const kept = savedOf(now, request.body as UpdateColourProfileRequest);
      if (kept === undefined) return apiErrorResponse(409, "changed_meanwhile");
      const saved = profile({ id, ...kept });
      list = { ...list, profiles: list.profiles.map((p) => (p.id === id ? saved : p)) };
      return json(200, saved);
    }
    if (request.method === "PUT" && request.url === DEFAULT) {
      list = { ...list, defaultProfile: body.profile ?? "standard" };
      return json(200, list);
    }
    return undefined;
  };
  return {
    routes,
    requests,
    /** What an admin changed meanwhile, in another browser. */
    replace: (next: ColourProfilesResponse) => {
      list = next;
    },
  };
}

function writes(requests: readonly ApiRequest[]): ApiRequest[] {
  return requests.filter((request) => request.method !== "GET");
}

async function openAdmin(
  initial: ColourProfilesResponse,
  options: { createStatus?: number; preferences?: UserPreferences; losesAnswers?: boolean } = {},
) {
  const api = server(initial, options);
  const rendered = await renderApp({
    url: "/admin/colours",
    session: session({ role: "admin" }),
    routes: options.losesAnswers ? withLostAnswers(api.routes) : api.routes,
    preferences: options.preferences,
  });
  await screen.findByRole("heading", { level: 2, name: "Profile" });
  await queriesSettled(rendered.queryClient);
  return { ...rendered, api };
}

/**
 * The radio of `colour` in the row of `value`; „Standard“ is named with the default it falls back
 * to in a saved profile („Standard (Petrol)“).
 */
function radio(value: string, colour: string): HTMLInputElement {
  const row = document.querySelector<HTMLElement>(`[data-colour-value="${value}"]`);
  if (row === null) throw new Error(`no row ${value}`);
  const name = colour === "Standard" ? /^Standard( \(.+\))?$/ : colour;
  return within(row).getByRole("radio", { name }) as HTMLInputElement;
}

describe("Administration · Farben", () => {
  test("the tab lists „Standard“ and the saved profiles; „Standard“ is read-only", async () => {
    await openAdmin({ defaultProfile: CLOUD_ID, profiles: [profile()] });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Farben");
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(within(tabs).getByRole("link", { name: "Farben" }).getAttribute("aria-current")).toBe(
      "page",
    );
    const list = screen.getByRole("list", { name: "Profile" });
    const standard = within(list).getByText("Standard").closest("li") as HTMLElement;
    expect(within(standard).getByText("Eingebaut")).toBeTruthy();
    expect(within(standard).queryByRole("button", { name: "Löschen" })).toBeNull();
    expect(within(standard).queryByRole("button", { name: "Umbenennen" })).toBeNull();
    const cloud = within(list).getByText("Cloud-Strategie").closest("li") as HTMLElement;
    expect(within(cloud).getByText("Unternehmensstandard")).toBeTruthy();

    // „Standard“ opens first: its default colours show, but cannot change.
    expect(screen.getByText(/ist eingebaut und lässt sich nicht ändern/)).toBeTruthy();
    expect(radio("saas", "Petrol").checked).toBe(true);
    expect(radio("saas", "Rot").disabled).toBe(true);
    const sample = document.querySelector<HTMLElement>('[data-colour-value="active"]');
    expect(sample?.dataset.palette).toBe("green");
    expect(sample?.dataset.ownColour).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Speichern" })).toBeNull();
    // Every colour-by choice is listed, "nicht angegeben" is not.
    for (const key of ["lifecycle", "criticality", "hosting", "disposition"]) {
      expect(document.querySelector(`[data-colour-property="${key}"]`), key).not.toBeNull();
    }
    expect(screen.queryByText("nicht angegeben")).toBeNull();
  });

  test("a department shows no Standard colour of its own: the map gives it by row (#424)", async () => {
    const api = server({ defaultProfile: "standard", profiles: [] });
    const { queryClient } = await renderApp({
      url: "/admin/colours",
      session: session({ role: "admin" }),
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: api.routes,
    });
    await screen.findByRole("heading", { level: 2, name: "Profile" });
    await queriesSettled(queryClient);
    const section = await waitFor(() => {
      const found = document.querySelector('[data-colour-property="processDepartment"]');
      expect(found).not.toBeNull();
      return found;
    });
    expect(section).not.toBeNull();
    const samples = section?.querySelectorAll<HTMLElement>("[data-colour-value]") ?? [];
    expect(samples.length).toBeGreaterThan(0);
    for (const sample of samples) expect(sample.dataset.palette).toBeUndefined();
  });

  test("an own propertyScale review_status is listed once (#424)", () => {
    const properties = colourProperties(
      { propertyScales: { review_status: { values: ["neu", "geprueft"] } } } as never,
      {},
    );
    expect(properties.filter((property) => property.key === "review_status")).toHaveLength(1);
  });

  test("a colour per value, saved as the profile's whole set", async () => {
    const { api } = await openAdmin({ defaultProfile: "standard", profiles: [profile()] });
    const cloud = screen.getByText("Cloud-Strategie").closest("li") as HTMLElement;
    fireEvent.click(within(cloud).getByRole("button", { name: "Bearbeiten" }));
    expect(
      await screen.findByRole("heading", { name: "Farben von „Cloud-Strategie“" }),
    ).toBeTruthy();
    expect(radio("saas", "Rot").checked).toBe(true);
    fireEvent.click(radio("on_premises", "Grün"));
    expect(screen.getByText("Nicht gespeicherte Änderungen")).toBeTruthy();
    const sample = document.querySelector<HTMLElement>('[data-colour-value="on_premises"]');
    expect(sample?.dataset.palette).toBe("green");
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("„Cloud-Strategie“ ist gespeichert.")).toBeTruthy();
    expect(writes(api.requests).at(-1)).toMatchObject({
      method: "PUT",
      url: `${ADMIN}/${CLOUD_ID}`,
      body: {
        name: "Cloud-Strategie",
        colours: { hosting: { saas: "red", on_premises: "green" } },
      },
    });
  });

  test("„Zurücksetzen“ per property and „Alles auf Standard zurücksetzen“ per profile", async () => {
    const colours = { hosting: { saas: "red" }, criticality: { high: "violet" } } as const;
    const { api, queryClient } = await openAdmin({
      defaultProfile: "standard",
      profiles: [profile({ colours })],
    });
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const hosting = document.querySelector<HTMLElement>('[data-colour-property="hosting"]');
    fireEvent.click(within(hosting as HTMLElement).getByRole("button", { name: "Zurücksetzen" }));
    expect(radio("saas", "Standard").checked).toBe(true);
    // Back at Standard, SaaS shows Standard's default it falls back to, and the radio names it.
    expect(radio("saas", "Standard").getAttribute("aria-label")).toBe("Standard (Petrol)");
    const saas = document.querySelector<HTMLElement>('[data-colour-value="saas"]');
    expect(saas?.dataset.palette).toBe("teal");
    expect(saas?.dataset.ownColour).toBeUndefined();
    expect(radio("high", "Violett").checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() =>
      expect(writes(api.requests).at(-1)?.body).toEqual({
        name: "Cloud-Strategie",
        colours: { criticality: { high: "violet" } },
        seen: { name: "Cloud-Strategie", colours },
      }),
    );
    await queriesSettled(queryClient);
    fireEvent.click(screen.getByRole("button", { name: "Alles auf Standard zurücksetzen" }));
    expect(radio("high", "Standard").checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() =>
      expect(writes(api.requests).at(-1)?.body).toEqual({
        ...{ name: "Cloud-Strategie", colours: {} },
        seen: { name: "Cloud-Strategie", colours: { criticality: { high: "violet" } } },
      }),
    );
  });

  test("a new profile, the company default, and a name that is taken", async () => {
    const { api } = await openAdmin({ defaultProfile: "standard", profiles: [profile()] });
    fireEvent.click(screen.getByRole("button", { name: "Neues Profil" }));
    const dialog = await screen.findByRole("dialog", { name: "Neues Profil" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Auslauf" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    expect(await screen.findByText("Profil „Auslauf“ angelegt.")).toBeTruthy();
    expect(writes(api.requests).at(-1)).toMatchObject({
      method: "POST",
      body: { name: "Auslauf", colours: {} },
    });

    const cloud = screen.getByText("Cloud-Strategie").closest("li") as HTMLElement;
    fireEvent.click(
      within(cloud).getByRole("button", { name: "Als Unternehmensstandard festlegen" }),
    );
    expect(
      await screen.findByText("„Cloud-Strategie“ ist jetzt der Unternehmensstandard."),
    ).toBeTruthy();
    expect(writes(api.requests).at(-1)).toMatchObject({
      url: DEFAULT,
      body: { profile: CLOUD_ID },
    });
  });

  test("a taken name keeps the dialog open and says so", async () => {
    await openAdmin({ defaultProfile: "standard", profiles: [profile()] }, { createStatus: 409 });
    fireEvent.click(screen.getByRole("button", { name: "Neues Profil" }));
    const dialog = await screen.findByRole("dialog", { name: "Neues Profil" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "cloud-strategie" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    expect(
      await within(dialog).findByText("Ein Profil mit diesem Namen gibt es schon."),
    ).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Neues Profil" })).toBeTruthy();
  });

  test("a draft shows the save bar at the bottom of the window, which saves it", async () => {
    const { api } = await openAdmin({ defaultProfile: "standard", profiles: [profile()] });
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const bar = () => screen.getByRole("region", { name: "Farben speichern" });
    expect(bar().dataset.colourSaveBar).toBe("clean");
    expect(bar().className).not.toContain("sticky");
    expect(bar().textContent).toContain("Keine ungespeicherten Änderungen");
    expect(within(bar()).getByRole("button", { name: "Speichern" })).toHaveProperty(
      "disabled",
      true,
    );

    fireEvent.click(radio("on_premises", "Grün"));
    expect(bar().dataset.colourSaveBar).toBe("changed");
    expect(bar().className).toContain("sticky");
    expect(bar().textContent).toContain("Nicht gespeichert");
    // „Verwerfen“ asks first: nothing brings the colours back. „Weiter bearbeiten“ keeps them.
    fireEvent.click(within(bar()).getByRole("button", { name: "Verwerfen" }));
    let dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    expect(dialog.textContent).toContain("nichts holt sie zurück");
    fireEvent.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(radio("on_premises", "Grün").checked).toBe(true);
    // „Verwerfen“ in the dialog goes back to the saved colours.
    fireEvent.click(within(bar()).getByRole("button", { name: "Verwerfen" }));
    dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(radio("on_premises", "Standard").checked).toBe(true));
    expect(bar().dataset.colourSaveBar).toBe("clean");

    fireEvent.click(radio("on_premises", "Grün"));
    fireEvent.click(within(bar()).getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("„Cloud-Strategie“ ist gespeichert.")).toBeTruthy();
    expect(writes(api.requests).at(-1)?.body).toEqual({
      name: "Cloud-Strategie",
      colours: { hosting: { saas: "red", on_premises: "green" } },
      seen: { name: "Cloud-Strategie", colours: { hosting: { saas: "red" } } },
    });
    await waitFor(() => expect(bar().dataset.colourSaveBar).toBe("clean"));
    expect(radio("on_premises", "Grün").checked).toBe(true);
  });

  test("a save that came in although its answer got lost is no problem any more once it is seen (#1020)", async () => {
    const { api } = await openAdmin(
      { defaultProfile: "standard", profiles: [profile()] },
      { losesAnswers: true },
    );
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const bar = () => screen.getByRole("region", { name: "Farben speichern" });
    fireEvent.click(radio("on_premises", "Grün"));
    fireEvent.click(within(bar()).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(bar().dataset.colourSaveBar).toBe("clean"));
    expect(within(bar()).queryByRole("alert")).toBeNull();
    expect(radio("on_premises", "Grün").checked).toBe(true);
    expect(writes(api.requests)).toHaveLength(1);
  });

  // The browser's own question on unload comes from the router's blocker, as in the process
  // editor (`enableBeforeUnload`); the tests' memory history has no `beforeunload` to check.
  test("leaving the page with a draft asks first", async () => {
    const { router } = await openAdmin({ defaultProfile: "standard", profiles: [profile()] });
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    fireEvent.click(radio("on_premises", "Grün"));

    const tabs = screen.getByRole("navigation", { name: "Administration" });
    fireEvent.click(within(tabs).getByRole("link", { name: "Protokoll" }));
    let dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    expect(dialog.textContent).toContain(
      "Die nicht gespeicherten Farben von „Cloud-Strategie“ gehen verloren.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(currentPath(router)).toBe("/admin/colours");
    expect(radio("on_premises", "Grün").checked).toBe(true);

    fireEvent.click(within(tabs).getByRole("link", { name: "Protokoll" }));
    dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(currentPath(router)).toBe("/admin/audit"));
  });

  test("opening another profile with a draft asks first", async () => {
    const phase = profile({ id: PHASE_ID, name: "Auslauf", colours: {} });
    await openAdmin({ defaultProfile: "standard", profiles: [profile(), phase] });
    const edit = (name: string) => {
      const row = document.querySelector<HTMLElement>(`[data-profile="${name}"]`);
      if (row === null) throw new Error(`no profile ${name}`);
      fireEvent.click(within(row).getByRole("button", { name: "Bearbeiten" }));
    };
    const leaveDialog = () => screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    edit("Cloud-Strategie");
    fireEvent.click(radio("on_premises", "Grün"));

    edit("Auslauf");
    let dialog = await leaveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("heading", { name: "Farben von „Cloud-Strategie“" })).toBeTruthy();
    expect(radio("on_premises", "Grün").checked).toBe(true);

    // „Neues Profil“ opens the new profile once created: it asks first, too.
    fireEvent.click(screen.getByRole("button", { name: "Neues Profil" }));
    dialog = await leaveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    edit("Auslauf");
    dialog = await leaveDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Verwerfen" }));
    expect(await screen.findByRole("heading", { name: "Farben von „Auslauf“" })).toBeTruthy();
    // The draft is gone: back at „Cloud-Strategie“, its saved colours show, and nothing asks.
    edit("Cloud-Strategie");
    expect(
      await screen.findByRole("heading", { name: "Farben von „Cloud-Strategie“" }),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(radio("on_premises", "Standard").checked).toBe(true);
  });

  test("renaming another profile keeps the selection and the draft", async () => {
    const phase = profile({ id: PHASE_ID, name: "Auslauf", colours: {} });
    await openAdmin({ defaultProfile: "standard", profiles: [profile(), phase] });
    const row = (name: string) => {
      const found = document.querySelector<HTMLElement>(`[data-profile="${name}"]`);
      if (found === null) throw new Error(`no profile ${name}`);
      return found;
    };
    fireEvent.click(within(row("Cloud-Strategie")).getByRole("button", { name: "Bearbeiten" }));
    fireEvent.click(radio("on_premises", "Grün"));

    fireEvent.click(within(row("Auslauf")).getByRole("button", { name: "Umbenennen" }));
    const dialog = await screen.findByRole("dialog", { name: "Profil umbenennen" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Auslauf neu" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Umbenennen" }));
    expect(await screen.findByText("Das Profil heißt jetzt „Auslauf neu“.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // „Cloud-Strategie“ stays open with its draft, which still guards opening another profile.
    expect(screen.getByRole("heading", { name: "Farben von „Cloud-Strategie“" })).toBeTruthy();
    expect(radio("on_premises", "Grün").checked).toBe(true);
    fireEvent.click(within(row("Auslauf neu")).getByRole("button", { name: "Bearbeiten" }));
    expect(await screen.findByRole("dialog", { name: "Änderungen verwerfen?" })).toBeTruthy();
  });

  test("the name dialog returns the focus to the control that opened it", async () => {
    const user = userEvent.setup();
    await openAdmin({ defaultProfile: "standard", profiles: [profile()] });
    const row = document.querySelector<HTMLElement>('[data-profile="Cloud-Strategie"]');
    if (row === null) throw new Error("no profile Cloud-Strategie");
    const rename = within(row).getByRole("button", { name: "Umbenennen" });
    rename.focus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Profil umbenennen" });
    // Radix focuses the dialog's first field itself.
    await waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getByRole("textbox", { name: "Name" })),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(rename);
  });

  test("an admin who pinned another profile is told so, and can follow the default", async () => {
    const { storedPreferences } = await openAdmin(
      { defaultProfile: CLOUD_ID, profiles: [profile()] },
      { preferences: { colourProfile: "standard" } },
    );
    const note = await screen.findByText(/Sie selbst sehen „Standard“/);
    expect(note.textContent).toContain("Unternehmensstandard „Cloud-Strategie“");
    fireEvent.click(screen.getByRole("button", { name: "Dem Unternehmensstandard folgen" }));
    expect(
      await screen.findByText("Sie sehen jetzt den Unternehmensstandard „Cloud-Strategie“."),
    ).toBeTruthy();
    await waitFor(() => expect(storedPreferences()).not.toHaveProperty("colourProfile"));
    expect(screen.queryByText(/Sie selbst sehen/)).toBeNull();
  });

  test("not an admin: the note, and nothing fetched", async () => {
    const api = server({ defaultProfile: "standard", profiles: [] });
    await renderApp({
      url: "/admin/colours",
      session: session({ role: "expert" }),
      routes: api.routes,
    });
    expect(await screen.findByText(/Nur für Administratoren/)).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: "Profile" })).toBeNull();
  });
});

describe("the landscape in a colour profile", () => {
  const url = "/r/main/landscape?level=L2&focus=element%3Aerp&colorBy=property&property=hosting";

  test("the default profile colours SaaS red on the cards and the legend; „Standard“ restores", async () => {
    const api = server({ defaultProfile: CLOUD_ID, profiles: [profile()] });
    const { queryClient, storedPreferences } = await renderApp({
      url,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: api.routes,
    });
    await viewsSettled(queryClient);
    const crm = () =>
      document.querySelector<HTMLElement>('.react-flow__node[data-id="element:crm"] [data-kind]');
    await waitFor(() => expect(crm()?.dataset.palette).toBe("red"));
    const legend = screen.getByRole("region", { name: "Legende" });
    expect(
      legend
        .querySelector('[data-legend="landscape:property:saas"] span')
        ?.getAttribute("data-palette"),
    ).toBe("red");
    // On-premises, which the profile leaves out, falls back to Standard's default.
    expect(
      legend
        .querySelector('[data-legend="landscape:property:on_premises"] span')
        ?.getAttribute("data-palette"),
    ).toBe("blue");

    const select = screen.getByRole("combobox", { name: "Farbprofil" });
    expect((select as HTMLSelectElement).value).toBe(CLOUD_ID);
    expect(
      within(select).getByRole("option", { name: "Cloud-Strategie (Unternehmensstandard)" }),
    ).toBeTruthy();
    fireEvent.change(select, { target: { value: "standard" } });
    await waitFor(() => expect(crm()?.dataset.palette).toBe("teal"));
    expect(
      legend
        .querySelector('[data-legend="landscape:property:saas"] span')
        ?.getAttribute("data-palette"),
    ).toBe("teal");
    await waitFor(() => expect(storedPreferences()).toMatchObject({ colourProfile: "standard" }));
  });

  test("the company default entry stores no choice, so a later default applies", async () => {
    const phase = profile({
      id: PHASE_ID,
      name: "Auslauf",
      colours: { hosting: { saas: "green" } },
    });
    const api = server({ defaultProfile: CLOUD_ID, profiles: [profile(), phase] });
    const { queryClient, storedPreferences } = await renderApp({
      url,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: api.routes,
      // Pinned to „Standard“ before: the company default never reached this user.
      preferences: { audience: "expert", colourProfile: "standard" },
    });
    await viewsSettled(queryClient);
    const crm = () =>
      document.querySelector<HTMLElement>('.react-flow__node[data-id="element:crm"] [data-kind]');
    const select = screen.getByRole("combobox", { name: "Farbprofil" }) as HTMLSelectElement;
    expect(select.value).toBe("standard");
    expect(crm()?.dataset.palette).toBe("teal");

    fireEvent.change(select, { target: { value: CLOUD_ID } });
    await waitFor(() => expect(crm()?.dataset.palette).toBe("red"));
    await waitFor(() => expect(storedPreferences()).toEqual({ audience: "expert" }));

    // An admin makes „Auslauf“ the default: it reaches this user with the next list.
    api.replace({ defaultProfile: PHASE_ID, profiles: [profile(), phase] });
    await act(() => queryClient.invalidateQueries({ queryKey: ["colour-profiles"] }));
    await waitFor(() => expect(crm()?.dataset.palette).toBe("green"));
    expect(select.value).toBe(PHASE_ID);
  });

  test("the server's answer wins over a browser entry, and the default entry removes it", async () => {
    const api = server({ defaultProfile: CLOUD_ID, profiles: [profile()] });
    // A stale entry from an earlier pin in this browser; the server has no choice stored.
    localStorage.setItem("c4v.colourProfile.u-dirk", "standard");
    const { queryClient } = await renderApp({
      url,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: api.routes,
      preferences: { audience: "expert" },
    });
    await viewsSettled(queryClient);
    const crm = () =>
      document.querySelector<HTMLElement>('.react-flow__node[data-id="element:crm"] [data-kind]');
    await waitFor(() => expect(crm()?.dataset.palette).toBe("red"));
    const select = screen.getByRole("combobox", { name: "Farbprofil" }) as HTMLSelectElement;
    expect(select.value).toBe(CLOUD_ID);

    fireEvent.change(select, { target: { value: "standard" } });
    await waitFor(() => expect(crm()?.dataset.palette).toBe("teal"));
    fireEvent.change(select, { target: { value: CLOUD_ID } });
    await waitFor(() => expect(crm()?.dataset.palette).toBe("red"));
    expect(localStorage.getItem("c4v.colourProfile.u-dirk")).toBeNull();
  });

  test("without saved profiles there is no select; „Standard“ draws its default colours", async () => {
    const api = server({ defaultProfile: "standard", profiles: [] });
    const { queryClient } = await renderApp({
      url,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: api.routes,
    });
    await viewsSettled(queryClient);
    expect(screen.queryByRole("combobox", { name: "Farbprofil" })).toBeNull();
    const crm = document.querySelector<HTMLElement>(
      '.react-flow__node[data-id="element:crm"] [data-kind]',
    );
    expect(crm?.dataset.palette).toBe("teal");
  });
});

describe("the capability map in a colour profile", () => {
  const url = "/r/main/capabilities?colorBy=systemProperty&property=lifecycle";

  test("the systems' lifecycle draws the profile's colours, Standard's defaults for the rest", async () => {
    const active = profile({ colours: { lifecycle: { active: "teal" } } });
    const api = server({ defaultProfile: CLOUD_ID, profiles: [active] });
    const { queryClient } = await renderApp({
      url,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: api.routes,
    });
    await viewsSettled(queryClient);
    const tiles = (value: string) => [
      // The tiles, not the value chain's columns.
      ...document.querySelectorAll<HTMLElement>(
        `[data-kind="capability"][data-tile]:not([data-tile="column"])[data-bucket="${value}"]`,
      ),
    ];
    await waitFor(() => expect(tiles("active").length).toBeGreaterThan(0));
    for (const tile of tiles("active")) expect(tile.dataset.palette).toBe("teal");
    const legend = screen.getByRole("region", { name: "Legende" });
    const sample = () =>
      legend
        .querySelector('[data-legend="systemProperty:active"] span')
        ?.getAttribute("data-palette");
    expect(sample()).toBe("teal");
    // "gemischt" keeps the plain card.
    expect(
      legend.querySelector('[data-legend="systemProperty/mixed"] span')?.getAttribute("data-tile"),
    ).toBe("plain");

    // The picker after „Einfärben nach“; „Standard“ draws its default green.
    const select = screen.getByRole("combobox", { name: "Farbprofil" });
    fireEvent.change(select, { target: { value: "standard" } });
    await waitFor(() => expect(sample()).toBe("green"));
    for (const tile of tiles("active")) expect(tile.dataset.palette).toBe("green");
  });

  test("by coverage there is no picker and no palette colour", async () => {
    const api = server({ defaultProfile: CLOUD_ID, profiles: [profile()] });
    const { queryClient } = await renderApp({
      url: "/r/main/capabilities",
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: api.routes,
    });
    await viewsSettled(queryClient);
    await screen.findByRole("region", { name: "Abdeckung" });
    expect(screen.queryByRole("combobox", { name: "Farbprofil" })).toBeNull();
    expect(document.querySelector("[data-palette]")).toBeNull();
  });
});

describe("two admins at one profile: only what somebody changed is written (#1047)", () => {
  const COLOURS = { hosting: { saas: "red", on_premises: "green" } } as const;
  /** The profile as A has it open, and `other`: what B saves meanwhile. */
  async function open() {
    const rendered = await openAdmin({
      ...{ defaultProfile: "standard", profiles: [profile({ colours: COLOURS })] },
    });
    const { api } = rendered;
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    return {
      ...{ ...rendered, user },
      other: (change: Partial<ColourProfile>) =>
        api.replace({
          ...{ defaultProfile: "standard", profiles: [profile({ colours: COLOURS, ...change })] },
        }),
      stored: async () => {
        const answer = await api.routes({ method: "GET", url: LIST } as ApiRequest)?.json();
        const [{ name, colours }] = answer.profiles;
        return { name, colours };
      },
      /** After a refusal the button waits a moment. */
      save: async () => {
        const button = screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
        await waitFor(() => expect(button.disabled).toBe(false), { timeout: 3000 });
        await user.click(button);
      },
    };
  }

  test("another colour of B stays, and A sees it", async () => {
    const { user, other, save, stored } = await open();
    other({ name: "Ihrer", colours: { hosting: { saas: "red", on_premises: "pink" } } });
    await user.click(radio("saas", "Blau"));
    await save();
    await screen.findByText("„Ihrer“ ist gespeichert.");
    expect(await stored()).toEqual({
      ...{ name: "Ihrer", colours: { hosting: { saas: "blue", on_premises: "pink" } } },
    });
    expect(radio("on_premises", "Pink").checked).toBe(true);
  });

  test("the same colour changed by both: the box says from what to what, and saving again replaces it", async () => {
    const { user, other, save, stored, queryClient } = await open();
    await user.click(radio("saas", "Blau"));
    other({ colours: { hosting: { saas: "amber" } } });
    // A list that is loaded again meanwhile hides nothing.
    await queryClient.refetchQueries({ queryKey: colourProfilesQuery.queryKey });
    await save();
    const note = await screen.findByRole("alert");
    expect(note.textContent).toContain(
      "Inzwischen geändert: Hosting, SaaS (vom Hersteller betrieben), vorher Rot, jetzt Bernstein.",
    );
    expect(note.textContent).not.toContain("jetzt Standard");
    expect((await stored()).colours).toEqual({ hosting: { saas: "amber" } });
    expect(radio("saas", "Blau").checked).toBe(true);
    await save();
    await screen.findByText("„Cloud-Strategie“ ist gespeichert.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect((await stored()).colours).toEqual({ hosting: { saas: "blue" } });
  });

  test("while the save runs no colour takes a click, and afterwards the next one is a change of its own", async () => {
    const { user, save, stored, fetchMock } = await open();
    await user.click(radio("saas", "Blau"));
    const held = holdRequest(fetchMock, `${ADMIN}/${CLOUD_ID}`, "PUT");
    await save();
    await waitFor(() => expect(radio("saas", "Rot").disabled).toBe(true));
    held.release();
    await screen.findByText("„Cloud-Strategie“ ist gespeichert.");
    await user.click(radio("saas", "Bernstein"));
    await save();
    await waitFor(async () =>
      expect((await stored()).colours).toEqual({
        hosting: { saas: "amber", on_premises: "green" },
      }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a colour clicked back to what it was shows what holds, and is no change", async () => {
    const { user, other, queryClient } = await open();
    await user.click(radio("saas", "Blau"));
    other({ colours: { hosting: { saas: "amber", on_premises: "green" } } });
    await queryClient.refetchQueries({ queryKey: colourProfilesQuery.queryKey });
    await user.click(radio("saas", "Rot"));
    expect(radio("saas", "Bernstein").checked).toBe(true);
    screen.getByText("Keine ungespeicherten Änderungen");
  });

  test("after the note the focus stays with whoever chooses on, also over what is stored", async () => {
    const { user, other, save } = await open();
    await user.click(radio("saas", "Blau"));
    other({ colours: { hosting: { saas: "amber", on_premises: "green" } } });
    await save();
    await screen.findByText(/Inzwischen geändert/);
    await user.click(radio("saas", "Bernstein"));
    expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
    await user.click(radio("saas", "Pink"));
    expect(document.activeElement).toBe(radio("saas", "Pink"));
  });

  test("a new name takes back no colour; two new names are named, and the second click means it", async () => {
    const { user, other, stored } = await open();
    const rename = async (name: string) => {
      const field = within(await screen.findByRole("dialog")).getByRole("textbox", {
        name: "Name",
      });
      await user.clear(field);
      await user.type(field, name);
      await user.click(
        within(screen.getByRole("dialog")).getByRole("button", { name: "Umbenennen" }),
      );
    };
    await user.click(screen.getByRole("button", { name: "Umbenennen" }));
    other({ name: "Ihrer", colours: { hosting: { saas: "amber" } } });
    await rename("Meiner");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Inzwischen geändert: Name, vorher Cloud-Strategie, jetzt Ihrer.",
    );
    expect(await stored()).toEqual({ name: "Ihrer", colours: { hosting: { saas: "amber" } } });
    const again = within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", {
      name: "Umbenennen",
    });
    // The second half of a double click replaces nothing, nor does Enter.
    expect(again.disabled).toBe(true);
    await user.type(within(screen.getByRole("dialog")).getByRole("textbox"), "{Enter}");
    expect((await stored()).name).toBe("Ihrer");
    await waitFor(() => expect(again.disabled).toBe(false), { timeout: 3000 });
    await user.click(again);
    await screen.findByText("Das Profil heißt jetzt „Meiner“.");
    expect(await stored()).toEqual({ name: "Meiner", colours: { hosting: { saas: "amber" } } });
  });

  test("the name typed back while another admin has given a new one: the page does not call it renamed", async () => {
    const { user, other, stored } = await open();
    await user.click(screen.getByRole("button", { name: "Umbenennen" }));
    const dialog = within(await screen.findByRole("dialog"));
    other({ name: "Ihrer" });
    await user.click(dialog.getByRole("button", { name: "Umbenennen" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("jetzt Ihrer.");
    expect((await stored()).name).toBe("Ihrer");
  });

  describe("a save that came in although its answer got lost: the last word counts", () => {
    const openLosing = async () => {
      const page = await openAdmin(
        { defaultProfile: "standard", profiles: [profile({ colours: COLOURS })] },
        { losesAnswers: true },
      );
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Bearbeiten" }));
      const stored = () => {
        const answer = page.api.routes({ method: "GET", url: LIST } as ApiRequest);
        return answer?.json().then(({ profiles: [one] }) => one as ColourProfile);
      };
      return { user, stored };
    };

    /** The first save comes in, its answer is lost, and the page cannot ask either until `heal`. */
    const openCut = async (more: ColourProfile[] = []) => {
      let list: ColourProfilesResponse = {
        ...{ defaultProfile: "standard", profiles: [profile({ colours: COLOURS }), ...more] },
      };
      const api = server(list);
      let state: "whole" | "loses" | "cut" = "whole";
      const rendered = await renderApp({
        ...{ url: "/admin/colours", session: session({ role: "admin" }) },
        routes: (request) => {
          if (state === "cut" && request.url === LIST) throw new TypeError("Failed to fetch");
          const answer = api.routes(request);
          if (state !== "loses" || request.method !== "PUT") return answer;
          state = "cut";
          throw new TypeError("Failed to fetch");
        },
      });
      const user = userEvent.setup();
      await screen.findByRole("heading", { level: 2, name: "Profile" });
      const [first] = await screen.findAllByRole("button", { name: "Bearbeiten" });
      await user.click(first as HTMLElement);
      state = "loses";
      const stored = async () => {
        const answer = await api.routes({ method: "GET", url: LIST } as ApiRequest)?.json();
        const [{ name, colours }] = answer.profiles;
        return { name, colours } as Pick<ColourProfile, "name" | "colours">;
      };
      return {
        ...{ ...rendered, user, stored },
        heal: () => {
          state = "whole";
        },
        /** Another admin changes one half of what is stored. */
        other: async (change: Partial<ColourProfile>) => {
          list = { ...list, profiles: [profile({ ...(await stored()), ...change })] };
          api.replace(list);
        },
      };
    };

    test("a new name after a lost one does not take back the colour of another admin", async () => {
      const w = await openCut();
      await w.user.click(screen.getByRole("button", { name: "Umbenennen" }));
      const dialog = within(await screen.findByRole("dialog"));
      const rename = async (name: string) => {
        await w.user.clear(dialog.getByRole("textbox"));
        await w.user.type(dialog.getByRole("textbox"), name);
        await w.user.click(dialog.getByRole("button", { name: "Umbenennen" }));
      };
      await rename("Falsch");
      await dialog.findByRole("alert");
      await w.other({ colours: { hosting: { saas: "pink", on_premises: "green" } } });
      w.heal();
      await rename("Richtig");
      await waitFor(async () =>
        expect(await w.stored()).toEqual({
          ...{ name: "Richtig", colours: { hosting: { saas: "pink", on_premises: "green" } } },
        }),
      );
      expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
    });

    test("a colour typed back before the page could ask is still to be saved, and does not take back another admin's name", async () => {
      const w = await openCut();
      const save = () => w.user.click(screen.getByRole("button", { name: "Speichern" }));
      await w.user.click(radio("saas", "Blau"));
      await save();
      await waitFor(async () => expect((await w.stored()).colours.hosting?.saas).toBe("blue"));
      if (document.querySelector('[data-colour-value="saas"]') === null) {
        w.heal();
        await w.user.click(await screen.findByRole("button", { name: "Erneut versuchen" }));
        await screen.findByRole("heading", { level: 2, name: "Profile" });
      }
      await w.other({ name: "Ihrer" });
      w.heal();
      await w.user.click(radio("saas", "Rot"));
      expect(screen.queryByText("Keine ungespeicherten Änderungen")).toBeNull();
      await save();
      await waitFor(async () =>
        expect(await w.stored()).toEqual({ name: "Ihrer", colours: COLOURS }),
      );
    });

    /** The first save comes in and its answer is lost. The question after it fails, and the list comes only with `arrive`. */
    const openGap = async (more: ColourProfile[] = []) => {
      const api = server({
        ...{ defaultProfile: "standard", profiles: [profile({ colours: COLOURS }), ...more] },
      });
      let arrive = () => {};
      const arrived = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      let asked = -1;
      const rendered = await renderApp({
        ...{ url: "/admin/colours", session: session({ role: "admin" }) },
        routes: async (request) => {
          const answer = api.routes(request);
          if (request.method === "PUT" && asked < 0) {
            asked = 0;
            throw new TypeError("Failed to fetch");
          }
          if (request.url !== LIST || asked < 0) return answer;
          asked += 1;
          if (asked === 1) throw new TypeError("Failed to fetch");
          await arrived;
          return answer;
        },
      });
      const user = userEvent.setup();
      await screen.findByRole("heading", { level: 2, name: "Profile" });
      const [first] = await screen.findAllByRole("button", { name: "Bearbeiten" });
      await user.click(first as HTMLElement);
      const stored = async () => {
        const answer = await api.routes({ method: "GET", url: LIST } as ApiRequest)?.json();
        return (answer as ColourProfilesResponse).profiles[0]?.colours;
      };
      const save = () => user.click(screen.getByRole("button", { name: "Speichern" }));
      return { ...rendered, user, stored, save, arrive, asked: () => asked };
    };

    test("a colour clicked back before the list came in stays the last word when it does", async () => {
      const w = await openGap();
      await w.user.click(radio("saas", "Blau"));
      await w.save();
      await screen.findByRole("alert");
      await w.user.click(radio("saas", "Rot"));
      w.arrive();
      await queriesSettled(w.queryClient);
      expect(await w.stored()).toEqual({ hosting: { saas: "blue", on_premises: "green" } });
      expect(radio("saas", "Rot").checked).toBe(true);
      await w.save();
      await waitFor(async () => expect(await w.stored()).toEqual(COLOURS));
    });

    test("a save that ends unknown after another profile was opened leaves what was clicked there", async () => {
      const w = await openGap([profile({ id: PHASE_ID, name: "Zweites", colours: {} })]);
      const put = holdRequest(w.fetchMock, `${ADMIN}/${CLOUD_ID}`, "PUT");
      await w.user.click(radio("saas", "Blau"));
      await w.save();
      await put.requested;
      const second = document.querySelector<HTMLElement>('[data-profile="Zweites"]') as HTMLElement;
      await w.user.click(within(second).getByRole("button", { name: "Bearbeiten" }));
      await w.user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "Verwerfen" }),
      );
      await screen.findByRole("heading", { name: "Farben von „Zweites“" });
      await w.user.click(radio("saas", "Pink"));
      put.release();
      // The question has failed, and the list is asked for.
      await waitFor(() => expect(w.asked()).toBe(2));
      w.arrive();
      await queriesSettled(w.queryClient);
      expect(radio("saas", "Pink").checked).toBe(true);
      expect(screen.queryByText("Keine ungespeicherten Änderungen")).toBeNull();
    });

    test("a name that came in unknown, then one that is taken, then a good one: nobody else is named", async () => {
      const w = await openCut([profile({ id: PHASE_ID, name: "Vergeben", colours: {} })]);
      const [open] = screen.getAllByRole("button", { name: "Umbenennen" });
      await w.user.click(open as HTMLElement);
      const dialog = within(await screen.findByRole("dialog"));
      const rename = async (name: string) => {
        await w.user.clear(dialog.getByRole("textbox"));
        await w.user.type(dialog.getByRole("textbox"), name);
        await w.user.click(dialog.getByRole("button", { name: "Umbenennen" }));
      };
      await rename("Falsch");
      await dialog.findByRole("alert");
      w.heal();
      await rename("Vergeben");
      await dialog.findByText("Ein Profil mit diesem Namen gibt es schon.");
      await rename("Richtig");
      await screen.findByText("Das Profil heißt jetzt „Richtig“.");
    });

    test("a colour clicked back is saved as such", async () => {
      const { user, stored } = await openLosing();
      const save = () => user.click(screen.getByRole("button", { name: "Speichern" }));
      await user.click(radio("saas", "Blau"));
      await save();
      await screen.findByText("Keine ungespeicherten Änderungen");
      await user.click(radio("saas", "Rot"));
      expect(radio("saas", "Rot").checked).toBe(true);
      await save();
      await waitFor(async () => expect((await stored())?.colours).toEqual(COLOURS));
    });

    test("a name typed back is saved as such", async () => {
      const { user, stored } = await openLosing();
      const rename = async (name: string) => {
        await user.click(screen.getByRole("button", { name: "Umbenennen" }));
        const dialog = within(await screen.findByRole("dialog"));
        await user.clear(dialog.getByRole("textbox"));
        await user.type(dialog.getByRole("textbox"), name);
        await user.click(dialog.getByRole("button", { name: "Umbenennen" }));
      };
      await rename("Falsch");
      // The page has asked what is stored: it came in.
      await screen.findByText("Das Profil heißt jetzt „Falsch“.");
      await rename("Cloud-Strategie");
      await waitFor(async () => expect((await stored())?.name).toBe("Cloud-Strategie"));
    });
  });
});
