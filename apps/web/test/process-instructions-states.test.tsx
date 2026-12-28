// „Anleitungen“ beside a process where a text cannot be shown, an address is none to open, or the step is gone (#633). What
// a click on the diagram does is in process-instructions.test.tsx; this process has no drawing, so nothing is mocked.
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import {
  BESTELLEN,
  DOCUMENT_WORKSPACE,
  documentRoutes,
  failed,
  textAnswer,
} from "./document-fixtures";
import { json, renderApp, session } from "./helpers";
import { viewsSettled } from "./settle";

beforeEach(() => {
  localStorage.setItem("c4v.processComments.rail", "open");
  localStorage.setItem("c4v.processRail.tab", "instructions");
});

async function open(text?: (key: string) => Response | undefined) {
  const app = await renderApp({
    url: "/r/main/process/p2p",
    session: session({ role: "viewer" }),
    workspace: DOCUMENT_WORKSPACE,
    routes: documentRoutes({ text: (_, key) => text?.(key) }),
  });
  await viewsSettled(app.queryClient);
  const rail = within(document.querySelector<HTMLElement>("[data-process-rail]") as HTMLElement);
  /** Opens a document of the list and gives its card. */
  const read = async (name: string) => {
    await app.user.click(rail.getByRole("button", { name: new RegExp(`^${name}`) }));
    return within(rail.getByRole("article", { name }));
  };
  return { ...app, read };
}
/** The documents listed, by the last part of their key. */
const listed = () =>
  [...document.querySelectorAll("[data-listed-document]")].map((card) =>
    card.getAttribute("data-listed-document")?.replace(/^.*\./, ""),
  );
const ALL = ["extern", "unsicher", "bestellen", "pruefung", "weg"];

test("a text that cannot be loaded is said in its card, and the list stays", async () => {
  const { read, user } = await open((key) => (key === BESTELLEN ? failed() : undefined));
  expect(listed()).toEqual(ALL);
  const card = await read("Bestellen im ERP");
  expect(
    await card.findByText(/konnte nicht geladen werden\. Laden Sie die Seite neu/),
  ).toBeDefined();
  expect(card.queryByRole("status")).toBeNull();
  expect(card.getByRole("link", { name: "Öffnen: Bestellen im ERP" })).toBeDefined();
  // The step's other documents and the way back to all of them are still there.
  await user.click(screen.getByRole("button", { name: "Alle Anleitungen (5)" }));
  expect(listed()).toEqual(ALL);
  expect(await (await read("Prüfung der Menge")).findByText("Menge prüfen.")).toBeDefined();
});

test("a file without a readable text says so, and nobody is named as if one had approved it", async () => {
  const { read } = await open((key) => json(200, textAnswer(key, { text: null })));
  const card = await read("Bestellen im ERP");
  expect(await card.findByText(/keinen lesbaren Text/)).toBeDefined();
  expect(card.queryByText(/Freigegeben von/)).toBeNull();
});

test("an address that is no web page is shown as text, never as a link", async () => {
  const { read } = await open();
  const unsafe = await read("Alte Ablage");
  expect(unsafe.getByText("javascript:alert(1)")).toBeDefined();
  expect(unsafe.getAllByRole("link").map((link) => link.textContent)).toEqual([
    "Öffnen: Alte Ablage",
  ]);
  const web = await read("Einkaufsbedingungen");
  expect(web.getByRole("link", { name: /^Im anderen System öffnen/ }).getAttribute("href")).toBe(
    "https://dms.example/a/1",
  );
});

test("a document of a step that is gone opens where it stands, and no step is chosen", async () => {
  const { read, router } = await open();
  const card = await read("Bestellen per Fax");
  expect(await card.findByText("Fax einlegen.")).toBeDefined();
  expect(listed()).toEqual(ALL);
  expect(router.state.location.search).not.toHaveProperty("step");
  // A step that is there is chosen by the same click.
  await read("Bestellen im ERP");
  await waitFor(() => expect(router.state.location.search).toMatchObject({ step: "bestellen" }));
  expect(listed()).toEqual(["bestellen"]);
});
