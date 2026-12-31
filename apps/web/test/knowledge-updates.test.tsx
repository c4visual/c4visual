// Reading a site again (#663): the click, the schedule and what it waits for, and an update that waits for a decision.
import type { KnowledgeSource, KnowledgeUpdates } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, test } from "vitest";
import { type ApiRequest, apiErrorResponse, json, REFS, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

const ID = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
const STATE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const LIVE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0003";
const AT = "2026-11-03T08:00:00.000Z";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/catalog.c4v", 'company muster "Muster" {}\nsystem erp "ERP" {\n  category erp\n}\n'],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});

const UPDATES: KnowledgeUpdates = {
  ...{ canUpdate: true, byRevision: false, every: null, dueAt: null, waitsFor: null, held: null },
  haltedSince: null,
  picturesGone: null,
};

const source = (isPrepared: boolean): KnowledgeSource => ({
  ...{ id: ID, element: "element:erp", name: "Hersteller-Wiki", ai: false },
  details: {
    ...{ kind: "wiki", publisher: "vendor", version: null, language: null, licence: null },
    ...{ rightsHolder: null, responsible: null, ended: false, outdatedMonths: 12 },
    live: { state: LIVE, pages: 120, since: AT, incomplete: false, dictionary: null },
    maintenance: {
      basis: { basis: "licence", text: "CC BY", by: "Eva Beispiel", at: AT },
      aiAnswer: { by: "Eva Beispiel", at: AT },
      open: isPrepared
        ? {
            ...{ id: STATE, status: "complete", reason: null, preparedKind: "schedule" },
            ...{ preparedBy: null, since: AT, changedAt: AT, visible: true },
          }
        : null,
      failed: null,
    },
  },
});

function server(options: {
  readonly updates?: Partial<KnowledgeUpdates>;
  readonly prepared?: boolean;
  readonly container?: boolean;
  readonly refused?: "knowledge_site_busy";
  /** What the answers about updates say from the second one on. */
  readonly later?: Partial<KnowledgeUpdates>;
  /** The state its details are about; without it the one on the card. */
  readonly state?: () => object;
  /** The basis of the source by now; the use is refused as the server refuses it (#1018). */
  readonly basis?: () => { readonly basis: string; readonly text: string } | null;
}) {
  let updates = { ...UPDATES, ...options.updates };
  const asked: { method: string; url: string; body: unknown }[] = [];
  const container = options.container !== false;
  const report = {
    ...{ added: 1, changed: 2, same: 100, gone: 3, removed: 0, lost: {}, unread: {} },
    ...{ unreadExamples: [], samePlace: 0, samePlaces: [], picturesGone: 0, picturesGoneFrom: [] },
  };
  const routes = ({ method, url, body }: ApiRequest): Response | undefined => {
    if (!url.startsWith("/api/v1/knowledge/sources")) return undefined;
    const now = options.basis?.();
    if (method === "GET" && url.includes("?")) {
      const one = source(options.prepared === true);
      if (now !== undefined && one.details?.maintenance)
        Object.assign(one.details.maintenance, {
          basis: now && { ...now, by: "Max Muster", at: AT },
        });
      return json(200, { sources: [one], container });
    }
    const path = url.replace(`/api/v1/knowledge/sources/${ID}`, "");
    if (method !== "GET") asked.push({ method, url: path, body });
    if (path === "/site")
      return json(200, { hosts: ["a.example:443"], container, mostPages: 20_000, progress: null });
    if (path === "/state" && options.prepared === true)
      return json(200, {
        ...source(true).details?.maintenance?.open,
        ...{ pages: 103, report, dictionary: null, live: LIVE, answers: null },
        ...options.state?.(),
      });
    if (path === "/state/use") {
      const { basis, seenBasis } = body as { basis?: object; seenBasis?: object | null };
      const isOther = [basis, seenBasis].every(
        (one) => JSON.stringify(one) !== JSON.stringify(now),
      );
      return now !== undefined && isOther
        ? apiErrorResponse(409, "knowledge_answers_changed")
        : json(200, source(false));
    }
    if (path === "/updates/start" && options.refused !== undefined)
      return apiErrorResponse(409, options.refused);
    if (path === "/updates" && method === "PUT")
      updates = { ...updates, ...(body as object), dueAt: "2026-11-10T08:00:00.000Z" };
    if (!path.startsWith("/updates")) return apiErrorResponse(404, "not_found");
    const answer = updates;
    updates = { ...updates, ...options.later };
    return json(200, answer);
  };
  return { routes, asked };
}

async function open(api: ReturnType<typeof server>, role: "keyuser" | "expert" = "expert") {
  const app = await renderApp({
    ...{ url: "/r/main/e/element%3Aerp", session: session({ role }), refs: REFS },
    ...{ routes: api.routes, workspace: { result, files: FILES, commit: "2".repeat(40) } },
  });
  await queriesSettled(app.queryClient);
  const { user, queryClient } = app;
  return {
    user,
    queryClient,
    region: await screen.findByRole("region", { name: "Wissensquellen" }),
  };
}
const NOW = "„Hersteller-Wiki“ jetzt aktualisieren";
const ALL = "„Hersteller-Wiki“ ganz neu lesen";

test("an Expert updates now or sets the schedule, which is off until then", async () => {
  const api = server({});
  const { user, region } = await open(api);
  const every = within(region).getByLabelText<HTMLSelectElement>("Automatisch aktualisieren");
  expect(every.selectedOptions[0]?.textContent).toBe("Nie");
  expect(region.textContent).not.toContain("Nächste Aktualisierung");
  // Any other site is read as a whole each time, so there is one button.
  expect(within(region).queryByRole("button", { name: ALL })).toBeNull();
  await user.selectOptions(every, "Wöchentlich");
  await waitFor(() =>
    expect(region.textContent).toContain("Nächste Aktualisierung am 10.11.2026."),
  );
  await user.click(within(region).getByRole("button", { name: NOW }));
  await waitFor(() => expect(api.asked).toHaveLength(2));
  expect(api.asked).toEqual([
    { method: "PUT", url: "/updates", body: { every: "weekly" } },
    { method: "POST", url: "/updates/start", body: { all: false } },
  ]);
});

test("a MediaWiki can be read as a whole as well, and a refusal says why", async () => {
  const api = server({ updates: { byRevision: true }, refused: "knowledge_site_busy" });
  const { user, region } = await open(api);
  await user.click(within(region).getByRole("button", { name: ALL }));
  expect((await within(region).findByRole("alert")).textContent).toContain(
    "Es wird schon eine andere Website gelesen.",
  );
  expect(api.asked).toEqual([{ method: "POST", url: "/updates/start", body: { all: true } }]);
});

test("pictures an update left out for their licence are told with the way to their pages", async () => {
  const page = (key: string, name: string) => ({
    key: key.repeat(32),
    original: { kind: "web" as const, url: `https://a.example/wiki/${name}` },
  });
  const picturesGone = {
    picturesGone: 3,
    picturesGoneFrom: [
      { ...page("a", "Bestellung"), title: "Bestellung anlegen" },
      page("b", "Rechnung"),
    ],
  };
  const { region } = await open(server({ updates: { byRevision: true, picturesGone } }));
  expect(region.textContent).toContain(
    "Auf 3 Seiten fehlen seit der letzten Aktualisierung Bilder",
  );
  expect(region.textContent).toContain("und eine weitere Stelle");
  const link = within(region).getByRole("link", { name: "Bestellung anlegen" });
  expect(link.getAttribute("href")).toBe(`/r/main/e/knowledge/${ID}/${"a".repeat(32)}`);
});

test("without such pictures nothing is said of them", async () => {
  const { region } = await open(server({}));
  expect(region.textContent).not.toContain("fehlen seit");
});

test.each([
  ["container", "sobald der Wissens-Container verbunden ist"],
  ["host", "wenn ein Admin den Host dieser Website wieder erlaubt"],
  ["state", "sobald über den vorbereiteten Stand entschieden ist"],
  ["busy", "sobald die andere Website gelesen ist"],
  ["look", "Sie beginnt in der nächsten Minute"],
] as const)("an update that is due says that it waits for: %s", async (waitsFor, text) => {
  const updates = { every: "weekly", dueAt: AT, waitsFor } as const;
  const { region } = await open(server({ updates, container: waitsFor !== "container" }));
  expect(region.textContent).toContain("Die Aktualisierung vom 03.11.2026 steht an.");
  expect(region.textContent).toContain(text);
  if (waitsFor === "container")
    expect(within(region).queryByRole("button", { name: NOW })).toBeNull();
});

test("what cannot be read again offers nothing, and nobody else sees it", async () => {
  const { region } = await open(server({ updates: { canUpdate: false } }));
  expect(within(region).queryByLabelText("Automatisch aktualisieren")).toBeNull();
});

test("a key user is offered no update", async () => {
  const { region } = await open(server({}), "keyuser");
  expect(within(region).queryByRole("button", { name: NOW })).toBeNull();
  expect(within(region).queryByLabelText("Automatisch aktualisieren")).toBeNull();
});

test("under another licence the update waits, says both, and asks for the basis before it is used", async () => {
  const held = {
    isUpdate: true,
    for: ["fewer-pages" as const, "licence" as const],
    licenceBefore: { name: "CC BY 4.0", address: "https://cc.example/by" },
    licenceNow: null,
  };
  const api = server({ prepared: true, updates: { held } });
  const { user, region } = await open(api);
  await waitFor(() => expect(region.textContent).toContain("weniger als halb so viele Seiten"));
  expect(region.textContent).toContain("Neuer Stand, vorbereitet vom Zeitplan am 03.11.2026");
  expect(region.textContent).toContain("Bisher: CC BY 4.0, https://cc.example/by. Jetzt: keine.");
  // Nothing can begin beside a prepared state.
  expect(within(region).queryByRole("button", { name: NOW })).toBeNull();
  await user.click(within(region).getByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = within(await screen.findByRole("dialog"));
  const use = dialog.getByRole("button", { name: "Neuen Stand verwenden" });
  await user.click(use);
  expect(api.asked).toEqual([]);
  expect(dialog.getAllByText("Bitte ausfüllen").length).toBeGreaterThan(0);
  const [basis] = dialog.getAllByRole("combobox");
  if (basis === undefined) throw new Error("no question");
  await user.selectOptions(basis, "consent");
  await user.click(dialog.getByRole("textbox"));
  await user.paste("Mail vom 1. März");
  await user.click(use);
  await waitFor(() => expect(api.asked).toHaveLength(1));
  expect(api.asked[0]).toMatchObject({
    url: "/state/use",
    body: { state: STATE, live: LIVE, basis: { basis: "consent", text: "Mail vom 1. März" } },
  });
});

test("pages that a person has read again under another licence: the card says so, and the basis is asked for", async () => {
  const held = {
    isUpdate: false,
    for: ["licence" as const],
    licenceBefore: { name: "CC BY 4.0", address: null },
    licenceNow: { name: "CC BY-NC 4.0", address: null },
  };
  const api = server({ prepared: true, updates: { held } });
  const { user, region } = await open(api);
  const said =
    "Die Website nennt jetzt eine andere Lizenz. Bisher: CC BY 4.0. Jetzt: CC BY-NC 4.0.";
  await waitFor(() => expect(region.textContent).toContain(said));
  // Nobody has expected it to be used by itself.
  expect(region.textContent).not.toContain("nicht von selbst verwendet");
  await user.click(within(region).getByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(said)).toBeTruthy();
  expect(dialog.getAllByRole("combobox")).toHaveLength(1);
});

test("an answer of a server before 0.6.7 does not say whose reading it was, and only updates were held then", async () => {
  const { isUpdate: _, ...old } = {
    isUpdate: true,
    for: ["ended" as const],
    licenceBefore: null,
    licenceNow: null,
  };
  const { region } = await open(server({ prepared: true, updates: { held: old as never } }));
  await waitFor(() => expect(region.textContent).toContain("nicht von selbst verwendet"));
});

const LICENCE_HOLD = {
  isUpdate: true,
  for: ["licence"],
  licenceBefore: { name: "CC BY 4.0", address: null },
  licenceNow: { name: "All rights reserved", address: null },
} satisfies KnowledgeUpdates["held"];

test("the basis is asked for only when the licence is that of the state that would be used", async () => {
  // What held back another one, which somebody refused since.
  const api = server({ prepared: true, updates: { open: LIVE, held: LICENCE_HOLD } });
  const { region } = await open(api);
  await waitFor(() => expect(region.textContent).toContain("103 Seiten"));
  expect(within(region).queryByRole("button", { name: "Neuen Stand verwenden" })).toBeNull();
  cleanup();
  const now = await open(server({ prepared: true, updates: { open: STATE, held: LICENCE_HOLD } }));
  await within(now.region).findByRole("button", { name: "Neuen Stand verwenden" });
});

test("a basis that is being typed for one state is not sent with another", async () => {
  let state = {};
  const api = server({
    ...{ prepared: true, updates: { open: STATE, held: LICENCE_HOLD } },
    state: () => state,
  });
  const { user, region, queryClient } = await open(api);
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("All rights reserved");
  state = { id: LIVE, changedAt: "2026-11-03T09:00:00.000Z" };
  await queryClient.invalidateQueries();
  await waitFor(() =>
    expect(screen.getByRole("dialog").textContent).toContain(
      "ist nicht mehr der, den Sie gesehen haben",
    ),
  );
  expect(
    within(screen.getByRole("dialog")).queryByRole("button", { name: "Neuen Stand verwenden" }),
  ).toBeNull();
  expect(api.asked).toEqual([]);
});

test("an update that may still go live by itself is not offered before the server has settled it", async () => {
  const { region } = await open(
    server({ prepared: true, updates: { open: STATE, settling: true, held: null } }),
  );
  await waitFor(() => expect(region.textContent).toContain("Der Stand wird gerade noch geprüft"));
  expect(within(region).queryByRole("button", { name: "Neuen Stand verwenden" })).toBeNull();
});

test("an answer from while the pages were still read is not the last word on the basis", async () => {
  const api = server({
    ...{ prepared: true, updates: { open: STATE, settling: true, held: null } },
    later: { settling: false, held: { ...LICENCE_HOLD, isUpdate: false } },
  });
  const { user, region, queryClient } = await open(api);
  await waitFor(() => expect(region.textContent).toContain("Der Stand wird gerade noch geprüft"));
  expect(within(region).queryByRole("button", { name: "Neuen Stand verwenden" })).toBeNull();
  await queryClient.invalidateQueries();
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  expect(within(await screen.findByRole("dialog")).getAllByRole("combobox")).toHaveLength(1);
});

test("a server before 0.6.7 does not say which state its reasons are about, and the state is used as before", async () => {
  const { region } = await open(server({ prepared: true, updates: { held: null } }));
  await within(region).findByRole("button", { name: "Neuen Stand verwenden" });
});

describe("somebody else gives a basis while one is being typed for another licence (#1018)", () => {
  const SEEN = { basis: "licence", text: "CC BY" };
  const THEIRS = { basis: "contract", text: "Vertrag <12>" };
  const CHANGED =
    "Inzwischen geändert: Grundlage der Kopie, vorher Lizenz (CC BY), jetzt Vertrag (Vertrag <12>).";
  const REPLACES = "Was Sie hier als Grundlage angeben, ersetzt die jetzige.";
  async function typing() {
    let now: typeof SEEN | null = SEEN;
    /** What holds for the next request only. */
    let once: typeof SEEN | undefined;
    const api = server({
      ...{ prepared: true, updates: { open: STATE, held: LICENCE_HOLD } },
      basis: () => {
        const holds = once ?? now;
        once = undefined;
        return holds;
      },
    });
    const { user, region, queryClient } = await open(api);
    await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
    const dialog = within(await screen.findByRole("dialog"));
    const type = async (basis: string, text: string) => {
      await user.selectOptions(dialog.getByRole("combobox"), basis);
      await user.click(dialog.getByRole("textbox"));
      await user.paste(text);
    };
    const use = dialog.getByRole<HTMLButtonElement>("button", { name: "Neuen Stand verwenden" });
    const lines = () =>
      [...(dialog.queryByRole("alert")?.querySelectorAll("p") ?? [])].map((p) => p.textContent);
    const give = (basis: typeof now) => {
      now = basis;
    };
    const giveOnce = (basis: typeof SEEN) => {
      once = basis;
    };
    return { api, user, queryClient, dialog, type, use, lines, give, giveOnce };
  }

  test("it is refused, says from what to what, keeps what was typed, and a second click confirms nothing", async () => {
    const { api, user, dialog, type, use, lines, give } = await typing();
    // Typed again as it was: an answer, and not one that nobody has touched.
    await type("licence", "CC BY");
    give(THEIRS);
    await user.dblClick(use);
    await waitFor(() => expect(lines()).toEqual(["Noch nicht verwendet", CHANGED, REPLACES]));
    expect(document.activeElement?.contains(dialog.getByRole("alert"))).toBe(true);
    await user.click(use);
    expect(use.disabled).toBe(true);
    // The second half may leave before the first is answered: also with what was seen then, so it confirms nothing either.
    const sawTheirs = () =>
      api.asked.filter(({ body }) => JSON.stringify(body).includes(THEIRS.text));
    expect(api.asked[0]?.body).toMatchObject({ basis: SEEN, seenBasis: SEEN });
    expect(sawTheirs()).toEqual([]);
    expect(dialog.getByRole<HTMLSelectElement>("combobox").value).toBe("licence");
    expect(dialog.getByRole<HTMLTextAreaElement>("textbox").value).toBe("CC BY");
    await waitFor(() => expect(use.disabled).toBe(false), { timeout: 2000 });
    await user.click(use);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sawTheirs()).toMatchObject([{ body: { basis: SEEN, seenBasis: THEIRS } }]);
  });

  test("a list that is loaded again meanwhile says it at once, and leaves the focus with whoever types", async () => {
    const { api, user, queryClient, dialog, type, use, lines, give } = await typing();
    await type("consent", "Mail vom 1. März");
    give(null);
    await queryClient.invalidateQueries();
    await waitFor(() =>
      expect(lines()[1]).toBe(
        "Inzwischen geändert: Grundlage der Kopie, vorher Lizenz (CC BY), jetzt Noch nicht beantwortet.",
      ),
    );
    expect(document.activeElement).toBe(dialog.getByRole("textbox"));
    expect(use.disabled).toBe(true);
    await waitFor(() => expect(use.disabled).toBe(false), { timeout: 2000 });
    await user.click(use);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.asked[0]?.body).toMatchObject({ seenBasis: null });
  });

  test("what was seen holds again by the time the page looks: it says that, and is asked once more", async () => {
    const { api, user, type, use, lines, giveOnce } = await typing();
    await type("consent", "Mail vom 1. März");
    giveOnce(THEIRS);
    await user.click(use);
    await waitFor(() =>
      expect(lines()).toEqual([
        "Noch nicht verwendet",
        `Jemand hatte inzwischen etwas geändert. Jetzt steht dem nichts mehr entgegen. ${REPLACES}`,
      ]),
    );
    await waitFor(() => expect(use.disabled).toBe(false), { timeout: 2000 });
    await user.click(use);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.asked[1]?.body).toMatchObject({ seenBasis: SEEN });
  });
});

test("a typed basis stays when the use failed", async () => {
  const api = server({ prepared: true, updates: { open: STATE, held: LICENCE_HOLD } });
  const routes = (request: ApiRequest) =>
    request.url.endsWith("/state/use")
      ? apiErrorResponse(503, "service_unavailable")
      : api.routes(request);
  const { user, region } = await open({ ...api, routes });
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getAllByRole("combobox")[0] as HTMLElement, "consent");
  await user.click(dialog.getByRole("textbox"));
  await user.paste("Mail vom 1. März");
  await user.click(dialog.getByRole("button", { name: "Neuen Stand verwenden" }));
  const alert = await dialog.findByRole("alert");
  expect(alert.textContent).toBe("Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.");
  expect(screen.queryByDisplayValue("Mail vom 1. März")).not.toBeNull();
  // Nobody has decided, so the card does not say so, also after the window is closed.
  await user.click(dialog.getByRole("button", { name: "Abbrechen" }));
  expect(within(region).queryByRole("alert")).toBeNull();
});

test("a use whose answer got lost can be sent again, and the card does not call it somebody else's decision", async () => {
  let sent = 0;
  let isUsed = false;
  const api = server({ prepared: true, updates: { open: STATE, held: LICENCE_HOLD } });
  const used = server({});
  const routes = (request: ApiRequest) => {
    if (!request.url.endsWith("/state/use")) return (isUsed ? used : api).routes(request);
    sent++;
    if (sent === 1) return new Response("<h1>504</h1>", { status: 504 });
    // The first one came in late.
    isUsed = true;
    return apiErrorResponse(409, "knowledge_state_changed");
  };
  const { user, region } = await open({ ...api, routes });
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByRole("combobox"), "consent");
  await user.click(dialog.getByRole("textbox"));
  await user.paste("Mail vom 1. März");
  const use = dialog.getByRole("button", { name: "Neuen Stand verwenden" });
  await user.click(use);
  expect((await dialog.findByRole("alert")).textContent).toContain("ist nicht bekannt");
  expect(dialog.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Mail vom 1. März");
  await user.click(use);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const says = (await within(region).findByRole("alert")).textContent;
  expect(says).toContain("ist nicht bekannt");
  expect(says).not.toContain("jemand anderes");
});

test("a refusal of the state that failed stays open, too, and says so", async () => {
  const api = server({ prepared: true });
  const routes = (request: ApiRequest) =>
    request.url.endsWith("/state/refuse")
      ? apiErrorResponse(503, "service_unavailable")
      : api.routes(request);
  const { user, region } = await open({ ...api, routes });
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwerfen" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getAllByRole("button").at(-1) as HTMLElement);
  expect((await dialog.findByRole("alert")).textContent).toContain("Das hat nicht geklappt");
  expect(within(region).queryByRole("alert")).toBeNull();
});
