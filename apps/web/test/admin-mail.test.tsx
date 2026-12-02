import type { MailStatusResponse, TestMailResponse } from "@c4visual/api-contract";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { formatDateTime } from "../src/features/account/api-tokens";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

// Administration → "E-Mail" (ADR-0036): each state (off, ready, delivered, failing),
// "Testmail an mich senden" with its three outcomes, the admin-only note, de and en. The page
// shows the SMTP host and the sender, never a login or someone's address.

const URL = "/admin/mail";
const STATUS = "/api/v1/admin/mail";
const TEST = "/api/v1/admin/mail/test";

function status(overrides: Partial<MailStatusResponse> = {}): MailStatusResponse {
  return {
    state: "ok",
    configured: true,
    missing: [],
    host: "mail.example.com:587",
    from: "C4visual <c4visual@example.com>",
    publicUrl: "https://c4visual.example.com",
    queued: 2,
    lastSuccessAt: "2026-11-14T08:15:04.000Z",
    lastError: null,
    recipientAddress: true,
    ...overrides,
  };
}

const OFF = status({
  state: "off",
  configured: false,
  missing: ["C4V_SMTP_URL", "C4V_MAIL_FROM"],
  host: null,
  from: null,
  queued: 0,
  lastSuccessAt: null,
});

function server(initial: MailStatusResponse, test: TestMailResponse | number) {
  const requests: ApiRequest[] = [];
  const routes = (request: ApiRequest) => {
    if (request.url !== STATUS && request.url !== TEST) return undefined;
    requests.push(request);
    if (request.method === "GET" && request.url === STATUS) return json(200, initial);
    if (request.method === "POST" && request.url === TEST) {
      return typeof test === "number"
        ? apiErrorResponse(test, test === 409 ? "conflict" : "internal_error")
        : json(200, test);
    }
    return undefined;
  };
  return { routes, requests };
}

async function openPage(
  initial: MailStatusResponse,
  options: { locale?: "de" | "en"; test?: TestMailResponse | number } = {},
) {
  const api = server(initial, options.test ?? { sent: true, error: null });
  const rendered = await renderApp({
    url: URL,
    session: session({ role: "admin", mail: initial.configured }),
    routes: api.routes,
    ...(options.locale ? { locale: options.locale } : {}),
  });
  await screen.findByRole("heading", { level: 2, name: "Status" });
  await queriesSettled(rendered.queryClient);
  return { ...rendered, api };
}

/** The value next to a label of the status panel. */
function fact(label: string): HTMLElement {
  const term = screen.getByText(label, { selector: "dt" });
  const value = term.nextElementSibling;
  if (!(value instanceof HTMLElement)) throw new Error(`no value for ${label}`);
  return value;
}

describe("Administration · E-Mail", () => {
  test("off: names the variables to set, links the guide and offers no test mail", async () => {
    const { api } = await openPage(OFF);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("E-Mail");
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(within(tabs).getByRole("link", { name: "E-Mail" }).getAttribute("aria-current")).toBe(
      "page",
    );
    const note = screen.getByText("E-Mail ist aus.").closest("[role=status]");
    expect(note?.textContent).toContain(
      "Setzen Sie in der Umgebung des Servers C4V_SMTP_URL (oder C4V_SMTP_URL_FILE) und C4V_MAIL_FROM und starten Sie ihn neu.",
    );
    // The installed help in the reader's language, in a new tab.
    const guide = screen.getByRole("link", { name: "Anleitung" });
    expect(guide.getAttribute("href")).toBe("/help/de/operate/email-notifications");
    expect(guide.getAttribute("target")).toBe("_blank");
    expect(guide.getAttribute("rel")).toBe("noopener noreferrer");
    expect(within(fact("Zustand")).getByText("Aus")).toBeTruthy();
    expect(fact("SMTP-Server").textContent).toBe("nicht gesetzt");
    expect(fact("Absender").textContent).toBe("nicht gesetzt");
    expect(fact("Letzter Erfolg").textContent).toBe("noch keiner seit dem Start");
    expect(screen.queryByRole("button", { name: "Testmail an mich senden" })).toBeNull();
    expect(api.requests.map((request) => request.method)).toEqual(["GET"]);
  });

  test("off with only the sender missing names only that variable", async () => {
    await openPage({ ...OFF, host: "mail.example.com:587", missing: ["C4V_MAIL_FROM"] });
    const note = screen.getByText("E-Mail ist aus.").closest("[role=status]");
    expect(note?.textContent).toContain("Es fehlt C4V_MAIL_FROM");
    expect(note?.textContent).not.toContain("C4V_SMTP_URL");
    expect(fact("SMTP-Server").textContent).toBe("mail.example.com:587");
  });

  test("delivered: the server, the sender, the link base, what waits and the last success", async () => {
    await openPage(status());
    expect(within(fact("Zustand")).getByText("Zugestellt")).toBeTruthy();
    expect(fact("SMTP-Server").textContent).toBe("mail.example.com:587");
    expect(fact("Absender").textContent).toBe("C4visual <c4visual@example.com>");
    expect(fact("Links beginnen mit").textContent).toBe("https://c4visual.example.com");
    expect(fact("Wartend").textContent).toBe("2 Benachrichtigungen");
    expect(fact("Letzter Erfolg").textContent).toBe(
      formatDateTime("de", "2026-11-14T08:15:04.000Z"),
    );
    expect(screen.queryByText(/schlägt fehl/)).toBeNull();
    expect(
      screen.getByText(/Jede Person schaltet sie unter Konto → Benachrichtigungen ab\./),
    ).toBeTruthy();
  });

  test("ready and one waiting notification read in the singular", async () => {
    await openPage(status({ state: "idle", queued: 1, lastSuccessAt: null }));
    expect(within(fact("Zustand")).getByText("Bereit")).toBeTruthy();
    expect(fact("Wartend").textContent).toBe("1 Benachrichtigung");
  });

  test("failing: since when and the server's sanitised message", async () => {
    await openPage(
      status({
        state: "failing",
        lastError: {
          message: "535 5.7.8 authentication failed",
          since: "2026-11-14T07:00:00.000Z",
        },
      }),
    );
    expect(within(fact("Zustand")).getByText("Fehlgeschlagen")).toBeTruthy();
    const note = screen.getByText("Der Versand schlägt fehl").parentElement;
    expect(note?.textContent).toBe(
      `Der Versand schlägt fehl, seit ${formatDateTime("de", "2026-11-14T07:00:00.000Z")}. C4visual versucht es 24 Stunden lang von selbst wieder.`,
    );
    expect(note?.querySelector("time")?.getAttribute("datetime")).toBe("2026-11-14T07:00:00.000Z");
    expect(screen.getByText("535 5.7.8 authentication failed")).toBeTruthy();
  });

  test("Testmail an mich senden posts once without a body and says it was sent", async () => {
    const { api, user } = await openPage(status());
    await user.click(screen.getByRole("button", { name: "Testmail an mich senden" }));
    expect(
      await screen.findByText("Testmail gesendet. Sehen Sie in Ihrem Postfach nach."),
    ).toBeTruthy();
    const posts = api.requests.filter((request) => request.method === "POST");
    expect(posts).toEqual([{ method: "POST", url: TEST, body: undefined }]);
  });

  test("a test mail the SMTP server refused shows its message", async () => {
    const { user } = await openPage(status(), {
      test: { sent: false, error: "454 4.7.0 TLS not available" },
    });
    await user.click(screen.getByRole("button", { name: "Testmail an mich senden" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "Der SMTP-Server hat die Testmail nicht angenommen:454 4.7.0 TLS not available",
    );
    expect(screen.queryByText(/Testmail gesendet/)).toBeNull();
  });

  test("a failed request says so; a conflict says mail is off or the address is missing", async () => {
    const failed = await openPage(status(), { test: 500 });
    await failed.user.click(screen.getByRole("button", { name: "Testmail an mich senden" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Das hat nicht geklappt. Versuchen Sie es erneut.",
    );
    failed.unmount();

    const conflict = await openPage(status(), { test: 409 });
    await conflict.user.click(screen.getByRole("button", { name: "Testmail an mich senden" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "E-Mail ist aus, oder Ihr Konto hat keine E-Mail-Adresse.",
    );
  });

  test("an admin without an address: a note, and the button is disabled", async () => {
    await openPage(status({ recipientAddress: false }));
    expect(screen.getByText(/Ihr Konto hat keine E-Mail-Adresse aus der Anmeldung/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Testmail an mich senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  test("English: the page's own words", async () => {
    await openPage(status({ state: "idle", lastSuccessAt: null }), { locale: "en" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Email");
    expect(within(fact("State")).getByText("Ready")).toBeTruthy();
    expect(fact("Waiting").textContent).toBe("2 notifications");
    expect(fact("Last success").textContent).toBe("none since the start");
    expect(screen.getByRole("button", { name: "Send me a test email" })).toBeTruthy();
  });

  test("a non-admin gets the admin-only note and fetches nothing", async () => {
    const api = server(status(), { sent: true, error: null });
    await renderApp({ url: URL, session: session({ role: "expert" }), routes: api.routes });
    expect(await screen.findByText(/Nur für Administratoren\./)).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: "Status" })).toBeNull();
    expect(api.requests).toEqual([]);
  });
});
