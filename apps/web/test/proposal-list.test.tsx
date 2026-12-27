import { PROPOSAL_REDACTED_TEXT, type Session } from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance, type i18n as I18n } from "i18next";
import { initReactI18next } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type ApiRequest, renderApp, session } from "./helpers";
import { page, proposal, proposalRoutes } from "./proposal-fixtures";
import { proposalDetail, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";
import { holds, queriesSettled, shown } from "./settle";

afterEach(() => void vi.useRealTimers());

const EXPERT = session({ user: { id: "u-dirk", displayName: "Dirk Mertens" }, role: "expert" });
const KEYUSER = session({
  user: { id: "u-sabine", displayName: "Sabine Krüger" },
  role: "keyuser",
  departments: ["org:vertrieb"],
});

/** The interface proposal 13 adds: "Schnittstelle „Angebote“ von CRM nach ERP …". */
const ADD_INTERFACE = {
  op: "addInterface",
  params: { name: "Angebote", source: "element:crm", target: "element:erp" },
} as const;
const ADD_INTERFACE_TEXT = "Schnittstelle „Angebote“ von CRM nach ERP in den Katalog aufnehmen";

// Five proposals as on the Review design, newest first.
const STALE = proposal(13, {
  title: "Angebote per REST ins ERP",
  touchesCatalog: true,
  stale: true,
  conflict: true,
  // Files (the editor): the lines of the model diff.
  changeSummary: {
    summaries: [
      { change: "added", key: "interface:crm_erp", kind: "interface", name: "CRM → ERP" },
      { change: "changed", key: "process:o2c", kind: "process", name: "Order-to-Cash" },
    ],
    count: 2,
  },
});
const EDITOR_TEXT = "Schnittstelle „CRM → ERP“ hinzufügen; Prozess „Order-to-Cash“ ändern";
const O2C = { key: "process:o2c", kind: "process", name: "Order-to-Cash" } as const;
const BPMN = proposal(12, {
  title: "Order-to-Cash: Bonitätsprüfung vor dem Auftrag",
  origin: "bpmn",
  createdBy: { id: "u-sabine", displayName: "Sabine Krüger" },
  changeSummary: {
    summaries: [
      { change: "stepAdded", ...O2C, step: "Bonität prüfen" },
      { change: "stepRemoved", ...O2C, step: "Auftrag prüfen" },
    ],
    count: 3,
  },
});
const BPMN_TEXT =
  "Schritt „Bonität prüfen“ in Order-to-Cash hinzufügen; Schritt „Auftrag prüfen“ aus Order-to-Cash entfernen und 1 weitere Änderung";
const CHANGES_REQUESTED = proposal(10, {
  title: "Messeleads.xlsx im Außendienst",
  origin: "form",
  reviewState: "changes_requested",
  commentCount: 2,
  createdBy: { id: "u-dirk", displayName: "Dirk Mertens" },
});
const SCENARIO = proposal(8, {
  title: "Rückmeldungen Werk B über die BDE",
  origin: "upload",
  target: "scenario/erp-2027",
  departments: ["org:einkauf"],
  commentCount: 1,
  createdBy: { id: "u-thomas", displayName: null },
});
const MERGED = proposal(7, { title: "Beschreibung ergänzt", status: "merged" });
const BOARD = [STALE, BPMN, CHANGES_REQUESTED, SCENARIO, MERGED];
/** The design's counts: "Offen · 5", "Geschlossen · 8". */
const BOARD_TOTALS = { open: 5, merged: 5, declined: 2, withdrawn: 1 };

function app(options: {
  readonly session: Session;
  readonly url?: string;
  readonly proposals?: ReturnType<typeof proposalRoutes>;
  readonly locale?: "de" | "en";
  readonly i18n?: I18n;
}) {
  const proposals = options.proposals ?? proposalRoutes(() => page(BOARD, null, BOARD_TOTALS));
  const review = reviewRoutes();
  return {
    proposals,
    render: () =>
      renderApp({
        url: options.url ?? "/r/main/review",
        session: options.session,
        locale: options.locale,
        i18n: options.i18n,
        routes: (request: ApiRequest) => proposals.routes(request) ?? review(request),
      }),
  };
}

function rows(): HTMLElement[] {
  const table = screen.getByRole("table");
  return within(table).getAllByRole("row").slice(1);
}

/** The cells after the unread one (see `unreadDot`). */
function cells(row: HTMLElement): string[] {
  return within(row)
    .getAllByRole("cell")
    .slice(1)
    .map((cell) => cell.textContent ?? "");
}

/** The unread cell's dot, or `null` for a read row. */
function unreadDot(row: HTMLElement): HTMLElement | null {
  return within(row).getAllByRole("cell")[0]?.querySelector<HTMLElement>("[data-unread]") ?? null;
}

function headers(): string[] {
  return within(screen.getByRole("table"))
    .getAllByRole("columnheader")
    .map((header) => header.textContent ?? "");
}

describe("'Prüfung' in the navigation", () => {
  test.each(["viewer", "keyuser", "expert", "admin"] as const)(
    "the last sidebar entry for a %s, marked on the page",
    async (role) => {
      const { render } = app({ session: session({ role }) });
      await render();

      const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
      const links = within(nav).getAllByRole("link");
      const last = links.at(-1);
      expect(last?.textContent).toBe("Prüfung");
      expect(last?.getAttribute("href")).toBe("/r/main/review");
      expect(last?.getAttribute("aria-current")).toBe("page");
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Prüfung");
    },
  );

  test("verified interview display names render as literal text without raw IDs", async () => {
    await app({
      session: KEYUSER,
      proposals: proposalRoutes(() =>
        page([
          proposal(9, {
            title: "Interview: Sales",
            origin: "interview",
            createdBy: KEYUSER.user,
            changeSummary: {
              count: 1,
              summaries: [
                {
                  op: "setLanePerformer",
                  params: {
                    process: "process:choice",
                    lane: "Lane_Sales",
                    performer: "role:sales.buyer",
                    processName: "<script>unsafe</script>",
                    laneName: "<b>Sales</b>",
                    performerName: "Buyer",
                  },
                },
              ],
            },
          }),
        ]),
      ),
    }).render();
    await screen.findByRole("table");
    const line = rows()[0]?.querySelector("[data-line]");
    expect(line?.textContent).toBe(
      "Buyer übernimmt die Lane <b>Sales</b> in <script>unsafe</script>",
    );
    expect(line?.querySelector("script, b, img")).toBeNull();
    expect(line?.textContent).not.toMatch(/Lane_Sales|sales.buyer|process:choice/);
  });

  test("an identical form summary is not repeated below its title", async () => {
    await app({
      session: KEYUSER,
      proposals: proposalRoutes(() =>
        page([
          proposal(9, {
            title: ADD_INTERFACE_TEXT,
            origin: "form",
            createdBy: KEYUSER.user,
            changeSummary: { summaries: [ADD_INTERFACE], count: 1 },
          }),
        ]),
      ),
    }).render();
    await screen.findByRole("table");
    expect(rows()[0]?.textContent?.split(ADD_INTERFACE_TEXT)).toHaveLength(2);
  });

  test("a redacted title reads the app's words", async () => {
    const redacted = proposal(7, {
      title: PROPOSAL_REDACTED_TEXT,
      status: "merged",
      redacted: ["title"],
    });
    await app({
      session: EXPERT,
      url: "/r/main/review?status=closed",
      proposals: proposalRoutes(() => page([redacted])),
    }).render();
    await screen.findByRole("table");
    const [row] = rows();
    expect(row && within(row).getByRole("link", { name: "Titel geschwärzt" })).toBeTruthy();
    expect(screen.getByRole("table").textContent).not.toContain(PROPOSAL_REDACTED_TEXT);
  });

  test("the palette opens it at the current ref", async () => {
    const { render } = app({ session: KEYUSER, url: "/r/scenario%2Ferp-2027/diagnostics" });
    const { user, router } = await render();

    await user.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Befehlspalette" });
    await user.click(within(dialog).getByRole("option", { name: /Prüfung/ }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/r/scenario%2Ferp-2027/review"),
    );
  });
});

describe("proposal list", () => {
  test("Expert mode: the open proposals with branch, target and status chips", async () => {
    const { render, proposals } = app({ session: EXPERT });
    await render();
    await screen.findByRole("table");

    expect(proposals.queries).toEqual(["limit=50&sort=updated&status=open"]);
    expect(headers()).toEqual([
      "Ungelesen",
      "Nr.",
      "Vorschlag",
      "Von",
      "Abteilungen",
      "Herkunft",
      "Ziel",
      "Aktualisiert",
      "Kommentare",
      "Status",
    ]);
    const [stale, bpmn, own, other, merged] = rows();
    // The title, what it changes, the branch; the chips "veraltet" and "Konflikt".
    await waitFor(() =>
      expect(cells(stale as HTMLElement)).toEqual([
        "#13",
        `Angebote per REST ins ERP${EDITOR_TEXT}proposal/13 · e6d4f18`,
        "Kai Berger",
        "Vertrieb, Katalog",
        "Editor",
        "main",
        "3. Nov. 2025",
        "00 Kommentare",
        "in PrüfungveraltetKonflikt",
      ]),
    );
    // The process editor's proposal reads step by step.
    expect((bpmn as HTMLElement).querySelector("[data-line]")?.textContent).toBe(BPMN_TEXT);
    // Without a change summary (its files change no element, or stored by an older version): no
    // line.
    expect((other as HTMLElement).querySelector("[data-line]")).toBeNull();
    expect(cells(bpmn as HTMLElement)[4]).toBe("Prozess-Editor");
    expect(cells(own as HTMLElement)[2]).toBe("Sie");
    const changesRequested = within(own as HTMLElement).getByText("Rückfrage");
    expect(changesRequested.className).toContain("font-semibold");
    expect(changesRequested.getAttribute("data-tone")).toBe("accent");
    expect(cells(other as HTMLElement).slice(2, 6)).toEqual([
      "u-thomas",
      "Einkauf",
      "Upload",
      "scenario/erp-2027",
    ]);
    expect(
      within(merged as HTMLElement)
        .getByText("übernommen")
        .getAttribute("data-tone"),
    ).toBe("ok");
    // Every title, open or closed, opens the proposal's review page at the current ref.
    expect(
      within(stale as HTMLElement)
        .getByRole("link", { name: "Angebote per REST ins ERP" })
        .getAttribute("href"),
    ).toBe("/r/main/review/proposals/13");
    expect(
      within(merged as HTMLElement)
        .getByRole("link", { name: "Beschreibung ergänzt" })
        .getAttribute("href"),
    ).toBe("/r/main/review/proposals/7");
    // The counts are the server's totals, as the design draws them.
    expect(screen.getByText("5 offene Vorschläge · zuletzt geändert zuerst")).toBeTruthy();
    expect(
      screen.getByText(
        "● ungelesen · veraltet: das Ziel hat sich bewegt · Konflikt: die Übernahme hätte Konflikte",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Offen · 5" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Geschlossen · 8" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(screen.getByRole("button", { name: "Vorschläge · 5" })).toBeTruthy();
  });

  test("Key-User mode: own and Vertrieb's proposals, open and closed, without technical columns", async () => {
    const proposals = proposalRoutes(() =>
      page([STALE, BPMN, proposal(5, { createdBy: KEYUSER.user, status: "withdrawn" })]),
    );
    const { render } = app({ session: KEYUSER, proposals });
    await render();
    await screen.findByRole("table");

    // One request: the own proposals widened by Vertrieb's, so the totals count them exactly.
    expect(proposals.queries).toEqual([
      "createdBy=u-sabine&limit=50&orDepartment=org:vertrieb&sort=updated",
    ]);
    expect(screen.getByText("3 Vorschläge · zuletzt geändert zuerst")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Vorschläge · 3" })).toBeTruthy();
    expect(rows().map((row) => cells(row)[0])).toEqual(["#13", "#12", "#5"]);
    expect(headers()).toEqual([
      "Ungelesen",
      "Nr.",
      "Vorschlag",
      "Von",
      "Herkunft",
      "Aktualisiert",
      "Kommentare",
      "Status",
    ]);
    expect(cells(rows()[1] as HTMLElement).slice(0, 3)).toEqual([
      "#12",
      `Order-to-Cash: Bonitätsprüfung vor dem Auftrag${BPMN_TEXT}`,
      "Sie",
    ]);
    expect(screen.queryByText(/proposal\/12/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Meine und Vertrieb" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      (screen.getByRole("combobox", { name: "Status" }) as HTMLSelectElement).selectedOptions[0]
        ?.textContent,
    ).toBe("Offen und geschlossen");
  });

  test("Key-User mode: a row's line is the Rückfrage, what it changes or how it ended", async () => {
    const dirk = { id: "u-dirk", displayName: "Dirk Mertens" };
    const jonas = { id: "u-jonas", displayName: "Jonas Fischer" };
    const own = { createdBy: KEYUSER.user };
    const proposals = proposalRoutes(() =>
      page([
        proposal(10, {
          ...own,
          reviewState: "changes_requested",
          changesRequest: { by: dirk, at: "2025-11-03T09:12:00.000Z" },
          changeSummary: { summaries: [ADD_INTERFACE], count: 1 },
        }),
        proposal(9, { ...own, changeSummary: { summaries: [ADD_INTERFACE], count: 4 } }),
        proposal(8, { ...own, reviewState: "changes_requested" }),
        proposal(7, { ...own, status: "merged" }),
        proposal(6, {
          ...own,
          status: "declined",
          closedBy: dirk,
          closeReason: "Die Preise kommen schon aus dem ERP.",
        }),
        proposal(5, { createdBy: jonas, status: "withdrawn", closedBy: jonas }),
        proposal(4, { ...own, status: "withdrawn", closedBy: KEYUSER.user }),
        proposal(3, {
          ...own,
          status: "declined",
          closedBy: dirk,
          closeReason: PROPOSAL_REDACTED_TEXT,
          redacted: ["reason"],
        }),
      ]),
    );
    const { render } = app({ session: KEYUSER, proposals });
    await render();
    await screen.findByRole("table");

    const line = (row: HTMLElement) => row.querySelector("[data-line]")?.textContent ?? null;
    await waitFor(() =>
      expect(rows().map(line)).toEqual([
        "Rückfrage von Dirk Mertens · 3. Nov. 2025",
        `${ADD_INTERFACE_TEXT} und 3 weitere Änderungen`,
        // Its Rückfrage was deleted: nobody to name.
        "Rückfrage · 3. Nov. 2025",
        "übernommen · Stand main",
        "abgelehnt: „Die Preise kommen schon aus dem ERP.“",
        "zurückgezogen von Jonas Fischer",
        "von Ihnen zurückgezogen",
        "abgelehnt, die Begründung ist geschwärzt",
      ]),
    );
    expect(screen.getByRole("table").textContent).not.toContain(PROPOSAL_REDACTED_TEXT);
    // The Konflikt chip shows only where the list says so.
    expect(screen.queryByText("Konflikt")).toBeNull();
  });

  test("Management mode: every proposal, open and closed, with departments", async () => {
    const { render, proposals } = app({ session: session({ role: "viewer" }) });
    await render();
    await screen.findByRole("table");

    expect(proposals.queries).toEqual(["limit=50&sort=updated"]);
    expect(headers()).toContain("Abteilungen");
    expect(headers()).not.toContain("Ziel");
    expect(screen.queryByRole("group", { name: "Auswahl" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Abteilung" })).toBeTruthy();
  });

  test("filters come from the URL and go back into it", async () => {
    const { render, proposals } = app({
      session: EXPERT,
      url: "/r/main/review?status=closed&department=org%3Aeinkauf&target=scenario%2Ferp-2027&scope=bogus",
    });
    const { user, router } = await render();
    await screen.findByRole("table");

    expect(proposals.queries).toEqual([
      "department=org:einkauf&limit=50&sort=updated&status=merged&status=declined&status=withdrawn&target=scenario/erp-2027",
    ]);
    expect(
      screen.getByRole("button", { name: "Geschlossen · 8" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByText("8 geschlossene Vorschläge · zuletzt geändert zuerst")).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Abteilung" }) as HTMLSelectElement).value).toBe(
      "org:einkauf",
    );
    expect((screen.getByRole("combobox", { name: "Ziel" }) as HTMLSelectElement).value).toBe(
      "scenario/erp-2027",
    );

    await user.selectOptions(screen.getByRole("combobox", { name: "Herkunft" }), "Formular");
    await waitFor(() => expect(router.state.location.search).toMatchObject({ origin: "form" }));
    await waitFor(() => expect(proposals.queries.at(-1)).toContain("origin=form"));

    // The default status leaves the URL.
    await user.click(screen.getByRole("button", { name: "Offen · 5" }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        department: "org:einkauf",
        origin: "form",
        target: "scenario/erp-2027",
      }),
    );
    expect(proposals.queries.at(-1)).toBe(
      "department=org:einkauf&limit=50&origin=form&sort=updated&status=open&target=scenario/erp-2027",
    );
  });

  test("Key-User switches to all proposals", async () => {
    const { render, proposals } = app({ session: KEYUSER });
    const { user, router } = await render();
    await screen.findByRole("table");

    await user.click(screen.getByRole("button", { name: "Alle" }));

    await waitFor(() => expect(router.state.location.search).toEqual({ scope: "all" }));
    await waitFor(() => expect(proposals.queries.at(-1)).toBe("limit=50&sort=updated"));
    expect(headers()).toContain("Abteilungen");
  });

  test("a filter the mode has no control for still shows one, and it clears", async () => {
    const { render, proposals } = app({ session: KEYUSER, url: "/r/main/review?origin=upload" });
    const { user, router } = await render();
    await screen.findByRole("table");

    expect(proposals.queries).toEqual([
      "createdBy=u-sabine&limit=50&orDepartment=org:vertrieb&origin=upload&sort=updated",
    ]);
    const origin = screen.getByRole("combobox", { name: "Herkunft" }) as HTMLSelectElement;
    expect(origin.value).toBe("upload");
    expect(screen.queryByRole("combobox", { name: "Ziel" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Abteilung" })).toBeNull();

    await user.selectOptions(origin, "Jede Herkunft");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(screen.queryByRole("combobox", { name: "Herkunft" })).toBeNull();
  });

  test("Management with a scope from the URL shows the scope control", async () => {
    const { render } = app({
      session: session({ role: "viewer" }),
      url: "/r/main/review?scope=mine",
    });
    const { user, router } = await render();
    await screen.findByRole("table");

    expect(screen.getByRole("button", { name: "Meine" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Alle" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(screen.queryByRole("group", { name: "Auswahl" })).toBeNull();
  });

  test("pages:'Weitere laden' asks for the next cursor; the counts are the totals, not the rows", async () => {
    const totals = { open: 4, merged: 2, declined: 1, withdrawn: 0 };
    const proposals = proposalRoutes((query) =>
      query.get("cursor") === "12"
        ? page([proposal(11), proposal(10)], null, totals)
        : page([proposal(13), proposal(12)], "12", totals),
    );
    const { render } = app({ session: EXPERT, proposals });
    const { user } = await render();
    await screen.findByRole("table");
    expect(rows().map((row) => cells(row)[0])).toEqual(["#13", "#12"]);
    expect(screen.getByText("4 offene Vorschläge · zuletzt geändert zuerst")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Vorschläge · 4" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Geschlossen · 3" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Weitere laden" }));

    await waitFor(() =>
      expect(rows().map((row) => cells(row)[0])).toEqual(["#13", "#12", "#11", "#10"]),
    );
    expect(proposals.queries).toEqual([
      "limit=50&sort=updated&status=open",
      "cursor=12&limit=50&sort=updated&status=open",
    ]);
    expect(screen.queryByRole("button", { name: "Weitere laden" })).toBeNull();
  });

  test("a failed next page keeps the rows and says so", async () => {
    const proposals = proposalRoutes((query) =>
      query.get("cursor") === "12" ? 500 : page([proposal(13), proposal(12)], "12"),
    );
    const { render } = app({ session: EXPERT, proposals });
    const { user } = await render();
    await screen.findByRole("table");

    await user.click(screen.getByRole("button", { name: "Weitere laden" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Weitere Vorschläge konnten nicht geladen werden.",
    );
    expect(rows().map((row) => cells(row)[0])).toEqual(["#13", "#12"]);
  });

  test("a Key-User's department filter outside the scope is one request the server narrows", async () => {
    // Key-User (Vertrieb) filtering by Einkauf: their own and Vertrieb's proposals of Einkauf.
    const proposals = proposalRoutes(() =>
      page([proposal(4, { departments: ["org:einkauf", "org:vertrieb"] })]),
    );
    const { render } = app({
      session: KEYUSER,
      url: "/r/main/review?department=org%3Aeinkauf",
      proposals,
    });
    await render();

    await waitFor(() => expect(rows().map((row) => cells(row)[0])).toEqual(["#4"]));
    expect(proposals.queries).toEqual([
      "createdBy=u-sabine&department=org:einkauf&limit=50&orDepartment=org:vertrieb&sort=updated",
    ]);
  });

  test("asks again until a late merge check is there, on every loaded page, and then no more", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let checked = false;
    const { proposals, render } = app({
      session: EXPERT,
      proposals: proposalRoutes((query) =>
        query.has("cursor")
          ? page([
              proposal(3, {
                stale: true,
                ...(checked ? { conflict: true } : { conflictPending: true }),
              }),
            ])
          : page([proposal(4)], "4"),
      ),
    });
    const { queryClient, user } = await render();
    await user.click(await screen.findByRole("button", { name: "Weitere laden" }));
    await shown(() => screen.queryByText("veraltet"));
    await queriesSettled(queryClient);
    expect(screen.queryByText("Konflikt")).toBeNull();

    const before = proposals.queries.length;
    checked = true;
    // At most the longest wait of `whileConflictPending`.
    vi.advanceTimersByTime(10_000);
    await holds(() => proposals.queries.length > before);
    await shown(() => screen.queryByText("Konflikt"));
    await queriesSettled(queryClient);

    const after = proposals.queries.length;
    vi.advanceTimersByTime(10_000);
    await queriesSettled(queryClient);
    expect(proposals.queries.length).toBe(after);
  });

  test("empty: a short text, and with filters 'Filter zurücksetzen'", async () => {
    const { render } = app({
      session: EXPERT,
      proposals: proposalRoutes(() => page([])),
    });
    await render();

    expect(await screen.findByText("Keine offenen Vorschläge")).toBeTruthy();
    expect(screen.getByText(/Vorschläge entstehen beim Hochladen/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Filter zurücksetzen" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  test("empty with filters: the reset returns to the defaults", async () => {
    const { render, proposals } = app({
      session: EXPERT,
      url: "/r/main/review?status=closed&origin=git",
      proposals: proposalRoutes(() => page([])),
    });
    const { user, router } = await render();

    expect(await screen.findByText("Keine geschlossenen Vorschläge")).toBeTruthy();
    expect(screen.getByText("Kein Vorschlag passt zu den Filtern.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));

    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await waitFor(() => expect(proposals.queries.at(-1)).toBe("limit=50&sort=updated&status=open"));
    expect(await screen.findByText("Keine offenen Vorschläge")).toBeTruthy();
  });

  test("a failed list says so", async () => {
    const { render } = app({ session: EXPERT, proposals: proposalRoutes(() => 500) });
    await render();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Vorschläge konnten nicht geladen werden.",
    );
  });

  test("English", async () => {
    const { render } = app({ session: EXPERT, locale: "en" });
    await render();
    await screen.findByRole("table");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Review");
    const [stale, , own, , merged] = rows();
    expect(cells(stale as HTMLElement).slice(3)).toEqual([
      "Vertrieb, Catalog",
      "Editor",
      "main",
      "3 Nov 2025",
      "00 comments",
      "In reviewStaleConflict",
    ]);
    expect(within(own as HTMLElement).getByText("Changes requested")).toBeTruthy();
    expect(within(merged as HTMLElement).getByText("Accepted")).toBeTruthy();
    expect(screen.getByText("5 open proposals · most recently updated first")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open · 5" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Closed · 8" })).toBeTruthy();
    expect(
      screen.getByText(
        "● unread · stale: the target has moved · conflict: the merge would conflict",
      ),
    ).toBeTruthy();
  });
});

describe("unread markers", () => {
  const UNREAD = [
    { ...STALE, unread: true },
    BPMN,
    { ...CHANGES_REQUESTED, unread: true },
    SCENARIO,
    MERGED,
  ];

  test("an unread row starts with the accent dot named 'ungelesen'; read rows have none", async () => {
    const { render } = app({ session: EXPERT, proposals: proposalRoutes(() => page(UNREAD)) });
    await render();
    await screen.findByRole("table");

    const dots = rows().map((row) => unreadDot(row));
    expect(dots.map((dot) => dot !== null)).toEqual([true, false, true, false, false]);
    const dot = dots[0] as HTMLElement;
    expect(dot.className).toContain("text-accent");
    expect(dot.getAttribute("title")).toBe("ungelesen");
    expect(dot.textContent).toBe("●ungelesen");
    expect(dot.querySelector("[aria-hidden='true']")?.textContent).toBe("●");
  });

  test("opening an unread proposal clears its dot in the list, without loading the list again", async () => {
    const detail = proposalReviewRoutes({ detail: proposalDetail({ number: 13 }) });
    const list = proposalRoutes(() => page(UNREAD));
    const review = reviewRoutes();
    const { user } = await renderApp({
      url: "/r/main/review",
      session: EXPERT,
      routes: (request: ApiRequest) =>
        list.routes(request) ?? detail.routes(request) ?? review(request),
    });
    await screen.findByRole("table");
    expect(unreadDot(rows()[0] as HTMLElement)).not.toBeNull();

    await user.click(screen.getByRole("link", { name: "Angebote per REST ins ERP" }));
    await waitFor(() => expect(detail.requests).toContain("/api/v1/proposals/13"));
    await user.click(await screen.findByRole("link", { name: "Prüfung" }));
    await screen.findByRole("table");

    expect(unreadDot(rows()[0] as HTMLElement)).toBeNull();
    // Proposal 10 was not opened: it stays unread.
    expect(unreadDot(rows()[2] as HTMLElement)).not.toBeNull();
    expect(list.queries).toEqual(["limit=50&sort=updated&status=open"]);
  });
});

// --- no hard-coded strings -----------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

function markedI18n() {
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: { ...resources.de, ui: mark(resources.de.ui) as LocaleResources["ui"] } },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** Company data (titles, names, departments), numbers, refs and commits shown as they are. */
const DATA =
  /^(?:DM|SK|C4visual|main|#\d+|proposal\/\d+|[0-9a-f]{7}|scenario\/erp-2027|snapshot\/ist-2026-q4|u-thomas|Kai Berger|Sabine Krüger|Dirk Mertens|Vertrieb|Einkauf|\d+\. \w+\.? \d{4}|Angebote per REST ins ERP|Order-to-Cash: Bonitätsprüfung vor dem Auftrag|Messeleads\.xlsx im Außendienst|Rückmeldungen Werk B über die BDE|Beschreibung ergänzt)$/;

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    if (/\p{L}/u.test(text) && !text.includes("⟦") && !DATA.test(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value === null || !/\p{L}/u.test(value) || value.includes("⟦")) continue;
      // The full date of a time is the browser's date format, not a text.
      if (attribute === "title" && element.tagName === "TIME") continue;
      found.push(value);
    }
  }
  return found;
}

describe("no hard-coded strings on 'Prüfung'", () => {
  test("Expert mode with rows", async () => {
    const { render } = app({ session: EXPERT, i18n: markedI18n() });
    await render();
    await screen.findByRole("table");

    expect(unmarkedTexts(document.body)).toEqual([]);
  });

  test("Key-User mode and the empty state with filters", async () => {
    const { render } = app({
      session: KEYUSER,
      url: "/r/main/review?status=open",
      i18n: markedI18n(),
      proposals: proposalRoutes(() => page([])),
    });
    await render();
    await screen.findByRole("button", { name: /Filter zurücksetzen/ });

    expect(unmarkedTexts(document.body)).toEqual([]);
  });
});
