// The files of one upload on the card of their source (#661): choosing them with both answers, what became of each, and the decision.
import {
  type ChangeKnowledgeFileRequest,
  type KnowledgeFile,
  type KnowledgeFilesAnswers,
  type KnowledgeFilesResponse,
  type KnowledgeOpenState,
  type KnowledgeSource,
  mergeSeen,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { APART_PAUSES } from "../src/features/knowledge/knowledge-data";
import { type ApiRequest, apiErrorResponse, json, REFS, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

const STATE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const PLACE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0003";
const PAGE = "ab".repeat(16);
const AT = "2026-11-03T08:00:00.000Z";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/catalog.c4v", 'company muster "Muster" {}\nsystem erp "ERP" { category erp }\n'],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});

/** Each test has a source of its own: the queue of this page outlives it. */
let sources = 0;
const nextId = () => `0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5b${String(++sources).padStart(4, "0")}`;

const file = (name: string, over: Partial<KnowledgeFile> = {}): KnowledgeFile => ({
  ...{ id: `0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5c${name.length.toString(16).padStart(4, "0")}`, name },
  ...{
    bytes: 5,
    title: name.replace(".pdf", ""),
    version: null,
    edition: null,
    status: "read",
    reason: null,
  },
  ...{ pictures: true, restricted: false, copyConfirmed: false, pages: 240, textless: 0 },
  ...{ tables: 0, pictureCount: 0, lost: [], page: PAGE },
  ...over,
});
const waiting: Partial<KnowledgeFile> = { status: "waiting", pages: 0, page: null, reason: null };

const ANSWERS: KnowledgeFilesAnswers = {
  ...{ basis: "contract", text: "Wartungsvertrag 12", ai: false },
  rightsHolder: "Beispiel ERP AG",
};

async function open(
  files: readonly KnowledgeFile[] | null,
  options: {
    /** What holds for the prepared files; a test may change it as somebody else would. */
    readonly answers?: KnowledgeFilesAnswers;
    readonly confirmed?: KnowledgeFilesResponse["confirmed"];
    readonly container?: boolean;
    readonly most?: number;
    readonly fallingAway?: string[];
    readonly inUse?: KnowledgeFilesResponse["inUse"];
    readonly version?: string;
    readonly counts?: NonNullable<KnowledgeFilesResponse["open"]>["counts"];
    /** The state each answer is about; without it all of them agree. */
    readonly of?: (
      answer: "card" | "files" | "state",
    ) => Partial<Pick<KnowledgeOpenState, "id" | "changedAt">>;
    /** Somebody else has uploaded the files. */
    readonly isTheirs?: boolean;
    /** Somebody has used or refused the state in another window. */
    readonly isDecided?: () => boolean;
    readonly answer?: (
      request: ApiRequest,
      files: KnowledgeFile[],
    ) => Response | Promise<Response> | undefined;
  } = {},
) {
  const id = nextId();
  const list = `/api/v1/knowledge/sources/${id}`;
  const asked: ApiRequest[] = [];
  let there = files === null ? null : files.map((one) => ({ ...one }));
  const answers = options.answers ?? { ...ANSWERS };
  const prepared: KnowledgeOpenState = {
    ...{ id: STATE, status: "filling", reason: null, preparedBy: "Eva Beispiel" },
    ...{ preparedKind: "person", since: AT, changedAt: AT, visible: true },
  };
  const about = (answer: "files" | "state") => ({ ...prepared, ...options.of?.(answer) });
  const source = (): KnowledgeSource => ({
    ...{ id, element: "element:erp", name: "Handbücher", ai: false },
    details: {
      ...({ kind: "files", publisher: "vendor", language: null, licence: null } as const),
      version: options.version ?? null,
      ...{ rightsHolder: null, responsible: null, ended: false, outdatedMonths: 12 },
      live:
        options.confirmed == null
          ? null
          : { state: STATE, pages: 3, since: AT, incomplete: false, dictionary: null },
      maintenance: {
        basis: { basis: "licence", text: "CC BY 4.0", by: "Eva Beispiel", at: AT },
        aiAnswer: { by: "Eva Beispiel", at: AT },
        open:
          there === null
            ? null
            : { ...prepared, visible: options.isTheirs !== true, ...options.of?.("card") },
        failed: null,
      },
    },
  });
  const listed = (): KnowledgeFilesResponse => ({
    open:
      there === null || options.isTheirs
        ? null
        : {
            ...{ state: about("files").id, changedAt: about("files").changedAt },
            ...{ live: null, answers, files: there },
            fallingAway: options.fallingAway ?? [],
            counts:
              options.counts === undefined
                ? { added: 241, changed: 0, same: 0, gone: 0 }
                : options.counts,
          },
    inUse: options.inUse ?? [],
    confirmed: options.confirmed ?? null,
    limits: { files: options.most ?? 200, bytes: 100 * 2 ** 20 },
  });
  const app = await renderApp({
    url: "/r/main/e/element%3Aerp",
    session: session({ role: "expert" }),
    refs: REFS,
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    routes: (request) => {
      if (!request.url.startsWith("/api/v1/knowledge")) return undefined;
      // The queue of an earlier test may still ask for its files: that is no request of this one.
      if (/\/sources\/[^/?]/.test(request.url) && !request.url.startsWith(list)) return undefined;
      if (request.method !== "GET") asked.push(request);
      if (options.isDecided?.()) there = null;
      const answer = options.answer?.(request, there ?? []);
      if (answer !== undefined) return answer;
      if (request.method === "PUT" && request.url === `${list}/ai`) return json(200, source());
      if (request.url === `${list}/files`) {
        if (request.method === "POST")
          there = (request.body as { files: { name: string }[] }).files.map(({ name }) =>
            file(name, waiting),
          );
        return json(request.method === "POST" ? 201 : 200, listed());
      }
      if (request.method === "PUT" && request.url.startsWith(`${list}/files/`))
        return json(200, listed());
      if (request.url.includes("?"))
        return json(200, { sources: [source()], container: options.container ?? true });
      if (request.url === `${list}/state`)
        return json(200, {
          ...{ ...about("state"), pages: 241, live: null, dictionary: null, answers },
          report: {
            ...{ added: 241, changed: 0, same: 0, gone: 0, removed: 0, samePlace: 0 },
            ...{
              lost: {},
              unread: {},
              unreadExamples: [],
              samePlaces: [],
              picturesGone: 0,
              picturesGoneFrom: [],
            },
          },
        });
      return undefined;
    },
  });
  await queriesSettled(app.queryClient);
  const region = await screen.findByRole("region", { name: "Wissensquellen" });
  const row = (name: string) =>
    within(within(region).getByText(name).closest("li") as HTMLLIElement);
  return { ...app, list, asked, region, row };
}

const pdf = (name: string) => new File(["%PDF-"], name, { type: "application/pdf" });

test("files are chosen with both answers, and go one after the other", async () => {
  const world = await open(null, {
    answer: ({ method, url }, files) => {
      if (method === "POST" && url.endsWith("/place")) return json(201, { place: PLACE });
      if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
      const next = files.find(({ status }) => status === "waiting");
      Object.assign(next as object, { status: "read", pages: 2 });
      return json(200, { job: STATE, lost: false });
    },
  });
  const { user, region, list, asked } = world;
  await user.click(await within(region).findByRole("button", { name: "Dateien einbringen" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Dateien einbringen" }));
  await user.click(dialog.getByRole("button", { name: "Einlesen" }));
  expect(dialog.getByText("Bitte wählen Sie mindestens eine Datei.")).toBeTruthy();
  // The dialog is longer than the window, so what is missing comes into sight.
  expect(document.activeElement).toBe(dialog.getByLabelText("Dateien wählen"));
  await user.type(dialog.getByLabelText("Wer hat die Rechte an diesen Dateien?"), "Beispiel AG");
  await user.upload(dialog.getByLabelText("Dateien wählen"), [pdf("kurz.pdf"), pdf("lang24.pdf")]);
  await user.click(dialog.getByRole("button", { name: "Einlesen" }));
  await waitFor(() => expect(asked).toHaveLength(5));
  expect(asked.map(({ method, url }) => `${method} ${url.replace(list, "")}`)).toEqual([
    "POST /files",
    `POST /files/${file("kurz.pdf").id}/place`,
    `PUT /api/v1/knowledge/uploads/${PLACE}`,
    `POST /files/${file("lang24.pdf").id}/place`,
    `PUT /api/v1/knowledge/uploads/${PLACE}`,
  ]);
  expect(asked[0]?.body).toMatchObject({
    ...{ basis: "licence", text: "CC BY 4.0", ai: false, rightsHolder: "Beispiel AG" },
    files: [{ name: "kurz.pdf", title: "kurz", pictures: true, version: null, edition: null }, {}],
  });
  expect(asked[1]?.body).toEqual({
    bytes: 5,
    pictures: true,
    copyConfirmed: false,
    leftOut: false,
  });
});

test("files in use stay unless somebody unticks them or chooses a new one of the same name", async () => {
  const one = (name: string, more: object = {}) => ({
    ...{ name, title: name, version: null, edition: null, restricted: false },
    ...more,
  });
  const { user, region, asked } = await open(null, {
    inUse: [one("a.pdf", { version: "3" }), one("b.pdf", { restricted: true }), one("c.pdf")],
    confirmed: {
      ...{ by: "Eva Beispiel", at: AT, files: [] },
      answers: { basis: "contract", text: "x", ai: false, rightsHolder: "y" },
    },
  });
  await user.click(await within(region).findByRole("button", { name: "Neue Dateien einbringen" }));
  const dialog = within(await screen.findByRole("dialog"));
  const ticks = within(dialog.getByRole("group", { name: "Diese Dateien bleiben" }));
  await user.type(dialog.getByLabelText("Wer hat die Rechte an diesen Dateien?"), "Beispiel AG");
  // With all of them and no new one nothing would change.
  await user.click(dialog.getByRole("button", { name: "Einlesen" }));
  expect(dialog.getByText("Bitte wählen Sie mindestens eine Datei.")).toBeTruthy();
  expect(ticks.getByRole("checkbox", { name: /b\.pdf.*Kopieren nicht erlaubt/ })).toBeTruthy();
  await user.click(ticks.getByRole("checkbox", { name: /c\.pdf/ }));
  await user.upload(dialog.getByLabelText("Dateien wählen"), [pdf("a.pdf")]);
  const replaced = ticks.getByRole<HTMLInputElement>("checkbox", { name: /a\.pdf.*ersetzt/ });
  expect([replaced.checked, replaced.disabled]).toEqual([false, true]);
  await user.click(dialog.getByRole("button", { name: "Einlesen" }));
  await waitFor(() => expect(asked[0]?.body).toMatchObject({ stay: ["b.pdf"] }));
  expect(asked[0]?.body).toMatchObject({ files: [{ name: "a.pdf" }] });
});

test("many files in use are one line that says how many stay, and opens", async () => {
  const names = Array.from({ length: 11 }, (_, n) => `buch-${n + 1}.pdf`);
  const { user, region } = await open(null, {
    inUse: names.map((name) => ({
      ...{ name, title: name, version: null, edition: null, restricted: false },
    })),
    confirmed: {
      ...{ by: "Eva Beispiel", at: AT, files: [] },
      answers: { basis: "contract", text: "x", ai: false, rightsHolder: "y" },
    },
  });
  await user.click(await within(region).findByRole("button", { name: "Neue Dateien einbringen" }));
  const dialog = within(await screen.findByRole("dialog"));
  const line = dialog.getByText(/11 von 11 Dateien bleiben\./);
  expect(line.closest("details")?.open).toBe(false);
  // A new one of the same name takes the place of the old one, and the line counts on.
  await user.upload(dialog.getByLabelText("Dateien wählen"), [pdf("buch-3.pdf")]);
  expect(line.textContent).toContain("10 von 11 Dateien bleiben.");
  await user.click(line);
  expect(line.closest("details")?.open).toBe(true);
  await user.click(dialog.getByRole("checkbox", { name: /buch-1\.pdf/ }));
  expect(line.textContent).toContain("9 von 11 Dateien bleiben.");
});

test("files that stay count for the most a source holds, and the message says how many", async () => {
  const one = (name: string) => ({
    ...{ name, title: name, version: null, edition: null, restricted: false },
  });
  const { user, region, asked } = await open(null, {
    most: 2,
    inUse: [one("a.pdf"), one("b.pdf")],
    confirmed: {
      ...{ by: "Eva Beispiel", at: AT, files: [] },
      answers: { basis: "contract", text: "x", ai: false, rightsHolder: "y" },
    },
  });
  await user.click(await within(region).findByRole("button", { name: "Neue Dateien einbringen" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.upload(dialog.getByLabelText("Dateien wählen"), [pdf("c.pdf")]);
  expect(
    dialog.getByText("Eine Quelle fasst höchstens 2 Dateien. Ausgewählt: 1, es bleiben: 2."),
  ).toBeTruthy();
  await user.click(dialog.getByRole("button", { name: "Einlesen" }));
  expect(asked).toEqual([]);
});

test("two files of one name are refused before anything is sent", async () => {
  const { user, region, asked } = await open(null);
  await user.click(await within(region).findByRole("button", { name: "Dateien einbringen" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.upload(dialog.getByLabelText("Dateien wählen"), [pdf("a.pdf"), pdf("a.pdf")]);
  expect(dialog.getByText(/Zwei Dateien haben denselben Namen/)).toBeTruthy();
  await user.click(dialog.getByRole("button", { name: "Einlesen" }));
  expect(asked).toEqual([]);
});

test("each file says what was read, what is missing and why it was not", async () => {
  const { row } = await open([
    file("handbuch.pdf", {
      ...{ version: "24.1", edition: "2024-03-01", textless: 12, tables: 1, pictureCount: 30 },
      lost: [
        { code: "scanned", count: 12 },
        { code: "table-printed", count: 3 },
        { code: "header-footer", count: 239 },
        { code: "header-marked", count: 1 },
      ],
    }),
    file("scan.pdf", { status: "no-text", pages: 2, textless: 2 }),
    file("kaputt.pdf", { status: "failed", reason: "damaged", pages: 0, page: null }),
    file("spaeter.pdf", waiting),
    file("alt.doc", { status: "failed", reason: "old-word", pages: 0, page: null }),
    file("altes-wiki.zip", { lost: [{ code: "documents-inside", count: 2 }] }),
    file("preise-2026.pdf", { status: "kept", pages: 7 }),
  ]);
  // The name brings its "von" along.
  expect(document.body.textContent).toContain("Neue Dateien, vorbereitet von Eva Beispiel seit");
  const text = (name: string) => row(name).getByText(name).closest("li")?.textContent;
  expect(text("handbuch.pdf")).toContain(
    "Titel: handbuch, Version 24.1, Ausgabe vom 01.03.2024240 Seiten, 12 von 240 Seiten sind Bilder ohne Text, 1 Tabelle, 30 Bilder",
  );
  expect(text("handbuch.pdf")).toContain(
    "Anders als im Original: 3 Tabellen wie gedruckt, 239 Kopf- oder Fußzeilen weggelassen, 1 Kopf- oder Fußzeile mit einem Vermerk wie vertraulich oder intern weggelassen.",
  );
  expect(text("scan.pdf")).toContain("Nicht als Text lesbar");
  expect(text("scan.pdf")).toContain("Diese Datei besteht nur aus Bildern");
  expect(text("kaputt.pdf")).toContain("Nicht gelesenDie Datei ist beschädigt.");
  // Once more it would fail once more, so another file is asked for.
  expect(
    row("kaputt.pdf").getByLabelText(/berichtigte Datei mit dem Namen „kaputt.pdf“/),
  ).toBeTruthy();
  expect(row("kaputt.pdf").queryByRole("button", { name: /noch einmal/ })).toBeNull();
  expect(text("alt.doc")).toContain("speichern Sie sie als .docx");
  expect(text("altes-wiki.zip")).toContain("2 andere Dateien in der Zip-Datei nicht gelesen");
  expect(text("preise-2026.pdf")).toContain("Bleibt, wie sie istTitel: preise-20267 Seiten");
  // Its bytes were with a page that is closed by now.
  expect(text("spaeter.pdf")).toContain("Noch nicht gesendet");
  expect(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/)).toBeTruthy();
});

test("a PDF that forbids the copy is read after a confirmation nobody ticks beforehand", async () => {
  const { user, row, asked } = await open(
    [
      file("a.pdf", {
        status: "failed",
        reason: "restricted",
        restricted: true,
        pages: 0,
        page: null,
      }),
    ],
    {
      answer: ({ method, url }, files) => {
        if (method === "POST" && url.endsWith("/place")) return json(201, { place: PLACE });
        if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
        Object.assign(files[0] as object, { status: "read", reason: null, copyConfirmed: true });
        return json(200, { job: STATE, lost: false });
      },
    },
  );
  expect(row("a.pdf").getByText("Im PDF steht: Kopieren nicht erlaubt.")).toBeTruthy();
  await user.upload(row("a.pdf").getByLabelText(/hat „a.pdf“ nicht mehr/), pdf("anders.pdf"));
  expect(row("a.pdf").getByText(/Diese Datei heißt anders/)).toBeTruthy();
  await user.upload(row("a.pdf").getByLabelText(/hat „a.pdf“ nicht mehr/), pdf("a.pdf"));
  const read = await row("a.pdf").findByRole("button", { name: "„a.pdf“ trotzdem einlesen" });
  const tick = row("a.pdf").getByRole<HTMLInputElement>("checkbox");
  expect([tick.checked, (read as HTMLButtonElement).disabled]).toEqual([false, true]);
  await user.click(tick);
  await user.click(read);
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[0]?.body).toEqual({ bytes: 5, pictures: true, copyConfirmed: true, leftOut: false });
});

test("title and edition are corrected, and a file is left out", async () => {
  const { user, row, asked, list } = await open([file("a.pdf")], {
    answer: ({ method }) =>
      method === "PUT" ? json(409, { code: "conflict", message: "" }) : undefined,
  });
  await user.click(row("a.pdf").getByRole("button", { name: "Angaben zu „a.pdf“ ändern" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText("Version"), "3");
  await user.type(dialog.getByLabelText("Tag der Ausgabe"), "2026-03-01");
  await user.click(dialog.getByRole("button", { name: "Speichern" }));
  // What was typed stays there when it was not saved.
  expect(await dialog.findByRole("alert")).toBeTruthy();
  expect(asked[0]).toMatchObject({
    url: `${list}/files/${file("a.pdf").id}`,
    body: {
      ...{ title: "a", version: "3", edition: "2026-03-01", leftOut: false },
      was: { title: "a", version: null, edition: null },
    },
  });
  await user.click(dialog.getByRole("button", { name: "Abbrechen" }));
  await user.click(row("a.pdf").getByRole("button", { name: "„a.pdf“ weglassen" }));
  const { title, version, edition } = file("a.pdf");
  await waitFor(() =>
    expect(asked[1]?.body).toMatchObject({ leftOut: true, was: { title, version, edition } }),
  );
});

test("the words of a prepared file changed in another window stand in the dialog, and saving again replaces them (#1047)", async () => {
  const { user, row, asked } = await open([file("a.pdf")], {
    answer: ({ method, body }, files) => {
      if (method !== "PUT") return undefined;
      const [there] = files as [KnowledgeFile];
      const { was, title } = body as ChangeKnowledgeFileRequest;
      if (was?.title === there.title && there.title !== "a") {
        Object.assign(there, { title });
        return undefined;
      }
      Object.assign(there, { title: "Handbuch" });
      return json(409, { code: "changed_meanwhile", message: "" });
    },
  });
  await user.click(row("a.pdf").getByRole("button", { name: "Angaben zu „a.pdf“ ändern" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText(/^Titel/), " neu");
  await user.click(dialog.getByRole("button", { name: "Speichern" }));
  expect((await dialog.findByRole("alert")).textContent).toContain(
    "Diese Angaben wurden geändert, seit Sie das Fenster geöffnet haben.",
  );
  const again = dialog.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
  await waitFor(() => expect(again.disabled).toBe(false), { timeout: 3000 });
  await user.click(again);
  await waitFor(() => expect(asked).toHaveLength(2));
  // Against what stands in the dialog now.
  expect(asked[1]?.body).toMatchObject({ title: "a neu", was: { title: "Handbuch" } });
});

/** A prepared file whose words the server keeps by the shared rule; `title`: what stands there in truth, of which the page has not heard. */
const wordsServer = (title: string | undefined, losesFirst: boolean) => {
  let there = title;
  let loses = losesFirst;
  return ({ method, body }: ApiRequest, files: KnowledgeFile[]) => {
    if (method !== "PUT") return undefined;
    const [stored] = files as [KnowledgeFile];
    const { was, leftOut: _, ...said } = body as ChangeKnowledgeFileRequest;
    const { version, edition } = stored;
    const merged = mergeSeen({ title: there ?? stored.title, version, edition }, was, said);
    if (merged.clashes.length > 0) return json(409, { code: "changed_meanwhile", message: "" });
    there = undefined;
    Object.assign(stored, merged.stored);
    if (!loses) return undefined;
    loses = false;
    return Promise.reject(new TypeError("Failed to fetch"));
  };
};

test("the last word on a prepared file counts, also after an answer that got lost, and none is passed over silently (#1047)", async () => {
  const { user, row } = await open([file("a.pdf")], { answer: wordsServer(undefined, true) });
  const say = async (title: string) => {
    await user.click(row("a.pdf").getByRole("button", { name: "Angaben zu „a.pdf“ ändern" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.clear(dialog.getByLabelText(/^Titel/));
    await user.type(dialog.getByLabelText(/^Titel/), title);
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
  };
  await say("Falsch");
  // The page has asked what is stored: it came in.
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(row("a.pdf").getByText(/Falsch/)).toBeTruthy());
  await say("a");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(row("a.pdf").queryByText(/Falsch/)).toBeNull());
});

test("whoever has typed only the title keeps the version another window has set, and sees it (#1047)", async () => {
  const { user, row, asked } = await open([file("a.pdf")], {
    answer: ({ method, body }, files) => {
      if (method !== "PUT") return undefined;
      const [stored] = files as [KnowledgeFile];
      if ((body as ChangeKnowledgeFileRequest).was?.version === "8") return undefined;
      Object.assign(stored, { title: "Handbuch", version: "8" });
      return json(409, { code: "changed_meanwhile", message: "" });
    },
  });
  await user.click(row("a.pdf").getByRole("button", { name: "Angaben zu „a.pdf“ ändern" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText(/^Titel/), " neu");
  const save = dialog.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
  await user.click(save);
  await dialog.findByRole("alert");
  await waitFor(() => expect(dialog.getByLabelText<HTMLInputElement>("Version").value).toBe("8"));
  await waitFor(() => expect(save.disabled).toBe(false), { timeout: 3000 });
  await user.click(save);
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]?.body).toMatchObject({ title: "a neu", version: "8", was: { version: "8" } });
});

test("a word typed back to what it was, of which another window has made another one: the dialog stays and names it (#1047)", async () => {
  const { user, row, asked } = await open([file("a.pdf")], {
    answer: wordsServer("Handbuch", false),
  });
  await user.click(row("a.pdf").getByRole("button", { name: "Angaben zu „a.pdf“ ändern" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText(/^Titel/), "x{Backspace}");
  const save = dialog.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
  await user.click(save);
  expect((await dialog.findByRole("alert")).textContent).toContain("Handbuch");
  // The second half of a double click replaces nothing.
  expect(save.disabled).toBe(true);
  await waitFor(() => expect(save.disabled).toBe(false), { timeout: 3000 });
  await user.click(save);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(asked.at(-1)?.body).toMatchObject({ title: "a", was: { title: "Handbuch" } });
});

test("the decision says for which files which answers are confirmed", async () => {
  const { user, region, asked } = await open([file("a.pdf"), file("bb.pdf", waiting)], {
    fallingAway: ["alt.pdf", "preise.pdf"],
  });
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = await screen.findByRole("dialog", { name: "Neuen Stand verwenden" });
  expect(dialog.textContent).toContain(
    "Sie bestätigen für 1 Datei von Beispiel ERP AG: Vertrag (Wartungsvertrag 12). Auszüge an eine KI: Nein.",
  );
  // Nobody forgets one of forty manuals without being told.
  expect(dialog.textContent).toContain(
    "2 Dateien, die jetzt in Verwendung sind, fallen weg:alt.pdfpreise.pdf",
  );
  await user.click(within(dialog).getByRole("button", { name: "Neuen Stand verwenden" }));
  // With what was shown, so that the server can tell when others hold by then.
  await waitFor(() =>
    expect(asked[0]?.body).toEqual({
      ...{ state: STATE, changedAt: AT, live: null },
      answers: ANSWERS,
    }),
  );
});

test("an answer that changed meanwhile is asked about once more, and nothing is used before (#943)", async () => {
  const answers = { ...ANSWERS };
  const { user, region, asked } = await open([file("a.pdf")], {
    answers,
    answer: ({ url, body }) => {
      if (!url.endsWith("/state/use")) return undefined;
      if ((body as { answers: typeof ANSWERS }).answers.ai) return json(500, {});
      answers.ai = true;
      return apiErrorResponse(409, "knowledge_answers_changed");
    },
  });
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  const use = async () =>
    user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Neuen Stand verwenden",
      }),
    );
  const said = "Inzwischen geändert:";
  expect((await screen.findByRole("dialog")).textContent).toContain("Auszüge an eine KI: Nein.");
  expect(screen.queryByText(said, { exact: false })).toBeNull();
  await use();
  await screen.findByRole("alert");
  expect(changes()).toEqual([
    "Inzwischen geändert: Auszüge an eine KI, vorher Nein, jetzt Ja.",
    "Es wurde noch nichts verwendet.",
  ]);
  expect(screen.getByRole("dialog").textContent).toContain("Auszüge an eine KI: Ja.");
  // Whoever does not want that leaves, and nothing says that something went wrong.
  await user.click(screen.getByRole("button", { name: "Abbrechen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(within(region).getByRole("button", { name: "Neuen Stand verwenden" }));
  expect((await screen.findByRole("dialog")).textContent).not.toContain(said);
  await use();
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked.map(({ body }) => (body as { answers: typeof ANSWERS }).answers.ai)).toEqual([
    false,
    true,
  ]);
});

/** What the question says has changed since the person saw it, line by line. */
const changes = () =>
  [...document.querySelectorAll("[data-knowledge-answers-changed] p")].map(
    ({ textContent }) => textContent,
  );

test("„vorher“ is what the person confirmed last, and an answer that is back says so (#943)", async () => {
  const answers = { ...ANSWERS };
  // Somebody changes the answer to and fro, always a moment before this person confirms.
  const now = [true, false, null];
  const { user, region } = await open([file("a.pdf")], {
    answers,
    answer: ({ url }) => {
      if (!url.endsWith("/state/use")) return undefined;
      const next = now.shift();
      if (next != null) answers.ai = next;
      return apiErrorResponse(409, "knowledge_answers_changed");
    },
  });
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  const use = async () => {
    const name = "Neuen Stand verwenden";
    const button = within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", {
      name,
    });
    // For a moment after a refusal: the second half of a double click would confirm the new answer.
    await waitFor(() => expect(button.disabled).toBe(false), { timeout: 2000 });
    await user.click(button);
  };
  await use();
  await waitFor(() => expect(changes()[0]).toContain("vorher Nein, jetzt Ja."));
  await use();
  await waitFor(() => expect(changes()[0]).toContain("vorher Ja, jetzt Nein."));
  await use();
  await waitFor(() =>
    expect(changes()).toEqual([
      "Jemand hatte inzwischen eine Antwort geändert. Jetzt gilt wieder, was Sie gesehen haben. Es wurde noch nichts verwendet.",
    ]),
  );
});

test("answers that change while the question is open are not swapped in silence (#943)", async () => {
  const answers = { ...ANSWERS };
  const { user, region, queryClient } = await open([file("a.pdf")], { answers });
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  await screen.findByRole("dialog");
  Object.assign(answers, { ai: true, text: "Vertrag <13> & Anlage", rightsHolder: "Neue AG" });
  await queryClient.invalidateQueries();
  await screen.findByRole("alert");
  // One below the other, each from what to what, and whatever somebody typed as they typed it.
  expect(changes()).toEqual([
    "Inzwischen geändert: Auszüge an eine KI, vorher Nein, jetzt Ja.",
    "Inzwischen geändert: Grundlage der Kopie, vorher Vertrag (Wartungsvertrag 12), jetzt Vertrag (Vertrag <13> & Anlage).",
    "Inzwischen geändert: Rechteinhaber, vorher Beispiel ERP AG, jetzt Neue AG.",
    "Es wurde noch nichts verwendet.",
  ]);
  expect(screen.getByRole("dialog").textContent).toContain("Auszüge an eine KI: Ja.");
});

test("without the list of files nobody is asked: the question could not say for what (#943)", async () => {
  let isBroken = false;
  const { region, queryClient } = await open([file("a.pdf")], {
    answer: ({ url, method }) =>
      isBroken && method === "GET" && url.endsWith("/files") ? json(500, {}) : undefined,
  });
  await within(region).findByRole("button", { name: "Neuen Stand verwenden" });
  isBroken = true;
  await queryClient.resetQueries();
  await queriesSettled(queryClient);
  expect(within(region).queryByRole("button", { name: "Neuen Stand verwenden" })).toBeNull();
});

test("a file that stays was confirmed with other answers: the question names them before the new ones hold for it", async () => {
  const was = (answers: object) => ({
    ...{ by: "Eva Beispiel", at: AT, files: [] },
    answers: {
      ...({ basis: "contract", text: "Wartungsvertrag 12", ai: false } as const),
      ...{ rightsHolder: "Beispiel ERP AG", ...answers },
    },
  });
  const ask = async (files: KnowledgeFile[], answers: object) => {
    const { user, region } = await open(files, { confirmed: was(answers) });
    await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
    const dialog = await screen.findByRole("dialog", { name: "Neuen Stand verwenden" });
    const { textContent } = dialog;
    cleanup();
    return textContent;
  };
  const kept = file("a.pdf", { status: "kept" });
  expect(await ask([kept, file("bb.pdf")], { ai: true, text: "Wartungsvertrag 9" })).toContain(
    "Bestätigt waren die Dateien, die bleiben, mit anderen Antworten: Vertrag (Wartungsvertrag 9), Rechte bei Beispiel ERP AG, Auszüge an eine KI: Ja.",
  );
  // Without a file that stays there is nothing to say.
  expect(await ask([file("bb.pdf")], { ai: true })).not.toContain("Bestätigt waren");
});

test("a new edition leaves the version of the source: the question says so, and nothing without one", async () => {
  const confirmed = {
    ...{ by: "Eva Beispiel", at: AT, files: [] },
    answers: {
      ...({ basis: "contract", text: "Wartungsvertrag 12", ai: false } as const),
      rightsHolder: "Beispiel ERP AG",
    },
  };
  const ask = async (files: KnowledgeFile[], options: Parameters<typeof open>[1]) => {
    const { user, region } = await open(files, options);
    await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
    const { textContent } = await screen.findByRole("dialog", { name: "Neuen Stand verwenden" });
    cleanup();
    return textContent;
  };
  const fresh = file("a.pdf");
  const kept = file("bb.pdf", { status: "kept" });
  expect(await ask([fresh, kept], { confirmed, version: "7.2" })).toContain(
    "Bei der Quelle steht weiter Version 7.2. Gilt sie nicht mehr, ändern Sie sie danach unter „Bearbeiten“.",
  );
  const line = "Bei der Quelle steht weiter";
  expect(await ask([fresh], { confirmed })).not.toContain(line);
  // Nothing new came in, or nothing was in use before: the version is not older than the files.
  expect(await ask([kept], { confirmed, version: "7.2" })).not.toContain(line);
  expect(await ask([fresh], { version: "7.2" })).not.toContain(line);
});

test("while a file is being read nothing can be decided or changed", async () => {
  const { region, row } = await open(
    [file("a.pdf"), file("bb.pdf", { status: "reading", pages: 3, page: null })],
    { counts: null },
  );
  expect(within(region).queryByRole("button", { name: "Neuen Stand verwenden" })).toBeNull();
  const leaveOut = row("a.pdf").getByRole<HTMLButtonElement>("button", { name: /weglassen/ });
  expect(leaveOut.disabled).toBe(true);
  expect(within(region).getByText(/1 von 2 Dateien sind fertig/)).toBeTruthy();
});

test("who confirmed the files in use stays to be seen", async () => {
  const { region } = await open(null, {
    confirmed: {
      ...{
        by: "Eva Beispiel",
        at: AT,
        answers: { basis: "contract", text: "x", ai: false, rightsHolder: "y" },
      },
      files: [{ name: "a.pdf", version: "3", edition: null, copyConfirmed: true }],
    },
  });
  await within(region).findByText("1 Datei, bestätigt von Eva Beispiel am 03.11.2026");
  expect(region.textContent).toContain(
    "Version 3 · a.pdfIm PDF steht: Kopieren nicht erlaubt. Dass das Unternehmen den Text kopieren darf, hat Eva Beispiel bestätigt.",
  );
});

test("without the container nothing new comes in, and what is there stays to be read", async () => {
  const { region } = await open(null, {
    container: false,
    confirmed: {
      ...{ by: "Eva Beispiel", at: AT },
      answers: { basis: "contract", text: "x", ai: false, rightsHolder: "y" },
      files: [{ name: "a.pdf", version: null, edition: null, copyConfirmed: false }],
    },
  });
  expect(within(region).getByRole("link", { name: "Handbücher" })).toBeTruthy();
  expect(within(region).queryByRole("button", { name: "Neue Dateien einbringen" })).toBeNull();
  expect(region.textContent).toContain("Neuer Inhalt kommt über den Wissens-Container");
});

test("when only files that stay are left, the new state can be used and names them", async () => {
  const { region, user } = await open([file("b.pdf", { status: "kept" })], {
    fallingAway: ["a.pdf"],
    counts: { added: 0, changed: 0, same: 241, gone: 2 },
  });
  await user.click(within(region).getByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = await screen.findByRole("dialog", { name: "Neuen Stand verwenden" });
  expect(dialog.textContent).toContain("Sie bestätigen für 1 Datei");
  expect(dialog.textContent).toContain("a.pdf");
});

test("a correction for which there is no room says so, and what helps", async () => {
  const { user, row } = await open([file("a.pdf", { status: "kept" })], {
    answer: ({ method }) =>
      method === "PUT" ? json(409, { code: "knowledge_texts_full", message: "" }) : undefined,
  });
  await user.click(row("a.pdf").getByRole("button", { name: "Angaben zu „a.pdf“ ändern" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText("Version"), "3");
  await user.click(dialog.getByRole("button", { name: "Speichern" }));
  expect((await dialog.findByRole("alert")).textContent).toContain(
    "Es hilft, eine Quelle zu löschen, die niemand braucht.",
  );
});

test("an upload that got stuck says so and goes on with a click", async () => {
  let fails = false;
  const { user, list, asked, region } = await open([file("a.pdf", waiting)], {
    answer: ({ method, url }, files) => {
      if (method === "GET" && url.endsWith("/files") && fails)
        return json(403, { code: "forbidden", message: "" });
      if (method === "POST" && url.endsWith("/place")) return json(201, { place: PLACE });
      if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
      Object.assign(files[0] as object, { status: "read", pages: 2 });
      return json(200, { job: STATE, lost: false });
    },
  });
  fails = true;
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("a.pdf"));
  const note = await within(region).findByRole("alert");
  expect(note.textContent).toContain("Deshalb wird gerade nichts übertragen.");
  expect(asked).toEqual([]);
  fails = false;
  await user.click(within(note).getByRole("button", { name: "Weiter übertragen" }));
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[0]?.url).toBe(`${list}/files/${file("a.pdf").id}/place`);
  await waitFor(() => expect(within(region).queryByRole("alert")).toBeNull());
});

/** Whether the browser would ask before the page is closed. */
const asksToStay = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const STAY = "Bitte lassen Sie C4visual so lange offen";
const TOO_LARGE = {
  ...{ code: "payload_too_large", message: "" },
  details: { limit: "maxBytes", maxBytes: 4, maxFiles: 200 },
};

test("once only refused files are left, nobody is asked to stay, and each says what helps", async () => {
  let refuses = true;
  const { user, region, row, asked } = await open([file("a.pdf", waiting)], {
    answer: ({ method, url }, files) => {
      if (method === "POST" && url.endsWith("/place"))
        return refuses ? json(413, TOO_LARGE) : json(201, { place: PLACE });
      if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
      Object.assign(files[0] as object, { status: "read", pages: 2 });
      return json(200, { job: STATE, lost: false });
    },
  });
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("a.pdf"));
  expect((await within(region).findByRole("alert")).textContent).toContain(
    "Die Datei ist größer, als erlaubt ist. Wählen Sie eine kleinere mit demselben Namen, oder lassen Sie sie weg.",
  );
  await waitFor(() => expect(region.textContent).not.toContain(STAY));
  expect(asksToStay()).toBe(false);
  expect(region.textContent).toContain(
    "1 Datei ließ sich nicht senden. Bei ihr steht, was Sie tun können.",
  );
  expect(row("a.pdf").getByText("Nicht gesendet")).toBeTruthy();
  expect(row("a.pdf").getByRole("button", { name: "„a.pdf“ weglassen" })).toBeTruthy();
  refuses = false;
  await user.upload(
    row("a.pdf").getByLabelText("Eine andere Datei mit dem Namen „a.pdf“ wählen:"),
    pdf("a.pdf"),
  );
  await row("a.pdf").findByText("Gelesen");
  expect(within(region).queryByRole("alert")).toBeNull();
  expect(asked).toHaveLength(3);
});

test("a file that could not be sent goes once more with a click", async () => {
  let refuses = true;
  const { user, row, asked } = await open([file("a.pdf", waiting)], {
    answer: ({ method, url }) =>
      method === "POST" && url.endsWith("/place") && refuses
        ? json(500, { code: "internal", message: "" })
        : undefined,
  });
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("a.pdf"));
  const again = await row("a.pdf").findByRole("button", { name: "„a.pdf“ noch einmal senden" });
  refuses = false;
  await user.click(again);
  await waitFor(() => expect(asked).toHaveLength(2));
});

test("while another file is still on its way, the request to stay is there", async () => {
  const { user, region, asked } = await open([file("a.pdf", waiting), file("bb.pdf", waiting)], {
    answer: ({ method, url }, files) => {
      if (method === "POST" && url.endsWith(`${files[0]?.id}/place`)) return json(413, TOO_LARGE);
      if (method === "POST" && url.endsWith("/place")) return json(201, { place: PLACE });
      if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
      Object.assign(files[1] as object, { status: "reading" });
      return json(200, { job: STATE, lost: false });
    },
  });
  await user.upload(screen.getByLabelText(/2 Dateien wurden noch nicht gesendet/), [
    pdf("a.pdf"),
    pdf("bb.pdf"),
  ]);
  await within(region).findByText("Wird gelesen");
  expect(asked).toHaveLength(3);
  expect(within(region).getByRole("alert").textContent).toContain("größer, als erlaubt");
  expect(region.textContent).toContain(STAY);
  expect(asksToStay()).toBe(true);
});

test("files chosen for an upload that was replaced meanwhile are not sent, and the page says so", async () => {
  let [offline, replaced] = [false, false];
  const { user, region, asked, queryClient } = await open([file("a.pdf", waiting)], {
    answer: ({ method, url }) => {
      if (method !== "GET" || !url.endsWith("/files")) return undefined;
      if (offline) return json(403, { code: "forbidden", message: "" });
      if (!replaced) return undefined;
      const answers = { basis: "contract", text: "Anderer", ai: true, rightsHolder: "Andere AG" };
      const files = [file("a.pdf", { ...waiting, id: PLACE })];
      return json(200, {
        open: {
          ...{ state: PLACE, changedAt: AT, live: null, answers, files },
          ...{ fallingAway: [], counts: null },
        },
        ...{ inUse: [], confirmed: null, limits: { files: 200, bytes: 100 * 2 ** 20 } },
      });
    },
  });
  offline = true;
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("a.pdf"));
  const stuck = await within(region).findByRole("alert");
  [offline, replaced] = [false, true];
  await user.click(within(stuck).getByRole("button", { name: "Weiter übertragen" }));
  await within(region).findByText(/Die Dateien, die Sie hier vorher gewählt hatten/);
  await queriesSettled(queryClient);
  expect(asked).toEqual([]);
  expect(asksToStay()).toBe(false);
  // They are asked for once more, for this one.
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("a.pdf"));
  await waitFor(() => expect(asked).toHaveLength(1));
  expect(asked[0]?.url).toContain(PLACE);
});

const IN_USE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5d0001";
const usedFile = (over: object = {}) => ({
  ...{ id: IN_USE, name: "a.pdf", title: "a.pdf", version: null, edition: null, restricted: false },
  ...over,
});
const confirmedAs = (...names: string[]) => ({
  ...{ by: "Eva Beispiel", at: AT },
  answers: {
    ...({ basis: "contract", text: "x", ai: false } as const),
    rightsHolder: "y",
  },
  files: names.map((name) => ({ name, version: null, edition: null, copyConfirmed: false })),
});

test("a file in use is corrected without the container, and the list says today's words", async () => {
  const { user, region, asked, list } = await open(null, {
    container: false,
    inUse: [usedFile({ title: "Titel A", version: "7.1" })],
    confirmed: confirmedAs("a.pdf"),
    answer: ({ method }) => (method === "PUT" ? json(200, {}) : undefined),
  });
  await within(region).findByText("Titel A");
  expect(region.textContent).toContain("Titel AVersion 7.1 · a.pdf");
  // One file has nothing to fold away.
  expect(region.querySelector("details")?.open).toBe(true);
  await user.click(within(region).getByRole("button", { name: "Angaben zu „a.pdf“ ändern" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(
    dialog.getByText("Die Änderung gilt sofort für alle, die diese Seiten lesen."),
  ).toBeTruthy();
  await user.clear(dialog.getByLabelText("Titel"));
  await user.type(dialog.getByLabelText("Titel"), "Handbuch");
  await user.click(dialog.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(asked).toHaveLength(1));
  expect(asked[0]).toMatchObject({
    url: `${list}/files/${IN_USE}`,
    body: {
      ...{ title: "Handbuch", version: "7.1", edition: null, leftOut: false },
      was: { title: "Titel A", version: "7.1", edition: null },
    },
  });
});

test("what somebody else has written meanwhile is shown before it is replaced", async () => {
  const inUse = [usedFile()];
  const { user, region, asked } = await open(null, {
    inUse,
    confirmed: confirmedAs("a.pdf", "b.pdf"),
    answer: ({ method }) => {
      if (method !== "PUT") return undefined;
      inUse[0] = usedFile({ title: "Handbuch von Eva", version: "8" });
      return json(409, { code: "conflict", message: "" });
    },
  });
  await within(region).findByText(/2 Dateien, bestätigt/);
  expect(region.querySelector("details")?.open).toBe(false);
  await user.click(within(region).getByText(/2 Dateien, bestätigt/));
  await user.click(within(region).getByRole("button", { name: "Angaben zu „a.pdf“ ändern" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText("Version"), "9");
  await user.click(dialog.getByRole("button", { name: "Speichern" }));
  const note = await dialog.findByRole("alert");
  expect(note.textContent).toContain("Diese Angaben wurden geändert");
  expect(note.textContent).toContain("Titel: Handbuch von Eva, Version 8");
  // What was typed stays, and saving again is about the words that stand there now.
  expect(dialog.getByLabelText<HTMLInputElement>("Version").value).toBe("9");
  const again = dialog.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
  await waitFor(() => expect(again.disabled).toBe(false), { timeout: 3000 });
  await user.click(again);
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]?.body).toMatchObject({ was: { title: "Handbuch von Eva", version: "8" } });
});

test.each([
  ["a new edition", [usedFile({ id: PLACE })]],
  ["nothing", []],
])(
  "when %s has taken the place of the file meanwhile, nothing is saved and the dialog says so",
  async (_, after) => {
    const inUse = [usedFile()];
    const { user, region, asked } = await open(null, {
      inUse,
      confirmed: confirmedAs("a.pdf"),
      answer: ({ method }) => {
        if (method !== "PUT") return undefined;
        inUse.splice(0, 1, ...after);
        return json(404, { code: "not_found", message: "" });
      },
    });
    await user.click(
      await within(region).findByRole("button", { name: "Angaben zu „a.pdf“ ändern" }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("nicht mehr in Verwendung");
    const save = dialog.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
    await waitFor(() => expect(save.disabled).toBe(true));
    expect(asked).toHaveLength(1);
  },
);

test("a file that is left out is not sent, also when the person goes to another page before the answers are there", async () => {
  const [place, change] = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
  const { user, row, asked, router } = await open([file("a.pdf", waiting)], {
    answer: ({ method, url }, files) => {
      if (method === "POST" && url.endsWith("/place")) return place.promise;
      if (method !== "PUT") return undefined;
      Object.assign(files[0] as object, { status: "left-out" });
      return change.promise;
    },
  });
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("a.pdf"));
  await waitFor(() => expect(asked).toHaveLength(1));
  await user.click(row("a.pdf").getByRole("button", { name: "„a.pdf“ weglassen" }));
  await waitFor(() => expect(asked).toHaveLength(2));
  await router.navigate({ to: "/r/$ref/landscape", params: { ref: "main" } });
  await waitFor(() => expect(screen.queryByRole("region", { name: "Wissensquellen" })).toBeNull());
  const limits = { files: 200, bytes: 100 };
  change.resolve(json(200, { open: null, inUse: [], confirmed: null, limits }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  place.resolve(json(201, { place: PLACE }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(asked.map(({ url }) => url).filter((url) => url.endsWith(PLACE))).toEqual([]);
});

test("a server of the version before, that does not know every word of this page, gets the file all the same", async () => {
  const { user, asked } = await open([file("a.pdf", waiting)], {
    answer: ({ method, url, body }, files) => {
      if (method === "POST" && url.endsWith("/place"))
        return "leftOut" in (body as object)
          ? json(400, { code: "bad_request", message: "" })
          : json(201, { place: PLACE });
      if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
      Object.assign(files[0] as object, { status: "read", pages: 2 });
      return json(200, { job: STATE, lost: false });
    },
  });
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("a.pdf"));
  await waitFor(() => expect(asked).toHaveLength(3));
  expect(asked[1]?.body).toEqual({ bytes: 5, pictures: true, copyConfirmed: false });
});

test("while another file of its name waits to take its place, a file that was read says that one waits", async () => {
  let isBusy = false;
  const { user, region, row, asked } = await open(
    [file("a.pdf", waiting), file("bb.pdf", waiting)],
    {
      answer: ({ method, url }, files) => {
        if (method === "POST" && url.endsWith("/place"))
          return isBusy
            ? json(409, { code: "knowledge_busy", message: "" })
            : json(201, { place: PLACE });
        if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
        Object.assign(files[0] as object, { status: "read", pages: 2 });
        return json(200, { job: STATE, lost: false });
      },
    },
  );
  await user.upload(screen.getByLabelText(/2 Dateien wurden noch nicht gesendet/), pdf("a.pdf"));
  await row("a.pdf").findByText("Gelesen");
  isBusy = true;
  const other = new File(["%PDF-2"], "a.pdf", { type: "application/pdf", lastModified: 1 });
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), other);
  await row("a.pdf").findByText("Eine andere Fassung wartet.");
  row("a.pdf").getByText("Gelesen");
  await waitFor(() => expect(asked).toHaveLength(3));
  expect(asked[2]?.body).toMatchObject({ bytes: 6, leftOut: false });
  await waitFor(() => expect(region.textContent).toContain(STAY));
  // Until then nobody uses the one before by mistake.
  const use = () => within(region).queryByRole("button", { name: "Neuen Stand verwenden" });
  expect(use()).toBeNull();
  within(region).getByText(/^„a.pdf“ soll noch ersetzt oder neu gelesen werden/);
  await user.click(
    row("a.pdf").getByRole("button", { name: "Gelesene Fassung von „a.pdf“ behalten" }),
  );
  await waitFor(() => expect(use()).not.toBeNull());
  expect(row("a.pdf").queryByText("Eine andere Fassung wartet.")).toBeNull();
});

test("a read file whose replacement was not taken says why, and so does the question before the state is used", async () => {
  const { user, region, row } = await open([
    file("a.pdf", { reason: "damaged" }),
    file("bb.pdf", { reason: "restricted" }),
    file("ccc.pdf"),
    file("dddd.pdf", { reason: "limit-all-pictures", pictureCount: 3 }),
  ]);
  await row("a.pdf").findByText(/^Die gelesene Fassung bleibt, die neue wurde nicht übernommen\. /);
  row("a.pdf").getByText("Gelesen");
  row("a.pdf").getByLabelText(/berichtigte Datei mit dem Namen „a.pdf“/);
  row("bb.pdf").getByText("Im PDF steht: Kopieren nicht erlaubt.");
  // Both ways out are named.
  row("dddd.pdf").getByText(
    /ohne Bilder zu lesen\. Oder Sie lassen die gelesene Fassung zuerst weg/,
  );
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = await screen.findByRole("dialog", { name: "Neuen Stand verwenden" });
  expect(dialog.textContent).toContain(
    "Von diesen Dateien wird die frühere Fassung verwendet, weil die neue nicht gelesen wurde:a.pdfbb.pdfdddd.pdf",
  );
});

test("what a read version waits for can be dropped without losing it, and leaving out says that both go", async () => {
  const { user, row } = await open([file("a.pdf"), file("bb.pdf", waiting)], {
    answer: ({ method, url }) =>
      method === "POST" && url.endsWith("/place")
        ? json(413, { code: "payload_too_large", message: "", details: { maxBytes: 1 } })
        : undefined,
  });
  row("a.pdf").getByRole("button", { name: "„a.pdf“ weglassen" });
  const other = new File(["%PDF-2"], "a.pdf", { type: "application/pdf" });
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), other);
  await row("a.pdf").findByText(/oder behalten Sie die gelesene Fassung\.$/);
  row("a.pdf").getByRole("button", { name: "„a.pdf“ ganz weglassen" });
  await user.click(row("a.pdf").getByRole("button", { name: /^Gelesene Fassung von/ }));
  await waitFor(() => row("a.pdf").getByRole("button", { name: "„a.pdf“ weglassen" }));
});

test.each([
  ["left out", { status: "left-out" }, true],
  ["too slow", { status: "failed", reason: "too-slow" }, false],
  ["at a limit, with a version that was read", { reason: "limit-pages" }, false],
] as const)(
  "after the page was loaded again a file that is %s is chosen at its row and goes",
  async (_, over, leftOut) => {
    const { user, row, asked } = await open([file("a.pdf", over)], {
      answer: ({ method, url }) =>
        method === "POST" && url.endsWith("/place")
          ? json(409, { code: "knowledge_busy", message: "" })
          : undefined,
    });
    const field = await row("a.pdf").findByLabelText(/hat „a.pdf“ nicht mehr/);
    // One nobody chose for this state is not taken.
    await user.upload(field, pdf("x.pdf"));
    expect(asked).toEqual([]);
    await user.upload(field, pdf("a.pdf"));
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]?.body).toMatchObject({ leftOut, copyConfirmed: false });
  },
);

test("a replacement that forbids the copy is read after its own confirmation", async () => {
  const { user, row, asked } = await open(
    [file("a.pdf", { reason: "restricted", copyConfirmed: true })],
    {
      answer: ({ method, url }) =>
        method === "POST" && url.endsWith("/place")
          ? json(413, { code: "payload_too_large", message: "" })
          : undefined,
    },
  );
  await user.upload(await row("a.pdf").findByLabelText(/hat „a.pdf“ nicht mehr/), pdf("a.pdf"));
  const tick = await row("a.pdf").findByRole<HTMLInputElement>("checkbox");
  expect([tick.checked, asked]).toEqual([false, []]);
  await user.click(tick);
  await user.click(row("a.pdf").getByRole("button", { name: "„a.pdf“ trotzdem einlesen" }));
  await waitFor(() => expect(asked[0]?.body).toMatchObject({ copyConfirmed: true }));
});

test("nobody is asked to confirm the copy for a file that could not even be sent", async () => {
  const { user, row, asked } = await open(
    [file("a.pdf", { ...waiting, status: "failed", reason: "restricted", restricted: true })],
    {
      answer: ({ method, url }) =>
        method === "POST" && url.endsWith("/place")
          ? json(500, { code: "internal_error", message: "" })
          : undefined,
    },
  );
  const other = new File(["another one"], "a.pdf", { type: "application/pdf" });
  await user.upload(await row("a.pdf").findByLabelText(/hat „a.pdf“ nicht mehr/), other);
  await row("a.pdf").findByRole("alert");
  expect(row("a.pdf").queryByRole("checkbox")).toBeNull();
  expect(row("a.pdf").queryByText(/Kopieren nicht erlaubt/)).toBeNull();
  await user.click(row("a.pdf").getByRole("button", { name: /„a.pdf“ noch einmal/ }));
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1]?.body).toMatchObject({ copyConfirmed: false });
});

test("a file chosen after the page was loaded again takes no confirmation of its name along", async () => {
  const confirmed = { restricted: true, copyConfirmed: true };
  const { user, asked } = await open(
    [file("a.pdf", { ...waiting, status: "failed", reason: "needed-again", ...confirmed })],
    {
      answer: ({ method, url }) =>
        method === "POST" && url.endsWith("/place")
          ? json(413, { code: "payload_too_large", message: "" })
          : undefined,
    },
  );
  const field = screen.getByLabelText(/1 Datei wurde noch nicht gesendet/);
  await user.upload(field, new File(["different bytes"], "a.pdf", { type: "application/pdf" }));
  await waitFor(() => expect(asked).toHaveLength(1));
  expect(asked[0]?.body).toMatchObject({ copyConfirmed: false });
});

test("a read file that is chosen again with the same size goes only when somebody says so", async () => {
  const { user, region, row, asked } = await open([file("a.pdf"), file("bb.pdf", waiting)], {
    answer: ({ method, url }) =>
      method === "POST" && url.endsWith("/place")
        ? json(409, { code: "knowledge_busy", message: "" })
        : undefined,
  });
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("a.pdf"));
  await row("a.pdf").findByText(
    "Diese Datei wurde schon gelesen und deshalb nicht noch einmal gesendet.",
  );
  expect(asked).toEqual([]);
  within(region).getByRole("button", { name: "Neuen Stand verwenden" });
  await user.click(row("a.pdf").getByRole("button", { name: "„a.pdf“ trotzdem senden" }));
  await waitFor(() => expect(asked).toHaveLength(1));
  await row("a.pdf").findByText("Eine andere Fassung wartet.");
});

test("a state that is decided on somewhere else leaves the names of the files that were not sent", async () => {
  let isGone = false;
  const { user, region } = await open([file("a.pdf"), file("bb.pdf", waiting)], {
    isDecided: () => isGone,
    answer: ({ method, url }) => {
      if (method !== "POST" || !url.endsWith("/place")) return undefined;
      isGone = true;
      return json(409, { code: "conflict", message: "" });
    },
  });
  await user.upload(screen.getByLabelText(/1 Datei wurde noch nicht gesendet/), pdf("bb.pdf"));
  await waitFor(() => expect(region.textContent).toContain("Nicht mehr gesendet: bb.pdf"));
});

test("whether a PDF may be copied is asked anew for another file of its name", async () => {
  const restricted = { status: "failed", reason: "restricted", restricted: true } as const;
  const results: Partial<KnowledgeFile>[] = [
    { ...restricted, reason: "too-many-pages", copyConfirmed: true },
    { ...restricted, copyConfirmed: false },
  ];
  const place = Promise.withResolvers<void>();
  const { user, row, asked } = await open(
    [file("a.pdf", { ...restricted, pages: 0, page: null })],
    {
      answer: ({ method, url }, files) => {
        if (method === "POST" && url.endsWith("/place")) {
          const answer = json(201, { place: PLACE });
          return results.length === 1 ? place.promise.then(() => answer) : answer;
        }
        if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
        Object.assign(files[0] as object, results.shift());
        return json(200, { job: STATE, lost: false });
      },
    },
  );
  await user.upload(row("a.pdf").getByLabelText(/hat „a.pdf“ nicht mehr/), pdf("a.pdf"));
  await user.click(await row("a.pdf").findByRole("checkbox"));
  await user.click(row("a.pdf").getByRole("button", { name: "„a.pdf“ trotzdem einlesen" }));
  const better = await row("a.pdf").findByLabelText(/berichtigte Datei mit dem Namen „a.pdf“/);
  const other = new File(["%PDF-2"], "a.pdf", { type: "application/pdf", lastModified: 1 });
  await user.upload(better, other);
  // What was said of the first file stands there no more while the other one waits.
  await row("a.pdf").findByText("Wartet");
  expect(row("a.pdf").queryByLabelText(/berichtigte Datei/)).toBeNull();
  expect(row("a.pdf").queryByText(/mehr als 5\.000 Seiten/)).toBeNull();
  place.resolve();
  const tick = await row("a.pdf").findByRole<HTMLInputElement>("checkbox");
  expect(tick.checked).toBe(false);
  const places = asked.filter(({ method }) => method === "POST").map(({ body }) => body);
  expect(places).toMatchObject([{ copyConfirmed: true }, { bytes: 6, copyConfirmed: false }]);
});

test("files are not prepared with the basis of an old window: it shows the new one, and keeps the files (#1015)", async () => {
  let source: KnowledgeSource | undefined;
  const now = ({ details, ...one }: KnowledgeSource) => ({
    ...one,
    details: {
      ...details,
      maintenance: {
        ...details?.maintenance,
        basis: { basis: "consent", text: "Mail vom 1. März", by: "Max Muster", at: AT },
      },
    },
  });
  const world = await open(null, {
    answer: ({ method, url, body }) => {
      if (method === "GET" && source !== undefined && url.endsWith(source.id))
        return json(200, now(source));
      if (method !== "POST" || !url.endsWith("/files")) return undefined;
      const { seen } = body as { seen: { basis: { basis: string } } };
      return seen.basis.basis === "consent"
        ? undefined
        : apiErrorResponse(409, "knowledge_answers_changed");
    },
  });
  const listed = world.queryClient.getQueriesData<{ sources: KnowledgeSource[] }>({
    queryKey: ["knowledge-sources", "list"],
  });
  source = listed[0]?.[1]?.sources[0];
  await world.user.click(
    await within(world.region).findByRole("button", { name: "Dateien einbringen" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  const picked = () =>
    document.querySelector<HTMLInputElement>("[role=dialog] input[type=file]") as HTMLInputElement;
  await world.user.upload(picked(), [new File(["12345"], "a.pdf")]);
  await world.user.type(dialog.getByLabelText(/Wer hat die Rechte/), "Beispiel AG");
  const send = dialog.getByRole<HTMLButtonElement>("button", { name: "Einlesen" });
  await world.user.click(send);
  expect((await dialog.findByRole("alert")).textContent).toContain(
    "Inzwischen geändert: Grundlage der Kopie, vorher Lizenz (CC BY 4.0), jetzt Schriftliche Zustimmung (Mail vom 1. März).",
  );
  expect(picked().files).toHaveLength(1);
  expect(dialog.getByLabelText<HTMLInputElement>(/Wer hat die Rechte/).value).toBe("Beispiel AG");
  await waitFor(() => expect(send.disabled).toBe(false), { timeout: 2000 });
  await world.user.click(send);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(world.asked[1]?.body).toMatchObject({
    ...{ basis: "consent", text: "Mail vom 1. März", ai: false, rightsHolder: "Beispiel AG" },
  });
});

const LATER = "2026-11-03T08:01:00.000Z";
const USE = { name: "Neuen Stand verwenden" };

test.each([
  ["the files of another moment", "files", { changedAt: LATER }],
  ["the files of an older moment", "files", { changedAt: "2026-11-03T07:59:00.000Z" }],
  ["the files of another state", "files", { id: PLACE }],
  ["the details of a later moment", "state", { changedAt: LATER }],
  ["the details of another state", "state", { id: PLACE, changedAt: LATER }],
] as const)(
  "a state cannot be used while the page has %s; what is behind is loaded again, and then it can",
  async (_, which, other) => {
    let isApart = true;
    const { region, queryClient } = await open([file("a.pdf")], {
      of: (answer) => (isApart && answer === which ? other : {}),
    });
    await queriesSettled(queryClient);
    within(region).getByText("a.pdf");
    expect(within(region).queryByRole("button", USE)).toBeNull();
    // The other window is through, and this one hears of it.
    isApart = false;
    await queryClient.invalidateQueries();
    await within(region).findByRole("button", USE);
  },
);

test("an answer that is behind is asked for again by itself", async () => {
  let asks = 0;
  const { region } = await open([file("a.pdf")], {
    // The first answer was on its way when the state changed.
    of: (answer) => (answer === "state" && ++asks === 1 ? {} : { changedAt: LATER }),
  });
  await within(region).findByRole("button", USE);
  expect(asks).toBe(2);
});

test("a question that is open says that the state has changed, and sends nothing any more", async () => {
  let changedAt = AT;
  const { user, region, asked, queryClient } = await open([file("a.pdf")], {
    // The second window has left files out: first only the details know it.
    of: (answer) => ({ changedAt: answer === "state" ? changedAt : AT }),
  });
  await user.click(await within(region).findByRole("button", USE));
  expect((await screen.findByRole("dialog", USE)).textContent).toContain("für 1 Datei");
  changedAt = LATER;
  await queryClient.invalidateQueries();
  await waitFor(() =>
    expect(screen.getByRole("dialog", USE).textContent).toContain(
      "ist nicht mehr der, den Sie gesehen haben",
    ),
  );
  const dialog = screen.getByRole("dialog", USE);
  // Whoever hears the page is in the dialog, which is described by that sentence.
  expect(dialog.contains(document.activeElement)).toBe(true);
  const { textContent } = document.getElementById(
    dialog.getAttribute("aria-describedby") ?? "",
  ) as HTMLElement;
  expect(textContent).toContain("ist nicht mehr der, den Sie gesehen haben");
  expect(dialog.textContent).not.toContain("für 1 Datei");
  expect(within(dialog).queryByRole("button", USE)).toBeNull();
  await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(asked).toEqual([]);
});

test("a question that is open when somebody else decides goes, and the card says why", async () => {
  let isDecided = false;
  const { user, region, asked, queryClient } = await open([file("a.pdf")], {
    isDecided: () => isDecided,
  });
  await user.click(await within(region).findByRole("button", USE));
  await screen.findByRole("dialog", USE);
  isDecided = true;
  await queryClient.invalidateQueries();
  expect((await within(region).findByRole("alert")).textContent).toContain(
    "jemand anderes hat schon entschieden",
  );
  expect([screen.queryByRole("dialog"), asked]).toEqual([null, []]);
});

test("a window that only asks for its files hears that somebody else has decided", async () => {
  let isDecided = false;
  const { region, queryClient } = await open([file("a.pdf")], { isDecided: () => isDecided });
  await within(region).findByRole("button", USE);
  isDecided = true;
  // As every few seconds while a file is missing.
  await queryClient.invalidateQueries({ predicate: ({ queryKey }) => queryKey.includes("files") });
  await waitFor(() => expect(region.querySelector("[data-knowledge-state]")).toBeNull());
});

test("of files somebody else has uploaded the page only says that there are some", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    const { region, queryClient } = await open([file("a.pdf")], { isTheirs: true });
    for (let second = 0; second < 5; second++) {
      await vi.advanceTimersByTimeAsync(1000);
      await queriesSettled(queryClient);
    }
    expect(within(region).queryByRole("alert")).toBeNull();
    expect(region.textContent).toContain("Eva Beispiel");
  } finally {
    vi.useRealTimers();
  }
});

test("without its files a state is not used, and the page says that they did not come", async () => {
  const { region } = await open([file("a.pdf")], {
    answer: ({ url }) =>
      url.endsWith("/files") ? json(403, { code: "forbidden", message: "" }) : undefined,
  });
  await waitFor(() => expect(region.textContent).toContain("Bitte laden Sie die Seite neu."));
  expect(within(region).queryByRole("button", USE)).toBeNull();
});

test("while a file is read the page does not run after its own answers", async () => {
  let moment = Date.parse(AT);
  let asks = 0;
  const { queryClient } = await open(
    [file("a.pdf", { ...waiting, status: "reading" }), file("bb.pdf")],
    {
      counts: null,
      // Every answer is newer than the one before.
      of: () => ({ changedAt: new Date(++moment).toISOString() }),
      answer: () => {
        asks++;
        return undefined;
      },
    },
  );
  await queriesSettled(queryClient);
  const before = asks;
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(asks - before).toBeLessThan(4);
});

test("a state that still grows is refused as a whole, whatever has come in since the question", async () => {
  let changedAt = AT;
  const { user, region, asked, queryClient } = await open([file("a.pdf")], {
    of: () => ({ changedAt }),
  });
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwerfen" }));
  const dialog = await screen.findByRole("dialog");
  changedAt = LATER;
  await queryClient.invalidateQueries();
  await queriesSettled(queryClient);
  await user.click(within(dialog).getByRole("button", { name: "Neuen Stand verwerfen" }));
  await waitFor(() => expect(asked[0]?.body).toEqual({ state: STATE }));
});

test.each(["state", "files"] as const)(
  "after the clock was set back the newer answer looks older, and the card is loaded again all the same: %s",
  async (which) => {
    let isMoved = false;
    const { region, queryClient } = await open([file("a.pdf")], {
      // Ten o'clock on the card, and what changed after it says one minute to ten.
      of: () => ({ changedAt: isMoved ? "2026-11-03T07:59:00.000Z" : AT }),
    });
    await within(region).findByRole("button", USE);
    isMoved = true;
    await queryClient.invalidateQueries({ predicate: ({ queryKey }) => queryKey.includes(which) });
    await waitFor(() => expect(within(region).queryByRole("button", USE)).toBeNull());
    await within(region).findByRole("button", USE, { timeout: 3000 });
  },
);

test("answers that keep passing each other are not asked for one after the other without a pause", async () => {
  let moment = Date.parse(AT);
  let asks = 0;
  const { queryClient } = await open([file("a.pdf")], {
    // Another window changes the state between any two answers.
    of: () => ({ changedAt: new Date(++moment).toISOString() }),
    answer: () => {
      asks++;
      return undefined;
    },
  });
  await queriesSettled(queryClient);
  const before = asks;
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(asks - before).toBeLessThan(8);
});

test("answers that never come together are asked for a few times, then the page says so and a person asks", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    let isApart = true;
    let asks = 0;
    const { user, region, queryClient } = await open([file("a.pdf")], {
      of: (answer) =>
        isApart && answer === "files" ? { changedAt: "2026-11-03T07:00:00.000Z" } : {},
      answer: ({ url }) => {
        if (url.endsWith("/files")) asks++;
        return undefined;
      },
    });
    // As long as it takes: on a full machine an answer needs longer than a pause of the page.
    while (within(region).queryByRole("alert") === null) {
      await vi.advanceTimersByTimeAsync(1000);
      await queriesSettled(queryClient);
    }
    const { length } = APART_PAUSES;
    expect([asks > 1, asks <= 1 + length]).toEqual([true, true]);
    // And then no more.
    const before = asks;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(asks).toBe(before);
    // Not a button that is missing without a word.
    expect(within(region).queryByRole("button", USE)).toBeNull();
    const says = await within(region).findByRole("alert");
    expect(says.textContent).toContain("diese Seite hat noch nicht alles davon");
    isApart = false;
    await user.click(within(says).getByRole("button", { name: "Noch einmal laden" }));
    await within(region).findByRole("button", USE);
    expect(within(region).queryByRole("alert")).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  ["one's own „Nein“ is not told as somebody else's change", true],
  ["a refusal stays a refusal when the source cannot be read after it", false],
])("%s", async (_, answers) => {
  let source: KnowledgeSource | undefined;
  const now = ({ details, ...one }: KnowledgeSource) => ({
    ...one,
    ai: false,
    details: {
      ...details,
      maintenance: {
        ...details?.maintenance,
        basis: { basis: "consent", text: "Mail vom 1. März", by: "Max Muster", at: AT },
      },
    },
  });
  const world = await open(null, {
    answer: ({ method, url }) => {
      if (method === "GET" && source !== undefined && url.endsWith(source.id))
        return answers ? json(200, now(source)) : new Response("<h1>504</h1>", { status: 504 });
      return method === "POST" && url.endsWith("/files")
        ? apiErrorResponse(409, "knowledge_answers_changed")
        : undefined;
    },
  });
  const key = { queryKey: ["knowledge-sources", "list"] };
  type Sources = { sources: KnowledgeSource[] };
  world.queryClient.setQueriesData<Sources>(
    key,
    (data) => data && { ...data, sources: data.sources.map((one) => ({ ...one, ai: true })) },
  );
  source = world.queryClient.getQueriesData<Sources>(key)[0]?.[1]?.sources[0];
  await world.user.click(
    await within(world.region).findByRole("button", { name: "Dateien einbringen" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  await world.user.upload(
    document.querySelector("[role=dialog] input[type=file]") as HTMLInputElement,
    [new File(["12345"], "a.pdf")],
  );
  await world.user.type(dialog.getByLabelText(/Wer hat die Rechte/), "Beispiel AG");
  await world.user.click(dialog.getByRole("radio", { name: "Nein" }));
  await world.user.click(dialog.getByRole("button", { name: "Einlesen" }));
  const said = (await dialog.findByRole("alert")).textContent;
  expect(said).toContain(answers ? "Grundlage der Kopie, vorher" : "konnte nicht geladen werden");
  expect(said).not.toMatch(
    answers ? /Auszüge an eine KI, vorher Ja, jetzt Nein/ : /ist nicht bekannt/,
  );
});

describe("a „Nein“ on AI beside files (#1045)", () => {
  const NO = "Ihr Nein bei der KI ist gespeichert und gilt schon.";
  async function bring(
    answer: (request: ApiRequest) => Response | undefined,
    pdf = new File(["12345"], "a.pdf"),
  ) {
    const world = await open(null, { answer });
    const { user, region, asked } = world;
    await user.click(await within(region).findByRole("button", { name: "Dateien einbringen" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.upload(dialog.getByLabelText("Dateien wählen"), [pdf]);
    await user.type(dialog.getByLabelText(/Wer hat die Rechte/), "Beispiel AG");
    const no = () => user.click(dialog.getByRole("radio", { name: "Nein" }));
    const send = () => user.click(dialog.getByRole("button", { name: "Einlesen" }));
    const sent = () => asked.map(({ method, url }) => `${method} ${url.split("/").at(-1)}`);
    return { ...world, dialog, no, send, sent };
  }
  const isUpload = ({ method, url }: ApiRequest) => method === "POST" && url.endsWith("/files");

  test("it goes first and by itself, and the window says that it is saved and the files are not", async () => {
    const w = await bring((one) =>
      isUpload(one) ? apiErrorResponse(409, "knowledge_state_open") : undefined,
    );
    await w.no();
    await w.send();
    expect((await w.dialog.findByRole("alert")).textContent).toContain("schon ein neuer Stand");
    expect(w.sent()).toEqual(["PUT ai", "POST files"]);
    expect(w.asked[0]?.body).toEqual({ ai: false, seen: false });
    expect(w.asked[1]?.body).toMatchObject({ ai: false, seen: { ai: false } });
    expect(w.dialog.getByRole("status").textContent).toBe(`${NO} Neu eingelesen ist noch nichts.`);
  });

  test("one that nobody has touched goes with the files, and nothing is said of it", async () => {
    const w = await bring((one) =>
      isUpload(one) ? apiErrorResponse(409, "knowledge_state_open") : undefined,
    );
    await w.send();
    await w.dialog.findByRole("alert");
    expect(w.sent()).toEqual(["POST files"]);
    expect(w.dialog.queryByRole("status")).toBeNull();
  });

  test("a file that is too large is not sent, the „Nein“ is, and the window stays", async () => {
    const large = new File(["12345"], "a.pdf");
    Object.defineProperty(large, "size", { value: 200 * 2 ** 20 });
    const w = await bring(() => undefined, large);
    await w.no();
    await w.send();
    expect((await w.dialog.findByRole("status")).textContent).toContain(NO);
    expect(w.sent()).toEqual(["PUT ai"]);
    expect(w.dialog.getByText(/Größer als/)).toBeTruthy();
  });

  test("when nobody knows about the files, only the „Nein“ is told as saved", async () => {
    const w = await bring((one) =>
      isUpload(one) ? new Response("<h1>504</h1>", { status: 504 }) : undefined,
    );
    await w.no();
    await w.send();
    expect((await w.dialog.findByRole("alert")).textContent).toContain("ist nicht bekannt");
    expect(w.dialog.getByRole("status").textContent).toBe(NO);
  });

  test("a „Nein“ that did not come in is not told as saved, and nothing goes after it", async () => {
    const w = await bring(({ url }) =>
      url.endsWith("/ai") ? apiErrorResponse(503, "service_unavailable") : undefined,
    );
    await w.no();
    await w.send();
    await w.dialog.findByRole("alert");
    expect(w.sent()).toEqual(["PUT ai"]);
    expect(w.dialog.queryByRole("status")).toBeNull();
  });
});
