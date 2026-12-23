// „Prozess löschen“ (#264): what still names a process (pure, on a small workspace and the golden
// example), who gets Weitere Aktionen · „Prozess löschen“ on the process page, and the dialog through to
// one proposal with `removeProcess`: the own department's references along by default, unchecked
// without them, another department's listed with that department.
import type {
  CommitEditsRequest,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { type CompileResult, compile, summarizeOperation } from "@c4visual/engine";
import type { OrgKey, RemoveProcess } from "@c4visual/model";
import { act, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, test } from "vitest";
import {
  removeProcessOperation,
  removeProcessView,
} from "../src/features/process-journey/remove-process";
import { compiledExample } from "./example";
import { type ApiRequest, currentPath, json, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { holds, previewSettled, shown } from "./settle";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/capabilities.c4v", 'capability angebote "Angebote erstellen"\n'],
  [
    VERTRIEB,
    [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot" {',
      "    triggers testprozess",
      '    step bauen "Bauen"',
      '    step pruefen "Prüfen lassen" { calls testprozess }',
      '    step nachpruefen "Nachprüfen lassen" { calls testprozess }',
      "  }",
      '  process testprozess "Testprozess" {',
      "    capabilities angebote",
      '    step pruefen "Prüfen" { calls testprozess }',
      "  }",
      '  process auftrag "Auftrag" {',
      "    notTriggers testprozess",
      '    step erfassen "Erfassen"',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/logistik/logistik.c4v",
    [
      'department logistik "Logistik" {',
      '  process versand "Versand" {',
      "    triggers testprozess",
      '    step planen "Planen"',
      "  }",
      '  process alt "Alter Versand" {',
      '    properties { lifecycle "end_of_life" }',
      '    step packen "Packen" { calls testprozess }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);
const COMMIT = "2222222222222222222222222222222222222222";

let small: CompileResult;
beforeAll(async () => {
  small = await compile(FILES);
});

describe("removeProcessView", () => {
  test("the own department's references, another department's, and what ends", () => {
    const view = removeProcessView(small.model, "process:testprozess");
    expect(view?.departmentName).toBe("Vertrieb");
    expect(view?.own).toEqual([
      { key: "process:angebot", name: "Angebot", kind: "triggers" },
      // One entry per calling step (`calls`, #489); the process's own call goes with it.
      {
        key: "process:angebot",
        name: "Angebot",
        kind: "calls",
        step: "pruefen",
        stepName: "Prüfen lassen",
      },
      {
        key: "process:angebot",
        name: "Angebot",
        kind: "calls",
        step: "nachpruefen",
        stepName: "Nachprüfen lassen",
      },
      { key: "process:auftrag", name: "Auftrag", kind: "notTriggers" },
    ]);
    expect(view?.others).toEqual([
      {
        department: "org:logistik",
        departmentName: "Logistik",
        references: [
          // An archived caller's reference breaks too, though „Genutzt von“ leaves it out.
          {
            key: "process:alt",
            name: "Alter Versand",
            kind: "calls",
            step: "packen",
            stepName: "Packen",
          },
          { key: "process:versand", name: "Versand", kind: "triggers" },
        ],
      },
    ]);
    expect(view?.capabilities).toEqual(["Angebote erstellen"]);
    expect(view?.bpmnFile).toBeUndefined();
    expect(removeProcessView(small.model, "process:fehlt")).toBeUndefined();
  });

  test("the golden example: o2c with its diagram and place, plan_to_produce named by two departments", async () => {
    const { model } = await compiledExample();
    const o2c = removeProcessView(model, "process:o2c");
    expect([o2c?.own, o2c?.others]).toEqual([[], []]);
    expect(o2c?.bpmnFile).toBe("departments/vertrieb/processes/order-to-cash.bpmn");
    expect(o2c?.places.map((place) => place.stageName)).toEqual(["Auftrag"]);
    const plan = removeProcessView(model, "process:plan_to_produce");
    expect(plan?.others.map((other) => other.departmentName)).toEqual(["Einkauf", "Vertrieb"]);
  });

  test("the operation carries removeReferences only when asked", () => {
    expect(removeProcessOperation("process:x", false)).toEqual({
      op: "removeProcess",
      process: "process:x",
    });
    expect(removeProcessOperation("process:x", true)).toEqual({
      op: "removeProcess",
      process: "process:x",
      removeReferences: true,
    });
  });
});

/** The server's preview of the delete (the gate passes). */
function removePreview(operation: RemoveProcess): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-264",
    files: [{ path: VERTRIEB, change: "modified" }],
    changes: {
      added: [],
      removed: [
        {
          key: "process:testprozess",
          kind: "process",
          department: "org:vertrieb",
        } as EditPreview["changes"]["removed"][number],
      ],
      changed: [],
    },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: { "process:testprozess": "Testprozess", "org:vertrieb": "Vertrieb" },
    parents: {},
    steps: {},
    summaries: [summarizeOperation(operation)],
    canSubmit: true,
  };
}

function recording() {
  const previews: PreviewEditsRequest[] = [];
  const proposals: CreateOperationsProposalRequest[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    if (request.method !== "POST") return undefined;
    if (request.url === "/api/v1/refs/main/edits/preview") {
      const body = request.body as PreviewEditsRequest;
      previews.push(body);
      return json(200, removePreview(body.operations[0] as RemoveProcess));
    }
    if (request.url === "/api/v1/proposals") {
      proposals.push(request.body as CreateOperationsProposalRequest);
      return json(201, proposal(41, { origin: "form" }));
    }
    return undefined;
  };
  return { previews, proposals, routes };
}

function renderProcess(options: {
  readonly role: "viewer" | "keyuser" | "expert";
  readonly department?: OrgKey;
  readonly routes?: (request: ApiRequest) => Response | undefined;
}) {
  return renderApp({
    url: "/r/main/process/testprozess",
    session: session({
      role: options.role,
      departments: [options.department ?? "org:vertrieb"],
    }),
    workspace: { result: small, files: FILES, commit: COMMIT },
    ...(options.routes === undefined ? {} : { routes: options.routes }),
  });
}

async function heading() {
  await shown(() => screen.queryByRole("heading", { level: 1, name: /Testprozess/ }));
}

describe("Weitere Aktionen · „Prozess löschen“", () => {
  test("only who may change the process gets the menu", async () => {
    for (const [role, department] of [
      ["viewer", "org:vertrieb"],
      ["keyuser", "org:logistik"],
    ] as const) {
      const app = await renderProcess({ role, department });
      await heading();
      expect(screen.queryByRole("button", { name: "Weitere Aktionen" }), role).toBeNull();
      app.unmount();
    }
  });

  test("the dialog closes when the page moves to another process, never acting on it (#427)", async () => {
    const { previews, routes } = recording();
    const { router, user } = await renderProcess({ role: "expert", routes });
    await heading();
    await user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Prozess löschen" }));
    await screen.findByRole("dialog", { name: "Prozess löschen" });
    await act(() =>
      router.navigate({ to: "/r/$ref/process/$id", params: { ref: "main", id: "angebot" } }),
    );
    await shown(() => screen.queryByRole("heading", { level: 1, name: /Angebot/ }));
    expect(screen.queryByRole("dialog", { name: "Prozess löschen" })).toBeNull();
    // No preview was ever asked for the other process.
    expect(previews.every((body) => JSON.stringify(body).includes("process:testprozess"))).toBe(
      true,
    );
  });

  test("a KeyUser sees the references and proposes the delete with the own ones", async () => {
    const { previews, proposals, routes } = recording();
    const { user } = await renderProcess({ role: "keyuser", routes });
    await heading();
    await user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Prozess löschen" }));
    const dialog = await screen.findByRole("dialog", { name: "Prozess löschen" });
    expect(dialog.textContent).toContain(
      "„Testprozess“ wird mit seinen Schritten, Lanes und Verknüpfungen aus Vertrieb gelöscht.",
    );
    expect(dialog.textContent).toContain("„Angebot“ nennt ihn als Nachfolger");
    expect(dialog.textContent).toContain("„Auftrag“ hat die Übergabe an ihn abgelehnt");
    const own = dialog.querySelector('[data-references="own"]');
    expect(own?.textContent).toContain("„Angebot“ verknüpft ihn im Schritt „Prüfen lassen“");
    expect(own?.textContent).toContain("„Angebot“ verknüpft ihn im Schritt „Nachprüfen lassen“");
    expect(dialog.querySelector('[data-references="other"]')?.textContent).toContain(
      "„Alter Versand“ verknüpft ihn im Schritt „Packen“",
    );
    expect(dialog.textContent).toContain(
      "Logistik entfernt diese Verweise selbst. Solange sie stehen, lässt sich der Prozess nicht löschen.",
    );
    expect(dialog.textContent).toContain(
      "Er unterstützt danach keine Fähigkeit mehr: Angebote erstellen.",
    );
    const checkbox = within(dialog).getByRole("checkbox", {
      name: /^Diese Verweise in Vertrieb mitlöschen/,
    });
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    await previewSettled();
    expect(previews.at(-1)?.operations).toEqual([
      { op: "removeProcess", process: "process:testprozess", removeReferences: true },
    ]);
    // Unchecked, the preview asks for the delete alone.
    await user.click(checkbox);
    await holds(
      () =>
        previews.at(-1)?.operations[0] !== undefined &&
        !("removeReferences" in (previews.at(-1)?.operations[0] ?? {})),
    );
    await user.click(checkbox);
    await previewSettled();
    expect(
      within(dialog).getByText(
        "Prozess Testprozess löschen, mit den Verweisen der eigenen Abteilung auf ihn",
      ),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
    await holds(() => proposals.length === 1);
    expect(proposals[0]?.operations).toEqual([
      { op: "removeProcess", process: "process:testprozess", removeReferences: true },
    ]);
    expect(dialog.querySelector(".border-t")).not.toBeNull();
  });

  test("a process named only by a step's call is deleted with that call (#488)", async () => {
    const files = new Map([
      ...FILES,
      [
        VERTRIEB,
        [
          'department vertrieb "Vertrieb" {',
          '  process angebot "Angebot" {',
          '    step pruefen "Prüfen lassen" { calls testprozess }',
          "  }",
          '  process testprozess "Testprozess" {}',
          "}",
          "",
        ].join("\n"),
      ] as const,
    ]);
    const { previews, routes } = recording();
    const { user } = await renderApp({
      url: "/r/main/process/testprozess",
      session: session({ role: "expert", departments: [] }),
      workspace: { result: await compile(files), files, commit: COMMIT },
      routes,
    });
    await heading();
    await user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Prozess löschen" }));
    const dialog = await screen.findByRole("dialog", { name: "Prozess löschen" });
    expect(
      within(dialog).getByRole("checkbox", { name: /^Diese Verweise in Vertrieb mitlöschen/ }),
    ).toBeTruthy();
    await previewSettled();
    expect(previews.at(-1)?.operations).toEqual([
      { op: "removeProcess", process: "process:testprozess", removeReferences: true },
    ]);
  });

  test("an Expert saves it directly (or sends a proposal); closing goes to the list", async () => {
    const { routes: previews } = recording();
    const commits: CommitEditsRequest[] = [];
    const routes = (request: ApiRequest): Response | undefined => {
      if (request.method === "POST" && request.url === "/api/v1/refs/main/edits") {
        commits.push(request.body as CommitEditsRequest);
        return json(200, { ref: "main", commit: "3".repeat(40), parent: BASE_COMMIT });
      }
      return previews(request);
    };
    const { user, router } = await renderProcess({ role: "expert", routes });
    await heading();
    await user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Prozess löschen" }));
    const dialog = await screen.findByRole("dialog", { name: "Prozess löschen" });
    await previewSettled();
    expect(within(dialog).getByRole("button", { name: /Vorschlag/ })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    expect(commits[0]).toMatchObject({
      operations: [{ op: "removeProcess", process: "process:testprozess", removeReferences: true }],
      planHash: "planhash-264",
    });
    // Saved: the dialog says so, and closing goes to the process list (the process is gone here).
    await shown(() => within(dialog).queryByRole("status"));
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await holds(() => currentPath(router) === "/r/main/process");
  });
});
