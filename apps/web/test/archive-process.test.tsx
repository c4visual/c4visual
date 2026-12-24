// „Prozess archivieren“ and „Wiederherstellen“ (#272): what the dialog shows (pure, on a small
// workspace), Weitere Aktionen · „Prozess archivieren“ on the process page through to one proposal with
// `archiveProcess`, „Prozess wiederherstellen“ on an archived process's page, and the list's
// „Wiederherstellen“ under the filter „Archiviert“ for who may change the department's processes.
import type {
  CommitEditsRequest,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { type CompileResult, compile, summarizeOperation } from "@c4visual/engine";
import type { EditOperation, OrgKey } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, test } from "vitest";
import {
  archiveOperation,
  archiveProcessView,
} from "../src/features/process-journey/archive-process";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { holds, previewSettled, shown } from "./settle";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  // A value stream, so the process page shows „Vorher / Nachher“.
  [
    "catalog/value-streams.c4v",
    'valueStream o2c "Order-to-Cash" {\n  stage auftrag "Auftrag"\n}\n',
  ],
  [
    VERTRIEB,
    [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot" {',
      "    triggers fax",
      '    step bauen "Bauen" { calls fax }',
      '    step senden "Senden" { calls fax }',
      "  }",
      '  process fax "Auftrag per Fax" {',
      '    step abtippen "Abtippen" { manual }',
      "  }",
      '  process alt "Alter Auftrag" {',
      '    properties { lifecycle "end_of_life" }',
      '    step erfassen "Erfassen" { calls fax }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/logistik/logistik.c4v",
    'department logistik "Logistik" {\n  process versand "Versand" {\n    step a "A" { calls fax }\n  }\n}\n',
  ],
]);
const COMMIT = "2222222222222222222222222222222222222222";

let small: CompileResult;
beforeAll(async () => {
  small = await compile(FILES);
});

describe("archiveProcessView", () => {
  test("the department, whether it is archived, and the active processes that follow on it", () => {
    expect(archiveProcessView(small.model, "process:fax")).toMatchObject({
      departmentName: "Vertrieb",
      archived: false,
      followedBy: ["Angebot"],
      // Each active caller once, of every department; the archived one gets no warning (#489).
      calledBy: ["Angebot", "Versand"],
    });
    expect(archiveProcessView(small.model, "process:alt")).toMatchObject({
      archived: true,
      followedBy: [],
      calledBy: [],
    });
    expect(archiveProcessView(small.model, "process:fehlt")).toBeUndefined();
    expect(archiveOperation("process:x", false)).toEqual({
      op: "archiveProcess",
      process: "process:x",
    });
    expect(archiveOperation("process:x", true)).toEqual({
      op: "restoreProcess",
      process: "process:x",
    });
  });
});

/** The server's preview (the gate passes). */
function preview(operation: EditOperation): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-272",
    files: [{ path: VERTRIEB, change: "modified" }],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: {
      "process:fax": "Auftrag per Fax",
      "process:alt": "Alter Auftrag",
      "org:vertrieb": "Vertrieb",
    },
    parents: {},
    steps: {},
    summaries: [summarizeOperation(operation)],
    canSubmit: true,
  };
}

function recording() {
  const previews: PreviewEditsRequest[] = [];
  const proposals: CreateOperationsProposalRequest[] = [];
  const commits: CommitEditsRequest[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    if (request.method !== "POST") return undefined;
    if (request.url === "/api/v1/refs/main/edits/preview") {
      const body = request.body as PreviewEditsRequest;
      previews.push(body);
      return json(200, preview(body.operations[0] as EditOperation));
    }
    if (request.url === "/api/v1/proposals") {
      proposals.push(request.body as CreateOperationsProposalRequest);
      return json(201, proposal(42, { origin: "form" }));
    }
    if (request.url === "/api/v1/refs/main/edits") {
      commits.push(request.body as CommitEditsRequest);
      return json(200, { ref: "main", commit: "3".repeat(40), parent: BASE_COMMIT });
    }
    return undefined;
  };
  return { previews, proposals, commits, routes };
}

function render(options: {
  readonly url: string;
  readonly role: "viewer" | "keyuser" | "expert";
  readonly department?: OrgKey;
  readonly routes?: (request: ApiRequest) => Response | undefined;
}) {
  return renderApp({
    url: options.url,
    session: session({ role: options.role, departments: [options.department ?? "org:vertrieb"] }),
    workspace: { result: small, files: FILES, commit: COMMIT },
    ...(options.routes === undefined ? {} : { routes: options.routes }),
  });
}

describe("the focus after a dialog of the menu", () => {
  test("Escape and Abbrechen return it to Weitere Aktionen, which opened the menu", async () => {
    const { routes } = recording();
    const { user } = await render({ url: "/r/main/process/fax", role: "keyuser", routes });
    const menu = await shown(() => screen.queryByRole("button", { name: "Weitere Aktionen" }));
    for (const name of ["Prozess archivieren", "Prozess löschen"]) {
      for (const close of ["Escape", "Abbrechen"]) {
        menu.focus();
        await user.keyboard("{Enter}");
        (await screen.findByRole("menuitem", { name })).focus();
        await user.keyboard("{Enter}");
        const dialog = await screen.findByRole("dialog", { name });
        if (close === "Escape") await user.keyboard("{Escape}");
        else await user.click(within(dialog).getByRole("button", { name: close }));
        await shown(() => (screen.queryByRole("dialog") === null ? true : null));
        await shown(() => (document.activeElement === menu ? true : null));
      }
    }
    await previewSettled();
  });
});

describe("Weitere Aktionen · „Prozess archivieren“", () => {
  test("a KeyUser archives the own process as a proposal; who follows on it is named", async () => {
    const { previews, proposals, routes } = recording();
    const { user } = await render({ url: "/r/main/process/fax", role: "keyuser", routes });
    await shown(() => screen.queryByRole("heading", { level: 1, name: /Auftrag per Fax/ }));
    await user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Prozess archivieren" }));
    const dialog = await screen.findByRole("dialog", { name: "Prozess archivieren" });
    expect(dialog.textContent).toContain(
      "„Auftrag per Fax“ aus Vertrieb wird archiviert: Die Abteilung führt ihn nicht mehr aus.",
    );
    expect(dialog.textContent).toContain(
      "Diese Prozesse nennen ihn noch als Nachfolger und bekommen danach einen Hinweis: Angebot.",
    );
    expect(dialog.querySelector("[data-called-by]")?.textContent).toBe(
      "Diese Prozesse sind in einem Schritt mit ihm verknüpft und bekommen danach eine Warnung: Angebot, Versand.",
    );
    await previewSettled();
    expect(previews.at(-1)?.operations).toEqual([{ op: "archiveProcess", process: "process:fax" }]);
    expect(within(dialog).getByText("Prozess Auftrag per Fax archivieren")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
    await holds(() => proposals.length === 1);
    expect(proposals[0]?.operations).toEqual([{ op: "archiveProcess", process: "process:fax" }]);
    expect(dialog.querySelector(".border-t")).not.toBeNull();
  });

  test("an archived process's page says so; an Expert restores it from the menu", async () => {
    const { commits, routes } = recording();
    const { user, queryClient } = await render({
      url: "/r/main/process/alt",
      role: "expert",
      routes,
    });
    queryClient.setQueryData(["valueStreamReports", "valueStream:o2c"], { probe: true });
    await shown(() => screen.queryByRole("heading", { level: 1, name: /Alter Auftrag/ }));
    expect(screen.getByText("Archiviert", { selector: "span" })).toBeTruthy();
    expect(
      screen.getByText(
        "Ein archivierter Prozess hat keine Vorgänger, Nachfolger oder Hinweise: Er verlässt die Übergaben, bis er wiederhergestellt ist.",
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    expect(screen.queryByRole("menuitem", { name: "Prozess archivieren" })).toBeNull();
    await user.click(await screen.findByRole("menuitem", { name: "Prozess wiederherstellen" }));
    const dialog = await screen.findByRole("dialog", { name: "Prozess wiederherstellen" });
    await previewSettled();
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await holds(() => commits.length === 1);
    expect(commits[0]).toMatchObject({
      operations: [{ op: "restoreProcess", process: "process:alt" }],
      planHash: "planhash-272",
    });
    // A commit on main marks the value streams' AI reviews „veraltet“ (#422).
    await holds(
      () =>
        queryClient.getQueryState(["valueStreamReports", "valueStream:o2c"])?.isInvalidated ===
        true,
    );
  });
});

describe("„Wiederherstellen“ under „Archiviert“", () => {
  test("a KeyUser of the department restores from the list; others see no button", async () => {
    const { proposals, routes } = recording();
    const { user } = await render({
      url: "/r/main/process?list=archived",
      role: "keyuser",
      routes,
    });
    const vertrieb = await screen.findByRole("region", { name: "Vertrieb" });
    expect(within(vertrieb).getByRole("link", { name: /Alter Auftrag/ })).toBeTruthy();
    await user.click(
      within(vertrieb).getByRole("button", { name: "„Alter Auftrag“ wiederherstellen" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Prozess wiederherstellen" });
    await previewSettled();
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
    await holds(() => proposals.length === 1);
    expect(proposals[0]?.operations).toEqual([{ op: "restoreProcess", process: "process:alt" }]);

    for (const [role, department] of [
      ["viewer", "org:vertrieb"],
      ["keyuser", "org:logistik"],
    ] as const) {
      const app = await render({ url: "/r/main/process?list=archived", role, department });
      const region = await screen.findByRole("region", { name: "Vertrieb" });
      expect(within(region).queryByRole("button", { name: /wiederherstellen/ }), role).toBeNull();
      app.unmount();
    }
  });
});

describe("Weitere Aktionen · „Interview zu diesem Prozess“ (ADR-0017, 2026-12-12)", () => {
  const interviewRoutes = (request: ApiRequest) => {
    const url = new URL(request.url, "http://test.local");
    if (url.pathname === "/api/v1/interview-invitations/users")
      return json(200, { users: [], nextCursor: null });
    if (url.pathname.startsWith("/api/v1/interview-invitations"))
      return json(200, { items: [], nextCursor: null });
    return undefined;
  };
  const open = (
    role: "expert" | "keyuser",
    aiAvailable: boolean,
    url = "/r/main/process/angebot",
  ) =>
    renderApp({
      url,
      session: session({ role, departments: ["org:vertrieb"], aiAvailable }),
      workspace: { result: small, files: FILES, commit: COMMIT },
      routes: interviewRoutes,
    });

  test("an Expert opens the invite dialog with the department and the process filled in", async () => {
    const { user, router } = await open("expert", true);
    await shown(() => screen.queryByRole("heading", { level: 1, name: /Angebot/ }));
    await user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Interview zu diesem Prozess" }));
    const dialog = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
    expect(router.state.location.pathname).toBe("/r/main/review/interviews");
    expect((within(dialog).getByLabelText("Abteilung") as HTMLSelectElement).value).toBe(
      "org:vertrieb",
    );
    expect((within(dialog).getByLabelText("Prozess (optional)") as HTMLSelectElement).value).toBe(
      "process:angebot",
    );
  });

  test("not without the assistant, not for a KeyUser and not for an archived process", async () => {
    const { user, unmount } = await open("expert", false);
    await shown(() => screen.queryByRole("heading", { level: 1, name: /Angebot/ }));
    await user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    expect(await screen.findByRole("menuitem", { name: "Prozess archivieren" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Interview zu diesem Prozess" })).toBeNull();
    unmount();
    const keyUser = await open("keyuser", true);
    await shown(() => screen.queryByRole("heading", { level: 1, name: /Angebot/ }));
    await keyUser.user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    expect(await screen.findByRole("menuitem", { name: "Prozess archivieren" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Interview zu diesem Prozess" })).toBeNull();
    keyUser.unmount();
    const archived = await open("expert", true, "/r/main/process/alt");
    await shown(() => screen.queryByRole("heading", { level: 1, name: /Alter Auftrag/ }));
    await archived.user.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    expect(await screen.findByRole("menuitem", { name: "Prozess wiederherstellen" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Interview zu diesem Prozess" })).toBeNull();
  });
});
