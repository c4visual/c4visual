// „Fassungen“ on a document's page where something fails or changes meanwhile (#633); the path where all goes well is in
// document-versions.test.tsx.
import type { DocumentVersion } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { act, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { textAnswer } from "./document-fixtures";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { holds, queriesSettled, shown } from "./settle";

const KEY = "document:lager.scan";
const FILE = "departments/lager/scan.md";
const commit = (digit: number) => String(digit).repeat(40);
const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  [
    "departments/lager/lager.c4v",
    'department lager "Lager" {\n  document scan "Scannen" {\n    kind work_instruction\n    file "scan.md"\n  }\n}\n',
  ],
]);
const result = await compile(files, [documentFileOf(FILE, "x\n")]);

/** The version of a day in December, written by „Autor <day>“. */
const version = (day: number): DocumentVersion => ({
  commit: commit(day),
  at: `2026-12-0${day}T09:00:00.000Z`,
  author: `Autor ${day}`,
  content: commit(day),
  document: KEY,
  approval: null,
});
const textOf = (day: number) => `Fassung ${day}.\n`;
const textOfVersion = (day: number, text: string) =>
  json(200, textAnswer(KEY, { commit: commit(day), text, approval: null }));

/** A server with a version for each of the `days`, the newest first; `days` may change while the page is open. */
async function open(
  who: "viewer" | "keyuser" | "expert",
  days: number[],
  options: {
    /** Answers before the server does. */
    routes?: (request: ApiRequest, path: string) => Response | undefined;
    /** The text of a version by its day, instead of {@link textOf}. */
    texts?: Record<number, string>;
  } = {},
) {
  const workspace = { result, files, documents: new Map([[FILE, textOf(days[0] ?? 0)]]) };
  const app = await renderApp({
    url: `/r/main/e/documents/${encodeURIComponent(KEY)}`,
    session: session({ role: who, departments: who === "keyuser" ? ["org:lager"] : [] }),
    workspace: {
      ...workspace,
      get commit() {
        return commit(days[0] ?? 0);
      },
    },
    routes: (request) => {
      const path = decodeURIComponent(request.url);
      const special = options.routes?.(request, path);
      if (special !== undefined) return special;
      const [, ref, list] =
        /^\/api\/v1\/refs\/([^/]+)\/documents\/document:lager\.scan(\/versions)?$/.exec(path) ?? [];
      if (ref === undefined) return undefined;
      if (list !== undefined) {
        return json(200, { document: KEY, versions: days.map(version), complete: true });
      }
      const day = ref === "main" ? (days[0] ?? 0) : Number(ref[0]);
      return textOfVersion(day, options.texts?.[day] ?? textOf(day));
    },
  });
  const card = await shown(() =>
    [...document.querySelectorAll<HTMLElement>("section")].find(
      (section) => section.querySelector("h2")?.textContent === "Fassungen",
    ),
  );
  return { ...app, card };
}
type Page = Awaited<ReturnType<typeof open>>;

/** The versions the card lists, by their day; also while a dialog hides the page from a screen reader. */
const listed = () =>
  [...document.querySelectorAll("[data-version]")].map((item) =>
    Number(item.getAttribute("data-version")?.[0]),
  );

/** Opens the comparison of the listed version at `index` with today's. */
async function compareAt({ user, card }: Page, index: number) {
  await user.click(
    within(card).getAllByRole("button", { name: /mit der aktuellen vergleichen$/ })[
      index - 1
    ] as HTMLElement,
  );
  return within(await screen.findByRole("dialog", { name: "Fassungen vergleichen" }));
}
const AGAIN = "Ältere Fassung wieder vorschlagen";

/** The two versions the dialog compares, as its fields name them. */
const chosen = () =>
  screen
    .getAllByRole<HTMLSelectElement>("combobox")
    .map((field) => field.selectedOptions[0]?.textContent?.replace(/^.*, /, ""));

test("a list that cannot be loaded is said in the card, and the text stays", async () => {
  const { card } = await open("viewer", [3, 2, 1], {
    routes: (_, path) =>
      path.endsWith("/versions") ? json(500, { code: "internal_error", message: "" }) : undefined,
  });
  expect(within(card).getByRole("alert").textContent).toBe(
    "Die Fassungen konnten nicht geladen werden.",
  );
  expect(listed()).toEqual([]);
  expect(await screen.findByText("Fassung 3.")).toBeDefined();
});

test("of seven versions five are listed, the rest with one button", async () => {
  const { user, card } = await open("viewer", [7, 6, 5, 4, 3, 2, 1]);
  expect(listed()).toEqual([7, 6, 5, 4, 3]);
  await user.click(within(card).getByRole("button", { name: "Alle 7 Fassungen zeigen" }));
  expect(listed()).toEqual([7, 6, 5, 4, 3, 2, 1]);
  expect(within(card).queryByRole("button", { name: /Fassungen zeigen/ })).toBeNull();
});

test("a text that cannot be loaded is said in the dialog, and is not offered; another one is still compared", async () => {
  const page = await open("keyuser", [3, 2, 1], {
    routes: (_, path) =>
      path.startsWith(`/api/v1/refs/${commit(2)}/documents/`)
        ? json(500, { code: "internal_error", message: "" })
        : undefined,
  });
  const dialog = await compareAt(page, 1);
  expect((await dialog.findByRole("alert")).textContent).toBe(
    "Eine der beiden Fassungen konnte nicht geladen werden.",
  );
  expect(dialog.queryByRole("button", { name: AGAIN })).toBeNull();
  await page.user.selectOptions(dialog.getByRole("combobox", { name: "Ältere Fassung" }), "2");
  expect(await dialog.findByRole("button", { name: AGAIN })).toBeDefined();
  expect(dialog.queryByRole("alert")).toBeNull();
});

test("a version that says what today's says is not offered again", async () => {
  const page = await open("keyuser", [3, 2, 1], { texts: { 2: textOf(3) } });
  const dialog = await compareAt(page, 1);
  expect(await dialog.findByText("Am Text ändert sich nichts.")).toBeDefined();
  expect(dialog.queryByRole("button", { name: AGAIN })).toBeNull();
});

test("a text somebody saved meanwhile is not replaced: the card says so and lists the new version", async () => {
  const days = [3, 2, 1];
  const sent: unknown[] = [];
  const page = await open("keyuser", days, {
    routes: (request) => {
      if (request.method !== "POST" || request.url !== "/api/v1/proposals") return undefined;
      sent.push(request.body);
      // Another person's version came in between the look at the text and this request.
      if (days[0] === 3) {
        days.unshift(4);
        return json(409, { code: "ref_changed", message: "" });
      }
      return json(201, proposal(41, { origin: "form" }));
    },
  });
  const { user, card } = page;
  await user.click(await (await compareAt(page, 1)).findByRole("button", { name: AGAIN }));
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  await user.click(dialog.getByRole("button", { name: "Als Vorschlag speichern" }));
  await holds(() => listed()[0] === 4);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(within(card).getByRole("alert").textContent).toBe("Der Text wurde inzwischen geändert.");
  expect(sent).toHaveLength(1);
  // Looking at a version again is a new start.
  await compareAt(page, 1);
  expect(card.querySelector('[role="alert"]')).toBeNull();
});

test("the two chosen versions stay the same ones when another comes in", async () => {
  const days = [3, 2, 1];
  const page = await open("viewer", days);
  const dialog = await compareAt(page, 2);
  await page.user.selectOptions(dialog.getByRole("combobox", { name: "Neuere Fassung" }), "1");
  expect(chosen()).toEqual(["Autor 1", "Autor 2"]);
  days.unshift(4);
  await act(() => page.queryClient.invalidateQueries());
  await holds(() => listed()[0] === 4);
  expect(chosen()).toEqual(["Autor 1", "Autor 2"]);
  expect(dialog.getByRole("combobox", { name: "Ältere Fassung" }).textContent).not.toContain(
    "Autor 4",
  );
});

test("an Expert's direct save says that it is saved, also once its own version is in the list", async () => {
  const days = [3, 2, 1];
  const sent: unknown[] = [];
  const page = await open("expert", days, {
    routes: (request) => {
      if (request.method !== "POST" || request.url !== "/api/v1/refs/main/commits")
        return undefined;
      sent.push(request.body);
      days.unshift(4);
      return json(201, {
        ref: "main",
        commit: commit(4),
        files: [{ path: FILE, change: "modified" }],
      });
    },
    texts: { 4: textOf(2) },
  });
  const { user } = page;
  await user.click(await (await compareAt(page, 1)).findByRole("button", { name: AGAIN }));
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  await user.click(dialog.getByRole("button", { name: "Speichern" }));
  await holds(() => listed()[0] === 4);
  await queriesSettled(page.queryClient);
  expect(sent).toMatchObject([
    {
      expectedParent: commit(3),
      message: expect.stringMatching(/wieder die Fassung vom 02\.12\.2026/),
      changes: { upsert: [{ path: FILE, content: textOf(2) }], delete: [] },
    },
  ]);
  expect(dialog.getByText("Gespeichert")).toBeDefined();
  await user.click(dialog.getByRole("button", { name: "Schließen" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
