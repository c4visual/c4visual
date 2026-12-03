import type { AuthMethods, RoleMapping, Session, UserRole } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { formatDateTime } from "../src/features/account/api-tokens";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  OIDC_AND_LOCAL,
  OIDC_ONLY,
  type RenderAppOptions,
  renderApp,
  session,
} from "./helpers";
import { holdRequest } from "./hold-request";
import { queriesSettled, until } from "./settle";

const URL = "/admin/role-mappings";
const ROUTE = "/api/v1/admin/role-mappings";
const UUID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const CREATED = "2026-11-05T13:20:00.000Z";

function mapping(
  n: number,
  group: string,
  role: UserRole,
  department: string | null = null,
): RoleMapping {
  return { id: UUID(n), group, role, department, createdAt: CREATED };
}

/** Sorted as the server sorts them: group, role, department. */
function sortMappings(mappings: readonly RoleMapping[]): RoleMapping[] {
  const key = (item: RoleMapping) => [item.group, item.role, item.department ?? ""].join("\u0000");
  return [...mappings].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

const THREE = [
  mapping(1, "C4visual.Admin", "admin"),
  mapping(2, "C4visual.KeyUser.Vertrieb", "keyuser", "vertrieb"),
  mapping(3, "C4visual.KeyUser.Werk2", "keyuser", "werk2"),
];

interface MappingServer {
  readonly routes: (request: ApiRequest) => Response | undefined;
  readonly requests: ApiRequest[];
}

/**
 * The role-mapping routes as the server answers them, over a list in memory: a duplicate is 409
 * `conflict`, an unknown id 404. `list`, `create` and `remove` override the answers.
 */
function mappingServer(
  initial: readonly RoleMapping[] = [],
  options: {
    readonly list?: () => Response | undefined;
    readonly create?: (body: unknown) => Response | undefined;
    readonly remove?: (id: string) => Response | undefined;
  } = {},
): MappingServer {
  let mappings = sortMappings(initial);
  let next = 5;
  const requests: ApiRequest[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    if (!request.url.startsWith(ROUTE)) return undefined;
    requests.push(request);
    if (request.method === "GET") return options.list?.() ?? json(200, { mappings });
    if (request.method === "POST") {
      const answer = options.create?.(request.body);
      if (answer !== undefined) return answer;
      const body = request.body as { group: string; role: UserRole; department?: string | null };
      const department = body.department ?? null;
      const same = mappings.some(
        (item) =>
          item.group === body.group && item.role === body.role && item.department === department,
      );
      if (same) return apiErrorResponse(409, "conflict");
      const created = mapping(next++, body.group, body.role, department);
      mappings = sortMappings([...mappings, created]);
      return json(201, created);
    }
    if (request.method === "DELETE") {
      const id = decodeURIComponent(request.url.split("/").at(-1) ?? "");
      const answer = options.remove?.(id);
      if (answer?.status === 404) mappings = mappings.filter((item) => item.id !== id);
      if (answer !== undefined) return answer;
      if (!mappings.some((item) => item.id === id)) return apiErrorResponse(404, "not_found");
      mappings = mappings.filter((item) => item.id !== id);
      return new Response(null, { status: 204 });
    }
    return undefined;
  };
  return { routes, requests };
}

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

async function openPage(
  options: {
    readonly role?: UserRole;
    readonly session?: Session;
    readonly server?: MappingServer;
    readonly methods?: AuthMethods;
    readonly url?: string;
    readonly workspace?: RenderAppOptions["workspace"];
  } = {},
) {
  const server = options.server ?? mappingServer();
  const app = await renderApp({
    url: options.url ?? URL,
    session: options.session ?? session({ role: options.role ?? "admin" }),
    methods: options.methods ?? OIDC_AND_LOCAL,
    workspace: options.workspace ?? (await workspace()),
    routes: server.routes,
  });
  return { ...app, server };
}

function panel() {
  return screen.getByRole("region", { name: "Zuordnungen" });
}

/** The rows as cell texts: group, role, department, created, action. */
function rows(): string[][] {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent ?? ""),
    );
}

async function openAdd(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
  await user.click(screen.getByRole("button", { name: "Zuordnung hinzufügen" }));
  return screen.getByRole("dialog", { name: "Zuordnung hinzufügen" });
}

describe("role mapping page", () => {
  test("lists group, role, department and created, with the tabs", async () => {
    await openPage({ server: mappingServer(THREE) });
    await screen.findByRole("table");
    // The department names come from main's model.
    await within(panel()).findByText("Vertrieb");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Rollen-Zuordnung");
    expect(screen.getByText("Administration", { selector: "p" })).toBeTruthy();
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(
      within(tabs).getByRole("link", { name: "Rollen-Zuordnung" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(within(panel()).getByText("3 Zuordnungen")).toBeTruthy();
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Gruppe", "Rolle", "Abteilung", "Angelegt", "Aktion"]);
    const created = formatDateTime("de", CREATED);
    expect(rows()).toEqual([
      ["C4visual.Admin", "Administrator", "–", created, "Entfernen"],
      ["C4visual.KeyUser.Vertrieb", "Key-User", "Vertriebvertrieb", created, "Entfernen"],
      ["C4visual.KeyUser.Werk2", "Key-User", "werk2nicht in main", created, "Entfernen"],
    ]);
    // Groups and department ids must be typed exactly: Plex Mono. "nicht in main" is neutral.
    expect(within(panel()).getByText("C4visual.Admin").className).toContain("font-mono");
    expect(within(panel()).getByText("vertrieb").className).toContain("font-mono");
    expect(within(panel()).getByText("nicht in main").getAttribute("data-tone")).toBe("neutral");
  });

  test("/admin opens the role mappings", async () => {
    const { router } = await openPage({ url: "/admin" });
    expect(await screen.findByRole("heading", { level: 1, name: "Rollen-Zuordnung" })).toBeTruthy();
    expect(currentPath(router)).toBe(URL);
  });

  test("the empty state names who has access, with and without the local admin", async () => {
    const first = await openPage();
    expect(
      await within(panel()).findByText(
        "Noch keine Zuordnungen. Bis Sie eine anlegen, haben nur der lokale Administrator und direkt zugewiesene Rollen Zugriff.",
      ),
    ).toBeTruthy();
    expect(within(panel()).getByText("0 Zuordnungen")).toBeTruthy();
    first.unmount();
    first.queryClient.clear();

    await openPage({ methods: OIDC_ONLY });
    expect(
      await within(panel()).findByText(
        "Noch keine Zuordnungen. Bis Sie eine anlegen, haben nur direkt zugewiesene Rollen Zugriff.",
      ),
    ).toBeTruthy();
  });

  test("shows the load error with a retry", async () => {
    let fail = true;
    const { user } = await openPage({
      server: mappingServer(THREE, {
        list: () => (fail ? apiErrorResponse(500, "internal_error") : undefined),
      }),
    });

    const error = await within(panel()).findByRole("alert");
    expect(error.textContent).toBe("Die Zuordnungen konnten nicht geladen werden.");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    expect(await within(panel()).findByText("C4visual.Admin")).toBeTruthy();
  });

  test("adds a mapping and removes it again: the list shows each change at once", async () => {
    const { user, server } = await openPage();
    await within(panel()).findByText(/Noch keine Zuordnungen/);

    const dialog = await openAdd(user);
    // Betrachter by default, with what the role may.
    expect(
      within(dialog).getByRole("button", { name: "Betrachter" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      within(dialog).getByText("Liest alle Ansichten, Diagnosen und Vorschläge."),
    ).toBeTruthy();
    // No department for roles other than Key-User.
    expect(within(dialog).queryByRole("combobox", { name: "Abteilung" })).toBeNull();
    await user.type(
      within(dialog).getByRole("textbox", { name: "Gruppe" }),
      "  C4visual.Experts  ",
    );
    await user.click(within(dialog).getByRole("button", { name: "Experte" }));
    expect(
      within(dialog).getByText("Ändert das ganze Modell, lädt hoch und übernimmt Vorschläge."),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.find((request) => request.method === "POST")?.body).toEqual({
      group: "C4visual.Experts",
      role: "expert",
    });
    expect(await within(panel()).findByText("C4visual.Experts")).toBeTruthy();
    expect(within(panel()).getByText("1 Zuordnung")).toBeTruthy();
    expect(
      within(panel())
        .getByText("Zuordnung C4visual.Experts → Experte hinzugefügt.")
        .getAttribute("role"),
    ).toBe("status");

    await user.click(
      within(panel()).getByRole("button", {
        name: "Zuordnung C4visual.Experts → Experte entfernen",
      }),
    );
    const confirm = screen.getByRole("dialog", { name: "Zuordnung entfernen?" });
    expect(within(confirm).getByText(/^Mitglieder von/).textContent).toBe(
      "Mitglieder von C4visual.Experts verlieren die Rolle Experte ab ihrer nächsten Anfrage, wenn keine andere Zuordnung sie ihnen gibt, auch auf ihren API-Tokens.",
    );
    // Only an admin mapping warns about the administration.
    expect(within(confirm).queryByText(/Administration/)).toBeNull();
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    expect(
      within(confirm).getByRole("button", { name: "Entfernen" }).parentElement?.className,
    ).toContain("border-t");
    await user.click(within(confirm).getByRole("button", { name: "Entfernen" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.filter((request) => request.method === "DELETE")).toMatchObject([
      { url: `${ROUTE}/${UUID(5)}` },
    ]);
    expect(
      await within(panel()).findByText("Zuordnung C4visual.Experts → Experte entfernt."),
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("an added mapping ends after the session reload: it may change the admin's own role", async () => {
    const { user, queryClient, fetchMock } = await openPage();
    await within(panel()).findByText(/Noch keine Zuordnungen/);
    await queriesSettled(queryClient);
    const identity = holdRequest(fetchMock, "/api/v1/identity");

    const dialog = await openAdd(user);
    await user.type(within(dialog).getByRole("textbox", { name: "Gruppe" }), "C4visual.Experts");
    await user.click(within(dialog).getByRole("button", { name: "Experte" }));
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    // The POST has answered and the session reloads: the dialog stays pending until it is back.
    await until(() => identity.requested);
    expect(screen.getByRole("dialog", { name: "Zuordnung hinzufügen" })).toBe(dialog);
    const add = within(dialog).getByRole("button", { name: "Hinzufügen" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(screen.queryByText("Zuordnung C4visual.Experts → Experte hinzugefügt.")).toBeNull();

    identity.release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await within(panel()).findByText("Zuordnung C4visual.Experts → Experte hinzugefügt."),
    ).toBeTruthy();
  });

  test("the department rule: Key-User needs a department of main, other roles none", async () => {
    const { user, server } = await openPage();
    const dialog = await openAdd(user);
    await user.type(
      within(dialog).getByRole("textbox", { name: "Gruppe" }),
      "C4visual.KeyUser.Einkauf",
    );
    await user.click(within(dialog).getByRole("button", { name: "Key-User" }));

    // main's departments by name.
    const select = within(dialog).getByRole("combobox", { name: "Abteilung" }) as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Abteilung wählen",
      "Einkauf",
      "Geschäftsführung",
      "IT",
      "Konstruktion",
      "Logistik",
      "Produktion",
      "Vertrieb",
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Bitte eine Abteilung wählen");
    expect(select.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(select);
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([]);

    // The chosen department's id shows in Plex Mono.
    await user.selectOptions(select, "Einkauf");
    expect(within(dialog).getByText("einkauf").className).toContain("font-mono");
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.find((request) => request.method === "POST")?.body).toEqual({
      group: "C4visual.KeyUser.Einkauf",
      role: "keyuser",
      department: "einkauf",
    });
    expect(
      await within(panel()).findByText(
        "Zuordnung C4visual.KeyUser.Einkauf → Key-User (Einkauf) hinzugefügt.",
      ),
    ).toBeTruthy();
  });

  test("Andere Abteilung: a typed id that main does not declare yet, in Plex Mono", async () => {
    const { user, server } = await openPage();
    const dialog = await openAdd(user);
    await user.type(
      within(dialog).getByRole("textbox", { name: "Gruppe" }),
      "C4visual.KeyUser.Qualitaet",
    );
    expect(within(dialog).queryByRole("textbox", { name: "Andere Abteilung" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Key-User" }));

    const select = within(dialog).getByRole("combobox", { name: "Abteilung" }) as HTMLSelectElement;
    const other = within(dialog).getByRole("textbox", { name: "Andere Abteilung" });
    expect(other.className).toContain("font-mono");
    const hint = () => document.getElementById(other.getAttribute("aria-describedby") ?? "");
    expect(hint()?.textContent).toBe(
      "Nur für eine Abteilung, die main noch nicht anlegt: ihre ID in Kleinbuchstaben, z. B. qualitaet.",
    );

    // Only lower_snake_case identifiers, and no DSL keyword: checked before sending.
    await user.type(other, "Qualität");
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Nur Kleinbuchstaben, Ziffern und _, nicht mit einer Ziffer am Anfang",
    );
    expect(other.getAttribute("aria-invalid")).toBe("true");
    expect(select.getAttribute("aria-invalid")).toBe("false");
    expect(document.activeElement).toBe(other);
    await user.clear(other);
    await user.type(other, "system");
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "„system“ ist ein Schlüsselwort der DSL",
    );
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([]);

    // A department main declares says so; a choice in the select replaces the typed id.
    await user.clear(other);
    await user.type(other, "vertrieb");
    expect(hint()?.textContent).toBe("main legt sie schon an: Vertrieb.");
    expect(other.getAttribute("aria-invalid")).toBe("false");
    await user.selectOptions(select, "Einkauf");
    expect((other as HTMLInputElement).value).toBe("");
    // ... and a typed id replaces the choice.
    await user.type(other, "qualitaet");
    expect(select.value).toBe("");
    expect(hint()?.textContent).toBe(
      "main legt diese Abteilung noch nicht an. Ihre Key-User können ihre ersten Dateien vorschlagen.",
    );

    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.find((request) => request.method === "POST")?.body).toEqual({
      group: "C4visual.KeyUser.Qualitaet",
      role: "keyuser",
      department: "qualitaet",
    });
    expect(
      await within(panel()).findByText(
        "Zuordnung C4visual.KeyUser.Qualitaet → Key-User (qualitaet) hinzugefügt.",
      ),
    ).toBeTruthy();
    // The list shows the id with the neutral chip.
    expect(rows()).toEqual([
      [
        "C4visual.KeyUser.Qualitaet",
        "Key-User",
        "qualitaetnicht in main",
        expect.any(String),
        "Entfernen",
      ],
    ]);
  });

  test("Andere Abteilung: the id of a top-level element of main is said and refused", async () => {
    const { user, server } = await openPage();
    const dialog = await openAdd(user);
    await user.type(
      within(dialog).getByRole("textbox", { name: "Gruppe" }),
      "C4visual.KeyUser.ERP",
    );
    await user.click(within(dialog).getByRole("button", { name: "Key-User" }));
    const other = within(dialog).getByRole("textbox", { name: "Andere Abteilung" });
    const hint = () => document.getElementById(other.getAttribute("aria-describedby") ?? "");

    // `ensureDepartment` refuses `erp` (C4V-ID-003): the hint says so while typing ...
    await user.type(other, "erp");
    await waitFor(() =>
      expect(hint()?.textContent).toBe(
        "„erp“ ist in main schon die ID von ERP. Eine Abteilung braucht eine eigene.",
      ),
    );
    expect(hint()?.getAttribute("role")).toBeNull();
    expect(other.getAttribute("aria-invalid")).toBe("false");

    // ... and the dialog refuses it on submit.
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "„erp“ ist in main schon die ID von ERP. Eine Abteilung braucht eine eigene.",
    );
    expect(other.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(other);
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([]);

    // An actor's id as well; an id of its own goes through.
    await user.clear(other);
    await user.type(other, "kunde");
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "„kunde“ ist in main schon die ID von Kunde. Eine Abteilung braucht eine eigene.",
    );
    await user.clear(other);
    await user.type(other, "erp_team");
    expect(other.getAttribute("aria-invalid")).toBe("false");
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.find((request) => request.method === "POST")?.body).toEqual({
      group: "C4visual.KeyUser.ERP",
      role: "keyuser",
      department: "erp_team",
    });
  });

  test("a fresh install: main declares no department, so the id is typed", async () => {
    const { user, server } = await openPage({ workspace: "ref_not_found" });
    const dialog = await openAdd(user);
    await user.type(
      within(dialog).getByRole("textbox", { name: "Gruppe" }),
      "C4visual.KeyUser.Vertrieb",
    );
    await user.click(within(dialog).getByRole("button", { name: "Key-User" }));
    const select = within(dialog).getByRole("combobox", { name: "Abteilung" }) as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(true));
    expect(
      within(dialog).getByText(
        "In main ist noch keine Abteilung angelegt. Geben Sie unten ihre ID ein.",
      ),
    ).toBeTruthy();

    // Nothing typed: the typed field asks for the id.
    const other = within(dialog).getByRole("textbox", { name: "Andere Abteilung" });
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Bitte die ID einer Abteilung eingeben",
    );
    expect(other.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(other);
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([]);

    await user.type(other, "vertrieb");
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.find((request) => request.method === "POST")?.body).toEqual({
      group: "C4visual.KeyUser.Vertrieb",
      role: "keyuser",
      department: "vertrieb",
    });
  });

  test("a 400 on the department marks the typed id when one is typed", async () => {
    const { user } = await openPage({
      server: mappingServer([], {
        create: () =>
          json(400, {
            code: "bad_request",
            message: "invalid body",
            details: { issues: [{ path: ["department"], message: "invalid" }] },
          }),
      }),
    });
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByRole("textbox", { name: "Gruppe" }), "G");
    await user.click(within(dialog).getByRole("button", { name: "Key-User" }));
    const other = within(dialog).getByRole("textbox", { name: "Andere Abteilung" });
    await user.type(other, "qualitaet");
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Nur Kleinbuchstaben, Ziffern und _, nicht mit einer Ziffer am Anfang",
    );
    expect(other.getAttribute("aria-invalid")).toBe("true");
    expect(
      within(dialog).getByRole("combobox", { name: "Abteilung" }).getAttribute("aria-invalid"),
    ).toBe("false");
  });

  test("a group is required, and a 400 marks the field the server refused", async () => {
    const { user, server } = await openPage({
      server: mappingServer([], {
        create: () =>
          json(400, {
            code: "bad_request",
            message: "invalid body",
            details: { issues: [{ path: ["department"], message: "invalid" }] },
          }),
      }),
    });
    const dialog = await openAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    const group = within(dialog).getByRole("textbox", { name: "Gruppe" });
    expect(group.getAttribute("aria-invalid")).toBe("true");
    expect(within(dialog).getByRole("alert").textContent).toBe("Bitte 1 bis 256 Zeichen");
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([]);

    await user.type(group, "C4visual.KeyUser.Vertrieb");
    await user.click(within(dialog).getByRole("button", { name: "Key-User" }));
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Abteilung" }),
      "Vertrieb",
    );
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Bitte eine Abteilung wählen",
    );
    expect(screen.getByRole("dialog", { name: "Zuordnung hinzufügen" })).toBeTruthy();
  });

  test("a 409 explains that the mapping exists, in the open dialog", async () => {
    const { user } = await openPage({ server: mappingServer(THREE) });
    await screen.findByRole("table");
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByRole("textbox", { name: "Gruppe" }), "C4visual.Admin");
    await user.click(within(dialog).getByRole("button", { name: "Administrator" }));
    await user.click(within(dialog).getByRole("button", { name: "Hinzufügen" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Diese Zuordnung gibt es schon.",
    );
    expect(screen.getByRole("dialog", { name: "Zuordnung hinzufügen" })).toBeTruthy();
    // An edit answers it: the note goes.
    await user.type(within(dialog).getByRole("textbox", { name: "Gruppe" }), "s");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    // Nothing was added.
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(panel()).getByText("3 Zuordnungen")).toBeTruthy();
  });

  test("removing an admin mapping says whether the administration stays reachable", async () => {
    const admins = [mapping(1, "C4visual.Admin", "admin")];
    const first = await openPage({ server: mappingServer(admins) });
    await first.user.click(
      await screen.findByRole("button", {
        name: "Zuordnung C4visual.Admin → Administrator entfernen",
      }),
    );
    let confirm = screen.getByRole("dialog", { name: "Zuordnung entfernen?" });
    expect(
      within(confirm).getByText("Gilt sie für Sie selbst, verlieren Sie die Administration."),
    ).toBeTruthy();
    expect(within(confirm).getByText("Der lokale Administrator bleibt.")).toBeTruthy();
    first.unmount();
    first.queryClient.clear();

    // Without a local admin, the last admin mapping leaves nobody but directly assigned roles.
    const second = await openPage({ server: mappingServer(admins), methods: OIDC_ONLY });
    await second.user.click(
      await screen.findByRole("button", {
        name: "Zuordnung C4visual.Admin → Administrator entfernen",
      }),
    );
    confirm = screen.getByRole("dialog", { name: "Zuordnung entfernen?" });
    expect(within(confirm).queryByText("Der lokale Administrator bleibt.")).toBeNull();
    expect(
      within(confirm).getByText(
        "Danach hat niemand mehr die Administration, außer über direkt zugewiesene Rollen.",
      ),
    ).toBeTruthy();
  });

  test("a mapping removed meanwhile leaves the list; other failures stay in the dialog", async () => {
    let gone = false;
    const { user } = await openPage({
      server: mappingServer(THREE, {
        remove: () =>
          gone ? apiErrorResponse(404, "not_found") : apiErrorResponse(500, "internal_error"),
      }),
    });
    await user.click(
      await screen.findByRole("button", {
        name: "Zuordnung C4visual.KeyUser.Werk2 → Key-User (werk2) entfernen",
      }),
    );
    const confirm = screen.getByRole("dialog", { name: "Zuordnung entfernen?" });
    await user.click(within(confirm).getByRole("button", { name: "Entfernen" }));
    expect((await within(confirm).findByRole("alert")).textContent).toBe(
      "Das hat nicht geklappt. Versuchen Sie es erneut.",
    );

    gone = true;
    await user.click(within(confirm).getByRole("button", { name: "Entfernen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await within(panel()).findByText(
        "Zuordnung C4visual.KeyUser.Werk2 → Key-User (werk2) war schon entfernt.",
      ),
    ).toBeTruthy();
    expect(within(panel()).queryByText("C4visual.KeyUser.Werk2")).toBeNull();
  });

  test("a group is company data: it shows as typed in the confirmation", async () => {
    const odd = [mapping(1, "CN=<C4V & Co>,OU=Gruppen", "viewer")];
    const { user } = await openPage({ server: mappingServer(odd) });
    await user.click(await screen.findByRole("button", { name: /entfernen$/ }));
    const confirm = screen.getByRole("dialog", { name: "Zuordnung entfernen?" });
    expect(within(confirm).getByText("CN=<C4V & Co>,OU=Gruppen").tagName).toBe("CODE");
  });

  test("English: the typed department", async () => {
    const { user } = await renderApp({
      url: URL,
      locale: "en",
      session: session({ role: "admin" }),
      methods: OIDC_AND_LOCAL,
      workspace: await workspace(),
      routes: mappingServer().routes,
    });
    await user.click(await screen.findByRole("button", { name: "Add mapping" }));
    const dialog = screen.getByRole("dialog", { name: "Add mapping" });
    await user.click(within(dialog).getByRole("button", { name: "Key user" }));
    const other = within(dialog).getByRole("textbox", { name: "Other department" });
    expect(
      within(dialog).getByText(
        "Only for a department main does not declare yet: its id in lower case, e.g. quality.",
      ),
    ).toBeTruthy();
    await user.type(other, "quality");
    expect(
      within(dialog).getByText(
        "main does not declare this department yet. Its key users can propose its first files.",
      ),
    ).toBeTruthy();
    await user.clear(other);
    await user.type(other, "erp");
    expect(
      await within(dialog).findByText(
        "“erp” is already the id of ERP in main. A department needs its own.",
      ),
    ).toBeTruthy();
  });

  test("English", async () => {
    await renderApp({
      url: URL,
      locale: "en",
      session: session({ role: "expert" }),
      routes: mappingServer().routes,
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Role mapping");
    expect(screen.getByText("Administrators only.").closest("[role=status]")?.textContent).toBe(
      "Administrators only. Your role: Expert.To the landscape",
    );
  });
});

describe("no entry for non-admins", () => {
  test.each(["viewer", "keyuser", "expert"] as const)(
    "a %s gets the note instead of the page, and no admin entries",
    async (role) => {
      const { user, server } = await openPage({ role, server: mappingServer(THREE) });

      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Rollen-Zuordnung");
      const words = { viewer: "Betrachter", keyuser: "Key-User", expert: "Experte" } as const;
      const note = screen.getByText("Nur für Administratoren.").closest("[role=status]");
      expect(note?.textContent).toBe(
        `Nur für Administratoren. Ihre Rolle: ${words[role]}.Zur Landschaft`,
      );
      expect(
        within(note as HTMLElement)
          .getByRole("link", { name: "Zur Landschaft" })
          .getAttribute("href"),
      ).toBe("/r/main/landscape");
      // No action, no tabs, no list, and the list is not even asked for.
      expect(screen.queryByRole("button", { name: "Zuordnung hinzufügen" })).toBeNull();
      expect(screen.queryByRole("navigation", { name: "Administration" })).toBeNull();
      expect(screen.queryByRole("region", { name: "Zuordnungen" })).toBeNull();
      expect(server.requests).toEqual([]);

      // Neither the account menu nor the palette lead here.
      await user.click(screen.getByRole("button", { name: "DM – Angemeldet als Dirk Mertens" }));
      expect(await screen.findByRole("menuitem", { name: "API-Tokens" })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: "Administration" })).toBeNull();
      await user.keyboard("{Escape}");
      await user.keyboard("{Control>}k{/Control}");
      const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
      expect(within(palette).queryByText("Rollen-Zuordnung")).toBeNull();
    },
  );

  test("an admin opens the page from the account menu and from the palette", async () => {
    const { user, router, fetchMock } = await renderApp({
      session: session({ role: "admin" }),
      routes: mappingServer(THREE).routes,
    });
    await user.click(screen.getByRole("button", { name: "DM – Angemeldet als Dirk Mertens" }));
    await user.click(await screen.findByRole("menuitem", { name: "Administration" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Rollen-Zuordnung" })).toBeTruthy();
    expect(currentPath(router)).toBe(URL);
    expect(apiCalls(fetchMock)).toContain(`GET ${ROUTE}`);

    await router.navigate({ to: "/r/$ref/landscape", params: { ref: "main" } });
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
    await user.click(within(palette).getByRole("option", { name: /Rollen-Zuordnung/ }));
    await waitFor(() => expect(currentPath(router)).toBe(URL));
  });

  test("an admin whose role was dropped gets the note on the 403", async () => {
    await openPage({
      server: mappingServer(THREE, { list: () => apiErrorResponse(403, "forbidden") }),
    });
    expect(await screen.findByText("Nur für Administratoren.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Zuordnungen" })).toBeNull();
  });
});
