// „Word-Dateien einbringen“ (#564): from choosing files to the proposals, on a server that answers as the real one does.
import type {
  AddWordImportFileRequest,
  SaveWordImportRequest,
  SaveWordImportResponse,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { fireEvent, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { refsQuery } from "../src/lib/api";
import { saveAudience } from "../src/preferences/audience";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { page as proposalPage } from "./proposal-fixtures";
import { holds, shown } from "./settle";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  role lagerist "Lagerist/in"
  process annehmen "Ware annehmen" { step scannen "Scannen" { role lagerist } }
  process packen "Ware packen" {}
  document scan "Ware scannen" {
    kind work_instruction
    url "https://a.example/1"
  }
}
`,
  ],
  [
    "departments/zoll/zoll.c4v",
    'department zoll "Zoll" {\n  process verzollen "Verzollen" {}\n}\n',
  ],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});

const IMPORT = "00000000-0000-4000-8000-000000000000";
const idOf = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const COMMIT = "2".repeat(40);
const HASH = "a".repeat(64);

/** The import routes. `answer` decides about a save; by default one proposal holds every file. */
function server(
  options: {
    read?: (name: string) => Response | undefined;
    answer?: (request: SaveWordImportRequest, call: number) => SaveWordImportResponse | Response;
    documents?: object[];
    /** What the import holds when it is read again: the files' ids, or `null` when it is gone. */
    left?: () => string[] | null;
    /** The files that the import's proposals hold, by number. */
    held?: () => Record<number, string[]>;
    maxFileBytes?: number;
  } = {},
) {
  const saves: SaveWordImportRequest[] = [];
  const removed: string[] = [];
  const reads: string[] = [];
  let opened = 0;
  let files = 0;
  const routes = ({ method, url, body }: ApiRequest): Response | undefined => {
    const path = `/api/v1/word-imports/${IMPORT}`;
    if (method === "POST" && url === "/api/v1/word-imports") {
      opened += 1;
      return json(201, {
        id: IMPORT,
        createdAt: "2026-12-27T08:00:00.000Z",
        expiresAt: "2999-12-28T07:00:00.000Z",
        ...(options.maxFileBytes === undefined ? {} : { maxFileBytes: options.maxFileBytes }),
        files: [],
      });
    }
    if (method === "POST" && url === `${path}/files`) {
      const { name } = body as AddWordImportFileRequest;
      reads.push(name);
      const refused = options.read?.(name);
      if (refused !== undefined) return refused;
      files += 1;
      return json(201, {
        id: idOf(files),
        name,
        bytes: 10,
        markdown: `# Text von ${name}\n\n![Maske](picture:${HASH})\n`,
        pictures: [{ hash: HASH, type: "image/png", width: 4, height: 4, bytes: 3 }],
        lost: name.startsWith("Etikett") ? [{ kind: "text_box", count: 2 }] : [],
        // A kind that came after 0.6.2, and one of a later version, which this page leaves out.
        ...(name.startsWith("Etikett")
          ? {
              laterLost: [
                { kind: "link_sign_in", count: 1 },
                { kind: "of_tomorrow", count: 1 },
              ],
            }
          : {}),
      });
    }
    if (method === "POST" && url === `${path}/proposals`) {
      const request = body as SaveWordImportRequest;
      saves.push(request);
      const all = request.files.map(({ file }) => file);
      const answer = options.answer?.(request, saves.length) ?? {
        proposals: [{ number: 41, title: "Dokumente", files: all }],
        unchanged: [],
        refused: [],
        waiting: [],
      };
      return answer instanceof Response ? answer : json(200, answer);
    }
    if (method === "GET" && url === path) {
      const left = options.left?.() ?? null;
      return left === null
        ? apiErrorResponse(404, "word_import_not_found")
        : json(200, {
            id: IMPORT,
            createdAt: "2026-12-27T08:00:00.000Z",
            expiresAt: "2999-12-28T07:00:00.000Z",
            files: left.map((id) => ({ id, name: "x.docx", bytes: 1, pictures: [], lost: [] })),
          });
    }
    if (method === "GET" && url === `${path}/proposals`) {
      const proposals = Object.entries(options.held?.() ?? {});
      return json(200, {
        proposals: proposals.map(([number, of]) => ({
          number: Number(number),
          title: "Dokumente",
          files: of,
        })),
      });
    }
    if (method === "GET" && url.startsWith("/api/v1/proposals?")) {
      return json(200, proposalPage([]));
    }
    if (method === "DELETE" && url.startsWith(path)) {
      removed.push(url.slice(path.length));
      return new Response(null, { status: 204 });
    }
    if (url.startsWith("/api/v1/proposed-documents")) {
      return json(200, { documents: options.documents ?? [] });
    }
    return undefined;
  };
  return { routes, saves, removed, reads, opened: () => opened };
}

const word = (name: string) => new File([name], name);

async function page(
  mock: ReturnType<typeof server>,
  who: "viewer" | "keyuser" | "expert" = "keyuser",
  url = "/r/main/instructions/import",
  logout?: () => Response,
) {
  const app = await renderApp({
    url,
    session: session({ role: who, departments: who === "keyuser" ? ["org:lager"] : [] }),
    refs: [refInfo("main", "main"), refInfo("scenario/umbau", "scenario")],
    workspace: { result, files: FILES, commit: COMMIT },
    routes: mock.routes,
    ...(logout === undefined ? {} : { logout }),
  });
  const choose = async (...names: string[]) => {
    const input = await shown(() => document.querySelector<HTMLInputElement>("[data-word-files]"));
    const before = mock.reads.length;
    fireEvent.change(input, { target: { files: names.map(word) } });
    await holds(() => mock.reads.length === before + names.length);
    await holds(() => document.querySelectorAll('[role="status"]').length > 0);
  };
  return { ...app, choose };
}

const rowOf = (file: string) => {
  const cell = screen.getByText(file, { selector: "span" });
  return within(cell.closest("tr") as HTMLElement);
};
const saveButton = () => screen.getByRole<HTMLButtonElement>("button", { name: /vorschlagen$/ });

describe("bringing in Word files", () => {
  test("a KeyUser chooses files, says where they belong, and sends them as proposals", async () => {
    const mock = server({
      read: (name) =>
        name === "alt.doc"
          ? apiErrorResponse(422, "invalid_word_file", { reason: "old_format" })
          : undefined,
    });
    const { user, choose, router } = await page(mock);
    // Nothing is opened on the server before there is a file.
    expect(mock.opened()).toBe(0);
    await choose("Ware_annehmen.docx", "alt.doc", "Etikett.docx");
    await shown(() => screen.queryByText(/zuerst als \.docx/));
    expect(mock.opened()).toBe(1);

    const first = rowOf("Ware_annehmen.docx");
    expect(first.getByRole<HTMLInputElement>("textbox").value).toBe("Ware annehmen");
    // Their one department is chosen already; a guide to a system is not for them.
    expect(first.getByLabelText<HTMLSelectElement>(/^Abteilung/).value).toBe("org:lager");
    expect(
      [...first.getByLabelText<HTMLSelectElement>(/^Art/).options].map(({ text }) => text),
    ).toEqual(["Arbeitsanweisung", "Testfall"]);
    await user.selectOptions(first.getByLabelText(/^Prozess/), "Ware annehmen");
    await user.selectOptions(first.getByLabelText(/^Schritt/), "Scannen");

    const second = rowOf("Etikett.docx");
    expect(second.getByText("3 Stellen")).toBeDefined();
    expect(second.getByText("2 × Textfelder")).toBeDefined();
    expect(second.getByText(/^1 × Benutzernamen und Passwörter/)).toBeDefined();
    expect(screen.getByText(/auf Namen und Kundendaten/)).toBeDefined();
    await user.click(saveButton());
    await shown(() => screen.queryByText("1 Vorschlag gesendet"));
    expect(mock.saves).toEqual([
      {
        target: "main",
        base: COMMIT,
        locale: "de",
        files: [
          {
            file: idOf(1),
            name: "Ware annehmen",
            kind: "work_instruction",
            department: "org:lager",
            process: "process:annehmen",
            step: "scannen",
          },
          { file: idOf(2), name: "Etikett", kind: "work_instruction", department: "org:lager" },
        ],
      },
    ]);
    // What was sent has left the table; the file that could not be read still says why.
    expect(screen.queryByText("Etikett.docx")).toBeNull();
    await user.click(rowOf("alt.doc").getByRole("button", { name: "alt.doc entfernen" }));
    await user.click(screen.getByRole("link", { name: "Vorschläge ansehen" }));
    await holds(() => currentPath(router) === "/r/main/review");
    expect(router.state.location.search).toEqual({ import: IMPORT });
  });

  test("several marked files get kind, place or system at once", async () => {
    const mock = server();
    const { user, choose } = await page(mock, "expert");
    await choose("A.docx", "B.docx", "C.docx");
    await shown(() => screen.queryByText("Bei 3 Dateien fehlt noch der Name oder die Abteilung."));
    expect(saveButton().disabled).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "A.docx markieren" }));
    await user.click(screen.getByRole("checkbox", { name: "B.docx markieren" }));
    const bar = within(screen.getByRole("region", { name: "Für 2 markierte Dateien" }));
    await user.selectOptions(bar.getByLabelText("Art"), "Testfall");
    await user.selectOptions(bar.getByLabelText("Abteilung oder Prozess"), "Verzollen");
    await user.click(bar.getByRole("button", { name: "Übernehmen" }));
    for (const file of ["A.docx", "B.docx"]) {
      expect(rowOf(file).getByLabelText<HTMLSelectElement>(/^Prozess/).value).toBe(
        "process:verzollen",
      );
    }
    await user.click(screen.getByRole("checkbox", { name: "A.docx markieren" }));
    await user.click(screen.getByRole("checkbox", { name: "B.docx markieren" }));
    await user.click(screen.getByRole("checkbox", { name: "C.docx markieren" }));
    const other = within(screen.getByRole("region", { name: "Für 1 markierte Datei" }));
    await user.selectOptions(other.getByLabelText("System"), "ERP");
    await user.click(other.getByRole("button", { name: "Übernehmen" }));
    await user.click(saveButton());
    await holds(() => mock.saves.length === 1);
    const place = { department: "org:zoll", process: "process:verzollen", kind: "test_case" };
    expect(mock.saves[0]?.files).toEqual([
      { file: idOf(1), name: "A", ...place },
      { file: idOf(2), name: "B", ...place },
      { file: idOf(3), name: "C", kind: "system_guide", system: "element:erp" },
    ]);
  });

  test("a document of the same name is replaced or kept, and an open proposal is named", async () => {
    const mock = server({
      documents: [{ proposal: 12, document: "document:lager.neu", name: "Neu" }],
    });
    const { user, choose } = await page(mock);
    await choose("Ware_scannen.docx", "Neu.docx");
    const row = rowOf("Ware_scannen.docx");
    const answer = await shown(() =>
      row.queryByRole<HTMLSelectElement>("combobox", { name: "Was aus Ware_scannen.docx wird" }),
    );
    expect(answer.value).toBe("replace");
    expect(row.getByLabelText<HTMLSelectElement>(/^Art/).disabled).toBe(true);
    expect(row.getByRole("link", { name: "Ware scannen" }).getAttribute("href")).toContain(
      "/r/main/e/documents/",
    );
    const link = await shown(() => rowOf("Neu.docx").queryByRole("link", { name: "#12" }));
    expect(link.getAttribute("href")).toBe("/r/main/review/proposals/12");
    await user.selectOptions(answer, "Als weiteres Dokument anlegen");
    expect(row.getByLabelText<HTMLSelectElement>(/^Art/).disabled).toBe(false);
    await user.selectOptions(answer, "Text des vorhandenen Dokuments ersetzen");
    await user.click(saveButton());
    await holds(() => mock.saves.length === 1);
    expect(mock.saves[0]?.files[0]).toEqual({ file: idOf(1), replace: "document:lager.scan" });
  });

  test("what waits is sent again, and what was refused stays with its reason", async () => {
    const mock = server({
      answer: ({ files }, call) =>
        call === 1
          ? {
              proposals: [{ number: 41, title: "A", files: [files[0]?.file as string] }],
              unchanged: [],
              refused: [
                {
                  files: [files[1]?.file as string],
                  error: { code: "payload_too_large", message: "x" },
                },
              ],
              waiting: [files[2]?.file as string],
            }
          : {
              proposals: [{ number: 42, title: "C", files: [files[0]?.file as string] }],
              unchanged: [],
              refused: [],
              waiting: [],
            },
    });
    const { user, choose } = await page(mock);
    await choose("A.docx", "B.docx", "C.docx");
    await holds(() => !saveButton().disabled);
    await user.click(saveButton());
    await shown(() => screen.queryByText("2 Vorschläge gesendet"));
    expect(mock.saves.map(({ files }) => files.map(({ file }) => file))).toEqual([
      [idOf(1), idOf(2), idOf(3)],
      [idOf(3)],
    ]);
    expect(screen.getByText(/Eine Datei wurde nicht vorgeschlagen/)).toBeDefined();
    expect(rowOf("B.docx").getByRole("alert").textContent).toContain("zusammen zu groß");
    expect(screen.queryByText("A.docx")).toBeNull();
  });

  test("links the Word template and the writing guide in the reader's language", async () => {
    await page(server());
    await shown(() => screen.queryByText("Eine neue Anweisung schreiben:"));
    expect(screen.getByRole("link", { name: "Word-Vorlage (.docx)" }).getAttribute("href")).toBe(
      "/help/files/vorlage-arbeitsanweisung.docx",
    );
    expect(
      screen
        .getByRole("link", { name: "Eine Anweisung schreiben, die hilft" })
        .getAttribute("href"),
    ).toBe("/help/de/use/write-instructions");
  });

  test("the version is chosen before the files; leaving with files asks and deletes them", async () => {
    const mock = server();
    const { user, choose, router } = await page(mock);
    const target = await shown(() =>
      screen.queryByLabelText<HTMLSelectElement>("Die Dokumente kommen in"),
    );
    expect([...target.options].map(({ value }) => value)).toEqual(["main", "scenario/umbau"]);
    await user.selectOptions(target, "scenario/umbau");
    await holds(() => currentPath(router).includes("umbau"));
    await choose("A.docx");
    await holds(() => !saveButton().disabled);
    expect(screen.getByLabelText<HTMLSelectElement>("Die Dokumente kommen in").disabled).toBe(true);
    await user.click(screen.getByRole("link", { name: "Prozesse" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Import verlassen?" }));
    await user.click(dialog.getByRole("button", { name: "Weiter bearbeiten" }));
    expect(rowOf("A.docx")).toBeDefined();
    expect(mock.removed).toEqual([]);
    await user.click(screen.getByRole("link", { name: "Prozesse" }));
    const again = within(await screen.findByRole("dialog", { name: "Import verlassen?" }));
    await user.click(again.getByRole("button", { name: "Verlassen" }));
    await holds(() => currentPath(router).endsWith("/process"));
    expect(mock.removed).toEqual([""]);
  });

  test("the preview shows the text with the import's own pictures", async () => {
    const mock = server();
    const { user, choose } = await page(mock);
    await choose("Etikett.docx");
    await user.click(
      await shown(() => screen.queryByRole("button", { name: "Vorschau von Etikett.docx" })),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Etikett.docx" }));
    const picture = await shown(() => dialog.queryByRole<HTMLImageElement>("img"));
    expect(picture.getAttribute("src")).toBe(`/api/v1/word-imports/${IMPORT}/pictures/${HASH}`);
    expect(dialog.getByText("2 × Textfelder")).toBeDefined();
  });

  test("no import in a snapshot or for a viewer, and no button in Management mode", async () => {
    const mock = server();
    const snapshot = await page(mock, "keyuser", "/r/snapshot%2Fq4/instructions/import");
    await shown(() => screen.queryByText(/lässt sich nichts einbringen/));
    snapshot.unmount();
    const viewer = await page(mock, "viewer");
    await shown(() =>
      screen.queryByText("Word-Dateien bringen Key-User für ihre Abteilungen und Experten ein."),
    );
    expect(document.querySelector("[data-word-files]")).toBeNull();
    viewer.unmount();
    const button = () => screen.queryByRole("link", { name: "Word-Dateien einbringen" });
    const shownTo = await page(mock, "keyuser", "/r/main/instructions");
    await shown(button);
    shownTo.unmount();
    saveAudience(session().user.id, "management");
    await page(mock, "keyuser", "/r/main/instructions");
    await screen.findByRole("heading", { level: 1, name: "Anleitungen" });
    expect(button()).toBeNull();
  });

  describe("what was entered is not lost", () => {
    const missing = () => apiErrorResponse(404, "word_import_not_found");

    test("when the mode changes; an admin's start mode opens the page as well", async () => {
      const mock = server();
      const { user, choose } = await page(mock, "expert");
      await choose("A.docx");
      await user.selectOptions(rowOf("A.docx").getByLabelText(/^Abteilung/), "Zoll");
      await user.click(screen.getByRole("button", { name: "Management" }));
      expect(rowOf("A.docx").getByLabelText<HTMLSelectElement>(/^Abteilung/).value).toBe(
        "org:zoll",
      );
    });

    test("when an answer is lost: what the server had proposed leaves the table, the rest goes on", async () => {
      const mock = server({
        answer: ({ files }, call) => {
          if (call === 1) throw new TypeError("connection lost");
          // The server had proposed the first file, which left the import.
          if (call === 2) return missing();
          return {
            proposals: [{ number: 51, title: "B", files: files.map(({ file }) => file) }],
            unchanged: [],
            refused: [],
            waiting: [],
          };
        },
        left: () => [idOf(2)],
        held: () => ({ 50: [idOf(1)] }),
      });
      const { user, choose } = await page(mock);
      await choose("A.docx", "B.docx");
      await holds(() => !saveButton().disabled);
      await user.click(saveButton());
      await shown(() => screen.queryByText("2 Vorschläge gesendet"));
      expect(mock.saves.map(({ files }) => files.map(({ file }) => file))).toEqual([
        [idOf(1), idOf(2)],
        [idOf(1), idOf(2)],
        [idOf(2)],
      ]);
      expect(document.querySelectorAll("[data-file]")).toHaveLength(0);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    test("when the import's time was over: its files are read again and keep what was entered", async () => {
      let gone = true;
      const mock = server({
        answer: ({ files }) =>
          gone
            ? missing()
            : {
                proposals: [{ number: 51, title: "A", files: files.map(({ file }) => file) }],
                unchanged: [],
                refused: [],
                waiting: [],
              },
      });
      const { user, choose } = await page(mock);
      await choose("A.docx");
      const process = () => rowOf("A.docx").getByLabelText<HTMLSelectElement>(/^Prozess/);
      await user.selectOptions(process(), "Ware packen");
      await user.click(saveButton());
      await shown(() => screen.queryByText(/Der Server hat nicht mehr alle Dateien/));
      await holds(() => mock.reads.length === 2 && !saveButton().disabled);
      expect(mock.opened()).toBe(2);
      expect(process().value).toBe("process:packen");
      gone = false;
      await user.click(saveButton());
      await shown(() => screen.queryByText("1 Vorschlag gesendet"));
      expect(mock.saves[1]?.files).toMatchObject([{ file: idOf(2), process: "process:packen" }]);
    });

    test("when a newer import took its place after some were proposed: the refused ones are not taken as sent (#621)", async () => {
      const mock = server({
        answer: ({ files }, call) =>
          call === 1
            ? {
                proposals: [{ number: 41, title: "A", files: [files[0]?.file as string] }],
                unchanged: [],
                refused: [
                  {
                    files: [files[1]?.file as string],
                    error: { code: "merge_conflict", message: "x", details: { proposal: 7 } },
                  },
                ],
                waiting: [],
              }
            : missing(),
        left: () => null,
        held: () => ({ 41: [idOf(1)] }),
      });
      const { user, choose } = await page(mock);
      await choose("A.docx", "B.docx");
      await holds(() => !saveButton().disabled);
      const name = rowOf("B.docx").getByRole<HTMLInputElement>("textbox");
      fireEvent.change(name, { target: { value: "Mein Name" } });
      await user.click(saveButton());
      await shown(() => screen.queryByText("1 Vorschlag gesendet"));
      expect(rowOf("B.docx").getByRole("alert").textContent).toContain("#7");
      await user.click(saveButton());
      await shown(() => screen.queryByText(/Der Server hat nicht mehr alle Dateien/));
      await holds(() => mock.reads.length === 3 && !saveButton().disabled);
      expect(mock.reads).toEqual(["A.docx", "B.docx", "B.docx"]);
      expect(mock.opened()).toBe(2);
      expect(rowOf("B.docx").getByRole<HTMLInputElement>("textbox").value).toBe("Mein Name");
      expect(screen.queryByText(/gesendet$/)).toBeNull();
    });

    test("when the session ends: the table stays and says what to do", async () => {
      const mock = server({ answer: () => apiErrorResponse(401, "unauthenticated") });
      const { user, choose, router } = await page(mock);
      await choose("A.docx");
      await holds(() => !saveButton().disabled);
      await user.click(saveButton());
      await shown(() => screen.queryByText(/Ihre Sitzung ist beendet/));
      expect(rowOf("A.docx")).toBeDefined();
      expect(currentPath(router)).toBe("/r/main/instructions/import");
    });

    test("when the app notices that the session ended: a dialog and a note hold the table until somebody signed in", async () => {
      const mock = server();
      const app = await page(mock);
      const { user, choose, router } = app;
      await choose("A.docx");
      const process = () => rowOf("A.docx").getByLabelText<HTMLSelectElement>(/^Prozess/);
      await user.selectOptions(process(), "Ware packen");
      const note = () => screen.queryByRole("link", { name: "In neuem Tab anmelden" });
      expect(note()).toBeNull();
      app.endSession();
      // Anything the shell asks for in the background answers 401 now.
      void app.queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      const dialog = await shown(() => screen.queryByRole("dialog", { name: "Sitzung beendet" }));
      await user.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
      await shown(note);
      expect(currentPath(router)).toBe("/r/main/instructions/import");
      expect(process().value).toBe("process:packen");
      expect(mock.removed).toEqual([]);
      // Signed in again in another tab.
      app.startSession(session({ role: "keyuser", departments: ["org:lager"] }));
      fireEvent.focus(window);
      await holds(() => note() === null);
      await user.click(saveButton());
      await shown(() => screen.queryByText("1 Vorschlag gesendet"));
      expect(mock.saves[0]?.files).toMatchObject([{ file: idOf(1), process: "process:packen" }]);
    });

    test("when somebody signs out: the page asks first", async () => {
      const mock = server();
      let canSignOut = true;
      let asked = 0;
      const { user, choose, router } = await page(mock, "keyuser", undefined, () => {
        asked += 1;
        return canSignOut
          ? new Response(null, { status: 204 })
          : apiErrorResponse(500, "internal_error");
      });
      await choose("A.docx");
      const signOut = async () => {
        // The menu stays open after the person chose to stay.
        if (screen.queryByRole("menuitem", { name: "Abmelden" }) === null) {
          screen.getByRole("button", { name: / – Angemeldet als / }).focus();
          await user.keyboard("{Enter}");
        }
        await user.click(await screen.findByRole("menuitem", { name: "Abmelden" }));
        return within(await screen.findByRole("dialog", { name: "Import verlassen?" }));
      };
      await user.click((await signOut()).getByRole("button", { name: "Weiter bearbeiten" }));
      expect(rowOf("A.docx")).toBeDefined();
      expect(mock.removed).toEqual([]);
      // The server does not end the session: the page and its table stay.
      canSignOut = false;
      await user.click((await signOut()).getByRole("button", { name: "Verlassen" }));
      await holds(() => mock.removed.length === 1 && asked === 1);
      expect(rowOf("A.docx")).toBeDefined();
      canSignOut = true;
      await user.click((await signOut()).getByRole("button", { name: "Verlassen" }));
      await holds(() => currentPath(router) === "/login");
      expect(mock.removed).toEqual(["", ""]);
    });
  });

  test("the bar leaves a guide's system as it is unless one is chosen", async () => {
    const mock = server();
    const { user, choose } = await page(mock, "expert");
    await choose("A.docx");
    const row = () => rowOf("A.docx");
    await user.selectOptions(row().getByLabelText(/^Art/), "Systemanleitung");
    await user.selectOptions(row().getByLabelText(/^System/), "ERP");
    await user.click(screen.getByRole("checkbox", { name: "A.docx markieren" }));
    const bar = within(screen.getByRole("region", { name: "Für 1 markierte Datei" }));
    await user.selectOptions(bar.getByLabelText("Art"), "Systemanleitung");
    await user.click(bar.getByRole("button", { name: "Übernehmen" }));
    expect(row().getByLabelText<HTMLSelectElement>(/^System/).value).toBe("element:erp");
  });

  test("an empty file says so, two of one name are told apart, and the focus stays in the table", async () => {
    const mock = server();
    const { user, choose } = await page(mock);
    const input = await shown(() => document.querySelector<HTMLInputElement>("[data-word-files]"));
    fireEvent.change(input, { target: { files: [new File([], "Leer.docx")] } });
    await shown(() => screen.queryByText(/beschädigt/));
    expect(mock.reads).toEqual([]);
    await choose("Drucker.docx", "Drucker.docx");
    const remove = (name: string) => screen.getByRole("button", { name: `${name} entfernen` });
    remove("Leer.docx").focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(remove("Drucker.docx (1)"));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(remove("Drucker.docx"));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Dateien wählen" }));
  });

  test("a file over the server's limit is not read at all, and a pasted tab does not stay in a name", async () => {
    const mock = server({ maxFileBytes: 3 * 1024 * 1024 });
    await page(mock);
    const input = await shown(() => document.querySelector<HTMLInputElement>("[data-word-files]"));
    const large = new File(["x"], "Film.docx");
    Object.defineProperty(large, "size", { value: 3 * 1024 * 1024 + 1 });
    const load = vi.spyOn(large, "arrayBuffer");
    fireEvent.change(input, { target: { files: [large, word("A.docx")] } });
    await shown(() => screen.queryByText("Die Datei ist zu groß (höchstens 3 MB)."));
    await holds(() => mock.reads.length === 1 && !saveButton().disabled);
    expect(mock.reads).toEqual(["A.docx"]);
    expect(load).not.toHaveBeenCalled();
    const name = rowOf("A.docx").getByRole<HTMLInputElement>("textbox");
    fireEvent.change(name, { target: { value: "Ware\tannehmen" } });
    expect(name.value).toBe("Ware annehmen");
  });

  test("the fifty-first file is left out by name", async () => {
    const mock = server();
    await page(mock);
    const input = await shown(() => document.querySelector<HTMLInputElement>("[data-word-files]"));
    const files = Array.from({ length: 51 }, (_, index) => new File([], `d${index + 1}.docx`));
    fireEvent.change(input, { target: { files } });
    await shown(() => screen.queryByText(/Nicht aufgenommen: d51\.docx\./));
    expect(document.querySelectorAll("[data-file]")).toHaveLength(50);
  });
});
