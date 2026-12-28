import type { AdminUser, RoleAssignment, Session, UserRole } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { formatDate, formatDateTime } from "../src/features/account/api-tokens";
import { sessionQuery } from "../src/lib/api";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  renderApp,
  session,
} from "./helpers";
import { holdRequest } from "./hold-request";
import { queriesSettled, until } from "./settle";

// "Administration · Direkte Rollen": roles given to one
// person directly, and the offboarding of a leaver.

const URL = "/admin/role-assignments";
const ROUTE = "/api/v1/admin/role-assignments";
const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const CREATED = "2026-11-05T13:20:00.000Z";
const LOGIN = "2026-08-12T09:00:00.000Z";

const ADMIN: AdminUser = {
  id: UUID(1),
  displayName: "admin",
  email: null,
  lastLoginAt: LOGIN,
  local: true,
};
const ANNA: AdminUser = {
  id: UUID(2),
  displayName: "Anna Weber",
  email: "anna@example.com",
  lastLoginAt: LOGIN,
  local: false,
};
const BEN: AdminUser = {
  id: UUID(3),
  displayName: "Ben Krause",
  email: null,
  lastLoginAt: null,
  local: false,
};
const USERS = [ADMIN, ANNA, BEN];

function assignment(
  n: number,
  user: AdminUser,
  role: UserRole,
  department: string | null = null,
): RoleAssignment {
  return { id: UUID(10 + n), user, role, department, createdAt: CREATED };
}

interface AssignmentServer {
  readonly routes: (request: ApiRequest) => Response | undefined;
  readonly requests: ApiRequest[];
}

/**
 * The role-assignment routes over a list in memory: a duplicate is 409 `conflict`, an unknown
 * user or id 404. `list`, `create` and `remove` override the answers.
 */
function assignmentServer(
  initial: readonly RoleAssignment[] = [],
  options: {
    readonly list?: () => Response | undefined;
    readonly create?: (body: unknown) => Response | undefined;
    readonly remove?: (id: string) => Response | undefined;
    /** `DELETE /api/v1/admin/users/:id/sessions`; default `{ ended: 1 }`. */
    readonly endSessions?: (userId: string) => Response | undefined;
  } = {},
): AssignmentServer {
  let assignments = [...initial];
  let next = 50;
  const requests: ApiRequest[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    const ended = /^\/api\/v1\/admin\/users\/([^/]+)\/sessions$/.exec(request.url);
    if (ended?.[1] !== undefined && request.method === "DELETE") {
      requests.push(request);
      return options.endSessions?.(ended[1]) ?? json(200, { ended: 1 });
    }
    if (!request.url.startsWith(ROUTE)) return undefined;
    requests.push(request);
    if (request.method === "GET") {
      return options.list?.() ?? json(200, { assignments, users: USERS });
    }
    if (request.method === "POST") {
      const answer = options.create?.(request.body);
      if (answer !== undefined) return answer;
      const body = request.body as { userId: string; role: UserRole; department?: string | null };
      const user = USERS.find((item) => item.id === body.userId);
      if (user === undefined) return apiErrorResponse(404, "not_found");
      const department = body.department ?? null;
      const same = assignments.some(
        (item) =>
          item.user.id === body.userId && item.role === body.role && item.department === department,
      );
      if (same) return apiErrorResponse(409, "conflict");
      const created = assignment(next++, user, body.role, department);
      assignments = [...assignments, created];
      return json(201, created);
    }
    if (request.method === "DELETE") {
      const id = decodeURIComponent(request.url.split("/").at(-1) ?? "");
      const answer = options.remove?.(id);
      if (answer?.status === 404) assignments = assignments.filter((item) => item.id !== id);
      if (answer !== undefined) return answer;
      if (!assignments.some((item) => item.id === id)) return apiErrorResponse(404, "not_found");
      assignments = assignments.filter((item) => item.id !== id);
      return new Response(null, { status: 204 });
    }
    return undefined;
  };
  return { routes, requests };
}

const TWO = [assignment(1, ADMIN, "admin"), assignment(2, BEN, "keyuser", "vertrieb")];

async function openPage(
  options: {
    readonly role?: UserRole;
    readonly session?: Session;
    readonly server?: AssignmentServer;
    readonly locale?: "de" | "en";
  } = {},
) {
  const server = options.server ?? assignmentServer(TWO);
  const app = await renderApp({
    url: URL,
    locale: options.locale,
    session: options.session ?? session({ role: options.role ?? "admin" }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: server.routes,
  });
  return { ...app, server };
}

function panel() {
  return screen.getByRole("region", { name: "Zuweisungen" });
}

/** The rows as cell texts: person, role, department, created, action. */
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

async function openAssign(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
  await user.click(screen.getByRole("button", { name: "Rolle zuweisen" }));
  return screen.getByRole("dialog", { name: "Rolle zuweisen" });
}

describe("direct roles page", () => {
  test("lists person, role, department and created, with the tabs and the leaver note", async () => {
    await openPage();
    await screen.findByRole("table");
    await within(panel()).findByText("Vertrieb");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Direkte Rollen");
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Rollen-Zuordnung",
      "Direkte Rollen",
      "Lokale Konten",
      "Personen",
      "Protokoll",
      "API-Tokens",
      "KI-Assistent",
      "Spiegelung",
      "E-Mail",
      "Farben",
      "Arbeitsanweisungen",
      "Bilder",
      "Hinweise",
      "Wissens-Container",
    ]);
    expect(
      within(tabs).getByRole("link", { name: "Direkte Rollen" }).getAttribute("aria-current"),
    ).toBe("page");
    // The leaver note points to the tokens of the person and says that the IdP step is still
    // needed: ending sessions alone allows a new sign-in.
    const note = screen.getByText("Verlässt jemand das Unternehmen?").closest("[role=note]");
    expect(note?.textContent).toBe(
      "Verlässt jemand das Unternehmen? Entfernen Sie hier die direkten Rollen der Person, melden Sie sie mit „Sitzungen beenden“ überall ab und widerrufen Sie unter API-Tokens alle ihre Tokens. Sperren oder entfernen Sie die Person auch im Identity Provider: Beendete Sitzungen allein verhindern keine neue Anmeldung.",
    );
    expect(
      within(note as HTMLElement)
        .getByRole("link", { name: "API-Tokens" })
        .getAttribute("href"),
    ).toBe("/admin/api-tokens");

    expect(
      within(note as HTMLElement).getByRole("link", { name: "API-Tokens" }).className,
    ).toContain("underline");

    expect(within(panel()).getByText("2 Zuweisungen")).toBeTruthy();
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Person", "Rolle", "Abteilung", "Angelegt", "Aktion"]);
    const created = formatDateTime("de", CREATED);
    // Sorted by person: "admin" before "Ben Krause" (case ignored).
    expect(rows()).toEqual([
      [
        `adminlokaler AdministratorLetzte Anmeldung ${formatDate("de", LOGIN)}`,
        "Administrator",
        "–",
        created,
        "Entfernen",
      ],
      ["Ben Krausenie angemeldet", "Key-User", "Vertriebvertrieb", created, "Entfernen"],
    ]);
    expect(within(panel()).getByText("lokaler Administrator").getAttribute("data-tone")).toBe(
      "neutral",
    );
  });

  test("assigns a role to a person and removes it again", async () => {
    const { user, server } = await openPage({ server: assignmentServer([]) });
    expect(
      await within(panel()).findByText(
        "Noch keine direkten Rollen. Bis Sie eine zuweisen, bekommen alle ihre Rolle über die Rollen-Zuordnung.",
      ),
    ).toBeTruthy();

    const dialog = await openAssign(user);
    const person = within(dialog).getByRole("combobox", { name: "Person" }) as HTMLSelectElement;
    // Everyone who signed in once, by name; the email tells namesakes apart.
    expect([...person.options].map((option) => option.textContent)).toEqual([
      "Person wählen",
      "admin",
      "Anna Weber · anna@example.com",
      "Ben Krause",
    ]);
    expect(
      within(dialog).getByText("Hier steht, wer sich mindestens einmal angemeldet hat."),
    ).toBeTruthy();
    // Without a person, nothing is sent.
    await user.click(within(dialog).getByRole("button", { name: "Zuweisen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Bitte eine Person wählen");
    expect(document.activeElement).toBe(person);
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([]);

    await user.selectOptions(person, "Anna Weber · anna@example.com");
    expect(
      document.getElementById(person.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toBe(`Letzte Anmeldung ${formatDate("de", LOGIN)}`);
    await user.click(within(dialog).getByRole("button", { name: "Key-User" }));
    // The department rule of the mappings: required for a Key-User.
    await user.click(within(dialog).getByRole("button", { name: "Zuweisen" }));
    expect(within(dialog).getByText("Bitte eine Abteilung wählen")).toBeTruthy();
    // ... and no typed id that is a top-level element's of main (C4V-ID-003).
    const other = within(dialog).getByRole("textbox", { name: "Andere Abteilung" });
    await user.type(other, "erp");
    await user.click(within(dialog).getByRole("button", { name: "Zuweisen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "„erp“ ist in main schon die ID von ERP. Eine Abteilung braucht eine eigene.",
    );
    expect(document.activeElement).toBe(other);
    expect(server.requests.filter((request) => request.method === "POST")).toEqual([]);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Abteilung" }),
      "Vertrieb",
    );
    await user.click(within(dialog).getByRole("button", { name: "Zuweisen" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.requests.find((request) => request.method === "POST")?.body).toEqual({
      userId: ANNA.id,
      role: "keyuser",
      department: "vertrieb",
    });
    expect(
      (
        await within(panel()).findByText("Anna Weber hat jetzt die Rolle Key-User (Vertrieb).")
      ).getAttribute("role"),
    ).toBe("status");
    expect(within(panel()).getByText("1 Zuweisung")).toBeTruthy();

    await user.click(
      within(panel()).getByRole("button", {
        name: "Rolle Key-User (Vertrieb) von Anna Weber entfernen",
      }),
    );
    const confirm = screen.getByRole("dialog", { name: "Rolle entfernen?" });
    expect(within(confirm).getByText(/^Anna Weber verliert/).textContent).toBe(
      "Anna Weber verliert die Rolle Key-User (Vertrieb) ab der nächsten Anfrage, auch auf API-Tokens. Gibt eine Rollen-Zuordnung dieselbe Rolle, bleibt sie.",
    );
    // Not an admin assignment: no extra lines.
    expect(within(confirm).queryByText(/Administration/)).toBeNull();
    const remove = within(confirm).getByRole("button", { name: "Entfernen" });
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    expect(remove.parentElement?.className).toContain("border-t");
    await user.click(remove);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      server.requests.filter((request) => request.method === "DELETE").map((r) => r.url),
    ).toEqual([`${ROUTE}/${UUID(60)}`]);
    expect(
      await within(panel()).findByText("Rolle Key-User (Vertrieb) von Anna Weber entfernt."),
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("a duplicate and a person gone show in the dialog, which stays open", async () => {
    let answer: Response | undefined = apiErrorResponse(409, "conflict");
    const { user } = await openPage({
      server: assignmentServer(TWO, { create: () => answer }),
    });
    await screen.findByRole("table");
    const dialog = await openAssign(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Person" }),
      "Ben Krause",
    );
    await user.click(within(dialog).getByRole("button", { name: "Zuweisen" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Diese Rolle hat die Person schon.",
    );
    answer = apiErrorResponse(404, "not_found");
    await user.click(within(dialog).getByRole("button", { name: "Zuweisen" }));
    expect(
      await within(dialog).findByText("Diese Person gibt es nicht mehr. Laden Sie die Seite neu."),
    ).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Rolle zuweisen" })).toBeTruthy();
  });

  test("removing an admin role warns for one's own and the local admin's", async () => {
    const dirk = { id: UUID(4), displayName: "Dirk Mertens" };
    const own = assignment(3, { ...ANNA, ...dirk }, "admin");
    const { user } = await openPage({
      session: session({ role: "admin", user: dirk }),
      server: assignmentServer([...TWO, own]),
    });
    await screen.findByRole("table");

    await user.click(
      within(panel()).getByRole("button", {
        name: "Rolle Administrator von Dirk Mertens entfernen",
      }),
    );
    let confirm = screen.getByRole("dialog", { name: "Rolle entfernen?" });
    expect(
      within(confirm).getByText(
        "Es ist Ihre eigene: Sie verlieren die Administration, wenn keine andere Rolle sie Ihnen gibt.",
      ),
    ).toBeTruthy();
    expect(within(confirm).queryByText(/lokale Administrator/)).toBeNull();
    await user.click(within(confirm).getByRole("button", { name: "Abbrechen" }));

    await user.click(
      within(panel()).getByRole("button", { name: "Rolle Administrator von admin entfernen" }),
    );
    confirm = screen.getByRole("dialog", { name: "Rolle entfernen?" });
    expect(
      within(confirm).getByText(
        "Der lokale Administrator bekommt sie bei seiner nächsten Anmeldung zurück.",
      ),
    ).toBeTruthy();
    expect(within(confirm).queryByText(/Ihre eigene/)).toBeNull();
  });

  test("a role removed meanwhile leaves the list; other failures stay in the dialog", async () => {
    let answer: Response | undefined = apiErrorResponse(500, "internal_error");
    const { user } = await openPage({
      server: assignmentServer(TWO, { remove: () => answer }),
    });
    await screen.findByRole("table");
    await within(panel()).findByText("Vertrieb");
    await user.click(
      within(panel()).getByRole("button", {
        name: "Rolle Key-User (Vertrieb) von Ben Krause entfernen",
      }),
    );
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Entfernen" }));
    expect(
      await within(dialog).findByText("Das hat nicht geklappt. Versuchen Sie es erneut."),
    ).toBeTruthy();
    answer = apiErrorResponse(404, "not_found");
    await user.click(within(dialog).getByRole("button", { name: "Entfernen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      within(panel()).getByText("Rolle Key-User (Vertrieb) von Ben Krause war schon entfernt."),
    ).toBeTruthy();
  });

  test("'Sitzungen beenden' signs one person out of every browser", async () => {
    let answer: Response | undefined = json(200, { ended: 2 });
    const { user, server } = await openPage({
      server: assignmentServer(TWO, { endSessions: () => answer }),
    });
    await screen.findByRole("table");
    // Next to the primary "Rolle zuweisen", as a secondary button.
    const header = screen.getByRole("heading", { level: 1 }).parentElement?.parentElement;
    expect(
      within(header as HTMLElement)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Sitzungen beenden", "Rolle zuweisen"]);
    await user.click(screen.getByRole("button", { name: "Sitzungen beenden" }));
    const dialog = screen.getByRole("dialog", { name: "Sitzungen beenden" });
    expect(within(dialog).getByText(/^Die Person wird in jedem Browser/).textContent).toBe(
      "Die Person wird in jedem Browser ab ihrer nächsten Anfrage abgemeldet. Meldet sie sich wieder an, gelten die Gruppen, die der Identity Provider dann sendet. Ihre API-Tokens bleiben, bis Sie sie unter API-Tokens widerrufen.",
    );
    expect(within(dialog).getByText("Das Beenden steht im Protokoll.")).toBeTruthy();
    // Everyone who signed in once, also without a direct role (Anna has none).
    const person = within(dialog).getByRole("combobox", { name: "Person" }) as HTMLSelectElement;
    expect([...person.options].map((option) => option.textContent)).toEqual([
      "Person wählen",
      "admin",
      "Anna Weber · anna@example.com",
      "Ben Krause",
    ]);
    // Without a person, nothing is sent.
    await user.click(within(dialog).getByRole("button", { name: "Sitzungen beenden" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Bitte eine Person wählen");
    expect(document.activeElement).toBe(person);
    expect(server.requests.filter((request) => request.method === "DELETE")).toEqual([]);

    await user.selectOptions(person, "Anna Weber · anna@example.com");
    expect(within(dialog).queryByText(/Ihre eigenen/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Sitzungen beenden" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      server.requests.filter((request) => request.method === "DELETE").map((r) => r.url),
    ).toEqual([`/api/v1/admin/users/${ANNA.id}/sessions`]);
    expect(
      (await within(panel()).findByText("2 Sitzungen von Anna Weber beendet.")).getAttribute(
        "role",
      ),
    ).toBe("status");

    answer = json(200, { ended: 0 });
    await user.click(screen.getByRole("button", { name: "Sitzungen beenden" }));
    const again = screen.getByRole("dialog", { name: "Sitzungen beenden" });
    await user.selectOptions(within(again).getByRole("combobox", { name: "Person" }), "Ben Krause");
    await user.click(within(again).getByRole("button", { name: "Sitzungen beenden" }));
    expect(await within(panel()).findByText("Ben Krause hatte keine offene Sitzung.")).toBeTruthy();
  });

  test.each([
    {
      locale: "de",
      mail: false,
      text: "Die Person wird in jedem Browser ab ihrer nächsten Anfrage abgemeldet. Meldet sie sich wieder an, gelten die Gruppen, die der Identity Provider dann sendet. Ihre API-Tokens bleiben, bis Sie sie unter API-Tokens widerrufen.",
    },
    {
      locale: "de",
      mail: true,
      text: "Die Person wird in jedem Browser ab ihrer nächsten Anfrage abgemeldet. Meldet sie sich wieder an, gelten die Gruppen, die der Identity Provider dann sendet. Ihre API-Tokens bleiben, bis Sie sie unter API-Tokens widerrufen. Die Person erhält bis zu ihrer nächsten Anmeldung keine Benachrichtigungs-E-Mails.",
    },
    {
      locale: "en",
      mail: false,
      text: "The person is signed out in every browser from their next request on. If they sign in again, the groups the identity provider sends then apply. Their API tokens stay until you revoke them under API tokens.",
    },
    {
      locale: "en",
      mail: true,
      text: "The person is signed out in every browser from their next request on. If they sign in again, the groups the identity provider sends then apply. Their API tokens stay until you revoke them under API tokens. They get no notification emails until their next sign-in.",
    },
  ] as const)(
    "'Sitzungen beenden' names the paused mails only while mail is configured ($locale, mail $mail)",
    async ({ locale, mail, text }) => {
      const { user } = await openPage({
        locale,
        session: session({ role: "admin", ...(mail ? { mail: true } : {}) }),
      });
      await screen.findByRole("table");
      const name = locale === "de" ? "Sitzungen beenden" : "End sessions";
      await user.click(screen.getByRole("button", { name }));
      const dialog = screen.getByRole("dialog", { name });
      // The dialog's description, as assistive technology reads it.
      const description = document.getElementById(dialog.getAttribute("aria-describedby") ?? "");
      expect(description?.textContent).toBe(text);
    },
  );

  test("ending one's own sessions warns; failures stay in the dialog", async () => {
    let answer: Response | undefined = apiErrorResponse(500, "internal_error");
    const { user } = await openPage({
      session: session({ role: "admin", user: { id: ADMIN.id, displayName: "admin" } }),
      server: assignmentServer(TWO, { endSessions: () => answer }),
    });
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Sitzungen beenden" }));
    const dialog = screen.getByRole("dialog", { name: "Sitzungen beenden" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Person" }), "admin");
    expect(
      within(dialog).getByText("Es sind Ihre eigenen: Sie werden auch hier abgemeldet."),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Sitzungen beenden" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Das hat nicht geklappt. Versuchen Sie es erneut.",
    );
    answer = apiErrorResponse(404, "not_found");
    await user.click(within(dialog).getByRole("button", { name: "Sitzungen beenden" }));
    expect(
      await within(dialog).findByText("Diese Person gibt es nicht mehr. Laden Sie die Seite neu."),
    ).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Sitzungen beenden" })).toBeTruthy();
  });

  test("an assigned role ends after the session reload: it may change the admin's own role", async () => {
    const { user, queryClient, fetchMock } = await openPage();
    await screen.findByRole("table");
    await queriesSettled(queryClient);
    const identity = holdRequest(fetchMock, "/api/v1/identity");

    const dialog = await openAssign(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Person" }),
      "Anna Weber · anna@example.com",
    );
    await user.click(within(dialog).getByRole("button", { name: "Zuweisen" }));
    // The POST has answered and the session reloads: the dialog stays pending until it is back.
    await until(() => identity.requested);
    expect(screen.getByRole("dialog", { name: "Rolle zuweisen" })).toBe(dialog);
    const assign = within(dialog).getByRole("button", { name: "Zuweisen" }) as HTMLButtonElement;
    expect(assign.disabled).toBe(true);

    identity.release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await within(panel()).findByText(/^Anna Weber hat jetzt die Rolle/)).toBeTruthy();
  });

  test("ending someone else's sessions ends on the answer; the session reloads behind it", async () => {
    const { user, queryClient, fetchMock } = await openPage({
      server: assignmentServer(TWO, { endSessions: () => json(200, { ended: 2 }) }),
    });
    await screen.findByRole("table");
    await queriesSettled(queryClient);
    const identity = holdRequest(fetchMock, "/api/v1/identity");

    await user.click(screen.getByRole("button", { name: "Sitzungen beenden" }));
    const dialog = screen.getByRole("dialog", { name: "Sitzungen beenden" });
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Person" }),
      "Anna Weber · anna@example.com",
    );
    await user.click(within(dialog).getByRole("button", { name: "Sitzungen beenden" }));
    expect(await within(panel()).findByText("2 Sitzungen von Anna Weber beendet.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await until(() => identity.requested);
    expect(queryClient.isFetching({ queryKey: sessionQuery.queryKey })).toBe(1);
    identity.release();
    await queriesSettled(queryClient);
  });

  test("ending one's own sessions ends after the session reload, which signs the admin out", async () => {
    const { user, queryClient, fetchMock } = await openPage({
      session: session({ role: "admin", user: { id: ADMIN.id, displayName: "admin" } }),
    });
    await screen.findByRole("table");
    await queriesSettled(queryClient);
    const identity = holdRequest(fetchMock, "/api/v1/identity");

    await user.click(screen.getByRole("button", { name: "Sitzungen beenden" }));
    const dialog = screen.getByRole("dialog", { name: "Sitzungen beenden" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Person" }), "admin");
    await user.click(within(dialog).getByRole("button", { name: "Sitzungen beenden" }));
    // The DELETE has answered and the session reloads: the dialog stays pending until it is back.
    await until(() => identity.requested);
    expect(screen.getByRole("dialog", { name: "Sitzungen beenden" })).toBe(dialog);
    const end = within(dialog).getByRole("button", {
      name: "Sitzungen beenden",
    }) as HTMLButtonElement;
    expect(end.disabled).toBe(true);
    expect(screen.queryByText(/Sitzung von admin beendet/)).toBeNull();

    identity.release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("shows the load error with a retry", async () => {
    let fail = true;
    const { user } = await openPage({
      server: assignmentServer(TWO, {
        list: () => (fail ? apiErrorResponse(500, "internal_error") : undefined),
      }),
    });
    expect((await within(panel()).findByRole("alert")).textContent).toBe(
      "Die Zuweisungen konnten nicht geladen werden.",
    );
    fail = false;
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  test.each([
    ["de", "Gast der öffentlichen Demo"],
    ["en", "Public demo visitor"],
  ] as const)(
    "the public demo's visitor is named in the UI language (%s)",
    async (locale, name) => {
      const VISITOR: AdminUser = {
        id: UUID(9),
        displayName: "Public demo visitor",
        email: null,
        lastLoginAt: LOGIN,
        local: false,
        visitor: true,
      };
      await openPage({
        locale,
        server: assignmentServer(TWO, {
          list: () =>
            json(200, {
              assignments: [...TWO, assignment(9, VISITOR, "viewer")],
              users: [...USERS, VISITOR],
            }),
        }),
      });
      await screen.findByRole("table");
      // Sorted by the shown name; the cell also names the last sign-in.
      expect(rows()[2]?.[0]?.startsWith(name)).toBe(true);
    },
  );

  test("the status line after assigning the visitor a role names it in the UI language", async () => {
    const VISITOR: AdminUser = {
      id: UUID(9),
      displayName: "Public demo visitor",
      email: null,
      lastLoginAt: LOGIN,
      local: false,
      visitor: true,
    };
    const { user } = await openPage({
      server: assignmentServer(TWO, {
        list: () => json(200, { assignments: TWO, users: [...USERS, VISITOR] }),
        // The create answer names the visitor as the server stores it.
        create: () => json(201, assignment(9, VISITOR, "viewer")),
      }),
    });
    await screen.findByRole("table");
    const dialog = await openAssign(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Person" }),
      "Gast der öffentlichen Demo",
    );
    await user.click(within(dialog).getByRole("button", { name: "Zuweisen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await within(panel()).findByText(
        "Gast der öffentlichen Demo hat jetzt die Rolle Betrachter.",
      ),
    ).toBeTruthy();
  });

  test("English", async () => {
    await openPage({ locale: "en" });
    await screen.findByRole("table");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Direct roles");
    expect(screen.getByRole("button", { name: "Assign role" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "End sessions" })).toBeTruthy();
    expect(screen.getByText("local admin")).toBeTruthy();
    const note = screen.getByText("Someone is leaving the company?").closest("[role=note]");
    expect(note?.textContent).toBe(
      "Someone is leaving the company? Remove their direct roles here, sign them out everywhere with “End sessions” and revoke all their tokens under API tokens. Also remove or disable them in the identity provider: ending sessions alone does not stop a new sign-in.",
    );
  });

  test.each(["viewer", "keyuser", "expert"] as const)(
    "a %s gets the note and the assignments are not asked for",
    async (role) => {
      const { server } = await openPage({ role });
      expect(screen.getByText("Nur für Administratoren.")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Zuweisungen" })).toBeNull();
      expect(server.requests).toEqual([]);
    },
  );

  test("the palette and the tabs lead to the direct roles", async () => {
    const server = assignmentServer(TWO);
    const { user, router } = await renderApp({
      session: session({ role: "admin" }),
      routes: (request) =>
        server.routes(request) ??
        (request.url === "/api/v1/admin/role-mappings" ? json(200, { mappings: [] }) : undefined),
    });
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
    await user.click(within(palette).getByRole("option", { name: /Direkte Rollen/ }));
    await waitFor(() => expect(currentPath(router)).toBe(URL));
    await screen.findByRole("table");

    const tabs = screen.getByRole("navigation", { name: "Administration" });
    await user.click(within(tabs).getByRole("link", { name: "Rollen-Zuordnung" }));
    await waitFor(() => expect(currentPath(router)).toBe("/admin/role-mappings"));
    await user.click(
      within(screen.getByRole("navigation", { name: "Administration" })).getByRole("link", {
        name: "Direkte Rollen",
      }),
    );
    await waitFor(() => expect(currentPath(router)).toBe(URL));
  });
});
