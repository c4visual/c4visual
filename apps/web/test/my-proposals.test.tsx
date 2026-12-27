// "Meine Vorschläge" on Mein Bereich (KeyUser design): the latest own proposals with title,
// a line "<summary> · <time>" from the list's fields (what it changes, "Rückfrage von
// <Name>" while one is open, how it ended; no thread or detail read), the status chip and a link
// per row, the empty and error states, and the rules behind each row; an open Rückfrage is listed
// however many newer proposals there are.
import type { ProposalComment, ProposalListItem, Session } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  myProposalRows,
  myStatusChip,
  openChangesRequest,
} from "../src/features/proposals/my-proposals";
import { saveAudience } from "../src/preferences/audience";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, currentPath, json, renderApp, session } from "./helpers";
import { page, proposal, proposalRoutes } from "./proposal-fixtures";
import { shown } from "./settle";

afterEach(() => void vi.useRealTimers());

const SABINE = { id: "u-sabine", displayName: "Sabine Krüger" };
const DIRK = { id: "u-dirk", displayName: "Dirk Mertens" };
const KEYUSER = session({ user: SABINE, role: "keyuser", departments: ["org:vertrieb"] });

const MINUTE = 60_000;

/** The two requests of "Meine Vorschläge": the latest five, and the open ones with a Rückfrage. */
function mineQueries(userId: string): string[] {
  return [
    `createdBy=${userId}&limit=5`,
    `createdBy=${userId}&limit=100&reviewState=changes_requested&status=open`,
  ];
}

/** An ISO time `minutes` ago, so the relative times read the same on every run. */
function ago(minutes: number): string {
  return new Date(Date.now() - minutes * MINUTE).toISOString();
}

function comment(id: string, overrides: Partial<ProposalComment> = {}): ProposalComment {
  return {
    id,
    proposal: 10,
    author: DIRK,
    body: "Wer pflegt die Liste?",
    requestsChanges: false,
    createdAt: ago(40),
    editedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

// Sabine's proposals as on the design, newest first.
const CHANGES_REQUESTED = proposal(10, {
  title: "Messeleads.xlsx im Außendienst",
  origin: "form",
  reviewState: "changes_requested",
  commentCount: 2,
  createdBy: SABINE,
  updatedAt: ago(5),
  changesRequest: { by: DIRK, at: ago(40) },
});
const FORM = proposal(9, {
  title: "Angebote per REST ins ERP",
  origin: "form",
  createdBy: SABINE,
  updatedAt: ago(20),
  changeSummary: {
    summaries: [
      {
        op: "addInterface",
        params: { name: "Angebote", source: "element:crm", target: "element:erp" },
      },
      { op: "addLocalSystem", params: { name: "Messeleads.xlsx", department: "org:vertrieb" } },
    ],
    count: 3,
  },
});
const CATALOG = proposal(8, {
  title: "Webshop erhält Kundenstamm",
  origin: "upload",
  touchesCatalog: true,
  createdBy: SABINE,
  updatedAt: ago(130),
  // Files: the lines of the model diff.
  changeSummary: {
    summaries: [
      { change: "added", key: "interface:erp_webshop", kind: "interface", name: "ERP → Webshop" },
    ],
    count: 1,
  },
});
const MERGED = proposal(7, {
  title: "Beschreibung „Außendienst“ ergänzt",
  status: "merged",
  createdBy: SABINE,
  updatedAt: ago(10),
});
const DECLINED = proposal(6, {
  title: "Preisliste als PDF",
  status: "declined",
  departments: [],
  touchesCatalog: true,
  createdBy: SABINE,
  updatedAt: ago(0),
  closedBy: DIRK,
  closeReason: "Die Preise kommen schon aus dem ERP.",
});
const BOARD = [CHANGES_REQUESTED, FORM, CATALOG, MERGED, DECLINED];

/**
 * Records every read of a proposal's thread or detail: the rows take everything from the list,
 * so none may come.
 */
function detailReads() {
  const calls: string[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    const match = /^\/api\/v1\/proposals\/(\d+)(\/comments)?$/.exec(request.url);
    if (request.method !== "GET" || match === null) return undefined;
    calls.push(request.url);
    return json(500, { code: "internal_error", message: "x" });
  };
  return { routes, calls };
}

const THREAD = [
  comment("c1", { author: SABINE, createdAt: ago(90) }),
  comment("c2", { requestsChanges: true, createdAt: ago(40) }),
  comment("c3", { author: { id: "u-thomas", displayName: null }, createdAt: ago(5) }),
];

async function renderMyArea(
  options: {
    readonly session?: Session;
    readonly proposals?: ReturnType<typeof proposalRoutes>;
    readonly locale?: "de" | "en";
  } = {},
) {
  const proposals = options.proposals ?? proposalRoutes(() => page(BOARD));
  const comments = detailReads();
  const rendered = await renderApp({
    url: "/r/main/my-area",
    session: options.session ?? KEYUSER,
    locale: options.locale,
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: (request) => proposals.routes(request) ?? comments.routes(request),
  });
  return { ...rendered, proposals, comments };
}

function panel(name = "Meine Vorschläge"): HTMLElement {
  return screen.getByRole("region", { name });
}

/** The panel, once the model has loaded. */
function findPanel(name = "Meine Vorschläge"): Promise<HTMLElement> {
  return screen.findByRole("region", { name });
}

/** The rows: every link of the panel but "Alle in Prüfung". */
function rows(region: HTMLElement): HTMLElement[] {
  return [...region.querySelectorAll<HTMLElement>("a[data-proposal]")];
}

describe("'Meine Vorschläge' rules", () => {
  test("the chip: 'in Prüfung bei der IT', 'Rückfrage' in 600, the closed states", () => {
    expect(myStatusChip({ status: "open" })).toEqual({
      label: "proposals.mine.status.open",
      tone: "accent",
      strong: false,
    });
    expect(myStatusChip({ status: "open", reviewState: "changes_requested" })).toEqual({
      label: "proposals.status.changesRequested",
      tone: "accent",
      strong: true,
    });
    expect(myStatusChip({ status: "merged" }).tone).toBe("ok");
    expect(myStatusChip({ status: "declined" })).toEqual({
      label: "proposals.status.declined",
      tone: "neutral",
      strong: false,
    });
    expect(myStatusChip({ status: "withdrawn" }).label).toBe("proposals.status.withdrawn");
    // A closed proposal keeps no Rückfrage.
    expect(myStatusChip({ status: "merged", reviewState: "changes_requested" }).label).toBe(
      "proposals.status.merged",
    );
  });

  test("the open Rückfrage is the latest live one", () => {
    expect(openChangesRequest(THREAD)?.id).toBe("c2");
    expect(openChangesRequest([])).toBeUndefined();
    // The latest was deleted: an older live one keeps the review state, as on the server.
    expect(
      openChangesRequest([
        comment("a", { requestsChanges: true }),
        comment("b", { requestsChanges: true, deletedAt: ago(1), body: "" }),
      ])?.id,
    ).toBe("a");
    expect(
      openChangesRequest([comment("b", { requestsChanges: true, deletedAt: ago(1), body: "" })]),
    ).toBeUndefined();
  });

  test("the rows: the latest, then every older open Rückfrage, newest first, each once", () => {
    const old = proposal(2, { reviewState: "changes_requested" });
    // Not open any more: a closed proposal keeps no Rückfrage, and is not pulled in.
    const closed = proposal(1, { status: "merged", reviewState: "changes_requested" });
    expect(myProposalRows(BOARD, [CHANGES_REQUESTED, closed, old]).map((p) => p.number)).toEqual([
      10, 9, 8, 7, 6, 2,
    ]);
    expect(myProposalRows(BOARD, [])).toEqual(BOARD);
    expect(myProposalRows([], [old])).toEqual([old]);
  });
});

describe("'Meine Vorschläge' on Mein Bereich", () => {
  test("an identical form summary is not repeated in My proposals", async () => {
    const title = "Schnittstelle „Angebote“ von CRM nach ERP in den Katalog aufnehmen";
    await renderMyArea({
      proposals: proposalRoutes(() =>
        page([
          proposal(9, {
            title,
            origin: "form",
            createdBy: SABINE,
            changeSummary: {
              summaries: [
                {
                  op: "addInterface",
                  params: { name: "Angebote", source: "element:crm", target: "element:erp" },
                },
              ],
              count: 1,
            },
          }),
        ]),
      ),
    });
    const region = await findPanel();
    await waitFor(() => expect(rows(region)[0]?.textContent?.split(title)).toHaveLength(2));
    expect(rows(region)[0]?.querySelector("span.text-text-3")?.textContent).not.toMatch(/^\s*·/);
  });

  test("a KeyUser's latest own proposals as on the design, each a link", async () => {
    const { proposals, comments } = await renderMyArea();
    const region = await findPanel();

    await waitFor(() => expect(rows(region)).toHaveLength(5));

    // The latest five, and every open Rückfrage however old.
    expect(proposals.queries).toEqual(mineQueries("u-sabine"));
    expect(within(region).getByRole("heading").textContent).toBe("Meine Vorschläge");
    await waitFor(() =>
      expect(rows(region)[0]?.textContent).toBe(
        "Messeleads.xlsx im AußendienstRückfrage von Dirk Mertens · vor 40 Min.Rückfrage",
      ),
    );
    expect(rows(region).map((row) => row.textContent)).toEqual([
      "Messeleads.xlsx im AußendienstRückfrage von Dirk Mertens · vor 40 Min.Rückfrage",
      "Angebote per REST ins ERPSchnittstelle „Angebote“ von CRM nach ERP in den Katalog aufnehmen; Eigenes Werkzeug „Messeleads.xlsx“ für Vertrieb erfassen und 1 weitere Änderung · vor 20 Min.in Prüfung bei der IT",
      // Files: what the model diff says.
      "Webshop erhält KundenstammSchnittstelle „ERP → Webshop“ hinzufügen · vor 2 Std.in Prüfung bei der IT",
      "Beschreibung „Außendienst“ ergänztübernommen · Stand main · vor 10 Min.übernommen",
      "Preisliste als PDFabgelehnt: „Die Preise kommen schon aus dem ERP.“ · gerade ebenabgelehnt",
    ]);
    // Every line comes from the list: no thread and no detail is read (that marks it read).
    expect(comments.calls).toEqual([]);

    const [rueckfrage, bpmn, , merged, declined] = rows(region);
    const chip = (row: HTMLElement | undefined, text: string) =>
      within(row as HTMLElement).getByText(text);
    expect(chip(rueckfrage, "Rückfrage").className).toContain("font-semibold");
    expect(chip(rueckfrage, "Rückfrage").getAttribute("data-tone")).toBe("accent");
    expect(chip(bpmn, "in Prüfung bei der IT").className).not.toContain("font-semibold");
    expect(chip(bpmn, "in Prüfung bei der IT").getAttribute("data-tone")).toBe("accent");
    expect(chip(merged, "übernommen").getAttribute("data-tone")).toBe("ok");
    expect(chip(declined, "abgelehnt").getAttribute("data-tone")).toBe("neutral");
    // The time carries the full date.
    const time = (rueckfrage as HTMLElement).querySelector("time");
    expect(time?.getAttribute("dateTime")).toBe(CHANGES_REQUESTED.changesRequest?.at);
    expect(time?.getAttribute("title")).toMatch(/\d{4}/);

    // Every row, open or closed, opens the proposal's review page at the current ref.
    expect(rows(region).map((row) => row.getAttribute("href"))).toEqual([
      "/r/main/review/proposals/10",
      "/r/main/review/proposals/9",
      "/r/main/review/proposals/8",
      "/r/main/review/proposals/7",
      "/r/main/review/proposals/6",
    ]);
    // "Meine und Vertrieb" is the Key-User default of "Prüfung".
    expect(within(region).getByRole("link", { name: "Alle in Prüfung" }).getAttribute("href")).toBe(
      "/r/main/review",
    );
    // KeyUsers read names, not keys or branches.
    expect(within(region).queryByText(/proposal\/|org:/)).toBeNull();
  });

  test("a row opens the proposal's review page", async () => {
    const { user, router } = await renderMyArea();
    const region = await findPanel();

    await waitFor(() => expect(rows(region)).toHaveLength(5));

    await user.click(within(region).getByRole("link", { name: /Webshop erhält Kundenstamm/ }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/review/proposals/8"));
  });

  test("a proposal without a change summary reads the list's facts", async () => {
    // Its files change no element, or its last commit of files was stored by an older version.
    await renderMyArea({
      proposals: proposalRoutes(() =>
        page([
          proposal(8, {
            title: "Webshop erhält Kundenstamm",
            origin: "upload",
            touchesCatalog: true,
            createdBy: SABINE,
            updatedAt: ago(130),
          }),
        ]),
      ),
    });
    const region = await findPanel();

    await waitFor(() => expect(rows(region)).toHaveLength(1));
    expect(rows(region)[0]?.textContent).toBe(
      "Webshop erhält KundenstammUpload · Vertrieb, Katalog · vor 2 Std.in Prüfung bei der IT",
    );
  });

  test("a row asks again by itself while the server works out who approves it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let answers = 0;
    await renderMyArea({
      proposals: proposalRoutes(() =>
        page([
          proposal(8, {
            createdBy: SABINE,
            approval:
              ++answers <= 2
                ? { by: "checking", allowed: false }
                : { by: "department", department: "org:vertrieb", allowed: true },
          }),
        ]),
      ),
    });
    const region = await findPanel();
    // Nobody's check is promised meanwhile.
    await within(region).findByText("in Prüfung");
    // The first wait of `whileChecking`.
    vi.advanceTimersByTime(1500);
    await shown(() => within(region).queryByText("wartet auf Freigabe durch Vertrieb"));
  });

  test("'Alle in Prüfung' opens the own proposals in every mode", async () => {
    const { user, router } = await renderMyArea({
      session: session({ user: DIRK, role: "expert" }),
      proposals: proposalRoutes(() => page([proposal(4, { status: "withdrawn", closedBy: DIRK })])),
    });
    const region = await findPanel();

    await waitFor(() => expect(rows(region)).toHaveLength(1));
    expect(rows(region)[0]?.textContent).toBe(
      "Vorschlag 4von Ihnen zurückgezogen · 3. Nov. 2025zurückgezogen",
    );
    expect(rows(region)[0]?.getAttribute("href")).toBe("/r/main/review/proposals/4");
    const all = within(region).getByRole("link", { name: "Alle in Prüfung" });
    expect(all.getAttribute("href")).toBe("/r/main/review?scope=mine");
    await user.click(all);
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/review"));
    expect(router.state.location.search).toEqual({ scope: "mine" });
  });

  // The tour's section 3 (docs/guides/tour*.md, "As the Vertrieb
  // KeyUser"): Julia Schneider sends six proposals, then Thomas Wagner asks back on the first.
  // Five newer ones must not push that Rückfrage out of the panel.
  test("an open Rückfrage stays listed behind five newer proposals", async () => {
    const julia = { id: "u-julia", displayName: "Julia Schneider" };
    const thomas = { id: "u-thomas", displayName: "Thomas Wagner" };
    const sent = (number: number, title: string, overrides: Partial<ProposalListItem> = {}) =>
      proposal(number, {
        title,
        origin: "form",
        createdBy: julia,
        updatedAt: ago(60 - number),
        ...overrides,
      });
    const walkthrough = [
      sent(1, "Eigenes Werkzeug „Preisliste Ersatzteile“ für Vertrieb erfassen", {
        reviewState: "changes_requested",
        updatedAt: ago(3),
        changesRequest: { by: thomas, at: ago(3) },
      }),
      sent(2, "Datenfluss CRM → ERP"),
      sent(3, "Rollen im Vertrieb"),
      sent(4, "Stammdaten des Vertriebs"),
      sent(5, "Order-to-Cash: Bonität prüfen", { origin: "bpmn" }),
      sent(6, "Beschreibung des Vertriebs", { origin: "upload" }),
    ];
    // As the server answers: the filters, newest number first, at most `limit`.
    const proposals = proposalRoutes((query) => {
      const matches = (key: string, value: string | undefined) =>
        !query.has(key) || query.getAll(key).includes(value ?? "");
      const found = walkthrough
        .filter((p) => matches("createdBy", p.createdBy.id))
        .filter((p) => matches("status", p.status))
        .filter((p) => matches("reviewState", p.reviewState))
        .sort((a, b) => b.number - a.number);
      return page(found.slice(0, Number(query.get("limit") ?? 100)));
    });
    await renderMyArea({
      session: session({ user: julia, role: "keyuser", departments: ["org:vertrieb"] }),
      proposals,
    });
    const region = await findPanel();

    await waitFor(() => expect(rows(region)).toHaveLength(6));
    expect(proposals.queries).toEqual(mineQueries("u-julia"));
    expect(rows(region).map((row) => row.getAttribute("data-proposal"))).toEqual([
      "6",
      "5",
      "4",
      "3",
      "2",
      "1",
    ]);
    await waitFor(() =>
      expect(rows(region).at(-1)?.textContent).toBe(
        "Eigenes Werkzeug „Preisliste Ersatzteile“ für Vertrieb erfassenRückfrage von Thomas Wagner · vor 3 Min.Rückfrage",
      ),
    );
  });

  test("a Rückfrage the list names nobody for (deleted) says 'Rückfrage'", async () => {
    const { changesRequest: _deleted, ...nobody } = CHANGES_REQUESTED;
    await renderMyArea({ proposals: proposalRoutes(() => page([nobody])) });

    await waitFor(() =>
      expect(rows(panel())[0]?.textContent).toBe(
        "Messeleads.xlsx im AußendienstRückfrage · vor 5 Min.Rückfrage",
      ),
    );
  });

  test("without own proposals: a short text and 'Alle in Prüfung'", async () => {
    await renderMyArea({ proposals: proposalRoutes(() => page([])) });

    const region = await findPanel();
    expect(
      await within(region).findByText("Sie haben noch keine Vorschläge gesendet."),
    ).toBeTruthy();
    expect(rows(region)).toEqual([]);
    expect(within(region).getByRole("link", { name: "Alle in Prüfung" })).toBeTruthy();
  });

  test("a failed list says so in the panel", async () => {
    await renderMyArea({ proposals: proposalRoutes(() => 500) });

    expect((await within(await findPanel()).findByRole("alert")).textContent).toBe(
      "Vorschläge konnten nicht geladen werden.",
    );
  });

  test("in English", async () => {
    await renderMyArea({ locale: "en" });
    const region = await findPanel("My proposals");

    await waitFor(() => expect(rows(region)).toHaveLength(5));
    await waitFor(() =>
      expect(rows(region)[0]?.textContent).toBe(
        "Messeleads.xlsx im AußendienstChanges requested by Dirk Mertens · 40 min agoChanges requested",
      ),
    );
    expect(rows(region).map((row) => row.textContent?.split("·").at(-1))).toEqual([
      " 40 min agoChanges requested",
      " 20 min agoIn review by IT",
      " 2 h agoIn review by IT",
      " 10 min agoAccepted",
      " just nowDeclined",
    ]);
    expect(rows(region)[3]?.textContent).toContain("accepted · now in main");
    expect(within(region).getByRole("link", { name: "All in review" })).toBeTruthy();
  });
});

// Management mode carries no edit entries, whatever the role, as in "Prüfung"; Key-User and
// Expert mode show "Meine Vorschläge" to those who may propose.
describe("'Meine Vorschläge' by mode and role", () => {
  /** Mein Bereich once the model has loaded (its "Zu prüfen" panel is there). */
  async function renderLoaded(options: Parameters<typeof renderMyArea>[0]) {
    const rendered = await renderMyArea(options);
    await screen.findByRole("region", { name: "Zu prüfen" });
    return rendered;
  }

  test("an admin starts in Management mode: no panel; Key-User mode shows it, Management hides it again", async () => {
    const { user, proposals } = await renderLoaded({
      session: session({ user: DIRK, role: "admin" }),
    });
    expect(screen.queryByRole("region", { name: "Meine Vorschläge" })).toBeNull();
    // Hidden, not just empty: the list is not even asked for.
    expect(proposals.queries).toEqual([]);

    const modes = screen.getByRole("group", { name: "Ansichtsmodus" });
    await user.click(within(modes).getByRole("button", { name: "Key-User" }));
    expect(await findPanel()).toBeTruthy();
    await waitFor(() => expect(proposals.queries).toEqual(mineQueries("u-dirk")));

    await user.click(within(modes).getByRole("button", { name: "Management" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Meine Vorschläge" })).toBeNull(),
    );
  });

  test("a KeyUser or an Expert who picked Management mode gets no panel", async () => {
    saveAudience(SABINE.id, "management");
    const first = await renderLoaded({});
    expect(screen.queryByRole("region", { name: "Meine Vorschläge" })).toBeNull();
    first.unmount();

    saveAudience(DIRK.id, "management");
    await renderLoaded({ session: session({ user: DIRK, role: "expert" }) });
    expect(screen.queryByRole("region", { name: "Meine Vorschläge" })).toBeNull();
  });

  test("a viewer cannot propose: no panel in Key-User or Expert mode either", async () => {
    for (const audience of ["keyuser", "expert"] as const) {
      saveAudience(DIRK.id, audience);
      const rendered = await renderLoaded({ session: session({ user: DIRK, role: "viewer" }) });
      expect(screen.queryByRole("region", { name: "Meine Vorschläge" })).toBeNull();
      expect(rendered.proposals.queries).toEqual([]);
      rendered.unmount();
    }
  });
});
