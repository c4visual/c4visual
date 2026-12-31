// „Zu erledigen“ (#573) in the app: who sees the list and where, each kind with the way to where it is settled, the click „Gilt weiterhin“, the texts
// that are only counted, the other versions, and the number at „Mein Bereich“.
import type { Session, WaitingEntry, WaitingResponse } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, test } from "vitest";
import {
  type ApiRequest,
  apiErrorResponse,
  json,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";

const COMMIT = "2".repeat(40);
const SCAN = "departments/lager/scan.md";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/catalog.c4v", 'company muster "Muster" {}\nsystem erp "ERP" { category erp }\n'],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  process annehmen "Ware annehmen" {
    step scannen "Scannen" { manual }
  }
  document scan "Ware scannen" {
    kind work_instruction
    file "scan.md"
    describes annehmen step "scannen"
  }
}
`,
  ],
  ["departments/zoll/zoll.c4v", 'department zoll "Zoll" {\n}\n'],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES, [documentFileOf(SCAN, "x\n")]);
});

const AT = "2026-11-12T09:00:00.000Z";
const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const approval = (proposal: number, conflict = false): WaitingEntry => ({
  kind: "approval",
  ref: "main",
  department: "org:lager",
  proposal,
  title: `Anleitung ${proposal}`,
  author: "Anna Weber",
  updatedAt: AT,
  conflict,
  byDepartment: true,
});
const about = {
  ref: "main",
  department: "org:lager",
  document: "document:lager.scan",
  name: "Ware scannen",
  person: "Emil Expert",
  since: AT,
} as const;
const EVERYTHING: WaitingEntry[] = [
  approval(7),
  approval(8, true),
  {
    kind: "question",
    ref: "main",
    department: "org:lager",
    proposal: 9,
    title: "Anleitung 9",
    author: "Anna Weber",
    asked: { by: "Lena Lager", at: AT },
  },
  {
    kind: "report",
    ref: "main",
    department: "org:lager",
    at: "main",
    element: "process:annehmen",
    step: "scannen",
    name: "Ware annehmen",
    stepName: "Scannen",
    count: 2,
    latest: "2026-11-11",
    gone: null,
  },
  { kind: "changed", ...about },
  { kind: "revised", ...about, changed: false, confirm: "seal" },
];

function server(
  options: { answer?: Partial<WaitingResponse>; refuse?: boolean; zoll?: number } = {},
) {
  let entries = [...(options.answer?.entries ?? [])];
  const asked: string[] = [];
  const confirmed: unknown[] = [];
  const routes = async ({ method, url, body }: ApiRequest): Promise<Response | undefined> => {
    if (/\/waiting\/count$/.test(url)) {
      asked.push(url);
      return json(200, {
        count: entries.length + (options.zoll ?? 0),
        departments: [
          ...(entries.length > 0 ? [{ department: "org:lager", count: entries.length }] : []),
          ...(options.zoll ? [{ department: "org:zoll", count: options.zoll }] : []),
        ],
        complete: true,
      });
    }
    if (/\/waiting\?/.test(url)) {
      asked.push(url);
      return json(200, {
        commit: COMMIT,
        unconfirmed: { count: 0, changed: 0, places: [] },
        elsewhere: [],
        unread: [],
        complete: true,
        ...options.answer,
        entries,
      } satisfies WaitingResponse);
    }
    if (method === "POST" && url.endsWith("/confirmation")) {
      confirmed.push(body);
      if (options.refuse) return apiErrorResponse(409, "conflict", { reason: "changed" });
      entries = entries.filter(({ kind }) => kind !== "revised");
      return json(200, {
        document: about.document,
        commit: COMMIT,
        approval: { state: "approved", person: "Lena", at: AT, commit: COMMIT, channel: "rest" },
        confirmation: null,
      });
    }
    return undefined;
  };
  return {
    routes,
    asked,
    confirmed,
    /** The same person has changed the text again: only its seal is another one. */
    revise: (confirm: string) => {
      entries = entries.map((entry) => (entry.kind === "revised" ? { ...entry, confirm } : entry));
    },
  };
}

const keyuser = (over: Partial<Session> = {}) =>
  session({ role: "keyuser", departments: ["org:lager"], ...over });

const open = (
  url: string,
  who: Session,
  given: ReturnType<typeof server>,
  audience: "management" | "keyuser" | "expert" = who.role === "keyuser" ? "keyuser" : "expert",
  locale: "de" | "en" = "de",
) =>
  renderApp({
    url,
    locale,
    session: who,
    preferences: { audience },
    refs: [...REFS, refInfo("scenario/erp-2027", "scenario")],
    workspace: { result, files: FILES, commit: COMMIT, documents: new Map([[SCAN, "x\n"]]) },
    routes: given.routes,
  });

const panel = async (name = "Zu erledigen") => within(await screen.findByRole("region", { name }));

describe("Mein Bereich", () => {
  test("lists each kind in its order, with the way to where it is settled", async () => {
    await open("/r/main/my-area", keyuser(), server({ answer: { entries: EVERYTHING } }));
    const list = await panel();
    await list.findByText("Anleitung 7");
    expect(list.getAllByRole("heading").map(({ textContent }) => textContent)).toEqual([
      "Zu erledigen · 6",
      "Zur Freigabe · 2",
      "Offene Rückfragen · 1",
      "Hinweise von Lesern · 1",
      "Schritt geändert, Text prüfen · 1",
      "Zusammen mit dem Schritt geändert · 1",
    ]);
    const to = (name: string) => list.getByRole("link", { name }).getAttribute("href");
    expect(to("Prüfen und freigeben: Anleitung 7")).toBe("/r/main/review/proposals/7");
    // One in conflict stays, without the offer to approve it.
    expect(list.queryByRole("link", { name: "Prüfen und freigeben: Anleitung 8" })).toBeNull();
    expect(to("Ansehen: Anleitung 8")).toBe("/r/main/review/proposals/8");
    expect(list.getByText(/Zuerst löst ein Experte den Konflikt/)).toBeTruthy();
    expect(list.getByText("Es antwortet: Anna Weber")).toBeTruthy();
    expect(to("Ansehen: Ware annehmen · Schritt „Scannen“")).toBe(
      "/r/main/process/annehmen?rail=instructions&step=scannen",
    );
    expect(list.getByText(/2 offene Hinweise/)).toBeTruthy();
    expect(to("Text prüfen: Ware scannen")).toBe("/r/main/e/documents/document%3Alager.scan");
    // No technical id for a KeyUser.
    expect(document.querySelector("[data-waiting]")?.textContent).not.toContain("document:");
  });

  test("„Gilt weiterhin“ sends what the list was given, and the row goes", async () => {
    const given = server({ answer: { entries: EVERYTHING } });
    await open("/r/main/my-area", keyuser(), given);
    const list = await panel();
    await userEvent.click(
      await list.findByRole("button", { name: "Gilt weiterhin: Ware scannen" }),
    );
    await waitFor(() =>
      expect(list.queryByRole("button", { name: "Gilt weiterhin: Ware scannen" })).toBeNull(),
    );
    expect(given.confirmed).toEqual([{ confirm: "seal" }]);
    expect(list.getByRole("heading", { level: 2 }).textContent).toBe("Zu erledigen · 5");
    expect(document.activeElement).toBe(list.getByRole("heading", { level: 2 }));
    expect(await screen.findByRole("link", { name: "Mein Bereich, 5 zu erledigen" })).toBeTruthy();
  });

  describe("a text that became another one after it was seen here (#1046)", () => {
    const REVISED = EVERYTHING.filter(({ kind }) => kind === "revised");
    const OTHER = /Der Text ist ein anderer, seit Sie ihn hier gesehen haben\. Lesen Sie ihn/;
    const button = { name: "Gilt weiterhin: Ware scannen" } as const;

    test("the row says so, and it is not confirmed from the list", async () => {
      const given = server({ answer: { entries: REVISED } });
      const { queryClient } = await open("/r/main/my-area", keyuser(), given);
      const list = await panel();
      await list.findByRole("button", button);
      given.revise("another seal");
      await queryClient.invalidateQueries();
      expect(await list.findByText(OTHER)).toBeTruthy();
      expect(list.queryByRole("button", button)).toBeNull();
      expect(list.getByRole("link", { name: "Lesen: Ware scannen" })).toBeTruthy();
      // Also not after some time, or once more loaded.
      await queryClient.invalidateQueries();
      expect(list.queryByRole("button", button)).toBeNull();
      expect(given.confirmed).toEqual([]);
    });

    test("whoever has read it on its page confirms that one", async () => {
      const given = server({ answer: { entries: REVISED } });
      const routes = (request: ApiRequest) => {
        if (
          request.method !== "GET" ||
          !/\/documents\/document(:|%3A)lager\.scan$/.test(request.url)
        )
          return given.routes(request);
        const approval = {
          state: "approved",
          person: "Max",
          at: AT,
          commit: COMMIT,
          channel: "rest",
        };
        return json(200, {
          ...{ document: about.document, commit: COMMIT, text: "x\n", pictures: [], approval },
          ...{ target: null, basis: [] },
          standing: {
            ...{ changes: [], confirmation: null, comparable: true, noKeyUser: false },
            confirm: "another seal",
          },
        });
      };
      const { queryClient, router, user } = await open("/r/main/my-area", keyuser(), {
        ...given,
        routes,
      } as typeof given);
      await (await panel()).findByRole("button", button);
      given.revise("another seal");
      await queryClient.invalidateQueries();
      await (await panel()).findByText(OTHER);
      await user.click((await panel()).getByRole("link", { name: "Lesen: Ware scannen" }));
      await waitFor(() => expect(router.state.location.pathname).toContain("documents"));
      await screen.findByRole("heading", { level: 1, name: "Ware scannen" });
      await waitFor(() =>
        expect(document.querySelector("[data-document-standing]")).not.toBeNull(),
      );
      await router.navigate({ to: "/r/$ref/my-area", params: { ref: "main" } });
      await user.click(await (await panel()).findByRole("button", button));
      await waitFor(() => expect(given.confirmed).toEqual([{ confirm: "another seal" }]));
    });
  });

  test("a text whose step changed once more has no click, only the way to the document", async () => {
    const again = { kind: "revised", ...about, changed: true, confirm: null } as const;
    await open("/r/main/my-area", keyuser(), server({ answer: { entries: [again] } }));
    const list = await panel();
    expect(await list.findByText(/Danach hat sich der Schritt noch einmal geändert/)).toBeTruthy();
    expect(list.queryByRole("button", { name: /^Gilt weiterhin/ })).toBeNull();
    expect(list.getByRole("link", { name: "Lesen: Ware scannen" })).toBeTruthy();
  });

  test("a report leads to its place by what is gone, not by what another version knows", async () => {
    const [, , , report] = EVERYTHING;
    const inProposal = { ...report, ref: "main", at: "proposal/12" } as WaitingEntry;
    const entries = [
      // Deleted in the proposal, still there on main.
      { ...inProposal, element: "document:lager.scan", step: undefined, gone: "element" },
      // New in the proposal, so main does not know it; only the step is gone.
      { ...inProposal, element: "process:neu", name: "Neu", gone: "step" },
    ] as WaitingEntry[];
    await open("/r/main/my-area", keyuser(), server({ answer: { entries } }));
    const list = await panel();
    await list.findByText(/den Schritt gibt es nicht mehr/);
    expect(
      list.getAllByRole("link", { name: /^Ansehen/ }).map((link) => link.getAttribute("href")),
    ).toEqual(["/r/proposal%2F12/instructions", "/r/proposal%2F12/process/neu?rail=instructions"]);
  });

  test("Management mode says where the list is, to a KeyUser of the department, and leads there", async () => {
    const given = server({ answer: { entries: EVERYTHING } });
    const { user } = await open("/r/main/my-area", keyuser(), given, "management");
    await user.click(await screen.findByRole("button", { name: "Zum Modus Key-User wechseln" }));
    expect(await (await panel()).findByText("Anleitung 7")).toBeTruthy();
    expect(document.querySelector("[data-waiting-hidden]")).toBeNull();
  });

  test("a click that comes too late says so", async () => {
    await open(
      "/r/main/my-area",
      keyuser(),
      server({ answer: { entries: EVERYTHING }, refuse: true }),
    );
    const list = await panel();
    await userEvent.click(
      await list.findByRole("button", { name: "Gilt weiterhin: Ware scannen" }),
    );
    expect((await list.findByRole("alert")).textContent).toMatch(/hat sich gerade geändert/);
  });

  test("with nothing left the unconfirmed texts are a number with the filter set, and other versions have a line", async () => {
    await open(
      "/r/main/my-area",
      keyuser(),
      server({
        answer: {
          unconfirmed: {
            count: 12,
            changed: 3,
            places: [
              { department: "org:lager", list: "instructions", count: 10, changed: 3 },
              { department: "org:lager", list: "tests", count: 2, changed: 0 },
            ],
          },
          elsewhere: [{ ref: "scenario/erp-2027", proposals: 2, reports: 0, changed: 1 }],
        },
      }),
    );
    const list = await panel();
    expect(await list.findByText("Nichts wartet.")).toBeTruthy();
    expect(list.getByText(/^12 übernommene Dokumente/)).toBeTruthy();
    const to = (name: string) => list.getByRole("link", { name }).getAttribute("href");
    expect(to("Arbeitsanweisungen")).toBe(
      "/r/main/instructions?department=org%3Alager&state=taken-over",
    );
    expect(to("Arbeitsanweisungen, Schritt geändert")).toBe(
      "/r/main/instructions?department=org%3Alager&state=changed",
    );
    expect(to("Testfälle")).toBe(
      "/r/main/instructions?department=org%3Alager&list=tests&state=taken-over",
    );
    const line = document.querySelector("[data-elsewhere]");
    expect(line?.textContent).toBe(
      "Auch in scenario/erp-2027 wartet etwas: 2 Vorschläge und ein Dokument mit geändertem Schritt.",
    );
    expect(to("scenario/erp-2027")).toBe("/r/scenario%2Ferp-2027/my-area?department=org%3Alager");
    // An offer is no task.
    expect(screen.getByRole("link", { name: "Mein Bereich" })).toBeTruthy();
  });

  test.each([
    [
      "de",
      /^Von dieser Version lässt sich gerade nicht alles lesen\..* findet ein Admin den Grund im Protokoll des Servers\.$/,
      "Von scenario/a und scenario/b lässt sich gerade nicht alles lesen. Dort kann mehr warten, als hier steht. Es wird in einigen Minuten wieder versucht.",
      "Nichts wartet.",
    ],
    [
      "en",
      /^Not everything in this version can be read just now\. .* finds the reason in the server log\.$/,
      "Not everything in scenario/a and scenario/b can be read just now. More may wait there than is shown here. It is tried again in a few minutes.",
      "Nothing is waiting.",
    ],
  ] as const)(
    "a version whose texts cannot be read is no version without anything to do (%s)",
    async (locale, here, there, nothing) => {
      const others: WaitingResponse["unread"] = ["scenario/a", "scenario/b"];
      const title = locale === "de" ? "Zu erledigen" : "To do";
      const show = async (answer: Partial<WaitingResponse>) => {
        const { unmount } = await open(
          "/r/main/my-area",
          keyuser(),
          server({ answer }),
          "keyuser",
          locale,
        );
        const list = await panel(title);
        await list.findByText(answer.unread?.includes("main") ? here : there);
        const said = {
          here: list.queryByText(here) !== null,
          there: list.queryByText(there) !== null,
          nothing: list.queryByText(nothing) !== null,
          title: list.getByRole("heading", { level: 2 }).textContent,
        };
        unmount();
        return said;
      };
      expect(await show({ unread: ["main", ...others] })).toEqual({
        ...{ here: true, there: true, nothing: false, title },
      });
      // What is known of it is listed and counted all the same.
      expect(await show({ unread: ["main"], entries: EVERYTHING.slice(3, 4) })).toEqual({
        ...{ here: true, there: false, nothing: false, title: `${title} · 1` },
      });
      expect(await show({ unread: others })).toEqual({
        ...{ here: false, there: true, nothing: true, title: `${title} · 0` },
      });
    },
  );

  test.each([
    ["admin", "/admin/support-file"],
    ["expert", undefined],
  ] as const)(
    "the way to what the server reported about it is for admins only (%s)",
    async (role, href) => {
      await open(
        "/r/main/review/waiting",
        session({ role }),
        server({ answer: { unread: ["main"] } }),
        "expert",
      );
      const list = await panel();
      await list.findByText(/^Von dieser Version lässt sich gerade nicht alles lesen/);
      const link = list.queryByRole("link", { name: "Support-Datei" });
      expect(link?.getAttribute("href")).toBe(href);
    },
  );

  test("while something is still being checked, no 0 stands in the title", async () => {
    await open("/r/main/my-area", keyuser(), server({ answer: { complete: false } }));
    const list = await panel();
    expect(await list.findByText(/^Einiges wird noch geprüft/)).toBeTruthy();
    expect(list.getByRole("heading", { level: 2 }).textContent).toBe("Zu erledigen");
  });

  test("says in which other department of the viewer something waits, and names no step by its id", async () => {
    const [, , , report] = EVERYTHING;
    const drawn = { ...report, step: "Activity_0x1", stepName: null } as WaitingEntry;
    const who = keyuser({ departments: ["org:lager", "org:zoll"] });
    await open("/r/main/my-area", who, server({ answer: { entries: [drawn] }, zoll: 2 }));
    const list = await panel();
    expect(await list.findByText("Ware annehmen · Schritt ohne Namen")).toBeTruthy();
    expect((await list.findByRole("link", { name: "Zoll" })).getAttribute("href")).toBe(
      "/r/main/my-area?department=org%3Azoll",
    );
    expect(document.querySelector("[data-other-department]")?.textContent).toBe(
      "In Ihrer Abteilung Zoll warten 2 Einträge.",
    );
  });

  test("many of a kind are shown on a click", async () => {
    const entries = Array.from({ length: 8 }, (_, index) => approval(index + 1));
    await open("/r/main/my-area", keyuser(), server({ answer: { entries } }));
    const list = await panel();
    await list.findByText("Anleitung 1");
    expect(list.getAllByRole("listitem")).toHaveLength(5);
    await userEvent.click(list.getByRole("button", { name: "Alle 8 anzeigen" }));
    expect(list.getAllByRole("listitem")).toHaveLength(8);
  });

  test("not in Management mode, not for another department, not for a viewer", async () => {
    for (const [who, audience, path] of [
      [keyuser(), "management", "/r/main/my-area"],
      [keyuser(), "keyuser", "/r/main/my-area?department=org%3Azoll"],
      [session({ role: "viewer", departments: [] }), "management", "/r/main/my-area"],
    ] as const) {
      const given = server({ answer: { entries: EVERYTHING } });
      const { unmount } = await open(path, who, given, audience);
      await screen.findByRole("region", { name: "Zu prüfen" });
      expect(screen.queryByRole("region", { name: "Zu erledigen" })).toBeNull();
      expect(given.asked.filter((url) => url.includes("for="))).toEqual([]);
      unmount();
    }
  });
});

describe("Prüfung", () => {
  test("Experts have the tab with the list of what no department answers for", async () => {
    const given = server({
      answer: {
        entries: [
          approval(8, true),
          { ...approval(9, true), byDepartment: false } as WaitingEntry,
          {
            kind: "revised",
            ...about,
            department: null,
            document: "document:erp_hilfe",
            name: "ERP bedienen",
            changed: false,
            confirm: "seal",
          },
        ],
        unconfirmed: {
          count: 3,
          changed: 1,
          places: [
            { department: null, list: "systems", count: 2, changed: 1 },
            { department: "org:zoll", list: "tests", count: 1, changed: 0 },
          ],
        },
        elsewhere: [{ ref: "scenario/erp-2027", proposals: 0, reports: 1, changed: 0 }],
      },
    });
    await open("/r/main/review/waiting", session({ role: "expert", departments: [] }), given);
    const list = await panel();
    expect(
      (await list.findByRole("link", { name: "Konflikt lösen: Anleitung 8" })).getAttribute("href"),
    ).toBe("/r/main/review/proposals/8");
    // Whose it is, and who decides afterwards.
    expect(await list.findAllByText("Lager")).toHaveLength(2);
    expect(list.getByText(/kann die Abteilung den Vorschlag freigeben/)).toBeTruthy();
    expect(list.getByText(/Danach können Sie den Vorschlag übernehmen/)).toBeTruthy();
    // A guide to a system has no step.
    expect(list.getByText("Zusammen mit Schritt oder System geändert")).toBeTruthy();
    expect(list.getByText(/Emil Expert hat am .* Text und System zusammen geändert/)).toBeTruthy();
    const to = (name: string) => list.getByRole("link", { name }).getAttribute("href");
    expect(to("Anleitungen zu Systemen")).toBe(
      "/r/main/instructions?list=systems&state=taken-over",
    );
    expect(to("Anleitungen zu Systemen, System geändert")).toBe(
      "/r/main/instructions?list=systems&state=changed",
    );
    expect(to("Zoll: Testfälle")).toBe(
      "/r/main/instructions?department=org%3Azoll&list=tests&state=taken-over",
    );
    expect(list.getByRole("link", { name: "scenario/erp-2027" }).getAttribute("href")).toBe(
      "/r/scenario%2Ferp-2027/review/waiting",
    );
    expect(screen.getByRole("button", { name: "Zu erledigen", pressed: true })).toBeTruthy();
    // No department of theirs, so no number.
    expect(given.asked.some((url) => url.endsWith("/count"))).toBe(false);
  });

  test("a knowledge source to look after says why and since when, and leads to where it is settled", async () => {
    const update = (source: string, name: string, change: object): WaitingEntry =>
      ({
        ...{ kind: "update", ref: null, department: null, source, name },
        ...{
          element: "element:erp",
          version: "main",
          why: "failed",
          since: "2026-11-03T08:00:00.000Z",
        },
        ...change,
      }) as WaitingEntry;
    const THIRD = SECOND.replace(/.$/, "9");
    const FOURTH = SECOND.replace(/.$/, "8");
    const MES = "element:mes";
    const given = server({
      answer: {
        entries: [
          update(FIRST, "Wiki", {}),
          update(SECOND, "Handbuch", { why: "decide" }),
          update(THIRD, "Schulung", { why: "outdated", element: MES, version: "scenario/neu" }),
          update(FOURTH, "Portal", { why: "decide", element: MES, version: null }),
        ],
      },
    });
    await open("/r/main/review/waiting", session({ role: "expert", departments: [] }), given);
    await screen.findByText("Wissensquellen: Aktualisierung");
    const page = document.body.textContent;
    expect(page).toContain("Die Aktualisierung vom 03.11.2026 ist gescheitert.");
    expect(page).toContain("Seit 03.11.2026 wartet ein neuer Stand auf eine Entscheidung.");
    expect(page).toContain("Zuletzt aktualisiert am 03.11.2026, möglicherweise veraltet.");
    const target = (name: string) =>
      screen.getByRole("link", { name: `Ansehen: ${name}` }).getAttribute("href");
    expect(target("Wiki")).toBe("/r/main/e/element%3Aerp");
    // Its system is in another version only, and that is where the buttons are.
    expect(page).toContain("möglicherweise veraltet. · Zu finden in scenario/neu.");
    expect(page?.match(/Zu finden in/g)).toHaveLength(1);
    expect(target("Schulung")).toBe("/r/scenario%2Fneu/e/element%3Ames");
    // Not known yet: its pages are there all the same.
    expect(target("Portal")).toBe(`/r/main/e/knowledge/${FOURTH}?prepared=true`);
  });

  test("a knowledge source without a system is moved to one of the open version, or deleted", async () => {
    const user = userEvent.setup();
    const homeless = (source: string, name: string): WaitingEntry => ({
      ...{ kind: "knowledge", ref: null, department: null },
      ...{ source, name, element: "element:altes_erp", sourceKind: "wiki" },
    });
    const given = server({
      answer: { entries: [homeless(FIRST, "Handbuch"), homeless(SECOND, "Wiki")] },
    });
    const writes: [string, string, unknown][] = [];
    let full = true;
    await open("/r/main/review/waiting", session({ role: "expert", departments: [] }), {
      ...given,
      routes: async (request) => {
        const { method, url, body } = request;
        if (!url.startsWith("/api/v1/knowledge/sources/")) return given.routes(request);
        writes.push([method, url, body]);
        if (method === "DELETE") return new Response(null, { status: 204 });
        const answer = full
          ? apiErrorResponse(409, "knowledge_sources_full")
          : json(200, { id: FIRST, element: "element:erp", name: "x", ai: false, details: null });
        full = false;
        return answer;
      },
    });
    const list = await panel();
    expect(await list.findByText("Wissensquellen ohne System")).toBeTruthy();
    expect(list.getAllByText(/weder auf main noch in einem Szenario/)).toHaveLength(2);
    const move = await list.findByRole("button", { name: "Wissensquelle „Handbuch“ verschieben" });
    await waitFor(() => expect(move.hasAttribute("disabled")).toBe(false));
    await user.click(move);
    const dialog = within(await screen.findByRole("dialog", { name: "„Handbuch“ verschieben?" }));
    await user.click(dialog.getByRole("button", { name: "Verschieben" }));
    expect(dialog.getByText("Bitte ausfüllen")).toBeTruthy();
    const select = dialog.getByRole("combobox", { name: "System oder Modul" });
    expect(document.activeElement).toBe(select);
    await user.selectOptions(select, "ERP");
    await user.click(dialog.getByRole("button", { name: "Verschieben" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("so viele Wissensquellen");
    await user.click(dialog.getByRole("button", { name: "Verschieben" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    const sent = { ref: "main", from: "element:altes_erp", element: "element:erp" };
    expect(writes[1]).toEqual(["PUT", `/api/v1/knowledge/sources/${FIRST}/element`, sent]);
    await waitFor(() => expect(dialog.queryByRole("alert")).toBeNull());
    await user.click(dialog.getByRole("button", { name: "Abbrechen" }));

    await user.click(list.getByRole("button", { name: "Wissensquelle „Wiki“ löschen" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "„Wiki“ löschen?" })).getByRole("button", {
        name: "Löschen",
      }),
    );
    await waitFor(() =>
      expect(writes[2]?.slice(0, 2)).toEqual(["DELETE", `/api/v1/knowledge/sources/${SECOND}`]),
    );
  });

  test("a KeyUser is sent to Mein Bereich", async () => {
    const given = server();
    await open("/r/main/review/waiting", keyuser(), given);
    expect(await screen.findByText(/steht unter „Mein Bereich“/)).toBeTruthy();
    expect(given.asked.filter((url) => url.includes("for="))).toEqual([]);
  });
});
