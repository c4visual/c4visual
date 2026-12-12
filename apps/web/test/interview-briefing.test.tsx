import type {
  AiSettingsResponse,
  InterviewBriefingResponse,
  InterviewBriefingVersion,
  InterviewBriefingVersionSummary,
  UpdateInterviewBriefingRequest,
} from "@c4visual/api-contract";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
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
    version: "7",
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
    role?: "admin" | "expert";
  } = {},
) {
  const server = briefingServer(options);
  const app = await renderApp({
    url: URL,
    locale: options.locale,
    session: session({ role: options.role ?? "admin" }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: server.routes,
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
  test("shows the current briefing, a note field per department of main and the history", async () => {
    await openPage();
    expect(screen.getByRole("heading", { level: 2, name: "Projektbriefing" })).toBeTruthy();
    expect(briefingField().value).toBe(V3.briefing);
    expect(screen.getByText(`${V3.briefingBytes} von 20.000 Bytes`)).toBeTruthy();
    expect(
      (screen.getByRole("textbox", { name: "Hinweis für Einkauf" }) as HTMLTextAreaElement).value,
    ).toBe("Lieferantenbewertung und Excel-Listen");
    expect(
      (screen.getByRole("textbox", { name: "Hinweis für Vertrieb" }) as HTMLTextAreaElement).value,
    ).toBe("");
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
    await user.click(screen.getByRole("textbox", { name: "Hinweis für Vertrieb" }));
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
    expect(
      (screen.getByRole("textbox", { name: "Hinweis für Einkauf" }) as HTMLTextAreaElement).value,
    ).toBe("");
    expect(within(screen.getByRole("table")).getAllByRole("row")[1]?.textContent).toContain(
      "zurückgesetzt",
    );
  });

  test("an older version opens read-only and can be restored; the current one cannot", async () => {
    const { user, server } = await openPage();
    await user.click(screen.getByRole("button", { name: "Version 3 ansehen" }));
    let dialog = await screen.findByRole("dialog", { name: "Projektbriefing · Version 3" });
    await shown(() => within(dialog).queryByText("Lieferantenbewertung und Excel-Listen"));
    expect(within(dialog).getByText("Einkauf")).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: "Diese Version wiederherstellen" }),
    ).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await holds(() => screen.queryByRole("dialog") === null);

    await user.click(screen.getByRole("button", { name: "Version 2 ansehen" }));
    dialog = await screen.findByRole("dialog", { name: "Projektbriefing · Version 2" });
    await shown(() => within(dialog).queryByText(/Zweite Fassung\./));
    expect(within(dialog).getByText("Keine Abteilungshinweise.")).toBeTruthy();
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
      screen.getByRole("textbox", { name: `Hinweis für ${name}` }) as HTMLTextAreaElement;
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
    expect(screen.getByRole("textbox", { name: "Note for Einkauf" })).toBeTruthy();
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
});
