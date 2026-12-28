// Who answers for a process (#727): what the process page says, who may change it, and the one operation that goes out.
import type { CreateOperationsProposalRequest, EditPreview } from "@c4visual/api-contract";
import { type CompileResult, compile, summarizeOperation } from "@c4visual/engine";
import type { EditOperation, OrgKey, Process } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { beforeAll, expect, test } from "vitest";
import { ownerOperation, ownersInUse } from "../src/features/process-journey/process-owner";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { holds, previewSettled, shown } from "./settle";

const FILE = "departments/einkauf/einkauf.c4v";
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    FILE,
    `department einkauf "Einkauf" {
  process bestellen "Bestellen" { step a "A" { manual } }
  process mahnen "Mahnen" { properties { business_owner "Leitung Einkauf" } step a "A" { manual } }
  process alt "Alt" { properties { lifecycle "end_of_life" business_owner "Frühere Leitung" } step a "A" { manual } }
}
`,
  ],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});
const processOf = (id: string) => result.model.elements[`process:${id}`] as Process;

test("the operation is one change or none", () => {
  const change = { op: "setProperty", element: "process:bestellen", key: "business_owner" };
  expect(ownerOperation(processOf("bestellen"), " Leitung Einkauf ")).toEqual({
    ...change,
    value: "Leitung Einkauf",
  });
  expect(ownerOperation(processOf("bestellen"), "  ")).toBeUndefined();
  expect(ownerOperation(processOf("mahnen"), "Leitung Einkauf")).toBeUndefined();
  expect(ownerOperation(processOf("mahnen"), "")).toMatchObject({ value: null });
  // What is offered comes from the processes that run.
  expect(ownersInUse(result.model)).toEqual(["Leitung Einkauf"]);
});

function open(
  id: string,
  role: "viewer" | "keyuser" | "expert",
  options: { department?: OrgKey; ref?: string; audience?: "management" } = {},
) {
  const proposals: CreateOperationsProposalRequest[] = [];
  const commits: unknown[] = [];
  const preview = (operation: EditOperation): EditPreview => ({
    ...{ baseCommit: BASE_COMMIT, planHash: "planhash-727" },
    files: [{ path: FILE, change: "modified" }],
    changes: { added: [], removed: [], changed: [] },
    ...{ renamedKeys: {}, introduced: [], resolved: [], parents: {}, steps: {} },
    names: { "process:bestellen": "Bestellen" },
    summaries: [summarizeOperation(operation)],
    canSubmit: true,
  });
  const routes = ({ method, url, body }: ApiRequest): Response | undefined => {
    if (method !== "POST") return undefined;
    if (url.endsWith("/edits/preview"))
      return json(200, preview((body as { operations: EditOperation[] }).operations[0] as never));
    if (url.endsWith("/refs/main/edits")) {
      commits.push(body);
      return json(200, { ref: "main", commit: "3".repeat(40), parent: BASE_COMMIT });
    }
    if (url !== "/api/v1/proposals") return undefined;
    proposals.push(body as CreateOperationsProposalRequest);
    return json(201, proposal(42, { origin: "form" }));
  };
  const app = renderApp({
    url: `/r/${options.ref ?? "main"}/process/${id}`,
    session: session({ role, departments: [options.department ?? "org:einkauf"] }),
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    ...(options.audience === undefined ? {} : { preferences: { audience: options.audience } }),
    routes,
  });
  return { app, proposals, commits };
}
const line = () => shown(() => document.querySelector("[data-process-owner]"));

test("a KeyUser states it for the own department, as a proposal", async () => {
  const { app, proposals } = open("bestellen", "keyuser");
  const { user } = await app;
  const said = await line();
  expect(said.textContent).toContain("Fachlich verantwortlich: nicht angegeben");
  await user.click(within(said as HTMLElement).getByRole("button", { name: /^Angeben/ }));
  const dialog = await screen.findByRole("dialog", { name: "Wer ist fachlich verantwortlich?" });
  expect(dialog.textContent).toContain("kein Name einer Person");
  await user.click(within(dialog).getByRole("combobox", { name: "Rolle oder Funktion" }));
  await user.paste("Leitung Einkauf");
  await previewSettled();
  await shown(() =>
    within(dialog).queryByText(
      "„Leitung Einkauf“ ist künftig für Bestellen fachlich verantwortlich",
    ),
  );
  await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
  await holds(() => proposals.length === 1);
  expect(proposals[0]?.operations).toEqual([
    {
      op: "setProperty",
      element: "process:bestellen",
      key: "business_owner",
      value: "Leitung Einkauf",
    },
  ]);
});

test("an Expert changes it at once; while nothing is changed the button says so", async () => {
  const { app, commits } = open("mahnen", "expert");
  const { user } = await app;
  await user.click(within((await line()) as HTMLElement).getByRole("button", { name: /^Ändern/ }));
  const dialog = await screen.findByRole("dialog", { name: "Wer ist fachlich verantwortlich?" });
  expect(dialog.textContent).toContain("Erst etwas ändern");
  const field = within(dialog).getByRole("combobox", { name: "Rolle oder Funktion" });
  await user.clear(field);
  await previewSettled();
  await shown(() => within(dialog).queryByText(/^Angabe entfernen, wer für/));
  await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
  await holds(() => commits.length === 1);
  expect(commits[0]).toMatchObject({
    operations: [
      { op: "setProperty", element: "process:mahnen", key: "business_owner", value: null },
    ],
  });
});

test("Management mode reads who it is, and nothing about nobody", async () => {
  const named = open("mahnen", "expert", { audience: "management" });
  const first = await named.app;
  const said = (await line()) as HTMLElement;
  expect(said.textContent).toContain("Leitung Einkauf");
  expect(within(said).queryByRole("button")).toBeNull();
  first.unmount();
  await open("bestellen", "expert", { audience: "management" }).app;
  await shown(() => screen.queryByRole("heading", { level: 1, name: /Bestellen/ }));
  expect(document.querySelector("[data-process-owner]")).toBeNull();
});

test("everybody reads it; only who may change the process here gets the button", async () => {
  for (const [id, role, options, text, button] of [
    ["mahnen", "viewer", {}, "Leitung Einkauf", false],
    ["mahnen", "keyuser", { department: "org:vertrieb" }, "Leitung Einkauf", false],
    ["mahnen", "expert", {}, "Leitung Einkauf", true],
    ["mahnen", "expert", { ref: "snapshot%2F2026-q4" }, "Leitung Einkauf", false],
    ["alt", "expert", {}, "Frühere Leitung", false],
  ] as const) {
    const { app } = open(id, role, options);
    const { unmount } = await app;
    const said = (await line()) as HTMLElement;
    expect(said.textContent, `${id} ${role}`).toContain(text);
    expect(within(said).queryByRole("button") !== null, `${id} ${role}`).toBe(button);
    unmount();
  }
});
