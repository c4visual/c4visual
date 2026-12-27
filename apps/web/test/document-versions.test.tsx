// „Fassungen“ on a document's page (#570): who stands behind each version and who wrote it, two of them compared under the
// name the document had then, and an earlier one proposed again.
import type { DocumentPicture, DocumentVersion } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";

const KEY = "document:lager.scan";
const FORMER = "document:lager.scannen";
const FILE = "departments/lager/scan.md";
const [NOW, MIDDLE, FIRST] = ["1", "2", "3"].map((digit) => digit.repeat(40)) as [
  string,
  string,
  string,
];
const TEXTS: Record<string, string> = {
  [NOW]: "Zuerst das Licht an, dann scannen.\n",
  [MIDDLE]: "Zuerst das Licht an.\n",
  [FIRST]: "Zuerst den Scanner an.\n",
};
const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  [
    "departments/lager/lager.c4v",
    'department lager "Lager" {\n  document scan "Scannen" {\n    kind work_instruction\n    file "scan.md"\n  }\n}\n',
  ],
]);
const documents = new Map([[FILE, TEXTS[NOW] as string]]);
const result = await compile(files, [documentFileOf(FILE, TEXTS[NOW] as string)]);

const version = (
  commit: string,
  at: string,
  more: Partial<DocumentVersion["approval"] & object> | null,
  document = KEY,
): DocumentVersion => ({
  commit,
  at,
  author: "Merger",
  content: commit,
  document: document as DocumentVersion["document"],
  approval:
    more === null
      ? null
      : { state: "approved", person: "Lena Lager", at, commit, channel: "rest", ...more },
});
const VERSIONS = [
  version(NOW, "2026-12-27T15:00:00.000Z", { writer: "Lena Lager", sameAsWriter: true }),
  version(MIDDLE, "2026-12-27T09:00:00.000Z", { writer: "Emil Expert", sameAsWriter: false }),
  // From before release 0.6.1: nobody recorded who wrote it.
  version(
    FIRST,
    "2026-11-02T09:00:00.000Z",
    { state: "taken-over", person: "Emil Expert" },
    FORMER,
  ),
];

async function open(
  who: "viewer" | "keyuser",
  versions = VERSIONS,
  complete = true,
  pictures: readonly DocumentPicture[] = [],
) {
  const asked: string[] = [];
  const sent: unknown[] = [];
  const app = await renderApp({
    url: `/r/main/e/documents/${encodeURIComponent(KEY)}`,
    session: session({ role: who, departments: who === "keyuser" ? ["org:lager"] : [] }),
    workspace: { result, files, commit: NOW, documents },
    routes: (request: ApiRequest) => {
      const path = decodeURIComponent(request.url);
      if (request.method === "POST" && path === "/api/v1/proposals") {
        sent.push(request.body);
        return json(201, proposal(41, { origin: "form" }));
      }
      const at = /^\/api\/v1\/refs\/([^/]+)\/documents\/([^/]+)(\/versions)?$/.exec(path);
      if (at === null) return undefined;
      const [, ref = "", key = "", list] = at;
      if (list !== undefined) return json(200, { document: KEY, versions, complete });
      asked.push(`${ref} ${key}`);
      const commit = ref === "main" ? NOW : ref;
      return json(200, {
        document: key,
        commit,
        text: TEXTS[commit],
        pictures: commit === MIDDLE ? pictures : [],
        approval: null,
        target: null,
        basis: [],
        standing: {
          changes: [],
          confirmation: null,
          comparable: true,
          noKeyUser: false,
          confirm: null,
        },
      });
    },
  });
  const card = within(await screen.findByRole("region", { name: "Fassungen" }));
  return { ...app, card, asked, sent };
}

test("each version with who approved and who wrote it, also when that is one person", async () => {
  const { card } = await open("viewer");
  expect(card.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    expect.stringMatching(
      /^27\.12\.2026, \d\d:00aktuellFreigegeben von Lena Lager am 27\.12\.2026\. Text und Freigabe sind von derselben Person\.$/,
    ),
    expect.stringMatching(
      /Freigegeben von Lena Lager am 27\.12\.2026\. Geschrieben von Emil Expert\.Vergleichen$/,
    ),
    expect.stringMatching(/Übernommen von Emil Expert am 02\.11\.2026\.Vergleichen$/),
  ]);
});

test("a proposal's own version is approved by nobody yet; a history with a gap says so", async () => {
  const { card } = await open("viewer", [version(NOW, "2026-12-27T15:00:00.000Z", null)], false);
  expect(card.getByText("Noch nicht freigegeben. Geschrieben von Merger.")).toBeDefined();
  expect(card.getByText("Es gibt ältere Fassungen, die hier fehlen.")).toBeDefined();
  expect(card.queryByRole("button")).toBeNull();
});

test("any two are compared, an old one under the name it had; a reader proposes nothing", async () => {
  const { user, card, asked } = await open("viewer");
  await user.click(
    card.getByRole("button", { name: /^Fassung vom 2\.11\.2026|^Fassung vom 02\.11\.2026/ }),
  );
  const dialog = within(await screen.findByRole("dialog", { name: "Fassungen vergleichen" }));
  await waitFor(() => expect(asked).toContain(`${FIRST} ${FORMER}`));
  expect(await dialog.findByRole("button", { name: "Ganzer Text" })).toBeDefined();
  // The newer one can be any that is newer than the older one.
  const newer = dialog.getByRole<HTMLSelectElement>("combobox", { name: "Neuere Fassung" });
  expect(newer.options).toHaveLength(2);
  await user.selectOptions(newer, newer.options[1] as HTMLOptionElement);
  await dialog.findByText("das Licht");
  expect(dialog.queryByText(/dann scannen/)).toBeNull();
  expect(dialog.queryByRole("button", { name: "Ältere Fassung wieder vorschlagen" })).toBeNull();
});

test("an earlier one is proposed again, with today's text as the one it replaces", async () => {
  const { user, card, sent, startSession } = await open("keyuser");
  await user.click(
    card.getAllByRole("button", { name: /mit der aktuellen vergleichen/ })[0] as HTMLElement,
  );
  await user.click(
    await screen.findByRole("button", { name: "Ältere Fassung wieder vorschlagen" }),
  );
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  // Not in the name of somebody who signed in in another tab meanwhile.
  const mine = session({ role: "keyuser", departments: ["org:lager"] });
  startSession({ ...mine, user: { id: "u-kim", displayName: "Kim" } });
  await user.click(dialog.getByRole("button", { name: "Speichern und freigeben" }));
  expect((await dialog.findByRole("alert")).textContent).toMatch(/eine andere Person angemeldet/);
  startSession(mine);
  await user.click(dialog.getByRole("button", { name: "Als Vorschlag speichern" }));
  await dialog.findByText("Vorschlag gesendet");
  expect(sent).toMatchObject([
    {
      title: expect.stringMatching(/^Text von „Scannen“: wieder die Fassung vom 27\.12\.2026/),
      baseCommit: NOW,
      changes: { upsert: [{ path: FILE, content: TEXTS[MIDDLE] }], delete: [] },
    },
  ]);
});

test("before an earlier one goes out it says how many of its pictures are no longer there", async () => {
  const picture = (digit: string, state: DocumentPicture["state"]) =>
    ({ hash: digit.repeat(64), state }) as DocumentPicture;
  const pictures = [picture("a", "stored"), picture("b", "removed"), picture("c", "missing")];
  const { user, card } = await open("keyuser", VERSIONS, true, pictures);
  await user.click(
    card.getAllByRole("button", { name: /mit der aktuellen vergleichen/ })[0] as HTMLElement,
  );
  await user.click(
    await screen.findByRole("button", { name: "Ältere Fassung wieder vorschlagen" }),
  );
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  expect(dialog.getByText(/^2 Bilder dieser Fassung gibt es nicht mehr\./)).toBeDefined();
});
