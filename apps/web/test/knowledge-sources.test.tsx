// „Wissensquellen“ on the page of a system (#660): who sees them, naming one with its two questions, and the decision on a prepared state.
import type {
  KnowledgeChange,
  KnowledgeChangesResponse,
  KnowledgeMaintenance,
  KnowledgeSource,
  KnowledgeStateResponse,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { screen, waitFor, within } from "@testing-library/react";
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
import { queriesSettled } from "./settle";

const COMMIT = "2".repeat(40);
const SYSTEM = "/r/main/e/element%3Aerp";
const ID = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
const STATE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const AT = "2026-11-03T08:00:00.000Z";

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/catalog.c4v", 'company muster "Muster" {}\nsystem erp "ERP" {\n  category erp\n}\n'],
  ["departments/it/it.c4v", 'department it "IT" {\n}\n'],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});

type Details = NonNullable<KnowledgeSource["details"]>;
type Over = Partial<Omit<Details, "maintenance">> & Partial<KnowledgeMaintenance>;

/** A source as those who maintain sources get it. */
const source = ({ basis, aiAnswer, open, failed, ...over }: Over = {}): KnowledgeSource => ({
  id: ID,
  element: "element:erp",
  name: "Hersteller-Wiki",
  ai: false,
  details: {
    kind: "wiki",
    publisher: "vendor",
    version: "24",
    language: "en",
    licence: "CC BY 4.0",
    rightsHolder: "Beispiel AG",
    responsible: "org:it",
    ended: false,
    outdatedMonths: 12,
    live: { state: STATE, pages: 1200, since: AT, incomplete: false, dictionary: null },
    maintenance: {
      basis:
        basis === undefined
          ? { basis: "licence", text: "CC BY 4.0", by: "Eva Beispiel", at: AT }
          : basis,
      aiAnswer: aiAnswer === undefined ? { by: "Eva Beispiel", at: AT } : aiAnswer,
      open: open ?? null,
      failed: failed ?? null,
    },
    ...over,
  },
});

/** The same as the server gives it to everybody else. */
const forReaders = (one: KnowledgeSource): KnowledgeSource => ({
  ...one,
  details: one.details && { ...one.details, maintenance: null },
});

/** What the server compares (`seen.ts` there): whether something holds that is neither what was seen nor what is said. */
function isOther(one: KnowledgeSource, path: string, seen: unknown, said: object): boolean {
  const text = (value: unknown) => JSON.stringify(value);
  const { basis } = one.details?.maintenance ?? {};
  // A „Nein“ is never refused.
  if (path.endsWith("/ai")) {
    const { ai, preselected } = said as { ai: boolean; preselected?: true };
    const now = one.details?.maintenance?.aiAnswer == null ? null : one.ai;
    return (ai || preselected === true) && now !== seen && now !== ai;
  }
  if (path.endsWith("/basis")) {
    const now = basis == null ? null : { basis: basis.basis, text: basis.text };
    return text(now) !== text(seen) && text(now) !== text(said);
  }
  return false;
}
/** What the person has changed: the rest stays as it is stored. */
const changedFacts = (seen: object | undefined, said: object) =>
  Object.fromEntries(
    Object.entries(said).filter(
      ([field, value]) => (seen as Record<string, unknown> | undefined)?.[field] !== value,
    ),
  );

/** The server's part: `asked` holds every write. */
function server(
  first: KnowledgeSource[],
  options: {
    failing?: string;
    status?: 404 | 409 | 500;
    after?: KnowledgeSource[];
    container?: boolean;
    /** The pages behind a number of the report; without an answer the request fails. */
    changes?: (what: KnowledgeChange, after: string | null) => KnowledgeChangesResponse | undefined;
    /** What a later part of such a list waits for. */
    slow?: Promise<void>;
    /** The state in use, as the prepared one is told of it. */
    live?: string | null;
  } = {},
) {
  const listed: string[] = [];
  let sources = first;
  let { failing } = options;
  const asked: { method: string; url: string; body: unknown }[] = [];
  const routes = async ({ method, url, body }: ApiRequest): Promise<Response | undefined> => {
    if (!url.startsWith("/api/v1/knowledge/sources")) return undefined;
    if (method === "GET" && url.includes("/state/changes")) {
      const query = new URL(url, "http://localhost").searchParams;
      listed.push(url.replace("/api/v1/knowledge/sources", ""));
      const answer = options.changes?.(query.get("what") as KnowledgeChange, query.get("after"));
      if (answer === undefined) return apiErrorResponse(400, "bad_request");
      if (query.has("after")) await options.slow;
      return json(200, answer);
    }
    if (method === "GET" && url.includes("?"))
      return json(200, { sources, container: options.container ?? false });
    if (method === "GET" && url.endsWith("/updates"))
      return json(200, {
        ...{ canUpdate: false, byRevision: false, every: null, dueAt: null, waitsFor: null },
        ...{ haltedSince: null, held: null, picturesGone: null },
      });
    if (method === "GET" && url.endsWith(ID)) return json(200, sources[0]);
    if (method === "GET") {
      const open = sources[0]?.details?.maintenance?.open;
      if (open == null) return apiErrorResponse(404, "not_found");
      const state: KnowledgeStateResponse = {
        ...open,
        pages: 1300,
        live: options.live === undefined ? STATE : options.live,
        ...{ dictionary: null, answers: null },
        report: {
          added: 120,
          changed: 30,
          same: 1150,
          gone: 20,
          removed: 2,
          lost: {},
          unread: { "too-slow": 2, forbidden: 1 },
          unreadExamples: [],
          samePlace: 3,
          ...{ picturesGone: 0, picturesGoneFrom: [] },
          samePlaces: [
            { key: "a".repeat(32), original: { kind: "file", file: "handbuch.pdf", page: 12 } },
            { key: "b".repeat(32), original: { kind: "file", file: "schulung.pptx", slide: 4 } },
          ],
        },
      };
      return json(200, state);
    }
    const path = url.replace("/api/v1/knowledge/sources", "");
    asked.push({ method, url: path, body });
    if (failing !== undefined && path.endsWith(failing)) {
      failing = undefined;
      sources = options.after ?? sources;
      if (options.status === 409) return apiErrorResponse(409, "knowledge_state_changed");
      if (options.status === 404) return apiErrorResponse(404, "not_found");
      return apiErrorResponse(500, "internal_error");
    }
    if (method === "DELETE" || path.endsWith("/refuse")) {
      sources = method === "DELETE" ? [] : [source()];
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && path === "") {
      const { name } = body as { name: string };
      const made = source({ basis: null, aiAnswer: null, live: null });
      sources = [
        { ...made, name, details: made.details && { ...made.details, ...(body as object) } },
      ];
    } else if (path.endsWith("/use")) sources = [source()];
    else {
      const [one] = sources;
      const { seen, ...given } = body as { seen?: unknown; ai?: boolean };
      const { ai } = given;
      if (one !== undefined && seen !== undefined && isOther(one, path, seen, given))
        return apiErrorResponse(409, "knowledge_answers_changed");
      const answer = { ...given, by: "Eva Beispiel", at: AT };
      const next = path.endsWith("/basis")
        ? { basis: answer }
        : path.endsWith("/ai")
          ? { aiAnswer: answer }
          : changedFacts(seen as object | undefined, given);
      if (one?.details) {
        const isAnswer = path.endsWith("/basis") || path.endsWith("/ai");
        const maintenance = { ...one.details.maintenance, ...(isAnswer ? next : {}) };
        const details = { ...one.details, ...(isAnswer ? {} : next), maintenance };
        const { name = one.name } = isAnswer ? {} : (next as { name?: string });
        sources = [{ ...one, name, ai: ai ?? one.ai, details } as KnowledgeSource];
      }
    }
    return json(method === "POST" && path === "" ? 201 : 200, sources[0]);
  };
  return { routes, asked, listed };
}

async function open(
  api: ReturnType<typeof server>,
  role: "viewer" | "keyuser" | "expert" = "expert",
  url = SYSTEM,
  who: Parameters<typeof renderApp>[0] = {},
) {
  const app = await renderApp({
    url,
    session: session({ role }),
    refs: [...REFS, refInfo("snapshot/alt", "snapshot"), refInfo("proposal/7", "proposal")],
    routes: api.routes,
    workspace: { result, files: FILES, commit: COMMIT },
    ...who,
  });
  await queriesSettled(app.queryClient);
  return app;
}
const panel = () => screen.findByRole("region", { name: "Wissensquellen" });

test("a reader sees what is there and nothing to press; without a source nothing at all", async () => {
  await open(server([forReaders(source({ ended: true }))]), "viewer");
  const region = await panel();
  expect(region.querySelector("[data-origin]")?.textContent).toMatch(/^Vom Hersteller/);
  expect(region.textContent).toContain("Gibt es eine freigegebene Anleitung dazu, gilt diese.");
  expect(region.textContent).not.toMatch(/nicht freigegeben/i);
  expect(region.textContent).toContain("Gibt es nicht mehr");
  expect(region.textContent).toContain("1.200 Seiten, in Verwendung seit");
  expect(region.textContent).toContain("CC BY 4.0");
  // The server keeps the basis back, and the panel does not call it unanswered.
  expect(region.textContent).not.toContain("Grundlage der Kopie");
  expect(region.textContent).not.toContain("Noch nicht beantwortet");
  expect(region.textContent).not.toContain("Wissens-Container");
  expect(within(region).queryAllByRole("button")).toEqual([]);
});

test("the name of a source leads to its pages once it has some, a prepared state and its places to theirs", async () => {
  const pages = `/r/main/e/knowledge/${ID}`;
  const reader = await open(server([forReaders(source())]), "viewer");
  const name = { name: "Hersteller-Wiki" };
  expect(
    within(await panel())
      .getByRole("link", name)
      .getAttribute("href"),
  ).toBe(pages);
  reader.unmount();
  const prepared: Over = {
    live: null,
    open: {
      id: STATE,
      status: "complete",
      reason: null,
      preparedBy: "Eva Beispiel",
      preparedKind: "person",
      since: AT,
      changedAt: AT,
      visible: true,
    },
  };
  await open(server([source(prepared)]));
  const region = within(await panel());
  expect(region.queryByRole("link", name)).toBeNull();
  const look = await region.findByRole("link", { name: "Vorbereitete Seiten ansehen" });
  expect(look.getAttribute("href")).toBe(`${pages}?prepared=true`);
  expect(region.getByRole("link", { name: "handbuch.pdf, Seite 12" }).getAttribute("href")).toBe(
    `${pages}/${"a".repeat(32)}?prepared=true`,
  );
});

test("the time after which pages may be out of date is chosen per source", async () => {
  const api = server([source({ outdatedMonths: 18 })]);
  const { user } = await open(api);
  await user.click(
    within(await panel()).getByRole("button", {
      name: "Wissensquelle „Hersteller-Wiki“ bearbeiten",
    }),
  );
  const form = within(await screen.findByRole("dialog"));
  const months = form.getByLabelText<HTMLSelectElement>("Möglicherweise veraltet nach");
  // One that the dialog does not offer by itself stays what it is.
  expect(months.selectedOptions[0]?.textContent).toBe("18 Monaten");
  await user.selectOptions(months, "24");
  await user.click(form.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(api.asked).toHaveLength(1));
  expect(api.asked[0]).toMatchObject({ method: "PUT", body: { outdatedMonths: 24, ended: false } });
});

test("a source with content keeps its kind", async () => {
  const { user, unmount } = await open(server([source()]));
  const edit = { name: "Wissensquelle „Hersteller-Wiki“ bearbeiten" };
  await user.click(within(await panel()).getByRole("button", edit));
  const kind = within(await screen.findByRole("dialog")).getByLabelText<HTMLSelectElement>("Art");
  expect(kind.disabled).toBe(true);
  expect(kind.getAttribute("aria-describedby")).toBe(
    screen.getByText("Bleibt, solange die Quelle Inhalt hat.").id,
  );
  unmount();
  const empty = await open(server([source({ live: null })]));
  await empty.user.click(within(await panel()).getByRole("button", edit));
  const free = within(await screen.findByRole("dialog")).getByLabelText<HTMLSelectElement>("Art");
  expect(free.disabled).toBe(false);
});

test("without a source readers see nothing, and an Expert that new content waits for the container", async () => {
  const reader = await open(server([]), "viewer");
  expect(screen.queryByRole("region", { name: "Wissensquellen" })).toBeNull();
  reader.unmount();
  const expert = await open(server([]));
  expect((await panel()).textContent).toContain("Neuer Inhalt kommt über den Wissens-Container");
  expert.unmount();
  await open(server([], { container: true }));
  expect((await panel()).textContent).not.toContain("Wissens-Container");
});

test("naming a source asks both questions, and trying again goes on where it failed", async () => {
  const api = server([], { failing: "/basis" });
  const { user } = await open(api);
  await user.click(within(await panel()).getByRole("button", { name: "Wissensquelle anlegen" }));
  const dialog = await screen.findByRole("dialog", { name: "Wissensquelle anlegen" });
  const form = within(dialog);
  expect(form.getByRole<HTMLInputElement>("radio", { name: "Nein" }).checked).toBe(true);
  await user.click(form.getByRole("button", { name: "Speichern" }));
  // Name, basis and its text are missing: nothing is sent.
  expect(form.getAllByText("Bitte ausfüllen")).toHaveLength(3);
  expect(document.activeElement).toBe(form.getByLabelText("Name"));
  expect(api.asked).toEqual([]);
  await user.click(form.getByLabelText("Name"));
  await user.paste("Handbuch");
  await user.selectOptions(form.getByLabelText("Grundlage der Kopie"), "contract");
  await user.click(form.getByLabelText("Welche genau?"));
  await user.paste("Vertrag 4711");
  await user.click(form.getByRole("button", { name: "Speichern" }));
  expect((await form.findByRole("alert")).textContent).toContain("Nicht alles wurde gespeichert");
  await user.click(form.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // Named once, and the "no" is sent as an answer.
  expect(api.asked.map(({ method, url }) => `${method} ${url}`)).toEqual([
    "POST ",
    `PUT /${ID}/basis`,
    `PUT /${ID}/basis`,
    `PUT /${ID}/ai`,
  ]);
  expect(api.asked[0]?.body).toMatchObject({
    ref: "main",
    element: "element:erp",
    name: "Handbuch",
  });
  // Against what the window saw: nobody had answered.
  expect(api.asked[2]?.body).toEqual({ basis: "contract", text: "Vertrag 4711", seen: null });
  expect(api.asked[3]?.body).toEqual({ ai: false, seen: null, preselected: true });
});

test("naming a source says when its content comes, by its kind, and which fields have to be filled in", async () => {
  const { user, unmount } = await open(server([], { container: true }));
  const add = async () => {
    await user.click(within(await panel()).getByRole("button", { name: "Wissensquelle anlegen" }));
    return within(await screen.findByRole("dialog", { name: "Wissensquelle anlegen" }));
  };
  const form = await add();
  const says = (text: string) => expect(form.getByText(text)).toBeTruthy();
  says(
    "Zuerst die Angaben. Die Dateien wählen Sie danach bei der neuen Quelle mit „Dateien einbringen“.",
  );
  await user.selectOptions(form.getByLabelText("Art"), "wiki");
  says(
    "Zuerst die Angaben. Die Adresse geben Sie danach bei der neuen Quelle mit „Seiten aus dem Internet lesen“ ein.",
  );
  const required = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] [required]")];
  expect(required.map(({ labels }) => labels?.[0]?.textContent)).toEqual([
    "Name",
    "Grundlage der Kopie",
    "Welche genau?",
  ]);
  expect(form.getAllByText("Pflichtfeld")).toHaveLength(3);
  unmount();
  // Without the container no button follows.
  await open(server([]));
  const waits = await add();
  expect(waits.queryByText(/Zuerst die Angaben/)).toBeNull();
  expect(waits.getByText(/Neuer Inhalt kommt über den Wissens-Container/)).toBeTruthy();
});

test("an answer that did not change is not given again", async () => {
  const api = server([source()]);
  const { user } = await open(api);
  await user.click(
    await screen.findByRole("button", { name: "Wissensquelle „Hersteller-Wiki“ bearbeiten" }),
  );
  const form = within(await screen.findByRole("dialog"));
  await user.click(form.getByRole("radio", { name: "Ja" }));
  await user.click(form.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.asked).toEqual([{ method: "PUT", url: `/${ID}/ai`, body: { ai: true, seen: false } }]);
});

describe("two people correct one source (#1015)", () => {
  const edit = async (user: Awaited<ReturnType<typeof open>>["user"]) => {
    const name = "Wissensquelle „Hersteller-Wiki“ bearbeiten";
    await user.click(await screen.findByRole("button", { name }));
    return within(await screen.findByRole("dialog"));
  };
  /** As the page of somebody else sends it. */
  const other = (api: ReturnType<typeof server>, what: string, body: object) =>
    api.routes({
      ...{ method: "PUT", url: `/api/v1/knowledge/sources/${ID}${what}`, body },
    } as ApiRequest);
  const type = async (
    user: Awaited<ReturnType<typeof open>>["user"],
    field: HTMLElement,
    text: string,
  ) => {
    await user.clear(field);
    await user.click(field);
    await user.paste(text);
  };

  test("whoever corrects the version sends no answer, and takes back no „Nein“ of somebody else", async () => {
    const api = server([{ ...source(), ai: true }]);
    const { user } = await open(api);
    const form = await edit(user);
    await other(api, "/ai", { ai: false });
    api.asked.length = 0;
    await type(user, form.getByLabelText("Beschriebene Version"), "25");
    await user.click(form.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.asked).toMatchObject([
      { url: `/${ID}`, body: { version: "25", seen: { version: source().details?.version } } },
    ]);
  });

  test("a step that failed after the facts were saved does not turn an old answer into a new one", async () => {
    const api = server([{ ...source(), ai: true }], { failing: "/basis" });
    const { user } = await open(api);
    const form = await edit(user);
    await other(api, "/ai", { ai: false });
    api.asked.length = 0;
    await type(user, form.getByLabelText("Beschriebene Version"), "25");
    await type(user, form.getByLabelText("Welche genau?"), "Vertrag 4711");
    await user.click(form.getByRole("button", { name: "Speichern" }));
    await form.findByRole("alert");
    await user.click(form.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.asked.map(({ url }) => url)).toEqual([`/${ID}`, `/${ID}/basis`, `/${ID}/basis`]);
  });

  test("the same changed by both: said from what to what, what was typed stays, and nothing is confirmed by a second click", async () => {
    const api = server([source()]);
    const { user } = await open(api);
    const form = await edit(user);
    await other(api, "/basis", { basis: "consent", text: "Mail <1> & Anlage" });
    await other(api, "/ai", { ai: true });
    api.asked.length = 0;
    await type(user, form.getByLabelText("Welche genau?"), "Vertrag 4711");
    const save = form.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
    await user.dblClick(save);
    const note = await form.findByRole("alert");
    expect([...note.querySelectorAll("p")].map(({ textContent }) => textContent)).toEqual([
      "Noch nicht alles gespeichert",
      "Inzwischen geändert: Auszüge an eine KI, vorher Nein, jetzt Ja.",
      "Inzwischen geändert: Grundlage der Kopie, vorher Lizenz (CC BY 4.0), jetzt Schriftliche Zustimmung (Mail <1> & Anlage).",
      "Ihre eigenen Änderungen stehen noch hier. Wenn sie gelten sollen, speichern Sie noch einmal.",
    ]);
    expect(note.contains(document.activeElement) || document.activeElement?.contains(note)).toBe(
      true,
    );
    expect(save.disabled).toBe(true);
    expect(api.asked).toHaveLength(1);
    // The own text stays, and the answer nobody touched is the one that holds now.
    expect(form.getByLabelText<HTMLInputElement>("Welche genau?").value).toBe("Vertrag 4711");
    expect(form.getByRole<HTMLInputElement>("radio", { name: "Ja" }).checked).toBe(true);
    await waitFor(() => expect(save.disabled).toBe(false), { timeout: 2000 });
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.asked.at(-1)).toEqual({
      ...{ method: "PUT", url: `/${ID}/basis` },
      body: {
        ...{ basis: "licence", text: "Vertrag 4711" },
        seen: { basis: "consent", text: "Mail <1> & Anlage" },
      },
    });
  });

  test("a „Nein“ of this person is saved although the basis is asked again", async () => {
    const api = server([{ ...source(), ai: true }]);
    const { user } = await open(api);
    const form = await edit(user);
    await other(api, "/basis", { basis: "consent", text: "Mail" });
    api.asked.length = 0;
    await user.click(form.getByRole("radio", { name: "Nein" }));
    await user.clear(form.getByLabelText("Welche genau?"));
    await user.type(form.getByLabelText("Welche genau?"), "Vertrag 4711");
    await user.click(form.getByRole("button", { name: "Speichern" }));
    await form.findByRole("alert");
    expect(api.asked).toContainEqual(expect.objectContaining({ url: `/${ID}/ai` }));
  });

  test("a „Nein“ somebody has given is not turned into „Ja“ in their own form", async () => {
    const api = server([source({ basis: null, aiAnswer: null })]);
    const { user } = await open(api);
    const form = await edit(user);
    await other(api, "/basis", { basis: "consent", text: "Mail" });
    await other(api, "/ai", { ai: true });
    api.asked.length = 0;
    await user.selectOptions(form.getAllByRole("combobox").at(-1) as HTMLElement, "contract");
    await user.type(form.getByLabelText("Welche genau?"), "Vertrag 4711");
    await user.click(form.getByRole("radio", { name: "Ja" }));
    await user.click(form.getByRole("radio", { name: "Nein" }));
    const save = form.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
    await user.click(save);
    await form.findByRole("alert");
    await waitFor(() => expect(save.disabled).toBe(false), { timeout: 2000 });
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.asked).toContainEqual(
      expect.objectContaining({ url: `/${ID}/ai`, body: expect.objectContaining({ ai: false }) }),
    );
  });

  test("a source that was loaded before the person became an Expert is not named a second time", async () => {
    const api = server([forReaders(source())]);
    const { user } = await open(api);
    const form = await edit(user);
    await user.selectOptions(form.getAllByRole("combobox").at(-1) as HTMLElement, "contract");
    await user.type(form.getByLabelText("Welche genau?"), "Vertrag 4711");
    await user.click(form.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(api.asked.length).toBeGreaterThan(0));
    expect(api.asked[0]?.method).toBe("PUT"); // now: POST
  });

  test("a „Ja“ that stood there for a reader, too, is not said again in this person's name", async () => {
    const api = server([{ ...forReaders(source()), ai: true }]);
    const { user } = await open(api);
    const form = await edit(user);
    await user.selectOptions(form.getByLabelText("Grundlage der Kopie"), "contract");
    await type(user, form.getByLabelText("Welche genau?"), "Vertrag 4711");
    await user.click(form.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(api.asked.length).toBeGreaterThan(0));
    expect(api.asked.map(({ url }) => url)).toEqual([`/${ID}/basis`]);
  });

  const NO = "Ihr Nein bei der KI ist gespeichert und gilt schon.";

  test.each(["Welche genau?", "Name"])(
    "a clicked „Nein“ is saved while „%s“ is empty, and the window says what is saved and what is not (#1059)",
    async (empty) => {
      const api = server([{ ...source(), ai: true }]);
      const { user } = await open(api);
      const form = await edit(user);
      api.asked.length = 0;
      await user.click(form.getByRole("radio", { name: "Nein" }));
      const field = form.getByLabelText<HTMLInputElement>(empty);
      await user.clear(field);
      await user.click(form.getByRole("button", { name: "Speichern" }));
      expect((await form.findByRole("status")).textContent).toBe(
        `${NO} Sonst ist noch nichts gespeichert.`,
      );
      expect(api.asked).toEqual([{ method: "PUT", url: `/${ID}/ai`, body: { ai: false } }]);
      expect(form.getByText("Bitte ausfüllen")).toBeTruthy();
      await waitFor(() => expect(document.activeElement).toBe(field));
      // Filled in, the rest goes out and the window closes.
      await user.type(field, "Vertrag 4711");
      await user.click(form.getByRole("button", { name: "Speichern" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    },
  );

  test("without a click nothing is sent while a field is empty, and neither for a source that is not named yet (#1059)", async () => {
    const api = server([source()]);
    const { user, unmount } = await open(api);
    const form = await edit(user);
    await user.clear(form.getByLabelText("Welche genau?"));
    await user.click(form.getByRole("button", { name: "Speichern" }));
    expect(form.getByText("Bitte ausfüllen")).toBeTruthy();
    unmount();
    const none = server([]);
    const fresh = await open(none);
    const add = { name: "Wissensquelle anlegen" };
    await fresh.user.click(within(await panel()).getByRole("button", add));
    const dialog = within(await screen.findByRole("dialog"));
    await fresh.user.click(dialog.getByRole("radio", { name: "Nein" }));
    await fresh.user.click(dialog.getByRole("button", { name: "Speichern" }));
    expect([api.asked, none.asked]).toEqual([[], []]);
    expect(dialog.queryByRole("status")).toBeNull();
  });

  test("a „Nein“ nobody clicked takes no „Ja“ back that somebody has said since: it is shown (#1059)", async () => {
    const api = server([source({ aiAnswer: null })]);
    const { user } = await open(api);
    const form = await edit(user);
    await other(api, "/ai", { ai: true });
    api.asked.length = 0;
    await type(user, form.getByLabelText("Beschriebene Version"), "25");
    const save = form.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
    await user.click(save);
    expect((await form.findByRole("alert")).textContent).toContain(
      "Auszüge an eine KI, vorher Noch nicht beantwortet, jetzt Ja.",
    );
    expect(form.getByRole<HTMLInputElement>("radio", { name: "Ja" }).checked).toBe(true);
    expect(api.asked.at(-1)?.body).toEqual({ ai: false, seen: null, preselected: true });
    // Saved again it is left as it is.
    const { length } = api.asked;
    await waitFor(() => expect(save.disabled).toBe(false), { timeout: 2000 });
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.asked).toHaveLength(length);
  });

  test.each([
    ["„Ja“, and then „Nein“", false, "Ja", "Nein"],
    ["„Nein“, and then „Ja“", true, "Nein", "Ja"],
  ])(
    "the answer to a %s: what is clicked last is what goes out (#1059)",
    async (_, was, first, last) => {
      const api = server([{ ...source(), ai: was }]);
      let isLost = false;
      const lossy = async (request: ApiRequest) => {
        const answer = await api.routes(request);
        if (request.url.endsWith("/ai") && !isLost) {
          isLost = true;
          return new Response("<h1>504</h1>", { status: 504 });
        }
        return answer;
      };
      const { user } = await open({ ...api, routes: lossy });
      const form = await edit(user);
      api.asked.length = 0;
      const save = form.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
      await user.click(form.getByRole("radio", { name: first }));
      await user.click(save);
      expect((await form.findByRole("alert")).textContent).toContain("ist nicht bekannt");
      await user.click(form.getByRole("radio", { name: last }));
      await user.click(save);
      // A „Ja“ over the „Nein“ that did come in is asked once more.
      if (last === "Ja") {
        await waitFor(() =>
          expect(form.getByRole("alert").textContent).toContain("vorher Ja, jetzt Nein."),
        );
        await waitFor(() => expect(save.disabled).toBe(false), { timeout: 2000 });
        await user.click(save);
      }
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(api.asked.at(-1)?.body).toMatchObject({ ai: last === "Ja" });
    },
  );

  test("an untouched „Nein“ takes over the „Ja“ of somebody else, and it is said", async () => {
    const api = server([source({ basis: null, aiAnswer: null })]);
    const { user } = await open(api);
    const form = await edit(user);
    await other(api, "/basis", { basis: "consent", text: "Mail" });
    await other(api, "/ai", { ai: true });
    api.asked.length = 0;
    await user.selectOptions(form.getByLabelText("Grundlage der Kopie"), "contract");
    await type(user, form.getByLabelText("Welche genau?"), "Vertrag 4711");
    await user.click(form.getByRole("button", { name: "Speichern" }));
    expect((await form.findByRole("alert")).textContent).toContain("jetzt Ja.");
    expect(form.getByRole<HTMLInputElement>("radio", { name: "Ja" }).checked).toBe(true);
    expect(api.asked.map(({ url }) => url)).toEqual([`/${ID}/basis`]);
  });

  test("a click on the „Nein“ that is chosen already is an answer: it goes first, by itself, and stays", async () => {
    const api = server([source({ basis: null, aiAnswer: null })], { failing: "/basis" });
    const { user } = await open(api);
    const form = await edit(user);
    await user.selectOptions(form.getByLabelText("Grundlage der Kopie"), "contract");
    await type(user, form.getByLabelText("Welche genau?"), "Vertrag 4711");
    await type(user, form.getByLabelText("Beschriebene Version"), "25");
    await user.click(form.getByRole("radio", { name: "Nein" }));
    await other(api, "/ai", { ai: true });
    api.asked.length = 0;
    await user.click(form.getByRole("button", { name: "Speichern" }));
    await form.findByRole("alert");
    expect(api.asked.map(({ url }) => url)).toEqual([`/${ID}/ai`, `/${ID}`, `/${ID}/basis`]);
    expect(api.asked[0]?.body).toEqual({ ai: false });
    expect(form.getByRole<HTMLInputElement>("radio", { name: "Nein" }).checked).toBe(true);
  });

  test("what a person put back to what it was is theirs, too: another value is told and not taken in silence", async () => {
    const api = server([source()]);
    const { user } = await open(api);
    const form = await edit(user);
    const box = form.getByRole<HTMLInputElement>("checkbox", { name: /gibt es nicht mehr/ });
    const holder = form.getByLabelText<HTMLInputElement>("Rechteinhaber");
    // Ticked and unticked, typed and typed back: both as they were.
    await user.click(box);
    await user.click(box);
    const was = holder.value;
    await type(user, holder, "X");
    await type(user, holder, was);
    await type(user, form.getByLabelText("Beschriebene Version"), "25");
    await other(api, "", { ended: true, rightsHolder: "Neue AG" });
    api.asked.length = 0;
    const save = form.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
    await user.click(save);
    const note = await form.findByRole("alert");
    expect(note.textContent).toContain(`Rechteinhaber, vorher ${was}, jetzt Neue AG.`);
    expect(note.textContent).not.toContain("Version");
    expect([box.checked, holder.value]).toEqual([false, was]);
    await waitFor(() => expect(save.disabled).toBe(false), { timeout: 2000 });
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.asked.at(-1)?.body).toMatchObject({
      ended: false,
      rightsHolder: was,
      version: "25",
    });
  });
});

const prepared = (over: object = {}, facts: Over = {}) =>
  source({
    ...facts,
    open: {
      id: STATE,
      status: "complete",
      reason: null,
      preparedBy: "Eva Beispiel",
      preparedKind: "person",
      since: AT,
      changedAt: AT,
      visible: true,
      ...over,
    },
  });

test("a prepared state says what it changes, and is used as it was looked at", async () => {
  const api = server([prepared()]);
  const { user } = await open(api);
  const region = await panel();
  await waitFor(() =>
    expect(region.textContent).toContain("1.300 Seiten: 120 neu, 30 geändert, 20 weggefallen."),
  );
  expect(region.textContent).toContain("vorbereitet von Eva Beispiel");
  expect(region.textContent).toContain("3 Seiten wurden nicht gelesen.");
  expect(region.textContent).toContain("2 Seiten wurden früher endgültig entfernt");
  expect(region.textContent).toContain(
    "3 Seiten wurden vielleicht schon einmal endgültig entfernt",
  );
  for (const place of [
    "handbuch.pdf, Seite 12",
    "schulung.pptx, Folie 4",
    "und eine weitere Stelle",
  ])
    expect(region.textContent).toContain(place);
  await user.click(within(region).getByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Neuen Stand verwenden" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.asked).toEqual([
    {
      method: "POST",
      url: `/${ID}/state/use`,
      body: { state: STATE, changedAt: AT, live: STATE },
    },
  ]);
});

test("where a page of a file was taken out, the place is named and not a page", async () => {
  await open(server([prepared({}, { kind: "files" })]));
  const region = await panel();
  await waitFor(() =>
    expect(region.textContent).toContain("An 3 Stellen wurde früher eine Seite endgültig entfernt"),
  );
  expect(region.textContent).not.toContain("vielleicht");
});

test("each number of a prepared state opens the pages behind it, those that fall away in the state in use", async () => {
  const page = (digit: string, title: string, above: string | null = null) => ({
    ...{ key: digit.repeat(32), title, above },
  });
  let arrives = () => {};
  const slow = new Promise<void>((done) => {
    arrives = done;
  });
  const api = server([prepared()], {
    slow,
    changes: (what, after) =>
      what === "added"
        ? after === null
          ? { pages: [page("a", "Übersicht", "Einkauf")], next: "200" }
          : { pages: [page("b", "Mahnen")], next: null }
        : { pages: [page("c", "Altes Kapitel")], next: null },
  });
  const { user } = await open(api);
  const region = within(await panel());
  const added = await region.findByRole("button", { name: "120 neu" });
  expect(added.getAttribute("aria-expanded")).toBe("false");
  // Nothing is asked for before somebody wants to see it.
  expect(api.listed).toEqual([]);
  await user.click(added);
  const fresh = within(await region.findByRole("region", { name: "Neue Seiten" }));
  const pages = `/r/main/e/knowledge/${ID}`;
  const first = await fresh.findByRole("link", { name: "Übersicht" });
  expect(first.getAttribute("href")).toBe(`${pages}/${"a".repeat(32)}?prepared=true`);
  expect(fresh.getByRole("listitem").textContent).toBe("Übersicht unter „Einkauf“");
  const more = fresh.getByRole("button", { name: "Weitere Seiten" });
  await user.click(more);
  // The same button while it loads: whoever uses the keyboard does not lose the place.
  await waitFor(() => expect(more.getAttribute("aria-disabled")).toBe("true"));
  expect(document.activeElement).toBe(more);
  arrives();
  expect(await fresh.findByRole("link", { name: "Mahnen" })).toBeTruthy();
  expect(fresh.queryByRole("button")).toBeNull();

  // One list at a time.
  await user.click(region.getByRole("button", { name: "20 weggefallen" }));
  const gone = within(await region.findByRole("region", { name: "Weggefallene Seiten" }));
  expect(region.queryByRole("region", { name: "Neue Seiten" })).toBeNull();
  const old = await gone.findByRole("link", { name: "Altes Kapitel" });
  expect(old.getAttribute("href")).toBe(`${pages}/${"c".repeat(32)}`);
  await user.click(region.getByRole("button", { name: "20 weggefallen" }));
  expect(region.queryByRole("region")).toBeNull();
});

test("the title of the page above comes from a foreign file and stands there to the letter", async () => {
  const titles = [
    "Werte <10 & >5",
    "<foreign>",
    "</foreign><b>x",
    "{{title}} $t(knowledge.add)",
    "A &amp; B",
  ];
  const pages = titles.map((above, at) => ({
    key: `${at}`.repeat(32),
    title: `Seite ${at}`,
    above,
  }));
  const api = server([prepared()], { changes: () => ({ pages, next: null }) });
  const { user } = await open(api);
  const region = within(await panel());
  await user.click(await region.findByRole("button", { name: "120 neu" }));
  const list = within(await region.findByRole("region", { name: "Neue Seiten" }));
  await list.findByRole("link", { name: "Seite 0" });
  expect(list.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual(
    titles.map((above, at) => `Seite ${at} unter „${above}“`),
  );
});

test("the pages behind a number that do not load can be asked for again", async () => {
  let fails = true;
  const api = server([prepared()], {
    changes: () =>
      fails
        ? undefined
        : { pages: [{ key: "a".repeat(32), title: "Buchen", above: null }], next: null },
  });
  const { user } = await open(api);
  const region = within(await panel());
  await user.click(await region.findByRole("button", { name: "30 geändert" }));
  const again = await region.findByRole("button", { name: "Erneut versuchen" });
  fails = false;
  await user.click(again);
  expect(await region.findByRole("link", { name: "Buchen" })).toBeTruthy();
});

test("the first state of a source has nothing to compare with, so its numbers lead nowhere", async () => {
  await open(server([prepared()], { live: null }));
  const region = await panel();
  await waitFor(() => expect(region.textContent).toContain("120 neu, 30 geändert"));
  expect(within(region).queryByRole("button", { name: "120 neu" })).toBeNull();
});

test("somebody else's upload can be refused only, and a full install says what helps", async () => {
  const api = server([prepared({ visible: false, status: "stopped", reason: "limit-text" })]);
  const { user } = await open(api);
  const region = await panel();
  expect(region.textContent).toContain(
    "Öffnen kann ihn nur diese Person; Bilder daraus sehen auch Admins.",
  );
  expect(region.textContent).toContain("eine Quelle zu löschen, die niemand braucht");
  expect(within(region).queryByRole("button", { name: "Neuen Stand verwenden" })).toBeNull();
  await user.click(within(region).getByRole("button", { name: "Neuen Stand verwerfen" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Neuen Stand verwerfen" }));
  await waitFor(() => expect(region.textContent).not.toContain("vorbereitet"));
  expect(api.asked[0]?.url).toBe(`/${ID}/state/refuse`);
});

test("a failed update says why, and goes once somebody has seen it", async () => {
  const api = server([source({ failed: { id: STATE, reason: "reader", at: AT } })]);
  const { user } = await open(api);
  const region = await panel();
  expect(region.textContent).toContain("ist gescheitert.");
  expect(region.textContent).toContain("Das Lesen ist mehrmals gescheitert.");
  await user.click(
    within(region).getByRole("button", { name: "Hinweis schließen: Hersteller-Wiki" }),
  );
  await waitFor(() => expect(region.textContent).not.toContain("gescheitert"));
  expect(api.asked).toEqual([
    { method: "POST", url: `/${ID}/state/refuse`, body: { state: STATE } },
  ]);
  expect(region.contains(document.activeElement)).toBe(true);
});

test("deleting asks first, and the focus stays on the panel", async () => {
  const api = server([source()]);
  const { user } = await open(api);
  await user.click(
    await screen.findByRole("button", { name: "Wissensquelle „Hersteller-Wiki“ löschen" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  expect(api.asked).toEqual([]);
  await user.click(dialog.getByRole("button", { name: "Löschen" }));
  await waitFor(async () =>
    expect((await panel()).textContent).toContain("Noch keine Wissensquelle"),
  );
  expect(api.asked).toEqual([{ method: "DELETE", url: `/${ID}`, body: undefined }]);
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Wissensquelle anlegen" }),
  );
});

test.each([
  ["somebody decided already", [source()]],
  ["the state changed meanwhile", [prepared({ changedAt: "2026-11-03T09:00:00.000Z" })]],
])("when %s, the question goes and the card says why", async (_, after) => {
  const api = server([prepared()], { failing: "/use", status: 409, after });
  const { user } = await open(api);
  const region = await panel();
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  await user.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Neuen Stand verwenden",
    }),
  );
  expect((await within(region).findByRole("alert")).textContent).toContain(
    "Es wurde nichts geändert.",
  );
  // No dialog that a second press would answer for another state.
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(api.asked).toHaveLength(1);
});

test("after a decision the focus stays on the panel", async () => {
  const { user } = await open(server([prepared()]));
  const region = await panel();
  await user.click(within(region).getByRole("button", { name: "Neuen Stand verwerfen" }));
  await user.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Neuen Stand verwerfen",
    }),
  );
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(region).getByRole("button", { name: "Wissensquelle anlegen" }),
    ),
  );
});

test("when somebody else deletes the source, what was typed stays", async () => {
  const api = server([source()], { failing: "/ai", status: 404, after: [] });
  const { user } = await open(api);
  await user.click(
    await screen.findByRole("button", { name: "Wissensquelle „Hersteller-Wiki“ bearbeiten" }),
  );
  const form = within(await screen.findByRole("dialog"));
  await user.click(form.getByRole("radio", { name: "Ja" }));
  await user.click(form.getByRole("button", { name: "Speichern" }));
  expect((await form.findByRole("alert")).textContent).toContain("gibt es nicht mehr");
  expect(form.getByRole<HTMLInputElement>("radio", { name: "Ja" }).checked).toBe(true);
});

test("a department this version does not have shows no technical key", async () => {
  await open(server([source({ responsible: "org:gibtsnicht" })]));
  const { textContent } = await panel();
  expect(textContent).toContain("Nicht in dieser Version");
  expect(textContent).not.toContain("org:");
});

test.each([
  ["a KeyUser", "keyuser", SYSTEM, {}],
  ["an Expert in Management mode", "expert", SYSTEM, { preferences: { audience: "management" } }],
  ["an Expert on a snapshot", "expert", SYSTEM.replace("main", "snapshot%2Falt"), {}],
  ["an Expert on a proposal", "expert", SYSTEM.replace("main", "proposal%2F7"), {}],
] as const)("%s reads the sources and changes nothing", async (_, role, url, who) => {
  await open(server([prepared()]), role, url, who);
  const region = await panel();
  expect(region.textContent).toContain("Hersteller-Wiki");
  // The numbers of the report only open a list.
  const names = within(region)
    .queryAllByRole("button")
    .map(({ textContent }) => textContent);
  expect(names.filter((name) => !/^\d+ (neu|geändert|weggefallen)$/.test(name ?? ""))).toEqual([]);
});

test("open questions stand out for those who can answer them, and lead into the dialog", async () => {
  const unanswered = source({ basis: null, aiAnswer: null, live: null });
  const { user, unmount } = await open(server([unanswered]));
  const region = await panel();
  expect(region.textContent).toContain("sind zwei Fragen zu beantworten");
  await user.click(
    within(region).getByRole("button", {
      name: "Offene Fragen zur Wissensquelle „Hersteller-Wiki“ beantworten",
    }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Wissensquelle bearbeiten" });
  // That everyone can read it is said before the questions, not below them.
  const text = dialog.textContent ?? "";
  expect(text.indexOf("Alle, die sich anmelden")).toBeGreaterThan(-1);
  expect(text.indexOf("Alle, die sich anmelden")).toBeLessThan(
    text.indexOf("Auf welcher Grundlage"),
  );
  unmount();
  await open(server([forReaders(unanswered)]), "viewer");
  expect((await panel()).textContent).not.toContain("Fragen zu beantworten");
});
