// What a removed process does to its documents, and „Vorhandenes Dokument verknüpfen“ (#562): the question that has
// no default answer, the short form from each of its three places, and who sees it. The answers of the server are
// the engine's own plans.
import type {
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { applyOperations, type CompileResult, compile } from "@c4visual/engine";
import { diff, documentFileOf, type EditOperation, type StepSequences } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, test } from "vitest";
import {
  documentAddress,
  linkDocumentOperation,
  processChoices,
  stepChoices,
} from "../src/features/documents/link-document";
import { saveAudience } from "../src/preferences/audience";
import { type ApiRequest, json, pasteInto, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { holds, previewSettled } from "./settle";

const LAGER = "departments/lager/lager.c4v";
const FILES: ReadonlyMap<string, string> = new Map([
  // Lager has no work instruction of its own: only „Immer“ warns it (ADR-0050).
  ["c4visual.json", '{ "dslVersion": "0", "workInstructionWarnings": { "company": "always" } }\n'],
  [
    "catalog/organization.c4v",
    'company muster "Muster GmbH" {\n}\nvalueStream auftrag "Auftrag" {\n  stage eingang "Eingang"\n}\n',
  ],
  [
    LAGER,
    `department lager "Lager" {
  role lagerist "Lagerist/in"
  process annehmen "Ware annehmen" {
    stage auftrag.eingang
    step scannen "Scannen" { role lagerist }
    step buchen "Buchen" { role lagerist }
  }
  process einlagern "Ware einlagern" {
    step suchen "Platz suchen" { role lagerist }
  }
  process alt "Alter Ablauf" {
    properties { lifecycle "end_of_life" }
  }
  document test "Test der Annahme" {
    kind test_case
    file "test.md"
    describes annehmen
  }
  document beides "Regeln im Lager" {
    kind test_case
    url "https://dms.example/9"
    describes annehmen step "buchen"
    describes einlagern
  }
}
`,
  ],
  [
    "departments/zoll/zoll.c4v",
    'department zoll "Zoll" {\n  process verzollen "Verzollen" { step a "A" { manual } }\n}\n',
  ],
]);
const documents = [documentFileOf("departments/lager/test.md", "x\n")];
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES, documents);
});

/** A server that plans with the engine and keeps what was asked and sent. */
function planning() {
  const previews: (readonly EditOperation[])[] = [];
  const proposals: CreateOperationsProposalRequest[] = [];
  const routes = async (request: ApiRequest): Promise<Response | undefined> => {
    if (request.method !== "POST") return undefined;
    if (request.url === "/api/v1/refs/main/edits/preview") {
      const { operations } = request.body as PreviewEditsRequest;
      previews.push(operations);
      const applied = await applyOperations(FILES, operations, { documents });
      if (!applied.ok) {
        return json(422, {
          code: "invalid_edit",
          message: "refused",
          details: { index: applied.index, ...applied.failure },
        });
      }
      const preview: EditPreview = {
        baseCommit: BASE_COMMIT,
        planHash: applied.planHash,
        files: [
          ...[...applied.files.keys()].map((path) => ({ path, change: "modified" as const })),
          ...applied.deleted.map((path) => ({ path, change: "deleted" as const })),
        ],
        changes: diff(result.model, applied.result.model, {}),
        renamedKeys: {},
        introduced: [...applied.introduced],
        resolved: [...applied.resolved],
        names: {},
        parents: {},
        steps: {},
        summaries: [...applied.summaries],
        canSubmit: true,
      };
      return json(200, preview);
    }
    if (request.url === "/api/v1/proposals") {
      proposals.push(request.body as CreateOperationsProposalRequest);
      return json(201, proposal(41, { origin: "form" }));
    }
    return undefined;
  };
  return { previews, proposals, routes };
}

const open = (
  url: string,
  routes: ReturnType<typeof planning>["routes"],
  role: "viewer" | "keyuser" | "expert" = "keyuser",
  department: `org:${string}` = "org:lager",
) =>
  renderApp({
    url,
    session: session({ role, departments: role === "keyuser" ? [department] : [] }),
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    routes,
  });

describe("deleting a process that a document describes", () => {
  test("asks about each document that would describe nothing, and sends the answer", async () => {
    const { previews, proposals, routes } = planning();
    const { user } = await open("/r/main/process/annehmen", routes);
    await user.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Prozess löschen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Prozess löschen" }));
    // Every document whose line goes is named, also the one that keeps another.
    expect(
      dialog.getByText("Die Zuordnung dieser Dokumente: Regeln im Lager, Test der Annahme"),
    ).toBeDefined();
    const question = within(
      await dialog.findByRole("region", { name: "Dokumente ohne Zuordnung" }),
    );
    expect(question.getAllByRole("group")).toHaveLength(1);
    const choices = question.getAllByRole<HTMLInputElement>("radio");
    expect(choices.map(({ checked }) => checked)).toEqual([false, false]);
    const send = dialog.getByRole<HTMLButtonElement>("button", { name: "Vorschlag senden" });
    expect(send.disabled).toBe(true);
    expect(dialog.getByText("Erst über die Dokumente entscheiden")).toBeDefined();
    // The refusal behind the question is no error to read.
    expect(dialog.queryByRole("alert")).toBeNull();

    await user.click(question.getByRole("radio", { name: "Löschen" }));
    await holds(() => "removeDocuments" in (previews.at(-1)?.[0] ?? {}));
    await previewSettled();
    expect(dialog.getByText(/wird gelöscht: Test der Annahme/)).toBeDefined();
    await user.click(question.getByRole("radio", { name: "Für die Abteilung behalten" }));
    await holds(() => "keepDocuments" in (previews.at(-1)?.[0] ?? {}));
    await previewSettled();
    await user.click(send);
    await holds(() => proposals.length === 1);
    expect(proposals[0]?.operations).toEqual([
      { op: "removeProcess", process: "process:annehmen", keepDocuments: ["document:lager.test"] },
    ]);
  });

  test("asks nothing when every document keeps a line", async () => {
    const { proposals, routes } = planning();
    const { user } = await open("/r/main/process/einlagern", routes);
    await user.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Prozess löschen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Prozess löschen" }));
    await previewSettled();
    expect(dialog.queryByRole("region", { name: "Dokumente ohne Zuordnung" })).toBeNull();
    await user.click(dialog.getByRole("button", { name: "Vorschlag senden" }));
    await holds(() => proposals.length === 1);
    expect(proposals[0]?.operations).toEqual([
      { op: "removeProcess", process: "process:einlagern" },
    ]);
  });
});

describe("what the short form offers and sends", () => {
  test("only an address a browser opens as a page", () => {
    expect(documentAddress("  https://dms.example/a?b=1 ")).toBe("https://dms.example/a?b=1");
    expect(documentAddress("https://dms.example/Ware annehmen.pdf")).toBe(
      "https://dms.example/Ware%20annehmen.pdf",
    );
    for (const text of [
      "",
      "dms.example/a",
      "javascript:alert(1)",
      "file:///c:/a.docx",
      "https://a b",
      "https://",
    ]) {
      expect(documentAddress(text), text).toBeUndefined();
    }
  });

  test("the processes in use of the departments one may change, and drawn tasks as steps", () => {
    const choices = processChoices(result.model, (key) => key === "org:lager", "de");
    expect(
      choices.map(({ name, processes }) => [name, ...processes.map((one) => one.name)]),
    ).toEqual([["Lager", "Ware annehmen", "Ware einlagern"]]);
    const process = result.model.elements["process:annehmen"];
    if (process?.kind !== "process") throw new Error("no process");
    const drawn: StepSequences = {
      "process:annehmen": { order: ["buchen", "Task_1", "scannen"], tasks: { Task_1: "" } },
    };
    expect(stepChoices(process, drawn)).toEqual([
      { id: "buchen", name: "Buchen" },
      { id: "Task_1", name: "Task_1" },
      { id: "scannen", name: "Scannen" },
    ]);
    const value = {
      name: " X ",
      kind: "test_case",
      process: "process:annehmen",
      step: "",
      url: "https://a.example",
    } as const;
    expect(linkDocumentOperation(result.model, value)).toMatchObject({
      name: "X",
      describes: [{ target: "process:annehmen" }],
    });
    expect(linkDocumentOperation(result.model, { ...value, url: "a.example" })).toBeUndefined();
  });
});

describe("„Vorhandenes Dokument verknüpfen“", () => {
  const LABEL = "Vorhandenes Dokument verknüpfen";

  test("from the warning in Mein Bereich, with the process filled in, to a proposal", async () => {
    const { proposals, routes } = planning();
    const { user } = await open("/r/main/my-area", routes);
    const findings = within(await screen.findByRole("region", { name: "Zu prüfen" }));
    await user.click(findings.getByRole("button", { name: LABEL }));
    const dialog = within(await screen.findByRole("dialog", { name: LABEL }));
    const send = dialog.getByRole<HTMLButtonElement>("button", { name: "Vorschlag senden" });
    expect(send.disabled).toBe(true);
    expect(dialog.getByText("Erst alle Felder ausfüllen")).toBeDefined();
    expect(dialog.getByLabelText<HTMLSelectElement>("Prozess").value).toBe("process:annehmen");
    await pasteInto(user, dialog.getByLabelText("Name"), "Ware scannen");
    await pasteInto(user, dialog.getByLabelText("Adresse im anderen System"), "dms.example/7");
    await user.selectOptions(dialog.getByLabelText("Schritt"), "Scannen");
    expect(dialog.getByText(/Die Adresse beginnt mit/)).toBeDefined();
    await user.clear(dialog.getByLabelText("Adresse im anderen System"));
    await pasteInto(
      user,
      dialog.getByLabelText("Adresse im anderen System"),
      "https://dms.example/7",
    );
    await previewSettled();
    expect(
      dialog.getByText("Dokument „Ware scannen“ (Arbeitsanweisung) für Ware annehmen anlegen"),
    ).toBeDefined();
    await user.click(send);
    await holds(() => proposals.length === 1);
    expect(proposals[0]?.operations).toEqual([
      {
        op: "addDocument",
        department: "org:lager",
        name: "Ware scannen",
        kind: "work_instruction",
        url: "https://dms.example/7",
        describes: [{ target: "process:annehmen", step: "scannen" }],
      },
    ]);
  });

  test("an Expert's save takes the warning away, and the dialog stays to say so", async () => {
    const linked = new Map(FILES);
    linked.set(
      LAGER,
      (FILES.get(LAGER) ?? "").replace(
        "  document test ",
        '  document scannen "Ware scannen" {\n    kind work_instruction\n    url "https://dms.example/7"\n    describes annehmen\n  }\n  document test ',
      ),
    );
    const after = await compile(linked, documents);
    const workspace = { result, files: FILES, commit: "2".repeat(40) } as {
      result: CompileResult;
      files: ReadonlyMap<string, string>;
      commit: string;
    };
    const { routes } = planning();
    const { user } = await renderApp({
      url: "/r/main/my-area?department=org%3Alager",
      session: session({ role: "expert" }),
      workspace,
      routes: async (request) => {
        if (request.method === "POST" && request.url === "/api/v1/refs/main/edits") {
          Object.assign(workspace, { result: after, files: linked, commit: "3".repeat(40) });
          return json(200, { ref: "main", commit: "3".repeat(40), parent: "2".repeat(40) });
        }
        return routes(request);
      },
    });
    const findings = within(await screen.findByRole("region", { name: "Zu prüfen" }));
    await user.click(await findings.findByRole("button", { name: LABEL }));
    const dialog = within(await screen.findByRole("dialog", { name: LABEL }));
    await pasteInto(user, dialog.getByLabelText("Name"), "Ware scannen");
    await pasteInto(
      user,
      dialog.getByLabelText("Adresse im anderen System"),
      "https://dms.example/7",
    );
    await previewSettled();
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await screen.findByText(/main steht jetzt auf/);
    await holds(() => document.querySelector('[data-code="C4V-DOC-006"]') === null);
    expect(screen.getByText(/main steht jetzt auf/)).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Schließen" }));
    // The button is gone with its warning: the focus stays with the findings.
    expect(document.activeElement?.textContent).toBe("Zu prüfen");
  });

  test("from the page „Anleitungen“: free, or with the process of a card", async () => {
    const { routes } = planning();
    const { user } = await open("/r/main/instructions?list=tests", routes);
    const card = within(await screen.findByRole("region", { name: "Ware einlagern" }));
    await user.click(card.getByRole("button", { name: LABEL }));
    const filled = within(await screen.findByRole("dialog", { name: LABEL }));
    expect(filled.getByLabelText<HTMLSelectElement>("Prozess").value).toBe("process:einlagern");
    await user.keyboard("{Escape}");
    await user.click(screen.getAllByRole("button", { name: LABEL })[0] as HTMLElement);
    const free = within(await screen.findByRole("dialog", { name: LABEL }));
    expect(free.getByLabelText<HTMLSelectElement>("Prozess").value).toBe("");
    // A Key-User gets the processes of the own department only.
    expect(free.queryByRole("option", { name: "Verzollen" })).toBeNull();
  });

  test("from the rail beside a process", async () => {
    const { routes } = planning();
    const { user } = await open("/r/main/process/annehmen", routes, "expert");
    await user.click(await screen.findByRole("button", { name: /Anleitungen aufklappen/ }));
    const tab = screen.queryByRole("tab", { name: /^Anleitungen/ });
    if (tab !== null) await user.click(tab);
    await user.click(await screen.findByRole("button", { name: LABEL }));
    const dialog = within(await screen.findByRole("dialog", { name: LABEL }));
    expect(dialog.getByLabelText<HTMLSelectElement>("Prozess").value).toBe("process:annehmen");
    expect(dialog.getByRole("button", { name: "Speichern" })).toBeDefined();
  });

  test("is not there in Management mode, or for an archived process", async () => {
    const { routes } = planning();
    const expert = session({ role: "expert" });
    saveAudience(expert.user.id, "management");
    const management = await open("/r/main/instructions?list=tests", routes, "expert");
    await screen.findByRole("region", { name: "Ware einlagern" });
    expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
    management.unmount();
    saveAudience(expert.user.id, "expert");
    const { user } = await open("/r/main/instructions?list=tests", routes, "expert");
    await user.click((await screen.findAllByRole("button", { name: LABEL }))[0] as HTMLElement);
    const dialog = within(await screen.findByRole("dialog", { name: LABEL }));
    expect(dialog.queryByRole("option", { name: "Alter Ablauf" })).toBeNull();
    expect(dialog.getByRole("option", { name: "Verzollen" })).toBeDefined();
  });

  test.each([
    ["a viewer", "viewer", "org:lager"],
    ["a Key-User of another department", "keyuser", "org:zoll"],
  ] as const)("is not there for %s at this process", async (_, role, department) => {
    const { routes } = planning();
    await open("/r/main/instructions?list=tests", routes, role, department);
    const card = within(await screen.findByRole("region", { name: "Ware einlagern" }));
    expect(card.queryByRole("button", { name: LABEL })).toBeNull();
  });
});
