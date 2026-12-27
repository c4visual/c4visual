import type { MyMailResponse, Session, UserPreferences } from "@c4visual/api-contract";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

// Konto → "Benachrichtigungen" (ADR-0036): one switch per kind of mail, on unless the user
// turned it off, stored with the user's other preferences; the reviewers' switch only for Experts
// and admins; what the page says while the server sends no mails or the account has no address;
// the account menu's entry only while mail is configured; de and en.

const URL = "/account/notifications";
const MINE = "/api/v1/me/mail";
const ADDRESS = "dirk.mertens@example.com";

async function openPage(
  options: {
    role?: Session["role"];
    mail?: MyMailResponse | number;
    preferences?: UserPreferences;
    locale?: "de" | "en";
  } = {},
) {
  const mail = options.mail ?? { configured: true, address: ADDRESS, interviewConsent: false };
  const requests: ApiRequest[] = [];
  const rendered = await renderApp({
    // An account without a role has the page in the participant shell (`/account` needs a role).
    url: options.role === null ? "/interviews/notifications" : URL,
    session: session({
      role: options.role === undefined ? "expert" : options.role,
      mail: typeof mail === "number" ? true : mail.configured,
    }),
    preferences: options.preferences ?? {},
    routes: (request) => {
      if (request.url !== MINE) return undefined;
      requests.push(request);
      return typeof mail === "number"
        ? json(mail, { code: "internal_error", message: "" })
        : json(200, mail);
    },
    ...(options.locale ? { locale: options.locale } : {}),
  });
  await screen.findByRole("heading", {
    level: 2,
    name: options.locale === "en" ? "Email" : "E-Mail",
  });
  await queriesSettled(rendered.queryClient);
  return { ...rendered, requests };
}

const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;

describe("Konto · Benachrichtigungen", () => {
  test("both switches are on by default, with the address the mails go to", async () => {
    await openPage();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Benachrichtigungen");
    expect(screen.getByText(/Konto · Dirk Mertens/)).toBeTruthy();
    expect(screen.getByText(ADDRESS).closest("p")?.textContent).toBe(
      `E-Mails gehen an ${ADDRESS}, die Adresse aus Ihrer Anmeldung.`,
    );
    expect(box("Prüfanfragen").checked).toBe(true);
    expect(box("Aktivität zu meinen Vorschlägen").checked).toBe(true);
    expect(screen.getByText(/höchstens eine E-Mail je Vorschlag in 10 Minuten/)).toBeTruthy();
    // Each switch says what it covers.
    expect(box("Prüfanfragen").getAttribute("aria-describedby")).toBe(
      screen.getByText(/Ein neuer Vorschlag wartet auf Prüfung/).id,
    );
  });

  test("turning a switch off stores false beside the other preferences; on again drops the field", async () => {
    const { user, storedPreferences } = await openPage({
      preferences: { audience: "expert", locale: "de" },
    });
    await user.click(box("Aktivität zu meinen Vorschlägen"));
    await waitFor(() =>
      expect(storedPreferences()).toEqual({
        audience: "expert",
        locale: "de",
        mailActivity: false,
      }),
    );
    expect(await screen.findByText("Gespeichert.")).toBeTruthy();
    expect(box("Aktivität zu meinen Vorschlägen").checked).toBe(false);
    expect(box("Prüfanfragen").checked).toBe(true);

    await user.click(box("Aktivität zu meinen Vorschlägen"));
    await waitFor(() => expect(storedPreferences()).toEqual({ audience: "expert", locale: "de" }));
    expect(box("Aktivität zu meinen Vorschlägen").checked).toBe(true);
  });

  test("a switch turned after another tab changed the preferences keeps that change", async () => {
    const { user, storedPreferences } = await openPage({
      preferences: { audience: "expert", mailReview: true },
    });
    // Another tab turns the review mails off; this page's read is younger than its staleTime.
    await fetch("/api/v1/me/preferences", {
      method: "PUT",
      body: JSON.stringify({ audience: "expert", mailReview: false }),
    });

    await user.click(box("Aktivität zu meinen Vorschlägen"));

    await waitFor(() =>
      expect(storedPreferences()).toEqual({
        audience: "expert",
        mailReview: false,
        mailActivity: false,
      }),
    );
  });

  test("a stored opt-out shows as off", async () => {
    await openPage({ preferences: { mailReview: false } });
    expect(box("Prüfanfragen").checked).toBe(false);
    expect(box("Aktivität zu meinen Vorschlägen").checked).toBe(true);
  });

  test("a KeyUser turns off the mails about documents to approve and the weekly summary (#573)", async () => {
    const { user, storedPreferences } = await openPage({ role: "keyuser" });
    await user.click(box("Prüfanfragen"));
    await waitFor(() => expect(storedPreferences()).toMatchObject({ mailReview: false }));
  });

  test.each([["viewer"], [null]] as const)(
    "role %s has no reviewers' switch, only the one for their own proposals",
    async (role) => {
      // Without a role, only with the consent beside an interview's data notice.
      await openPage({
        role,
        mail: { configured: true, address: ADDRESS, interviewConsent: role === null },
      });
      expect(screen.queryByRole("checkbox", { name: "Prüfanfragen" })).toBeNull();
      expect(box("Aktivität zu meinen Vorschlägen").checked).toBe(true);
    },
  );

  test.each([
    [
      "de",
      "Aktivität zu meinen Vorschlägen",
      "Eine Rückfrage zu Ihrem Vorschlag aus dem Interview.",
    ],
    ["en", "Activity on my proposals", "Requested changes on your proposal from the interview."],
  ] as const)(
    "a participant without a role (%s) is promised only the mail the server sends: the Rückfrage",
    async (locale, name, hint) => {
      await openPage({
        role: null,
        locale,
        mail: { configured: true, address: ADDRESS, interviewConsent: true },
      });
      const describedBy = box(name).getAttribute("aria-describedby") ?? "";
      expect(document.getElementById(describedBy)?.textContent).toBe(hint);
    },
  );

  test("an account with a role reads every kind of activity mail", async () => {
    await openPage({ role: "keyuser" });
    const describedBy = box("Aktivität zu meinen Vorschlägen").getAttribute("aria-describedby");
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe(
      "Eine Rückfrage, ein Kommentar, die Übernahme, die Ablehnung oder eine Aktualisierung Ihres Vorschlags; für Experten und Admins auch geplante Wertstrom-Bewertungen.",
    );
  });

  test("a participant without a role who agreed to no mail: the page says so, no switch", async () => {
    await openPage({ role: null });
    expect(
      screen.getByText(
        "Sie haben beim Interview keinen E-Mails zugestimmt. Deshalb schickt C4visual Ihnen keine E-Mails; Neuigkeiten zu Ihrem Vorschlag sehen Sie in der App.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  test("a participant with a role keeps the switch for their other proposals without the consent", async () => {
    await openPage({ role: "keyuser" });
    expect(box("Aktivität zu meinen Vorschlägen").checked).toBe(true);
    expect(screen.queryByText(/keinen E-Mails zugestimmt/)).toBeNull();
  });

  test("mail not configured: the page says so and shows no switch", async () => {
    await openPage({ mail: { configured: false, address: ADDRESS, interviewConsent: false } });
    expect(
      screen.getByText(/E-Mail-Benachrichtigungen sind auf diesem Server nicht eingerichtet\./),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  test("no address from sign-in: the page says that no mail arrives", async () => {
    await openPage({ mail: { configured: true, address: null, interviewConsent: false } });
    expect(screen.getByText(/Ihr Konto hat keine E-Mail-Adresse aus der Anmeldung\./)).toBeTruthy();
    expect(box("Aktivität zu meinen Vorschlägen")).toBeTruthy();
  });

  test("a failed load offers a retry", async () => {
    await openPage({ mail: 500 });
    expect(screen.getByRole("alert").textContent).toBe(
      "Die Einstellungen konnten nicht geladen werden.",
    );
    expect(screen.getByRole("button", { name: "Erneut versuchen" })).toBeTruthy();
  });

  test("English: the page's own words", async () => {
    await openPage({ locale: "en" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Notifications");
    expect(box("Review requests").checked).toBe(true);
    expect(box("Activity on my proposals").checked).toBe(true);
  });

  test("English: no mail agreed in the interview", async () => {
    await openPage({ role: null, locale: "en" });
    expect(screen.getByText(/You did not agree to emails in your interview./)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("the account menu", () => {
  test("offers Benachrichtigungen only while the server sends mails", async () => {
    const on = await openPage();
    await on.user.click(screen.getByRole("button", { name: "DM – Angemeldet als Dirk Mertens" }));
    expect(
      (await screen.findByRole("menuitem", { name: "Benachrichtigungen" })).getAttribute("href"),
    ).toBe("/account/notifications");
    on.unmount();

    const off = await openPage({
      mail: { configured: false, address: null, interviewConsent: false },
    });
    await off.user.click(screen.getByRole("button", { name: "DM – Angemeldet als Dirk Mertens" }));
    await screen.findByRole("menuitem", { name: "API-Tokens" });
    expect(screen.queryByRole("menuitem", { name: "Benachrichtigungen" })).toBeNull();
  });
});
