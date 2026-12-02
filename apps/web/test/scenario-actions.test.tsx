import type { RefInfo, UserRole } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { compareTarget, refSlugOf, writeProblem } from "../src/features/scenarios/scenarios";
import { ApiRequestError } from "../src/lib/api";
import {
  type ApiRequest,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  refInfo,
  renderApp,
  session,
} from "./helpers";

// The scenario and snapshot actions of the ref switcher and the fork
// notice under a scenario's page header.

const OTHER = "89abcdef0123456789abcdef0123456789abcdef";

const Q3: RefInfo = {
  ...refInfo("snapshot/ist-2026-q3", "snapshot"),
  snapshot: {
    createdAt: "2026-09-30T16:00:00.000Z",
    createdBy: "Sabine Krüger",
    note: "Ist-Stand zum Quartalsende, vor der ERP-Planung",
  },
};

const Q2: RefInfo = {
  ...refInfo("snapshot/ist-2026-q2", "snapshot"),
  snapshot: { createdAt: "2026-06-30T16:00:00.000Z", createdBy: "Dirk Mertens", note: null },
};

const REFS: RefInfo[] = [
  refInfo("main", "main"),
  refInfo("scenario/erp-2027", "scenario"),
  refInfo("scenario/lvs-werk-b-2026", "scenario"),
  { ...refInfo("proposal/8", "proposal"), proposal: { number: 8, title: "Rückmeldungen BDE" } },
  Q2,
  Q3,
];

/** An answer of `GET /api/v1/compare` for main → `head` with `count` commits on main since. */
function compareAnswer(head: string, count: number | null) {
  return {
    mode: "fork",
    base: { ref: "main", commit: OTHER },
    head: { ref: head, commit: OTHER },
    mergeBase: count === null ? null : OTHER,
    from: OTHER,
    fromCommittedAt: "2026-11-02T09:30:00.000Z",
    diff: { added: [], removed: [], changed: [] },
    diagrams: [],
    changeCount: 0,
    diagnosticsDelta: { introduced: [], resolved: [] },
    baseCommitsSinceFork: count,
    names: {},
    parents: {},
    steps: {},
  };
}

/** Renders the app as `role` with REFS; `routes` answers the writes. */
async function renderAs(
  role: UserRole,
  options: {
    readonly url?: string;
    readonly locale?: "de" | "en";
    readonly routes?: (request: ApiRequest) => Response | undefined;
    /** The refs `GET /api/v1/refs` answers, read at each call (default: REFS). */
    readonly refs?: RefInfo[];
  } = {},
) {
  return renderApp({
    url: options.url ?? "/r/main/landscape",
    session: session({ role }),
    refs: options.refs ?? REFS,
    ...(options.locale === undefined ? {} : { locale: options.locale }),
    ...(options.routes === undefined ? {} : { routes: options.routes }),
  });
}

async function openSwitcher(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
  await user.click(screen.getByRole("button", { name: /^(Stand|Version): / }));
  const popover = await screen.findByRole("dialog", { name: /^(Stand wählen|Choose a ref)$/ });
  await within(popover).findAllByText(/^snapshot\//);
  return popover;
}

const ACTIONS = /^(Szenario anlegen|Snapshot anlegen|Szenario daraus anlegen|Archivieren)$/;

describe("who sees the actions", () => {
  test.each<UserRole>(["viewer", "keyuser"])(
    "a %s sees the refs and 'Vergleichen', no create or archive action",
    async (role) => {
      const { user } = await renderAs(role);

      const popover = await openSwitcher(user);

      expect(within(popover).queryAllByRole("button", { name: ACTIONS })).toEqual([]);
      expect(within(popover).getAllByRole("button", { name: "Vergleichen" })).toHaveLength(2);
    },
  );

  test.each<UserRole>(["expert", "admin"])(
    "an %s sees create, 'Szenario daraus anlegen' and 'Archivieren'",
    async (role) => {
      const { user } = await renderAs(role);

      const popover = await openSwitcher(user);

      const names = within(popover)
        .getAllByRole("button", { name: ACTIONS })
        .map((button) => button.textContent);
      expect(names).toEqual([
        "Archivieren",
        "Archivieren",
        "Szenario daraus anlegen",
        "Szenario daraus anlegen",
        "Szenario anlegen",
        "Snapshot anlegen",
      ]);
    },
  );

  test("on a snapshot there is nothing to take a snapshot of", async () => {
    const { user } = await renderAs("expert", { url: "/r/snapshot%2Fist-2026-q3/landscape" });

    const popover = await openSwitcher(user);

    expect(within(popover).getByRole("button", { name: "Szenario anlegen" })).toBeTruthy();
    expect(within(popover).queryByRole("button", { name: "Snapshot anlegen" })).toBeNull();
  });
});

describe("snapshot rows", () => {
  test("show date, author and note, in German and English", async () => {
    const de = await renderAs("viewer");
    const popover = await openSwitcher(de.user);
    expect(within(popover).getByText("30. Sept. 2026 · Sabine Krüger")).toBeTruthy();
    expect(within(popover).getByText("30. Juni 2026 · Dirk Mertens")).toBeTruthy();
    expect(
      within(popover).getByText("Ist-Stand zum Quartalsende, vor der ERP-Planung"),
    ).toBeTruthy();
    de.unmount();

    const en = await renderAs("viewer", { locale: "en" });
    const english = await openSwitcher(en.user);
    expect(within(english).getByText("30 Sept 2026 · Sabine Krüger")).toBeTruthy();
    expect(within(english).getAllByRole("button", { name: "Compare" })).toHaveLength(2);
    expect(within(english).getByText("Scenarios")).toBeTruthy();
    expect(within(english).getByRole("button", { name: "scenario/erp-2027 · To-be" })).toBeTruthy();
  });

  test("'Vergleichen' opens the shown ref's landscape compared with the snapshot", async () => {
    const { user, router } = await renderAs("viewer", { url: "/r/scenario%2Ferp-2027/landscape" });

    const popover = await openSwitcher(user);
    const row = within(popover).getByRole("button", { name: /^snapshot\/ist-2026-q3/ });
    const buttons = row.closest("div.flex-col") as HTMLElement;
    await user.click(within(buttons).getByRole("button", { name: "Vergleichen" }));

    await waitFor(() => expect(currentPath(router)).toBe("/r/scenario%2Ferp-2027/landscape"));
    // The direct comparison, "Änderungen zeigen" on and the side list open.
    expect(router.state.location.search).toEqual({
      compare: "snapshot/ist-2026-q3",
      changes: true,
      changeList: true,
    });
    expect(screen.queryByRole("dialog", { name: "Stand wählen" })).toBeNull();
  });

  test("compareTarget: on the snapshot itself, main is compared with it", () => {
    expect(compareTarget("main", "snapshot/a")).toEqual({ ref: "main", compare: "snapshot/a" });
    expect(compareTarget("snapshot/a", "snapshot/a")).toEqual({
      ref: "main",
      compare: "snapshot/a",
    });
  });
});

describe("Szenario anlegen", () => {
  test("from main: the name previews its slug, the new scenario opens", async () => {
    const created = refInfo("scenario/erp-abloesung-2028", "scenario");
    const posts: unknown[] = [];
    const { user, router } = await renderAs("expert", {
      url: "/r/main/process",
      routes: ({ method, url, body }) => {
        if (method === "POST" && url === "/api/v1/scenarios") {
          posts.push(body);
          return json(201, created);
        }
        return undefined;
      },
    });

    await user.click(
      within(await openSwitcher(user)).getByRole("button", { name: "Szenario anlegen" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Szenario anlegen" });
    expect(within(dialog).getByText(/Ein Soll-Stand, der vom Ausgangsstand abzweigt/)).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: "main · Ist-Stand" })).toHaveProperty(
      "checked",
      true,
    );
    expect(within(dialog).getByRole("combobox", { name: "Snapshot" })).toHaveProperty(
      "disabled",
      true,
    );
    await user.type(within(dialog).getByLabelText("Name"), "ERP-Ablösung 2028");
    expect(within(dialog).getByText("scenario/erp-abloesung-2028")).toBeTruthy();
    expect(dialog.querySelector("p[id$='-hint']")?.textContent).toBe(
      "Endgültiger Name: scenario/erp-abloesung-2028",
    );
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));

    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/scenario%2Ferp-abloesung-2028/process"),
    );
    expect(posts).toEqual([{ name: "erp-abloesung-2028", from: "main" }]);
    expect(screen.queryByRole("dialog", { name: "Szenario anlegen" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Stand: scenario/erp-abloesung-2028 · Soll" }),
    ).toBeTruthy();
  });

  test("'Szenario daraus anlegen' prefills the snapshot as Ausgangsstand", async () => {
    const posts: unknown[] = [];
    const { user, router } = await renderAs("expert", {
      routes: ({ method, url, body }) => {
        if (method === "POST" && url === "/api/v1/scenarios") {
          posts.push(body);
          return json(201, refInfo("scenario/rueckblick-q3", "scenario"));
        }
        return undefined;
      },
    });

    const popover = await openSwitcher(user);
    const row = within(popover).getByRole("button", { name: /^snapshot\/ist-2026-q3/ });
    const block = row.closest("div.flex-col") as HTMLElement;
    await user.click(within(block).getByRole("button", { name: "Szenario daraus anlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "Szenario anlegen" });
    expect(within(dialog).getByRole("radio", { name: "Snapshot" })).toHaveProperty("checked", true);
    const select = within(dialog).getByRole("combobox", { name: "Snapshot" }) as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    expect(select.value).toBe("snapshot/ist-2026-q3");
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "snapshot/ist-2026-q2 · 30. Juni 2026",
      "snapshot/ist-2026-q3 · 30. Sept. 2026",
    ]);
    await user.type(within(dialog).getByLabelText("Name"), "Rückblick Q3");
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));

    await waitFor(() => expect(currentPath(router)).toBe("/r/scenario%2Frueckblick-q3/landscape"));
    expect(posts).toEqual([{ name: "rueckblick-q3", from: "snapshot/ist-2026-q3" }]);
  });

  test("a name in use is the field's error, before and after the request", async () => {
    let calls = 0;
    const { user, fetchMock } = await renderAs("expert", {
      routes: ({ method, url }) => {
        if (method !== "POST" || url !== "/api/v1/scenarios") return undefined;
        calls++;
        return apiErrorResponse(409, "conflict");
      },
    });

    await user.click(
      within(await openSwitcher(user)).getByRole("button", { name: "Szenario anlegen" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Szenario anlegen" });
    const name = within(dialog).getByLabelText("Name");

    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Bitte einen Namen mit Buchstaben oder Ziffern angeben.",
    );

    await user.type(name, "ERP 2027");
    expect(within(dialog).getByRole("alert").textContent).toBe("Diesen Namen gibt es schon.");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    expect(calls).toBe(0);

    // Taken on the server only (archived meanwhile, or someone else was faster).
    await user.clear(name);
    await user.type(name, "Neu 2029");
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toBe("Diesen Namen gibt es schon."),
    );
    expect(calls).toBe(1);
    expect(apiCalls(fetchMock)).toContain("POST /api/v1/scenarios");
  });
});

describe("Snapshot anlegen", () => {
  test("of the scenario shown: final name, note, the permanent note; the snapshot opens", async () => {
    const posts: unknown[] = [];
    const { user, router } = await renderAs("admin", {
      url: "/r/scenario%2Ferp-2027/landscape",
      routes: ({ method, url, body }) => {
        if (method === "POST" && url === "/api/v1/snapshots") {
          posts.push(body);
          return json(201, {
            ...refInfo("snapshot/ist-2026-q4", "snapshot"),
            snapshot: {
              createdAt: "2026-11-12T09:00:00.000Z",
              createdBy: "Dirk Mertens",
              note: "Jahresende",
            },
          });
        }
        return undefined;
      },
    });

    await user.click(
      within(await openSwitcher(user)).getByRole("button", { name: "Snapshot anlegen" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Snapshot anlegen" });
    expect(
      within(dialog).getByText(
        "Hält den aktuellen Stand von scenario/erp-2027 fest, mit Datum und Ihrem Namen.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("note").textContent).toBe(
      "Ein Snapshot kann nicht geändert oder gelöscht werden. Er bleibt so, wie scenario/erp-2027 jetzt ist.",
    );
    await user.type(within(dialog).getByLabelText("Name"), "Ist 2026 Q4");
    expect(within(dialog).getByText("snapshot/ist-2026-q4")).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Notiz (optional)"), "  Jahresende ");
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));

    await waitFor(() => expect(currentPath(router)).toBe("/r/snapshot%2Fist-2026-q4/landscape"));
    expect(posts).toEqual([{ name: "ist-2026-q4", ref: "scenario/erp-2027", note: "Jahresende" }]);
  });

  test("in English, without a note", async () => {
    const posts: unknown[] = [];
    const { user } = await renderAs("expert", {
      locale: "en",
      routes: ({ method, url, body }) => {
        if (method === "POST" && url === "/api/v1/snapshots") {
          posts.push(body);
          return json(201, refInfo("snapshot/ist-2026-q4", "snapshot"));
        }
        return undefined;
      },
    });

    await user.click(
      within(await openSwitcher(user)).getByRole("button", { name: "Create snapshot" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Create snapshot" });
    expect(within(dialog).getByRole("note").textContent).toBe(
      "A snapshot cannot be changed or deleted. It stays as main is now.",
    );
    expect(dialog.querySelector("p[id$='-hint']")?.textContent).toBe("Final name: snapshot/…");
    await user.type(within(dialog).getByLabelText("Name"), "Ist 2026 Q4");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(posts).toEqual([{ name: "ist-2026-q4", ref: "main" }]));
  });
});

describe("Szenario archivieren", () => {
  /** Answers the open proposals of a scenario and its archive. */
  function archiveRoutes(open: readonly number[], archives: string[]) {
    return ({ method, url }: ApiRequest) => {
      if (method === "GET" && url.startsWith("/api/v1/proposals?")) {
        const proposals = open.map((number) => ({
          number,
          ref: `proposal/${number}`,
          title: number === 8 ? "Rückmeldungen Werk B über die BDE" : `Vorschlag ${number}`,
          status: "open",
          origin: "editor",
          target: "scenario/erp-2027",
          departments: [],
          touchesCatalog: false,
          createdBy: { id: "u-sabine", displayName: "Sabine Krüger" },
          createdAt: "2026-11-01T10:00:00.000Z",
          updatedAt: "2026-11-01T10:00:00.000Z",
          head: OTHER,
          base: OTHER,
          stale: false,
          commentCount: 0,
          unread: false,
        }));
        return json(200, {
          proposals,
          nextCursor: null,
          totals: { open: proposals.length, merged: 0, declined: 0, withdrawn: 0 },
        });
      }
      if (method === "POST" && url.startsWith("/api/v1/scenarios/")) {
        archives.push(url);
        return json(200, {
          name: "scenario/erp-2027",
          archiveRef: "refs/archive/scenario/erp-2027",
          commit: OTHER,
        });
      }
      return undefined;
    };
  }

  async function openArchive(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
    const popover = await openSwitcher(user);
    const row = within(popover).getByRole("button", { name: "scenario/erp-2027 · Soll" });
    await user.click(
      within(row.parentElement as HTMLElement).getByRole("button", { name: "Archivieren" }),
    );
    return screen.findByRole("dialog", { name: "Szenario archivieren?" });
  }

  test("archives the scenario shown and switches to main", async () => {
    const archives: string[] = [];
    // Like the server, the archived scenario leaves the ref list.
    const refs = [...REFS];
    const archive = archiveRoutes([], archives);
    const { user, router, fetchMock } = await renderAs("expert", {
      url: "/r/scenario%2Ferp-2027/landscape",
      refs,
      routes: (request) => {
        const answer = archive(request);
        if (request.method === "POST" && answer !== undefined) {
          refs.splice(
            refs.findIndex((ref) => ref.name === "scenario/erp-2027"),
            1,
          );
        }
        return answer;
      },
    });

    const dialog = await openArchive(user);
    expect(dialog.textContent).toContain(
      "scenario/erp-2027 wird nach Archiviert verschoben. Sie können den Stand schreibgeschützt öffnen und unter seinem ursprünglichen Namen wiederherstellen, sobald dieser frei ist.",
    );
    const confirm = within(dialog).getByRole("button", { name: "Archivieren" });
    await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
    await user.click(confirm);

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/landscape"));
    expect(archives).toEqual(["/api/v1/scenarios/erp-2027/archive"]);
    expect(apiCalls(fetchMock)).toContain(
      "GET /api/v1/proposals?limit=100&status=open&target=scenario%2Ferp-2027",
    );
    const popover = await openSwitcher(user);
    expect(within(popover).queryByText("scenario/erp-2027")).toBeNull();
  });

  test("an open proposal on the scenario: a neutral note, 'Archivieren' disabled with the reason", async () => {
    const archives: string[] = [];
    const { user } = await renderAs("expert", { routes: archiveRoutes([8], archives) });

    const dialog = await openArchive(user);

    const note = await within(dialog).findByRole("note");
    expect(note.textContent).toContain(
      "Ein offener Vorschlag zielt auf dieses Szenario. Vorschlag #8 „Rückmeldungen Werk B über die BDE“ muss erst übernommen, abgelehnt oder zurückgezogen sein.",
    );
    expect(within(note).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href")).toBe(
      "/r/scenario%2Ferp-2027/review/proposals/8",
    );
    expect(within(dialog).getByRole("button", { name: "Archivieren" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(within(dialog).getByText("Offener Vorschlag #8")).toBeTruthy();
    expect(archives).toEqual([]);
  });

  test("a proposal opened meanwhile: the refusal names it", async () => {
    let listed = 0;
    const { user } = await renderAs("expert", {
      locale: "en",
      routes: ({ method, url }) => {
        if (method === "GET" && url.startsWith("/api/v1/proposals?")) {
          listed++;
          return json(200, {
            proposals: [],
            nextCursor: null,
            totals: { open: 0, merged: 0, declined: 0, withdrawn: 0 },
          });
        }
        if (method === "POST" && url === "/api/v1/scenarios/erp-2027/archive") {
          return json(409, {
            code: "proposal_open",
            message: "open proposals",
            details: { ref: "scenario/erp-2027", proposals: [13, 21] },
          });
        }
        return undefined;
      },
    });

    const popover = await openSwitcher(user);
    const row = within(popover).getByRole("button", { name: "scenario/erp-2027 · To-be" });
    await user.click(
      within(row.parentElement as HTMLElement).getByRole("button", { name: "Archive" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Archive scenario?" });
    const archive = within(dialog).getByRole("button", { name: "Archive" });
    await waitFor(() => expect(archive).toHaveProperty("disabled", false));
    await user.click(archive);

    const note = await within(dialog).findByRole("note");
    expect(note.textContent).toContain(
      "Open proposals target this scenario. Proposals #13, #21 must be merged, declined or withdrawn first.",
    );
    expect(within(dialog).getByText("Open proposals #13, #21")).toBeTruthy();
    expect(archive).toHaveProperty("disabled", true);
    await waitFor(() => expect(listed).toBe(2));
  });

  test("writeProblem maps the refusals", () => {
    const error = (code: "conflict" | "ref_changed" | "ref_not_found" | "ref_busy") =>
      new ApiRequestError(code, 409, code);
    expect(writeProblem(error("conflict"), "create")).toEqual({ kind: "taken" });
    expect(writeProblem(error("conflict"), "archive")).toEqual({
      kind: "note",
      key: "archiveConflict",
    });
    expect(writeProblem(error("ref_changed"), "archive")).toEqual({ kind: "note", key: "moved" });
    expect(writeProblem(error("ref_busy"), "archive")).toEqual({ kind: "note", key: "busy" });
    expect(writeProblem(error("ref_not_found"), "create")).toEqual({
      kind: "note",
      key: "notFound",
    });
    expect(writeProblem(new Error("x"), "create")).toEqual({ kind: "note", key: "failed" });
  });
});

describe("the fork notice", () => {
  function compareRoutes(count: number | null, calls: string[]) {
    return ({ method, url }: ApiRequest) => {
      if (method !== "GET" || !url.startsWith("/api/v1/compare?")) return undefined;
      calls.push(url);
      return json(200, compareAnswer("scenario/erp-2027", count));
    };
  }

  test("names the commits main gained since the branch point, neutral, on every scenario page", async () => {
    const calls: string[] = [];
    const { router } = await renderAs("viewer", {
      url: "/r/scenario%2Ferp-2027/landscape",
      routes: compareRoutes(4, calls),
    });

    const notice = await screen.findByText("main hat sich seit dem Abzweig geändert (4 Commits).");
    expect(notice.tagName).toBe("B");
    expect(notice.closest("[role='status']")?.className).toContain("bg-surface-subtle");
    expect(calls).toEqual(["/api/v1/compare?base=main&head=scenario%2Ferp-2027&mode=fork"]);

    await router.navigate({ to: "/r/$ref/process", params: { ref: "scenario/erp-2027" } });
    expect(
      await screen.findByText("main hat sich seit dem Abzweig geändert (4 Commits)."),
    ).toBeTruthy();
  });

  test("one commit, in English", async () => {
    await renderAs("viewer", {
      url: "/r/scenario%2Ferp-2027/landscape",
      locale: "en",
      routes: compareRoutes(1, []),
    });

    expect(
      await screen.findByText("main has changed since the branch point (1 commit)."),
    ).toBeTruthy();
  });

  test.each([0, null])("absent when main did not move (%s)", async (count) => {
    const calls: string[] = [];
    await renderAs("viewer", {
      url: "/r/scenario%2Ferp-2027/landscape",
      routes: compareRoutes(count, calls),
    });

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByText(/seit dem Abzweig/)).toBeNull();
  });

  test("main and snapshots ask for no comparison", async () => {
    const calls: string[] = [];
    const { router } = await renderAs("viewer", { routes: compareRoutes(4, calls) });
    await router.navigate({
      to: "/r/$ref/landscape",
      params: { ref: "snapshot/ist-2026-q3" },
    });
    await screen.findByRole("button", { name: /^Stand: snapshot\/ist-2026-q3/ });

    expect(calls).toEqual([]);
    expect(screen.queryByText(/seit dem Abzweig/)).toBeNull();
  });
});

describe("refSlugOf", () => {
  test.each([
    ["ERP-Ablösung 2028", "erp-abloesung-2028"],
    ["Rückblick Q3", "rueckblick-q3"],
    ["Ist 2026 Q4", "ist-2026-q4"],
    ["  Maß & Café --- Straße ", "mass-cafe-strasse"],
    ["!!!", ""],
    ["", ""],
  ])("%s → %s", (name, slug) => {
    expect(refSlugOf(name)).toBe(slug);
  });

  test("at most 64 characters, cut at a hyphen", () => {
    const slug = refSlugOf(`${"abcdefghij ".repeat(10)}`);
    expect(slug.length).toBeLessThanOrEqual(64);
    expect(slug).toBe("abcdefghij-abcdefghij-abcdefghij-abcdefghij-abcdefghij");
    expect(refSlugOf("x".repeat(80))).toBe("x".repeat(64));
  });
});
