// The writing page (#568) on a small workspace whose stored state changes under it, for the tests of what happens then:
// `document-draft.test.tsx` and `write-document-states.test.tsx`. Its saves are text alone, so no plan is needed.
import type { PreviewEditsRequest } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { diff, documentFileOf } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { expect } from "vitest";
import type { Drafts } from "../src/lib/drafts";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";
import { previewSettled } from "./settle";

export const COMMIT = "2".repeat(40);
export const SCAN = "departments/lager/anleitungen/scan.md";
const GUIDE = "catalog/anleitungen/neustart.md";
const LAGER = "departments/lager/lager.c4v";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/systems.c4v",
    `system erp "ERP" {
  category erp
}
document neustart "Neustart" {
  kind system_guide
  file "anleitungen/neustart.md"
  describes erp
}
`,
  ],
  [
    LAGER,
    `department lager "Lager" {
  process annehmen "Ware annehmen" {}
  document scan "Ware scannen" {
    kind work_instruction
    file "anleitungen/scan.md"
    describes annehmen
  }
  document regeln "Lagerregeln" {
    kind work_instruction
    url "https://a.example/regeln"
  }
}
`,
  ],
]);
/** The person who writes, and the document they write. */
export const USER = session().user.id;
export const KEY = "document:lager.scan";

const compiled = (files: ReadonlyMap<string, string>) =>
  compile(files, [documentFileOf(SCAN, "x\n"), documentFileOf(GUIDE, "x\n")]);
const result = await compiled(FILES);
const without = new Map(FILES).set(
  LAGER,
  (FILES.get(LAGER) as string).replace(/ {2}document scan [\s\S]*?\n {2}\}\n/, ""),
);
const resultWithout = await compiled(without);

export const editPage = (key: string, ref = "main") =>
  `/r/${encodeURIComponent(ref)}/e/documents/${encodeURIComponent(key)}/edit`;

/** The server: `at.text` is the stored text of the document, `at.deleted` takes the document away. */
export function writingServer(text: string) {
  const at = { text, deleted: false };
  const sent: { readonly url: string; readonly body: unknown }[] = [];
  /** Which documents' texts were asked for. */
  const read: string[] = [];
  const routes = async ({ method, url, body }: ApiRequest): Promise<Response | undefined> => {
    const asked = /^\/api\/v1\/refs\/[^/]+\/documents\/([^/]+)$/.exec(url);
    if (asked !== null) {
      const key = decodeURIComponent(asked[1] ?? "");
      read.push(key);
      return json(200, {
        document: key,
        commit: COMMIT,
        text: key === KEY ? at.text : "x\n",
        pictures: [],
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
    }
    if (at.deleted && url === "/api/v1/refs/main/model") {
      const { model, stepSequences, bpmnCoverage } = resultWithout;
      return json(200, { commit: "4".repeat(40), model, stepSequences, bpmnCoverage });
    }
    if (method !== "POST" || url.startsWith("/api/v1/auth/")) return undefined;
    if (url.endsWith("/edits/preview")) {
      const applied = await applyOperations(FILES, (body as PreviewEditsRequest).operations, {
        documents: [documentFileOf(SCAN, at.text), documentFileOf(GUIDE, "x\n")],
      });
      if (!applied.ok) throw new Error(JSON.stringify(applied));
      return json(200, {
        baseCommit: COMMIT,
        planHash: applied.planHash,
        files: [...applied.files.keys()].map((path) => ({ path, change: "modified" })),
        changes: diff(result.model, applied.result.model, {}),
        renamedKeys: {},
        introduced: [...applied.introduced],
        resolved: [...applied.resolved],
        names: {},
        parents: {},
        steps: {},
        summaries: [...applied.summaries],
        canSubmit: true,
      });
    }
    sent.push({ url, body });
    return json(url.endsWith("/commits") ? 201 : 200, {
      ref: "main",
      commit: "3".repeat(40),
      ...(url.endsWith("/commits") ? { files: [] } : { parent: COMMIT }),
    });
  };
  return { at, sent, read, routes };
}

/** Opens a page of the workspace; an Expert, who saves without a proposal, unless `who` says otherwise. */
export function openWriting(
  url: string,
  { routes }: Pick<ReturnType<typeof writingServer>, "routes">,
  options: { readonly drafts?: Drafts; readonly who?: Parameters<typeof session>[0] } = {},
) {
  return renderApp({
    url,
    session: session({ role: "expert", ...options.who }),
    refs: [...REFS, refInfo("snapshot/alt", "snapshot")],
    workspace: {
      result,
      files: FILES,
      commit: COMMIT,
      documents: new Map([
        [SCAN, "x\n"],
        [GUIDE, "x\n"],
      ]),
    },
    routes,
    ...(options.drafts === undefined ? {} : { drafts: options.drafts }),
  });
}
export type App = Awaited<ReturnType<typeof openWriting>>;

/** What happens when the page asks the server again, as after a while away. */
export const askAgain = ({ queryClient }: App) =>
  act(() => queryClient.invalidateQueries({ queryKey: ["ref", "main"] }));

/** The Markdown view, and what stands in it. */
export async function markdownField({ user }: App): Promise<HTMLTextAreaElement> {
  await user.click(await screen.findByRole("button", { name: "Markdown" }));
  return screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Markdown" });
}

export const saveButton = () =>
  screen.getAllByRole<HTMLButtonElement>("button", { name: "Speichern …" })[0] as HTMLButtonElement;

/** Why it cannot be saved, as it stands beside the button; `undefined` when it can. */
export const whyNot = () => {
  const button = saveButton();
  const reason = document.getElementById(button.getAttribute("aria-describedby") ?? "");
  expect(button.disabled).toBe(reason !== null);
  return reason?.textContent ?? undefined;
};

/** Saves on the version as an Expert does. */
export async function save({ user }: App): Promise<void> {
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  await user.click(saveButton());
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  await previewSettled();
  await user.click(dialog.getByRole("button", { name: "Speichern" }));
  await dialog.findByText("Gespeichert");
}

/** jsdom lays nothing out, and the visual editor asks where the cursor is and scrolls there; returns what ends it. */
export function withoutLayout(): () => void {
  const rects = Range.prototype.getClientRects;
  const { scrollBy } = window;
  Range.prototype.getClientRects = () => [new DOMRect(0, 0, 1, 1)] as unknown as DOMRectList;
  window.scrollBy = () => {};
  return () => {
    Range.prototype.getClientRects = rects;
    window.scrollBy = scrollBy;
  };
}
