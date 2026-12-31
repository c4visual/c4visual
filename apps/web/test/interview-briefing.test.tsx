import type {
  AiSettingsResponse,
  InterviewBriefingResponse,
  InterviewBriefingVersion,
  InterviewBriefingVersionSummary,
  UpdateInterviewBriefingRequest,
} from "@c4visual/api-contract";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  json,
  renderApp,
  session,
  withLostAnswers,
} from "./helpers";
import { holds, queriesSettled, shown } from "./settle";

// Administration · KI-Assistent · Projektbriefing (ADR-0017, 2026-11-16): the briefing, the
// department notes, upload, save, reset and the version history with view and restore. Fictional
// data; no provider is involved.

const URL = "/admin/ai-settings";
const API = "/api/v1/admin/ai";
const BRIEFING = `${API}/briefing`;
const ERIKA = {
  id: "6f1d1c4e-8a52-4f53-9b4e-2f7c2f9c1a10",
  displayName: "Erika Admin",
  deleted: false,
};
const GONE = { id: null, displayName: null, deleted: true };

const SETTINGS: AiSettingsResponse = {
  settings: {
    enabled: true,
    model: "claude-configured-model",
    effort: "medium",
    interviewTokenLimit: 200_000,
    monthlyTokenLimit: 2_000_000,
    reportTokenLimit: 200_000,
    reportMonthlyTokenLimit: 5_000_000,
    documentDraftsEnabled: false,
    processDraftsEnabled: false,
    draftTokenLimit: 300000,
    draftMonthlyTokenLimit: 10000000,
    maxOutputTokens: 8192,
    retention: {
      invitationExpiryDays: 14,
      activeInactivityDays: 7,
      pausedInactivityDays: 30,
      activeAbsoluteExpiryDays: 90,
      pausedAbsoluteExpiryDays: 90,
      cancelledCleanupDays: 30,
      expiredCleanupDays: 30,
      abandonedCleanupDays: 30,
      closedProposalTranscriptDays: 90,
    },
  },
  keyConfigured: true,
  aiAvailable: true,
  availability: "available",
  usage: { month: "2026-11", consumedTokens: 0, reservedTokens: 0 },
  dataNotice: {
    version: "8",
    provider: "Anthropic",
    fields: ["answers", "project-briefing"],
    retention: {
      invitationExpiryDays: 14,
      activeInactivityDays: 7,
      pausedInactivityDays: 30,
      activeAbsoluteExpiryDays: 90,
      pausedAbsoluteExpiryDays: 90,
      cancelledCleanupDays: 30,
      expiredCleanupDays: 30,
      abandonedCleanupDays: 30,
      closedProposalTranscriptDays: 90,
    },
  },
};

function version(
  number: number,
  text: string,
  notes: InterviewBriefingVersion["departmentNotes"],
  extra: Partial<InterviewBriefingVersionSummary> = {},
): InterviewBriefingVersion {
  return {
    version: number,
    at: `2026-11-1${number}T09:30:00.000Z`,
    author: ERIKA,
    action: "save",
    restoredFrom: null,
    briefingBytes: new TextEncoder().encode(text).length,
    noteCount: notes.length,
    briefing: text,
    departmentNotes: notes,
    ...extra,
  };
}
const summary = ({ briefing: _b, departmentNotes: _n, ...rest }: InterviewBriefingVersion) => rest;

const V1 = version(1, "# Projekt Nordlicht\nErste Fassung.", []);
const V2 = version(2, "# Projekt Nordlicht\nZweite Fassung.", [], {
  action: "restore",
  restoredFrom: 1,
  author: GONE,
});
const V3 = version(3, "# Projekt Nordlicht\nDie ersten 100 Tage nach der Übernahme.", [
  { department: "org:alt", note: "Abteilung aus dem alten Stand" },
  { department: "org:einkauf", note: "Lieferantenbewertung und Excel-Listen" },
]);

function briefingServer(options: { readonly failWrite?: boolean } = {}) {
  const kept = new Map([V1, V2, V3].map((item) => [item.version, item]));
  let current: InterviewBriefingVersion | null = V3;
  const requests: ApiRequest[] = [];
  const state = (): InterviewBriefingResponse => ({
    current,
    versions: [...kept.values()].reverse().map(summary),
  });
  const add = (
    briefing: string,
    notes: InterviewBriefingVersion["departmentNotes"],
    extra: Partial<InterviewBriefingVersionSummary>,
  ) => {
    current = version(kept.size + 1, briefing, notes, extra);
    kept.set(current.version, current);
    return json(200, state());
  };
  /** What fails from now on: the writes, the briefing's reload. */
  const failing = { write: options.failWrite ?? false, read: false };
  const routes = (request: ApiRequest) => {
    if (request.url === API && request.method === "GET") return json(200, SETTINGS);
    if (!request.url.startsWith(BRIEFING)) return undefined;
    requests.push(request);
    if (request.method !== "GET" && failing.write) return apiErrorResponse(500, "internal_error");
    if (request.method === "GET" && request.url === BRIEFING && failing.read)
      return apiErrorResponse(500, "internal_error");
    if (request.url === BRIEFING) {
      if (request.method === "GET") return json(200, state());
      if (request.method === "PUT") {
        const body = request.body as UpdateInterviewBriefingRequest;
        // As the server: a save edited from another version than the current one is refused.
        if (body.baseVersion !== undefined && body.baseVersion !== (current?.version ?? null))
          return apiErrorResponse(409, "conflict");
        return add(body.briefing, body.departmentNotes, {});
      }
      if (request.method === "DELETE") return add("", [], { action: "reset" });
    }
    const match = /\/versions\/(\d+)(\/restore)?$/.exec(request.url);
    const found = match ? kept.get(Number(match[1])) : undefined;
    if (found === undefined) return apiErrorResponse(404, "not_found");
    if (match?.[2] && request.method === "POST")
      return add(found.briefing, found.departmentNotes, {
        action: "restore",
        restoredFrom: found.version,
      });
    if (request.method === "GET") return json(200, found);
    return undefined;
  };
  return {
    routes,
    requests,
    failing,
    /** Another admin saves meanwhile. */
    saveElsewhere: (briefing: string, notes: InterviewBriefingVersion["departmentNotes"]) => {
      add(briefing, notes, {});
    },
    writes: () => requests.filter((item) => item.method !== "GET"),
  };
}

async function openPage(
  options: {
    readonly locale?: "de" | "en";
    readonly failWrite?: boolean;
    /** The writes come in, and a proxy answers in the server's place. */
    readonly losesAnswers?: boolean;
    /** What happens on the server right after a write. */
    readonly afterWrite?: (server: ReturnType<typeof briefingServer>) => void;
    role?: "admin" | "expert";
    /** `main` is the empty repository. */
    readonly noMain?: boolean;
    /** `main` cannot be read (500). */
    readonly mainFails?: boolean;
  } = {},
) {
  const server = briefingServer(options);
  const routes: typeof server.routes = (request) => {
    const answer = server.routes(request);
    if (request.method === "PUT") options.afterWrite?.(server);
    return answer;
  };
  const app = await renderApp({
    url: URL,
    locale: options.locale,
    session: session({ role: options.role ?? "admin" }),
    workspace: options.noMain
      ? "ref_not_found"
      : options.mainFails
        ? "internal_error"
        : { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: options.losesAnswers ? withLostAnswers(routes) : routes,
  });
  await queriesSettled(app.queryClient);
  return { ...app, server };
}

function briefingField(name = "Briefing (Markdown oder Text)") {
  return screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
}
function fileInput() {
  const input = document.querySelector<HTMLInputElement>("input[data-briefing-file]");
  if (input === null) throw new Error("No briefing file input");
  return input;
}

describe("the project briefing on Administration · KI-Assistent", () => {
  describe("a save whose answer got lost (#1020)", () => {
    const UNKNOWN = /^Ob das angekommen ist, ist nicht bekannt/;
    const OVERTAKEN = /^Ein anderer Admin hat das Projektbriefing inzwischen gespeichert/;
    const save = (user: Awaited<ReturnType<typeof openPage>>["user"]) =>
      user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    const bases = (server: Awaited<ReturnType<typeof openPage>>["server"]) =>
      server.writes().map(({ body }) => (body as UpdateInterviewBriefingRequest).baseVersion);

    test("it came in: the page says so, and the next save starts from it", async () => {
      const { user, server } = await openPage({ losesAnswers: true });
      await user.type(briefingField(), " Eins.");
      await save(user);
      expect(await screen.findByText("Projektbriefing gespeichert.")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      await user.type(briefingField(), " Zwei.");
      await save(user);
      expect(await screen.findByText("Projektbriefing gespeichert.")).toBeTruthy();
      expect(bases(server)).toEqual([3, 4]);
      expect(briefingField().value).toBe(`${V3.briefing} Eins. Zwei.`);
    });

    test("it was refused, since another admin had been faster: that is said before the next save replaces it", async () => {
      const { user, server } = await openPage({ losesAnswers: true });
      server.saveElsewhere("Von der Kollegin.", []);
      await user.type(briefingField(), " Eins.");
      await save(user);
      expect(await screen.findByText(OVERTAKEN)).toBeTruthy();
      expect(briefingField().value).toBe(`${V3.briefing} Eins.`);
      // Whoever goes on typing has read it.
      await user.type(briefingField(), " Zwei.");
      expect(screen.queryByText(OVERTAKEN)).toBeNull();
    });

    test("it came in, and another admin saved after it", async () => {
      const { user, server } = await openPage({
        losesAnswers: true,
        afterWrite: (now) => now.saveElsewhere("Von der Kollegin.", []),
      });
      await user.type(briefingField(), " Eins.");
      await save(user);
      expect(await screen.findByText(OVERTAKEN)).toBeTruthy();
      expect(server.writes()).toHaveLength(1);
    });

    test("it did not come in, or nothing can be read: nobody knows, and the server still guards the next save", async () => {
      const { user, server, queryClient } = await openPage({ losesAnswers: true, failWrite: true });
      await user.type(briefingField(), " Eins.");
      await save(user);
      expect(await screen.findByText(UNKNOWN)).toBeTruthy();
      await queriesSettled(queryClient);
      expect(screen.getByText(UNKNOWN)).toBeTruthy();
      server.failing.read = true;
      await save(user);
      expect(await screen.findByText(UNKNOWN)).toBeTruthy();
      expect(bases(server)).toEqual([3, 3]);
    });
  });

  test("shows the current briefing, a note field per department of main and the history", async () => {
    await openPage();
    expect(screen.getByRole("heading", { level: 2, name: "Projektbriefing" })).toBeTruthy();
    expect(briefingField().value).toBe(V3.briefing);
    expect(screen.getByText(`${V3.briefingBytes} von 20.000 Bytes`)).toBeTruthy();
    expect(
      (
        screen.getByRole("textbox", {
          name: "Hinweis für Einkauf (Abteilung)",
        }) as HTMLTextAreaElement
      ).value,
    ).toBe("Lieferantenbewertung und Excel-Listen");
    // Without a note an entry offers „Hinweis hinzufügen“.
    expect(screen.queryByRole("textbox", { name: "Hinweis für Vertrieb (Abteilung)" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Hinweis hinzufügen: Vertrieb (Abteilung)" }),
    ).toBeTruthy();
    // A note of a department main no longer declares stays editable, named by its id.
    expect(
      (
        screen.getByRole("textbox", {
          name: "Hinweis für alt (nicht mehr im Hauptstand)",
        }) as HTMLTextAreaElement
      ).value,
    ).toBe("Abteilung aus dem alten Stand");
    // Nothing changed yet: nothing to save.
    expect(
      (screen.getByRole("button", { name: "Briefing speichern" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByRole("heading", { level: 2, name: "Versionen" })).toBeTruthy();
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(rows[1]?.textContent).toContain("aktuell");
    expect(rows[1]?.textContent).toContain("Erika Admin");
    expect(rows[1]?.textContent).toContain("gespeichert");
    expect(rows[1]?.textContent).toContain("2 Hinweise");
    expect(rows[2]?.textContent).toContain("aus Version 1 wiederhergestellt");
    expect(rows[2]?.textContent).toContain("Gelöschter Benutzer");
    expect(rows[3]?.textContent).toContain("0 Hinweise");
  });

  test("saves the briefing with its non-empty notes, sorted by department", async () => {
    const { user, server } = await openPage();
    await user.clear(briefingField());
    await user.click(briefingField());
    await user.paste("# Projekt Nordlicht\nNeue Fassung.");
    await user.click(
      screen.getByRole("button", { name: "Hinweis hinzufügen: Vertrieb (Abteilung)" }),
    );
    await holds(
      () =>
        document.activeElement ===
        screen.getByRole("textbox", { name: "Hinweis für Vertrieb (Abteilung)" }),
    );
    await user.paste("Angebote im CRM");
    await user.clear(
      screen.getByRole("textbox", { name: "Hinweis für alt (nicht mehr im Hauptstand)" }),
    );
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await shown(() => screen.queryByText("Projektbriefing gespeichert."));
    expect(server.writes()).toEqual([
      {
        method: "PUT",
        url: BRIEFING,
        body: {
          baseVersion: 3,
          briefing: "# Projekt Nordlicht\nNeue Fassung.",
          departmentNotes: [
            { department: "org:einkauf", note: "Lieferantenbewertung und Excel-Listen" },
            { department: "org:vertrieb", note: "Angebote im CRM" },
          ],
        },
      },
    ]);
    // The new version is current, the gone department's emptied note has left the form.
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(5);
    expect(screen.queryByRole("textbox", { name: /nicht mehr im Hauptstand/ })).toBeNull();
  });

  test("refuses a briefing over the limit at the field and sends nothing", async () => {
    const { user, server } = await openPage();
    fireEvent.change(briefingField(), { target: { value: "ä".repeat(10_001) } });
    expect(screen.getByText("20.002 von 20.000 Bytes")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    expect(screen.getByText("Zu lang: höchstens 20.000 Bytes.")).toBeTruthy();
    expect(briefingField().getAttribute("aria-invalid")).toBe("true");
    await holds(() => document.activeElement === briefingField());
    expect(server.writes()).toEqual([]);
  });

  test("a failed save keeps the draft and says so", async () => {
    const { user, server } = await openPage({ failWrite: true });
    await user.click(briefingField());
    await user.paste(" Ergänzung");
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await shown(() =>
      screen.queryByText(
        "Das Projektbriefing konnte nicht gespeichert werden. Ihre Eingaben bleiben erhalten.",
      ),
    );
    expect(briefingField().value).toBe(`${V3.briefing} Ergänzung`);
    expect(server.writes()).toHaveLength(1);
  });

  test("a .md file fills the field with LF line ends; other files are refused; nothing is saved", async () => {
    const { server } = await openPage();
    const load = (file: File) => fireEvent.change(fileInput(), { target: { files: [file] } });
    load(new File(["# Titel\r\nZeile zwei\r\n"], "briefing.md", { type: "text/markdown" }));
    await holds(() => briefingField().value === "# Titel\nZeile zwei\n");
    load(new File(["%PDF"], "briefing.pdf", { type: "application/pdf" }));
    await shown(() => screen.queryByText("Nur .md- oder .txt-Dateien lassen sich laden."));
    load(new File([new Uint8Array([0x41, 0xff, 0xfe, 0x42])], "kaputt.txt"));
    await shown(() => screen.queryByText("Die Datei ist kein gültiger UTF-8-Text."));
    load(new File(["a".repeat(20_001)], "lang.txt"));
    await shown(() => screen.queryByText("Die Datei ist größer als 20.000 Bytes."));
    expect(briefingField().value).toBe("# Titel\nZeile zwei\n");
    // A Windows file counts once its line ends are LF: 24.000 bytes on disk, 18.000 stored.
    load(new File(["ab\r\n".repeat(6000)], "windows.txt"));
    await holds(() => briefingField().value === "ab\n".repeat(6000));
    expect(screen.getByRole("button", { name: "Datei laden …" })).toBeTruthy();
    expect(server.writes()).toEqual([]);
  });

  test("reset asks first; going back sends nothing, confirming empties briefing and notes", async () => {
    const { user, server } = await openPage();
    await user.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    let dialog = await screen.findByRole("dialog", { name: "Projektbriefing zurücksetzen?" });
    await user.click(within(dialog).getByRole("button", { name: "Zurück" }));
    await holds(() => screen.queryByRole("dialog") === null);
    expect(server.writes()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    dialog = await screen.findByRole("dialog", { name: "Projektbriefing zurücksetzen?" });
    expect(dialog.querySelector(".border-t")).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Zurücksetzen" }));
    await shown(() => screen.queryByText("Projektbriefing zurückgesetzt."));
    expect(server.writes()).toEqual([{ method: "DELETE", url: BRIEFING, body: undefined }]);
    expect(briefingField().value).toBe("");
    expect(screen.queryByRole("textbox", { name: "Hinweis für Einkauf (Abteilung)" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Hinweis hinzufügen: Einkauf (Abteilung)" }),
    ).toBeTruthy();
    expect(within(screen.getByRole("table")).getAllByRole("row")[1]?.textContent).toContain(
      "zurückgesetzt",
    );
  });

  test("an older version opens read-only and can be restored; the current one cannot", async () => {
    const { user, server } = await openPage();
    await user.click(screen.getByRole("button", { name: "Version 3 ansehen" }));
    let dialog = await screen.findByRole("dialog", { name: "Projektbriefing · Version 3" });
    await shown(() => within(dialog).queryByText("Lieferantenbewertung und Excel-Listen"));
    // Each note by its element's name and kind; a gone one by its id.
    expect(within(dialog).getByText("Einkauf").nextElementSibling?.textContent).toBe("Abteilung");
    expect(within(dialog).getByText("alt").nextElementSibling?.textContent).toBe(
      "nicht mehr im Hauptstand",
    );
    expect(
      within(dialog).queryByRole("button", { name: "Diese Version wiederherstellen" }),
    ).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await holds(() => screen.queryByRole("dialog") === null);

    await user.click(screen.getByRole("button", { name: "Version 2 ansehen" }));
    dialog = await screen.findByRole("dialog", { name: "Projektbriefing · Version 2" });
    await shown(() => within(dialog).queryByText(/Zweite Fassung\./));
    expect(within(dialog).getByText("Keine Hinweise zur Organisation.")).toBeTruthy();
    expect(
      within(dialog).getByText(/aus Version 1 wiederhergestellt am .* von Gelöschter Benutzer/),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    await user.click(
      within(dialog).getByRole("button", { name: "Diese Version wiederherstellen" }),
    );
    await shown(() => screen.queryByText("Version 2 wiederhergestellt."));
    await holds(() => screen.queryByRole("dialog") === null);
    expect(server.writes()).toEqual([
      { method: "POST", url: `${BRIEFING}/versions/2/restore`, body: undefined },
    ]);
    expect(briefingField().value).toBe(V2.briefing);
    expect(within(screen.getByRole("table")).getAllByRole("row")[1]?.textContent).toContain(
      "aus Version 2 wiederhergestellt",
    );
  });

  test("a failed background reload keeps the form and the draft and offers another try", async () => {
    const { user, server, queryClient } = await openPage();
    await user.click(briefingField());
    await user.paste(" Ergänzung");
    server.failing.read = true;
    await queryClient.refetchQueries({ queryKey: ["admin", "interviewBriefing"], exact: true });
    await shown(() =>
      screen.queryByText(
        "Das Projektbriefing konnte nicht neu geladen werden. Ihre Eingaben bleiben erhalten.",
      ),
    );
    expect(briefingField().value).toBe(`${V3.briefing} Ergänzung`);
    server.failing.read = false;
    const panel = briefingField().closest("section") as HTMLElement;
    await user.click(within(panel).getByRole("button", { name: "Erneut versuchen" }));
    await holds(() => screen.queryByText(/konnte nicht neu geladen werden/) === null);
    expect(briefingField().value).toBe(`${V3.briefing} Ergänzung`);
  });

  test("a reload after a failed one brings another admin's texts into untouched fields only", async () => {
    const { user, server, queryClient } = await openPage();
    const note = (name: string) =>
      screen.getByRole("textbox", {
        name: `Hinweis für ${name} (Abteilung)`,
      }) as HTMLTextAreaElement;
    await user.click(
      screen.getByRole("button", { name: "Hinweis hinzufügen: Vertrieb (Abteilung)" }),
    );
    await user.click(note("Vertrieb"));
    await user.paste("Angebote im CRM");
    server.failing.read = true;
    await queryClient.refetchQueries({ queryKey: ["admin", "interviewBriefing"], exact: true });
    await shown(() => screen.queryByText(/konnte nicht neu geladen werden/));
    server.saveElsewhere("# Projekt Nordlicht\nFassung der Kollegin.", [
      { department: "org:einkauf", note: "Neue Einkaufsnotiz" },
    ]);
    server.failing.read = false;
    const panel = briefingField().closest("section") as HTMLElement;
    await user.click(within(panel).getByRole("button", { name: "Erneut versuchen" }));
    await holds(() => briefingField().value === "# Projekt Nordlicht\nFassung der Kollegin.");
    expect(note("Einkauf").value).toBe("Neue Einkaufsnotiz");
    // The admin's own note stays; the other admin's dropped note leaves the form.
    expect(note("Vertrieb").value).toBe("Angebote im CRM");
    expect(screen.queryByRole("textbox", { name: /nicht mehr im Hauptstand/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await shown(() => screen.queryByText("Projektbriefing gespeichert."));
    expect(server.writes().at(-1)?.body).toEqual({
      baseVersion: 4,
      briefing: "# Projekt Nordlicht\nFassung der Kollegin.",
      departmentNotes: [
        { department: "org:einkauf", note: "Neue Einkaufsnotiz" },
        { department: "org:vertrieb", note: "Angebote im CRM" },
      ],
    });
  });

  test("each failed action shows only its own error", async () => {
    const { user } = await openPage({ failWrite: true });
    const saveError =
      "Das Projektbriefing konnte nicht gespeichert werden. Ihre Eingaben bleiben erhalten.";
    const restoreError =
      "Die Version konnte nicht wiederhergestellt werden. Versuchen Sie es erneut.";
    await user.click(briefingField());
    await user.paste(" Ergänzung");
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await shown(() => screen.queryByText(saveError));

    // A version opened after a failed save shows no restore error, nor the save's.
    await user.click(screen.getByRole("button", { name: "Version 2 ansehen" }));
    let dialog = await screen.findByRole("dialog", { name: "Projektbriefing · Version 2" });
    await shown(() => within(dialog).queryByText(/Zweite Fassung\./));
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await user.click(
      within(dialog).getByRole("button", { name: "Diese Version wiederherstellen" }),
    );
    await shown(() => within(dialog).queryByText(restoreError));
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await holds(() => screen.queryByRole("dialog") === null);
    expect(screen.queryByText(restoreError)).toBeNull();
    expect(screen.queryByText(saveError)).toBeNull();

    // A failed reset shows in its dialog only, never as a save error once the dialog is gone.
    await user.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    dialog = await screen.findByRole("dialog", { name: "Projektbriefing zurücksetzen?" });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Zurücksetzen" }));
    await shown(() => within(dialog).queryByText(saveError));
    await user.click(within(dialog).getByRole("button", { name: "Zurück" }));
    await holds(() => screen.queryByRole("dialog") === null);
    expect(screen.queryByText(saveError)).toBeNull();
  });

  test("after a reset the focus goes to the status, since „Zurücksetzen“ is disabled", async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    const dialog = await screen.findByRole("dialog", { name: "Projektbriefing zurücksetzen?" });
    await user.click(within(dialog).getByRole("button", { name: "Zurücksetzen" }));
    const status = await shown(() => screen.queryByText("Projektbriefing zurückgesetzt."));
    await holds(() => screen.queryByRole("dialog") === null);
    await holds(() => document.activeElement === status);
    expect(
      (screen.getByRole("button", { name: "Zurücksetzen" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  test("speaks English", async () => {
    await openPage({ locale: "en" });
    expect(screen.getByRole("heading", { level: 2, name: "Project briefing" })).toBeTruthy();
    expect(briefingField("Briefing (Markdown or plain text)").value).toBe(V3.briefing);
    expect(screen.getByRole("textbox", { name: "Note for Einkauf (Department)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save briefing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Load file …" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Versions" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "View version 2" })).toBeTruthy();
    expect(
      screen.getByText(
        "A project briefing by the administration and the focus of the invitation (if set) that guide the questions",
      ),
    ).toBeTruthy();
  });

  test("a non-admin sees the admin-only state and fetches no briefing", async () => {
    const { fetchMock } = await openPage({ role: "expert" });
    await shown(() => screen.queryByText(/Nur für Administratoren/));
    expect(screen.queryByRole("heading", { name: "Projektbriefing" })).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith(BRIEFING))).toBe(false);
  });

  test("the notes follow main's org structure: company, legal entities, sites, nested departments", async () => {
    await openPage();
    const section = briefingField().closest("section") as HTMLElement;
    const entry = (name: string) => {
      const [heading] = within(section).getAllByRole("heading", { level: 4, name });
      return heading?.closest("[data-org-entry]") as HTMLElement;
    };
    const parentEntry = (name: string) =>
      entry(name).closest("li")?.parentElement?.closest("li")?.querySelector("[data-org-entry]");
    // The company at the top, everything else nested below it.
    // The company and its legal entity share the name; the first is the company.
    const company = entry("Muster Fertigung GmbH");
    expect(company.getAttribute("data-org-entry")).toBe("org:muster");
    expect(
      screen.getByRole("button", {
        name: "Hinweis hinzufügen: Muster Fertigung GmbH (Gesellschaft)",
      }),
    ).toBeTruthy();
    expect(within(company).getByText("Unternehmen")).toBeTruthy();
    expect(company.closest("li")?.parentElement?.closest("li")).toBeNull();
    expect(entry("Muster Service GmbH").textContent).toContain("Gesellschaft");
    expect(parentEntry("Muster Service GmbH")).toBe(company);
    expect(entry("Werk A").textContent).toContain("Standort");
    expect(parentEntry("Werk B")).toBe(company);
    // Departments nest by partOf: Einkauf below Geschäftsführung, which sits below the company.
    expect(parentEntry("Geschäftsführung")).toBe(company);
    expect(parentEntry("Einkauf")).toBe(entry("Geschäftsführung"));
    expect(parentEntry("Vertrieb")).toBe(entry("Geschäftsführung"));
    // Legal entities, then sites, then departments, each by name.
    const order = within(section)
      .getAllByRole("heading", { level: 4 })
      .map((heading) => heading.textContent);
    expect(order.slice(0, 6)).toEqual([
      "Muster Fertigung GmbH",
      "Muster Fertigung GmbH",
      "Muster Service GmbH",
      "Werk A",
      "Werk B",
      "Geschäftsführung",
    ]);
    // Ids only in Expert mode.
    expect(within(company).queryByText("muster")).toBeNull();
    // The rule above the tree, with the help link.
    const rule = section.querySelector("[data-org-rule]") as HTMLElement;
    expect(rule.textContent).toContain("Die Liste zeigt die Organisation des Hauptstands (main).");
    expect(rule.textContent).toContain("Rollen-Zuordnung");
    expect(
      within(rule).getByRole("link", { name: "Mehr dazu in der Hilfe" }).getAttribute("href"),
    ).toBe("/help/de/operate/ai-assistant#hinweise-zur-organisation");
  });

  test("the filter narrows the tree by name or id and keeps the path to a match", async () => {
    const { user } = await openPage();
    const filter = screen.getByRole("searchbox", { name: "Organisation filtern" });
    await user.type(filter, "einkauf");
    const headings = () =>
      screen.getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent);
    await holds(() => !headings().includes("Vertrieb"));
    expect(headings()).toEqual(["Muster Fertigung GmbH", "Geschäftsführung", "Einkauf"]);
    await user.clear(filter);
    await user.type(filter, "werk_b");
    await holds(() => headings().includes("Werk B") && !headings().includes("Werk A"));
    await user.clear(filter);
    await user.type(filter, "gibt es nicht");
    await shown(() => screen.queryByText("Kein Eintrag passt zum Filter."));
  });

  test("a note is added on a site and the company, edited and removed; the save sends org keys", async () => {
    const { user, server } = await openPage();
    await user.click(screen.getByRole("button", { name: "Hinweis hinzufügen: Werk A (Standort)" }));
    const site = screen.getByRole("textbox", { name: "Hinweis für Werk A (Standort)" });
    await holds(() => document.activeElement === site);
    await user.paste("Zwei Schichten");
    expect(screen.getAllByText("14 von 2.000 Bytes").length).toBeGreaterThan(0);
    await user.click(
      screen.getByRole("button", {
        name: "Hinweis hinzufügen: Muster Fertigung GmbH (Unternehmen)",
      }),
    );
    await user.paste("Übernahme im Sommer");
    // Removing Einkauf's note closes it and gives the focus back to „Hinweis hinzufügen“.
    await user.click(
      screen.getByRole("button", { name: "Entfernen: Hinweis für Einkauf (Abteilung)" }),
    );
    const add = screen.getByRole("button", { name: "Hinweis hinzufügen: Einkauf (Abteilung)" });
    await holds(() => document.activeElement === add);
    expect(screen.queryByRole("textbox", { name: "Hinweis für Einkauf (Abteilung)" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await shown(() => screen.queryByText("Projektbriefing gespeichert."));
    expect(server.writes().at(-1)?.body).toEqual({
      baseVersion: 3,
      briefing: V3.briefing,
      departmentNotes: [
        { department: "org:alt", note: "Abteilung aus dem alten Stand" },
        { department: "org:muster", note: "Übernahme im Sommer" },
        { department: "org:werk_a", note: "Zwei Schichten" },
      ],
    });
  });

  test("notes on keys main no longer declares stay in their own group, to copy or remove", async () => {
    const { user, server } = await openPage();
    const group = screen.getByRole("region", { name: "Nicht mehr im Hauptstand" });
    const field = within(group).getByRole("textbox", {
      name: "Hinweis für alt (nicht mehr im Hauptstand)",
    }) as HTMLTextAreaElement;
    expect(field.value).toBe("Abteilung aus dem alten Stand");
    await user.click(within(group).getByRole("button", { name: "Entfernen: Hinweis für alt" }));
    await holds(() => screen.queryByRole("region", { name: "Nicht mehr im Hauptstand" }) === null);
    // The entry is gone with its controls: the status line takes the focus and says so (#428).
    await holds(() => document.activeElement?.textContent === "Hinweis für alt entfernt.");
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await shown(() => screen.queryByText("Projektbriefing gespeichert."));
    expect(server.writes().at(-1)?.body).toEqual({
      baseVersion: 3,
      briefing: V3.briefing,
      departmentNotes: [
        { department: "org:einkauf", note: "Lieferantenbewertung und Excel-Listen" },
      ],
    });
  });

  test("Expert mode shows each entry's id in a muted line", async () => {
    localStorage.setItem("c4v.audience.u-dirk", "expert");
    await openPage();
    const company = document.querySelector('[data-org-entry="org:muster"]') as HTMLElement;
    expect(within(company).getByText("muster").className).toContain("font-mono");
  });

  test("an empty main says so instead of a tree; every stored note waits in the group", async () => {
    await openPage({ noMain: true });
    await shown(() =>
      screen.queryByText(
        "Der Hauptstand hat noch kein Unternehmen. Sobald es dort mit seinen Abteilungen besteht, erscheint es hier.",
      ),
    );
    expect(screen.queryByRole("searchbox", { name: "Organisation filtern" })).toBeNull();
    const group = screen.getByRole("region", { name: "Nicht mehr im Hauptstand" });
    expect(within(group).getAllByRole("textbox")).toHaveLength(2);
    expect(document.querySelector("[data-org-rule]")).not.toBeNull();
  });

  test("a save from a page another admin saved over is refused, reloads and saves again (#428)", async () => {
    const { user, server } = await openPage();
    server.saveElsewhere(V3.briefing, [
      ...V3.departmentNotes,
      { department: "org:werk_a", note: "Zwei Schichten" },
    ]);
    await user.click(
      screen.getByRole("button", { name: "Hinweis hinzufügen: Vertrieb (Abteilung)" }),
    );
    await user.paste("Angebote im CRM");
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await shown(() => screen.queryByText(/Ein anderer Admin hat das Projektbriefing inzwischen/));
    // The reload brings the other admin's note; the own one stays.
    await holds(
      () =>
        (
          screen.queryByRole("textbox", {
            name: "Hinweis für Werk A (Standort)",
          }) as HTMLTextAreaElement | null
        )?.value === "Zwei Schichten",
    );
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await shown(() => screen.queryByText("Projektbriefing gespeichert."));
    expect(server.writes().at(-1)?.body).toMatchObject({
      baseVersion: 4,
      departmentNotes: expect.arrayContaining([
        { department: "org:vertrieb", note: "Angebote im CRM" },
        { department: "org:werk_a", note: "Zwei Schichten" },
      ]),
    });
  });

  test("a refused note the filter hides is shown and takes the focus; nothing is sent (#428)", async () => {
    const { user, server } = await openPage();
    const einkauf = screen.getByRole("textbox", { name: "Hinweis für Einkauf (Abteilung)" });
    await user.clear(einkauf);
    await user.click(einkauf);
    await user.paste("x".repeat(2001));
    await user.type(screen.getByRole("searchbox", { name: "Organisation filtern" }), "Werk");
    await user.click(screen.getByRole("button", { name: "Hinweis hinzufügen: Werk A (Standort)" }));
    await user.paste("Zwei Schichten");
    await user.click(screen.getByRole("button", { name: "Briefing speichern" }));
    await holds(
      () =>
        document.activeElement ===
        screen.queryByRole("textbox", { name: "Hinweis für Einkauf (Abteilung)" }),
    );
    expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true");
    expect(
      (screen.getByRole("searchbox", { name: "Organisation filtern" }) as HTMLInputElement).value,
    ).toBe("");
    expect(server.writes()).toEqual([]);
  });

  test("the filter matches a note no longer on main by its id, not the org: prefix (#428)", async () => {
    const { user } = await openPage();
    const filter = screen.getByRole("searchbox", { name: "Organisation filtern" });
    await user.type(filter, "or");
    await holds(() => screen.queryByRole("region", { name: "Nicht mehr im Hauptstand" }) === null);
    await user.clear(filter);
    await user.type(filter, "alt");
    await shown(() => screen.queryByRole("region", { name: "Nicht mehr im Hauptstand" }));
  });

  test("when main cannot be read, the stored notes stay listed by their ids, with a retry (#428)", async () => {
    await openPage({ mainFails: true });
    await shown(() => screen.queryByText(/Die Organisation des Hauptstands konnte nicht geladen/));
    expect(screen.queryByText("Organisation wird geladen …")).toBeNull();
    const group = screen.getByRole("region", { name: "Nicht mehr im Hauptstand" });
    const einkauf = within(group).getByRole("textbox", {
      name: "Hinweis für einkauf (nicht mehr im Hauptstand)",
    }) as HTMLTextAreaElement;
    expect(einkauf.value).toBe("Lieferantenbewertung und Excel-Listen");
    expect(screen.getByRole("button", { name: "Erneut versuchen" })).toBeTruthy();
  });
});
