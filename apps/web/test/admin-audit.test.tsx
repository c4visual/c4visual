import type { AuditEntry, AuditEventsResponse, AuditUser, UserRole } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { formatDateTime } from "../src/features/account/api-tokens";
import { ADMIN_TABS_IN_GERMAN } from "./admin-tabs";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  renderApp,
  session,
} from "./helpers";
import { holds, shown } from "./settle";

const URL = "/admin/audit";
const ROUTE = "/api/v1/admin/audit";
const USERS_ROUTE = "/api/v1/admin/users";
const DAY = 24 * 60 * 60 * 1000;
const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const ANNA = { id: UUID(1), displayName: "Anna Weber", deleted: false };
const BEN = { id: UUID(2), displayName: "Ben Krause", deleted: false };
const A = "a1b2c3d".padEnd(40, "0");
const B = "e4f5a6b".padEnd(40, "0");

function entry(n: number, overrides: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: String(n),
    at: new Date(Date.now() - n * 60 * 60 * 1000).toISOString(),
    type: "ref-update",
    actor: ANNA,
    token: null,
    transport: "rest",
    origin: "editor",
    ref: "main",
    old: A,
    new: B,
    paths: [],
    pathCount: 0,
    proposal: null,
    apiToken: null,
    roleMapping: null,
    roleAssignment: null,
    redaction: null,
    sessions: null,
    comment: null,
    ...overrides,
  };
}

/** One of each kind of row, newest first. */
const ENTRIES: AuditEntry[] = [
  entry(1, {
    paths: ["catalog/systems.c4v", "departments/vertrieb/vertrieb.c4v", "c4visual.json"],
    pathCount: 3,
  }),
  entry(2, {
    actor: BEN,
    token: { id: UUID(9), name: "CI-Pipeline" },
    transport: "git",
    origin: "git",
    ref: "scenario/erp-2027",
    old: null,
  }),
  entry(3, {
    origin: "mcp",
    transport: "mcp",
    ref: "proposal/12",
    old: null,
    proposal: { number: 12, title: "Neue Schnittstelle" },
  }),
  entry(4, { origin: "merge", proposal: { number: 12, title: "Neue Schnittstelle" } }),
  entry(5, {
    type: "role-mapping-create",
    origin: null,
    ref: null,
    old: null,
    new: null,
    roleMapping: { id: UUID(7), group: "C4visual.Admin", role: "admin", department: null },
  }),
  entry(6, {
    type: "token-revoke",
    origin: null,
    ref: null,
    old: null,
    new: null,
    apiToken: { id: UUID(8), name: "Laptop", owner: BEN, scopes: null, expiresAt: null },
  }),
  entry(7, {
    type: "token-revoke",
    actor: { ...BEN, deleted: true },
    origin: null,
    ref: null,
    old: null,
    new: null,
    apiToken: {
      id: UUID(10),
      name: "Alt",
      owner: { ...BEN, deleted: true },
      scopes: null,
      expiresAt: null,
    },
  }),
];

interface AuditServer {
  readonly routes: (request: ApiRequest) => Response | undefined;
  readonly queries: URLSearchParams[];
}

/**
 * `GET /api/v1/admin/audit` over a list in memory, newest first, in pages of `limit` (50): the
 * cursor is the id of the last event of the page before. `list` overrides the answer. With
 * `users`, `GET /api/v1/admin/users` answers them; without, it is not routed (404).
 */
function auditServer(
  events: readonly AuditEntry[] = ENTRIES,
  options: {
    readonly retentionDays?: number;
    readonly list?: () => Response | undefined;
    readonly users?: readonly AuditUser[];
  } = {},
): AuditServer {
  const queries: URLSearchParams[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    if (request.method === "GET" && request.url === USERS_ROUTE && options.users !== undefined) {
      return json(200, { users: options.users });
    }
    if (request.method !== "GET" || !request.url.startsWith(ROUTE)) return undefined;
    const query = new globalThis.URL(request.url, "http://localhost").searchParams;
    queries.push(query);
    const answer = options.list?.();
    if (answer !== undefined) return answer;
    const cursor = query.get("cursor");
    const start = cursor === null ? 0 : events.findIndex((event) => event.id === cursor) + 1;
    const page = events.slice(start, start + 50);
    const more = start + 50 < events.length;
    const body: AuditEventsResponse = {
      events: page,
      nextCursor: more ? (page.at(-1)?.id ?? null) : null,
      retentionDays: options.retentionDays ?? 365,
    };
    return json(200, body);
  };
  return { routes, queries };
}

async function openPage(
  options: {
    readonly role?: UserRole;
    readonly server?: AuditServer;
    readonly url?: string;
    readonly locale?: "de" | "en";
    /** Serve the example on every ref, so `main`'s departments have names. */
    readonly example?: boolean;
  } = {},
) {
  const server = options.server ?? auditServer();
  const app = await renderApp({
    url: options.url ?? URL,
    locale: options.locale,
    session: session({ role: options.role ?? "admin" }),
    routes: server.routes,
    workspace: options.example
      ? { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT }
      : undefined,
  });
  return { ...app, server };
}

function panel() {
  return screen.getByRole("region", { name: "Einträge" });
}

/** The rows as cell texts: time, who, what, origin, commit. */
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

/** How many event rows the table shows, counted without role queries (cheap to poll). */
function bodyRowCount(): number {
  return document.querySelector("table")?.tBodies[0]?.rows.length ?? 0;
}

function search(router: { state: { location: { search: unknown } } }) {
  return router.state.location.search;
}

describe("audit log page", () => {
  test.each([
    ["de", "hat die Interview-KI-Einstellungen geändert"],
    ["en", "changed the interview AI settings"],
  ] as const)(
    "AI setting audit sentence in %s contains no configuration secrets",
    async (locale, sentence) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, { type: "ai-settings-change", origin: null, ref: null, old: null, new: null }),
        ]),
      });
      await screen.findByRole("table");
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    ["de", "hat „Jetzt spiegeln“ ausgelöst"],
    ["en", "started “Sync now”"],
  ] as const)(
    "the mirror sync audit sentence in %s names no URL or token",
    async (locale, sentence) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, { type: "mirror-sync", origin: null, ref: null, old: null, new: null }),
        ]),
      });
      await screen.findByRole("table");
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    ["de", "ok", "hat die Verbindung zum KI-Anbieter geprüft: Verbindung in Ordnung"],
    ["de", "key_refused", "hat die Verbindung zum KI-Anbieter geprüft: Schlüssel abgelehnt"],
    ["en", "rate_limited", "checked the connection to the AI provider: Rate limit reached"],
    ["en", "no_key", "checked the connection to the AI provider: No key"],
  ] as const)(
    "the connection check's audit sentence in %s names its outcome %s, no key",
    async (locale, outcome, sentence) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, {
            type: "ai-connection-check",
            origin: null,
            ref: null,
            old: null,
            new: null,
            aiCheck: { outcome },
          }),
        ]),
      });
      await screen.findByRole("table");
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    [
      "de",
      false,
      "hat die KI-Einstellungen geändert: „KI-Assistent“ eingeschaltet, „Dokumente mit KI entwerfen“ ausgeschaltet",
    ],
    [
      "en",
      true,
      "changed the AI settings: “AI assistant” switched on, “Draft documents with AI” switched off. Sent by a page opened before an update, or by a program",
    ],
  ] as const)(
    "the AI switches somebody turned are named in %s, and a sender that did not say what it saw: %s (#1047)",
    async (locale, unseen, sentence) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, {
            ...{ type: "ai-settings-change", origin: null, ref: null, old: null, new: null },
            aiSwitches: { on: ["enabled"], off: ["documentDraftsEnabled"], unseen },
          }),
        ]),
      });
      await screen.findByRole("table");
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    ["de", "hat eine KI-Bewertung des Wertstroms o2c erstellt (Stand 0123456)"],
    ["en", "created an AI review of the value stream o2c (commit 0123456)"],
  ] as const)(
    "an AI value stream review's audit sentence in %s names the stream and commit (ADR-0045)",
    async (locale, sentence) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, {
            type: "value-stream-report",
            origin: null,
            ref: null,
            old: null,
            new: null,
            valueStreamReport: {
              id: "6f1c2a3b-0000-4000-8000-000000000001",
              valueStream: "valueStream:o2c",
              commit: "0123456789abcdef0123456789abcdef01234567",
            },
          }),
        ]),
      });
      await screen.findByRole("table");
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    [
      "de",
      "hat aus einer Idee der KI-Bewertung des Wertstroms o2c einen Vorschlagsentwurf mit KI angefordert (Stand 0123456)",
    ],
    [
      "en",
      "asked the AI for a draft proposal from an idea of the review of the value stream o2c (commit 0123456)",
    ],
  ] as const)(
    "a draft proposal's audit sentence in %s names the stream and commit (#690)",
    async (locale, sentence) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, {
            type: "value-stream-idea-draft",
            origin: null,
            ref: null,
            old: null,
            new: null,
            valueStreamIdeaDraft: {
              valueStream: "valueStream:o2c",
              commit: "0123456789abcdef0123456789abcdef01234567",
            },
          }),
        ]),
      });
      await screen.findByRole("table");
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    [
      "de",
      [
        "hat die KI-Bewertung des Wertstroms o2c wöchentlich am Montag geplant",
        "hat die geplante KI-Bewertung des Wertstroms o2c ausgeschaltet",
      ],
    ],
    [
      "en",
      [
        "scheduled the AI review of the value stream o2c weekly on Monday",
        "turned off the scheduled AI review of the value stream o2c",
      ],
    ],
  ] as const)(
    "a report schedule's audit sentences in %s name the stream and the weekday (#398)",
    async (locale, sentences) => {
      const schedule = {
        type: "value-stream-report-schedule",
        origin: null,
        ref: null,
        old: null,
        new: null,
      } as const;
      await openPage({
        locale,
        server: auditServer([
          entry(2, {
            ...schedule,
            valueStreamReportSchedule: { valueStream: "valueStream:o2c", weekday: 1 },
          }),
          entry(1, {
            ...schedule,
            valueStreamReportSchedule: { valueStream: "valueStream:o2c", weekday: null },
          }),
        ]),
      });
      await screen.findByRole("table");
      for (const sentence of sentences) expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    [
      "de",
      [
        "hat das Projektbriefing gespeichert (Version 4)",
        "hat das Projektbriefing aus Version 2 wiederhergestellt (Version 5)",
        "hat das Projektbriefing zurückgesetzt (Version 6)",
      ],
    ],
    [
      "en",
      [
        "saved the project briefing (version 4)",
        "restored the project briefing from version 2 (version 5)",
        "reset the project briefing (version 6)",
      ],
    ],
  ] as const)(
    "the project briefing's audit sentences in %s name the version, never a text (ADR-0017)",
    async (locale, sentences) => {
      const change = {
        type: "interview-briefing-change",
        origin: null,
        ref: null,
        old: null,
        new: null,
      } as const;
      await openPage({
        locale,
        server: auditServer([
          entry(3, { ...change, briefing: { action: "reset", version: 6, restoredFrom: null } }),
          entry(2, { ...change, briefing: { action: "restore", version: 5, restoredFrom: 2 } }),
          entry(1, { ...change, briefing: { action: "save", version: 4, restoredFrom: null } }),
        ]),
      });
      await screen.findByRole("table");
      for (const sentence of sentences) expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    [
      "de",
      "hat für Anna Weber eine E-Mail zu Vorschlag #12 „Vertrieb umbenennen“ vorgemerkt (Rückfrage)",
      "hat eine Testmail an die eigene Adresse gesendet",
    ],
    [
      "en",
      "queued an email for Anna Weber about proposal #12 “Vertrieb umbenennen” (changes requested)",
      "sent a test email to their own address",
    ],
  ] as const)(
    "the mail audit sentences in %s name the recipient and the kind, never an address (ADR-0036)",
    async (locale, queued, tested) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, {
            type: "mail-queue",
            actor: null,
            transport: null,
            origin: null,
            ref: null,
            old: null,
            new: null,
            proposal: { number: 12, title: "Vertrieb umbenennen" },
            mail: { kind: "changes-requested", user: ANNA },
          }),
          entry(2, { type: "mail-test", origin: null, ref: null, old: null, new: null }),
        ]),
      });
      const rows = within(await screen.findByRole("table")).getAllByRole("row");
      // The server queued it: "C4visual (Server)" is the actor.
      expect(rows[1]?.textContent?.toLowerCase()).toContain("c4visual (server)");
      expect(rows[1]?.textContent).toContain(queued);
      expect(rows[2]?.textContent).toContain(tested);
    },
  );
  test("lists who changed what through which origin, at which commit", async () => {
    const { user } = await openPage();
    await screen.findByRole("table");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Protokoll");
    expect(
      screen.getByText(
        "Wer was über welchen Weg geändert hat. Einträge werden nach 365 Tagen gelöscht.",
      ),
    ).toBeTruthy();
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(ADMIN_TABS_IN_GERMAN);
    expect(within(tabs).getByRole("link", { name: "Protokoll" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Zeit", "Wer", "Was", "Herkunft", "Stand"]);
    const at = (n: number) => formatDateTime("de", ENTRIES[n - 1]?.at ?? "");
    expect(rows()).toEqual([
      [at(1), "Anna Weber", "hat main geändert 3 Dateien", "Editor", "maina1b2c3d → e4f5a6b"],
      [
        at(2),
        "Ben Krauseüber API-Token „CI-Pipeline“",
        "hat scenario/erp-2027 angelegt",
        "Git",
        "scenario/erp-2027neu → e4f5a6b",
      ],
      [
        at(3),
        "Anna Weber",
        "hat Vorschlag #12 „Neue Schnittstelle“ angelegt",
        "MCP",
        "proposal/12neu → e4f5a6b",
      ],
      [
        at(4),
        "Anna Weber",
        "hat Vorschlag #12 in main übernommen",
        "Übernahme",
        "maina1b2c3d → e4f5a6b",
      ],
      [at(5), "Anna Weber", "hat die Zuordnung C4visual.Admin → Administrator angelegt", "–", "–"],
      [at(6), "Anna Weber", "hat das Token „Laptop“ von Ben Krause widerrufen", "–", "–"],
      [at(7), "Gelöschter Benutzer", "hat das Token „Alt“ widerrufen", "–", "–"],
    ]);

    // Origins are neutral chips; ref names and commits are Plex Mono, linked to their landscape.
    const table = screen.getByRole("table");
    expect(within(table).getByText("Editor").getAttribute("data-tone")).toBe("neutral");
    expect(within(table).getAllByRole("link", { name: "main" })[0]?.getAttribute("href")).toBe(
      "/r/main/landscape",
    );
    for (const link of within(table).getAllByRole("link")) {
      expect(link.className, link.textContent ?? "audit target").toContain("min-h-6");
      expect(link.className, link.textContent ?? "audit target").toContain("min-w-6");
    }
    const commit = within(table).getAllByRole("link", { name: "a1b2c3d" })[0];
    expect(commit?.getAttribute("href")).toBe(`/r/${A}/landscape`);
    expect(commit?.className).toContain("font-mono");
    expect(commit?.className).toContain("min-h-6");
    expect(commit?.className).toContain("min-w-6");
    expect(
      within(table).getByRole("link", { name: "scenario/erp-2027" }).getAttribute("href"),
    ).toBe("/r/scenario%2Ferp-2027/landscape");
    // The proposal's branch is not among the refs any more (closed): its name is not linked.
    expect(within(table).getByText("proposal/12").closest("a")).toBeNull();

    // The changed paths open from the disclosure.
    const files = within(table).getByRole("button", { name: "3 Dateien" });
    expect(files.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("catalog/systems.c4v")).toBeNull();
    await user.click(files);
    expect(files.getAttribute("aria-expanded")).toBe("true");
    const list = screen.getByText("catalog/systems.c4v").closest("ul");
    expect(files.getAttribute("aria-controls")).toBe(list?.id);
    expect(
      within(list as HTMLElement)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["catalog/systems.c4v", "departments/vertrieb/vertrieb.c4v", "c4visual.json"]);
  });

  test("a redaction names the proposal and the fields, never a text", async () => {
    const redaction = (n: number, title: string | null, fields: AuditEntry["redaction"]) =>
      entry(n, {
        type: "proposal-redact",
        origin: null,
        ref: null,
        old: null,
        new: null,
        proposal: { number: 12, title },
        redaction: fields,
      });
    await openPage({
      server: auditServer([
        redaction(1, null, { fields: ["title", "reason"] }),
        redaction(2, "Neue Schnittstelle", { fields: ["description"] }),
      ]),
    });
    await screen.findByRole("table");
    expect(rows().map((row) => row.slice(2))).toEqual([
      ["hat in Vorschlag #12 geschwärzt: Titel, Begründung", "–", "–"],
      ["hat in Vorschlag #12 „Neue Schnittstelle“ geschwärzt: Beschreibung", "–", "–"],
    ]);
  });

  test.each([
    [
      "de",
      [
        "hat in Vorschlag #12 „Neue Schnittstelle“ einen Kommentar gelöscht",
        "hat in Vorschlag #7 einen Kommentar gelöscht",
      ],
    ],
    [
      "en",
      [
        "deleted a comment in proposal #12 “Neue Schnittstelle”",
        "deleted a comment in proposal #7",
      ],
    ],
  ] as const)(
    "an admin's comment delete names the proposal, never a text (%s)",
    async (locale, sentences) => {
      const deleted = (n: number, number: number, title: string | null) =>
        entry(n, {
          type: "comment-delete",
          origin: null,
          ref: null,
          old: null,
          new: null,
          proposal: { number, title },
          comment: { id: String(40 + n), status: n === 1 ? "merged" : "declined" },
        });
      await openPage({
        locale,
        server: auditServer([deleted(1, 12, "Neue Schnittstelle"), deleted(2, 7, null)]),
      });
      await screen.findByRole("table");
      expect(rows().map((row) => row.slice(2))).toEqual(
        sentences.map((sentence) => [sentence, "–", "–"]),
      );
    },
  );

  test.each([
    [
      "de",
      [
        "hat in Vorschlag #12 „CRM einführen“ geändert: Titel, Beschreibung",
        "hat in Vorschlag #7 geändert: Beschreibung",
      ],
    ],
    [
      "en",
      [
        "changed in proposal #12 “CRM einführen”: Title, Description",
        "changed in proposal #7: Description",
      ],
    ],
  ] as const)(
    "an edit of a proposal's texts names the proposal and the texts, never an earlier text (%s)",
    async (locale, sentences) => {
      const edited = (n: number, number: number, title: string | null, fields: "both" | "one") =>
        entry(n, {
          type: "proposal-edit",
          origin: null,
          ref: null,
          old: null,
          new: null,
          proposal: { number, title },
          edit: { fields: fields === "both" ? ["title", "description"] : ["description"] },
        });
      await openPage({
        locale,
        server: auditServer([edited(1, 12, "CRM einführen", "both"), edited(2, 7, null, "one")]),
      });
      await screen.findByRole("table");
      expect(rows().map((row) => row.slice(2))).toEqual(
        sentences.map((sentence) => [sentence, "–", "–"]),
      );
    },
  );

  test("a direct role assignment names the person and the role", async () => {
    const assignment = (n: number, type: AuditEntry["type"], user: AuditEntry["actor"]) =>
      entry(n, {
        type,
        origin: null,
        ref: null,
        old: null,
        new: null,
        roleAssignment: {
          id: UUID(20 + n),
          user: user ?? BEN,
          role: n === 1 ? "keyuser" : "admin",
          department: n === 1 ? "vertrieb" : null,
        },
      });
    const { user, router } = await openPage({
      server: auditServer([
        assignment(1, "role-assignment-create", BEN),
        assignment(2, "role-assignment-delete", { ...BEN, deleted: true }),
      ]),
    });
    await screen.findByRole("table");
    // `main` is not served here: the department shows as its id.
    expect(rows().map((row) => row.slice(1))).toEqual([
      ["Anna Weber", "hat Ben Krause die Rolle Key-User (vertrieb) zugewiesen", "–", "–"],
      ["Anna Weber", "hat Gelöschter Benutzer die Rolle Administrator entzogen", "–", "–"],
    ]);
    await user.selectOptions(
      within(panel()).getByRole("combobox", { name: "Art" }),
      "Direkte Rollen",
    );
    await waitFor(() => expect(search(router)).toEqual({ kind: "role-assignments" }));
  });

  test("an interview event names the department as main does, else by its id", async () => {
    const interview = (n: number, department: string) =>
      entry(n, {
        type: "interview-invite",
        origin: null,
        ref: null,
        old: null,
        new: null,
        interview: { id: UUID(40 + n), user: BEN, department },
      });
    await openPage({
      server: auditServer([interview(1, "vertrieb"), interview(2, "alt")]),
      example: true,
    });
    await screen.findByRole("table");
    await waitFor(() =>
      expect(rows().map((row) => row[2])).toEqual([
        "hat Ben Krause zu einem Interview für Vertrieb eingeladen",
        "hat Ben Krause zu einem Interview für alt eingeladen",
      ]),
    );
  });

  test("a review status change names the process as main does, both statuses and the channel (#402)", async () => {
    const status = (
      n: number,
      process: string,
      old: string | null,
      next: string | null,
      transport: AuditEntry["transport"],
    ) =>
      entry(n, {
        type: "process-review-status",
        origin: null,
        old: null,
        new: B,
        transport,
        reviewStatus: { process, old, new: next, role: "keyuser" },
      });
    await openPage({
      server: auditServer([
        status(1, "process:o2c", "draft", "approved", "rest"),
        status(2, "process:alt", null, "in_review", "interview"),
        status(3, "process:o2c", "approved", null, "mcp"),
      ]),
      example: true,
    });
    await screen.findByRole("table");
    await waitFor(() =>
      expect(rows().map((row) => row[2])).toEqual([
        "hat den Status von Order-to-Cash von Entwurf auf Abgestimmt gesetzt (Web)",
        "hat den Status von alt von ohne Status auf In Abstimmung gesetzt (Interview)",
        "hat den Status von Order-to-Cash entfernt, vorher Abgestimmt (MCP)",
      ]),
    );
    // Its one commit, no „neu →“.
    expect(rows()[0]?.[4]).toContain("e4f5a6b");
    expect(rows()[0]?.[4]).not.toContain("→");
  });

  test("ending a person's sessions names the person and the count", async () => {
    const ended = (n: number, user: AuditEntry["actor"], count: number) =>
      entry(n, {
        type: "sessions-end",
        origin: null,
        ref: null,
        old: null,
        new: null,
        sessions: { user: user ?? BEN, count },
      });
    const { user, router } = await openPage({
      server: auditServer([
        ended(1, BEN, 2),
        ended(2, BEN, 1),
        ended(3, { ...BEN, deleted: true }, 0),
      ]),
    });
    await screen.findByRole("table");
    expect(rows().map((row) => row.slice(1))).toEqual([
      ["Anna Weber", "hat 2 Sitzungen von Ben Krause beendet", "–", "–"],
      ["Anna Weber", "hat 1 Sitzung von Ben Krause beendet", "–", "–"],
      [
        "Anna Weber",
        "hat die Sitzungen von Gelöschter Benutzer beendet (keine war offen)",
        "–",
        "–",
      ],
    ]);
    await user.selectOptions(within(panel()).getByRole("combobox", { name: "Art" }), "Sitzungen");
    await waitFor(() => expect(search(router)).toEqual({ kind: "sessions" }));
  });

  test.each([
    ["de", "hat 1 Sitzung von Gast der öffentlichen Demo beendet", "Gast der öffentlichen Demo"],
    ["en", "ended 1 session of Public demo visitor", "Public demo visitor"],
  ] as const)(
    "the public demo's visitor is named in the UI language (%s)",
    async (locale, sentence, option) => {
      const VISITOR = {
        id: "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a",
        displayName: "Public demo visitor",
        deleted: false,
        visitor: true as const,
      };
      const server = auditServer(
        [
          entry(1, {
            type: "sessions-end",
            origin: null,
            ref: null,
            old: null,
            new: null,
            sessions: { user: VISITOR, count: 1 },
          }),
        ],
        { users: [ANNA, VISITOR] },
      );
      await openPage({ server, locale });
      await screen.findByRole("table");
      expect(rows()[0]?.[2]).toBe(sentence);
      // PERSON reads "Person" in both languages.
      const person = screen.getByRole("combobox", { name: "Person" }) as HTMLSelectElement;
      await waitFor(() =>
        expect([...person.options].map((choice) => choice.textContent)).toContain(option),
      );
    },
  );

  test("more paths than stored end in 'und … weitere'", async () => {
    const paths = Array.from({ length: 200 }, (_, index) => `catalog/s${index}.c4v`);
    const { user } = await openPage({
      server: auditServer([entry(1, { paths, pathCount: 214 })]),
    });
    await user.click(await screen.findByRole("button", { name: "214 Dateien" }));
    expect(screen.getByText("und 14 weitere")).toBeTruthy();
  });

  test("filters live in the URL and go to the server; reset clears them", async () => {
    const { user, router, server } = await openPage();
    await screen.findByRole("table");
    // 30 Tage by default: `since` about 30 days back, no other filter, no reset link.
    const first = server.queries.at(-1);
    expect([...(first?.keys() ?? [])]).toEqual(["since"]);
    const since = Date.parse(first?.get("since") ?? "");
    expect(Math.abs(Date.now() - 30 * DAY - since)).toBeLessThan(60_000);
    expect(
      within(panel()).getByRole("button", { name: "30 Tage" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(within(panel()).queryByRole("button", { name: "Filter zurücksetzen" })).toBeNull();

    await user.click(within(panel()).getByRole("button", { name: "Alle" }));
    await waitFor(() => expect(search(router)).toEqual({ period: "all" }));
    await waitFor(() => expect(server.queries.at(-1)?.has("since")).toBe(false));

    await user.selectOptions(within(panel()).getByRole("combobox", { name: "Art" }), "Modell");
    await user.selectOptions(within(panel()).getByRole("combobox", { name: "Herkunft" }), "Git");
    await user.selectOptions(within(panel()).getByRole("combobox", { name: "Ref" }), "main");
    await waitFor(() =>
      expect(search(router)).toEqual({ period: "all", kind: "model", origin: "git", ref: "main" }),
    );
    await waitFor(() =>
      expect(server.queries.at(-1)?.toString()).toBe("kind=model&origin=git&ref=main"),
    );

    await user.click(within(panel()).getByRole("button", { name: "Filter zurücksetzen" }));
    await waitFor(() => expect(search(router)).toEqual({}));
    await waitFor(() => expect([...(server.queries.at(-1)?.keys() ?? [])]).toEqual(["since"]));
  });

  test("a shared link opens with its filters", async () => {
    const { router, server } = await openPage({ url: `${URL}?origin=git&ref=main&period=7d` });
    await screen.findByRole("table");
    expect(currentPath(router)).toBe(URL);
    const query = server.queries.at(-1);
    expect(query?.get("origin")).toBe("git");
    expect(query?.get("ref")).toBe("main");
    const since = Date.parse(query?.get("since") ?? "");
    expect(Math.abs(Date.now() - 7 * DAY - since)).toBeLessThan(60_000);
    expect(
      (within(panel()).getByRole("combobox", { name: "Herkunft" }) as HTMLSelectElement).value,
    ).toBe("git");
    expect(within(panel()).getByRole("button", { name: "Filter zurücksetzen" })).toBeTruthy();
  });

  test("a person filter from a link stays visible", async () => {
    const { server } = await openPage({ url: `${URL}?actor=${UUID(1)}` });
    await screen.findByRole("table");
    expect(server.queries.at(-1)?.get("actor")).toBe(UUID(1));
    const person = within(panel()).getByRole("combobox", { name: "Person" }) as HTMLSelectElement;
    expect(person.selectedOptions[0]?.textContent).toBe("Anna Weber");
  });

  test("PERSON offers every user of the list without a link; a choice filters", async () => {
    const GONE = { id: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", displayName: null, deleted: true };
    const server = auditServer(ENTRIES, { users: [ANNA, BEN, GONE] });
    const { user, router } = await openPage({ server });
    await screen.findByRole("table");
    const person = within(panel()).getByRole("combobox", { name: "Person" }) as HTMLSelectElement;
    await waitFor(() =>
      expect([...person.options].map((option) => option.textContent)).toEqual([
        "Alle Personen",
        "Anna Weber",
        "Ben Krause",
        "Gelöschter Benutzer · 1c2d3e4f",
      ]),
    );
    expect(person.value).toBe("");

    await user.selectOptions(person, "Ben Krause");
    await waitFor(() => expect(search(router)).toEqual({ actor: BEN.id }));
    await waitFor(() => expect(server.queries.at(-1)?.get("actor")).toBe(BEN.id));
    await user.selectOptions(person, "Alle Personen");
    await waitFor(() => expect(search(router)).toEqual({}));
  });

  test("a linked person the list lacks stays an option beside the list", async () => {
    const server = auditServer(ENTRIES, { users: [BEN] });
    await openPage({ server, url: `${URL}?actor=${UUID(1)}` });
    await screen.findByRole("table");
    const person = within(panel()).getByRole("combobox", { name: "Person" }) as HTMLSelectElement;
    await waitFor(() =>
      expect([...person.options].map((option) => option.textContent)).toEqual([
        "Alle Personen",
        "Anna Weber",
        "Ben Krause",
      ]),
    );
    expect(person.selectedOptions[0]?.textContent).toBe("Anna Weber");
  });

  test("pages of 50: 'Weitere laden' follows the cursor with the same since", async () => {
    const events = Array.from({ length: 60 }, (_, index) => entry(index + 1));
    const { user, server } = await openPage({ server: auditServer(events) });
    // The waits end on state (the rows counted by a selector, the requests the routes received),
    // and each role query runs once: over 50 rows one takes hundreds of milliseconds, so polling
    // it inside `waitFor` would exceed the test's timeout on a busy CI runner.
    expect(await shown(() => bodyRowCount() || null)).toBe(50);
    const first = server.queries.at(-1);

    await user.click(screen.getByRole("button", { name: "Weitere laden" }));
    await holds(() => server.queries.length > 1);
    const next = server.queries.at(-1);
    expect(next?.get("cursor")).toBe("50");
    expect(next?.get("since")).toBe(first?.get("since"));
    expect(await shown(() => (bodyRowCount() > 50 ? bodyRowCount() : null))).toBe(60);
    expect(screen.queryByRole("button", { name: "Weitere laden" })).toBeNull();
  });

  test("empty, empty for the filters, and the load error with a retry", async () => {
    await openPage({ server: auditServer([]) });
    expect(await within(panel()).findByText("Noch keine Einträge.")).toBeTruthy();
    expect(within(panel()).queryByRole("button", { name: "Filter zurücksetzen" })).toBeNull();
  });

  test("empty for the filters offers the reset", async () => {
    const { user, router } = await openPage({
      server: auditServer([]),
      url: `${URL}?kind=api-tokens`,
    });
    expect(await within(panel()).findByText("Keine Einträge für diese Filter.")).toBeTruthy();
    const resets = within(panel()).getAllByRole("button", { name: "Filter zurücksetzen" });
    await user.click(resets.at(-1) as HTMLElement);
    await waitFor(() => expect(search(router)).toEqual({}));
  });

  test("a load error offers a retry", async () => {
    let fail = true;
    const { user } = await openPage({
      server: auditServer(ENTRIES, {
        list: () => (fail ? apiErrorResponse(500, "internal_error") : undefined),
      }),
    });
    expect(
      await within(panel()).findByText("Das Protokoll konnte nicht geladen werden."),
    ).toBeTruthy();
    fail = false;
    await user.click(within(panel()).getByRole("button", { name: "Erneut versuchen" }));
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  test("a retention of 0 days: entries are not deleted", async () => {
    await openPage({ server: auditServer(ENTRIES, { retentionDays: 0 }) });
    expect(
      await screen.findByText(
        "Wer was über welchen Weg geändert hat. Einträge werden nicht gelöscht.",
      ),
    ).toBeTruthy();
  });

  test("English", async () => {
    await openPage({ locale: "en" });
    await screen.findByRole("table");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Audit log");
    expect(rows()[5]?.[2]).toBe("revoked the token “Laptop” of Ben Krause");
    expect(rows()[3]?.[2]).toBe("merged proposal #12 into main");
    expect(rows()[1]?.[1]).toBe("Ben Krausevia API token “CI-Pipeline”");
  });
});

describe("audit log access", () => {
  test.each(["viewer", "keyuser", "expert"] as const)(
    "a %s gets the note and the log is not asked for",
    async (role) => {
      const { server } = await openPage({ role });
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Protokoll");
      expect(screen.getByText("Nur für Administratoren.")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Einträge" })).toBeNull();
      expect(server.queries).toEqual([]);
    },
  );

  test("an admin whose role was dropped gets the note on the 403", async () => {
    await openPage({
      server: auditServer(ENTRIES, { list: () => apiErrorResponse(403, "forbidden") }),
    });
    expect(await screen.findByText("Nur für Administratoren.")).toBeTruthy();
  });

  test("the palette and the tabs lead to the audit log and all tokens", async () => {
    const { user, router } = await renderApp({
      session: session({ role: "admin" }),
      routes: (request) =>
        auditServer().routes(request) ??
        (request.url === "/api/v1/admin/api-tokens" ? json(200, { tokens: [] }) : undefined),
    });
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
    await user.click(within(palette).getByRole("option", { name: /Protokoll/ }));
    await waitFor(() => expect(currentPath(router)).toBe(URL));
    await screen.findByRole("table");

    await user.keyboard("{Control>}k{/Control}");
    const again = await screen.findByRole("dialog", { name: "Befehlspalette" });
    await user.click(within(again).getByRole("option", { name: /Alle API-Tokens/ }));
    await waitFor(() => expect(currentPath(router)).toBe("/admin/api-tokens"));

    const tabs = screen.getByRole("navigation", { name: "Administration" });
    await user.click(within(tabs).getByRole("link", { name: "Protokoll" }));
    await waitFor(() => expect(currentPath(router)).toBe(URL));
  });
  test.each([
    ["de", "local", "hat sich mit einem lokalen Passwort angemeldet"],
    ["de", "oidc", "hat sich mit Single Sign-on angemeldet"],
    ["en", "local", "signed in with a local password"],
    ["en", "oidc", "signed in with single sign-on"],
  ] as const)(
    "a sign-in's audit sentence in %s names the method %s",
    async (locale, method, sentence) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, {
            type: "login",
            origin: null,
            ref: null,
            old: null,
            new: null,
            login: { method, count: 1 },
          }),
        ]),
      });
      await screen.findByRole("table");
      expect(screen.getByText(sentence)).toBeTruthy();
    },
  );
  test.each([
    ["de", 1, "hat 1 fehlgeschlagene Anmeldung mit einem lokalen Passwort abgewiesen"],
    [
      "de",
      37,
      "hat 37 fehlgeschlagene Anmeldungen mit einem lokalen Passwort innerhalb einer Minute abgewiesen",
    ],
    ["en", 1, "refused 1 failed sign-in with a local password"],
    ["en", 37, "refused 37 failed sign-ins with a local password within a minute"],
  ] as const)(
    "failed sign-ins in %s (%i): the server's sentence with their number, no name or address",
    async (locale, count, sentence) => {
      await openPage({
        locale,
        server: auditServer([
          entry(1, {
            type: "login-failed",
            actor: null,
            transport: null,
            origin: null,
            ref: null,
            old: null,
            new: null,
            login: { method: "local", count },
          }),
        ]),
      });
      const table = await screen.findByRole("table");
      expect(screen.getByText(sentence)).toBeTruthy();
      // Nobody signed in: the row's WER is the server itself.
      expect(within(table).getByText(/^C4visual .server.$/i)).toBeTruthy();
    },
  );
});
