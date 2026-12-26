// "Aus main aktualisieren" on the fork notice: who sees the button or the
// Key-User line, a clean refresh that runs at once and removes the notice, a conflicting one that
// opens "Szenario <slug> aus main aktualisieren" and commits the resolution, and the refusals.
// The proposal's refresh through the same dialog: proposal-refresh.test.tsx.
import type {
  Audience,
  ProposalConflict,
  ScenarioConflicts,
  ScenarioRefreshPreview,
  UserRole,
} from "@c4visual/api-contract";
import type { Diagnostic } from "@c4visual/model";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import type { ConflictCompareEditorProps } from "../src/features/proposals/conflict-compare-editor";
import { isCompileErrors } from "../src/features/proposals/proposal-refresh";
import { compareQuery } from "../src/features/scenarios/queries";
import {
  opensConflictDialog,
  scenarioRefreshAction,
  scenarioRefreshProblem,
  scenarioRefreshRequest,
} from "../src/features/scenarios/scenario-refresh";
import { ApiRequestError } from "../src/lib/api";
import { saveAudience } from "../src/preferences/audience";
import { type ApiRequest, json, renderApp, session } from "./helpers";

// Monaco does not run in jsdom: the comparison reports it missing, so the dialog's edit falls
// back to the textarea (as in proposal-refresh.test.tsx).
vi.mock("../src/features/proposals/conflict-compare-editor", () => ({
  ConflictCompareEditor: function StubCompareEditor(props: ConflictCompareEditorProps) {
    const first = useRef(props);
    useEffect(() => first.current.onUnavailable(), []);
    return null;
  },
}));

const SCENARIO = "scenario/erp-2027";
const SLUG = "erp-2027";
const URL = "/r/scenario%2Ferp-2027/landscape";
const HEAD = "1111111111111111111111111111111111111111";
const MAIN_HEAD = "2222222222222222222222222222222222222222";
const BASE = "3333333333333333333333333333333333333333";
const MERGED = "4444444444444444444444444444444444444444";
const INTERFACES = "catalog/interfaces.c4v";
const SYSTEMS = "catalog/systems.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const NOTICE = "main hat sich seit dem Abzweig geändert (4 Commits).";
const BUTTON = "Aus main aktualisieren";
const KEYUSER_LINE = "Ein Experte muss das Szenario aktualisieren.";

/**
 * A new error of the merge alone: the scenario renamed `crm`, and `main` gained an interface that
 * still names it. It arises only in the merge result (`catalog/interfaces.c4v`, line 19).
 */
const RENAMED_REFERENCE: Diagnostic = {
  code: "C4V-REF-001",
  severity: "error",
  params: { reference: "crm" },
  target: "interface:crm_erp_angebot",
  source: {
    file: INTERFACES,
    range: { start: { line: 18, character: 9 }, end: { line: 18, character: 12 } },
  },
};

function textConflict(): ProposalConflict {
  return {
    path: INTERFACES,
    kind: "content",
    wholeFile: false,
    base: 'interface crm_erp {\n  protocol "FTP"\n}\n',
    proposal: 'interface crm_erp {\n  protocol "REST"\n}\n',
    target: 'interface crm_erp {\n  protocol "SOAP"\n}\n',
    files: { base: "text", proposal: "text", target: "text" },
    marked:
      'interface crm_erp {\n<<<<<<< scenario/erp-2027\n  protocol "REST"\n=======\n  protocol "SOAP"\n>>>>>>> main\n}\n',
  };
}

function conflictsAnswer(conflicts: ProposalConflict[]): ScenarioConflicts {
  return {
    name: SCENARIO,
    head: HEAD,
    targetHead: MAIN_HEAD,
    mergeBase: BASE,
    conflicts,
    proposalOnly: [VERTRIEB],
    bothChanged: [],
    targetOnly: [SYSTEMS],
  };
}

const PREVIEW: ScenarioRefreshPreview = {
  name: SCENARIO,
  head: HEAD,
  targetHead: MAIN_HEAD,
  introduced: [],
  resolved: [],
  introducedErrors: [],
  names: {},
  parents: {},
  steps: {},
  canRefresh: true,
};

/** `GET /api/v1/compare` for main → the scenario with `count` commits on main since the fork. */
function compareAnswer(count: number) {
  return {
    mode: "fork",
    base: { ref: "main", commit: MAIN_HEAD },
    head: { ref: SCENARIO, commit: HEAD },
    mergeBase: BASE,
    from: BASE,
    fromCommittedAt: "2026-11-02T09:30:00.000Z",
    diff: { added: [], removed: [], changed: [] },
    diagrams: [],
    changeCount: 0,
    diagnosticsDelta: { introduced: [], resolved: [] },
    baseCommitsSinceFork: count,
    names: {},
    parents: {},
    steps: {},
  };
}

interface Refusal {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
}

/**
 * The scenario's routes like the server: the comparison counts 4 commits on main until a refresh
 * lands, then 0; `GET …/refresh` answers `conflicts`; `refuse` refuses the refresh; `reload`
 * holds the comparisons after a refresh until it settles.
 */
function scenarioServer(
  options: { conflicts?: ProposalConflict[]; refuse?: Refusal; reload?: Promise<void> } = {},
) {
  const state = {
    count: 4,
    compares: 0,
    conflictReads: 0,
    previews: [] as unknown[],
    refreshes: [] as unknown[],
  };
  const routes = ({ method, url, body }: ApiRequest) => {
    if (method === "GET" && url.startsWith("/api/v1/compare?")) {
      state.compares += 1;
      const count = state.count;
      if (count === 0 && options.reload !== undefined) {
        return options.reload.then(() => json(200, compareAnswer(count)));
      }
      return json(200, compareAnswer(count));
    }
    if (method === "GET" && url === `/api/v1/scenarios/${SLUG}/refresh`) {
      state.conflictReads += 1;
      return json(200, conflictsAnswer(options.conflicts ?? []));
    }
    if (method === "POST" && url === `/api/v1/scenarios/${SLUG}/refresh/preview`) {
      state.previews.push(body);
      return json(200, PREVIEW);
    }
    if (method === "POST" && url === `/api/v1/scenarios/${SLUG}/refresh`) {
      state.refreshes.push(body);
      const { refuse } = options;
      if (refuse !== undefined) {
        return json(refuse.status, {
          code: refuse.code,
          message: refuse.code,
          details: refuse.details,
        });
      }
      state.count = 0;
      return json(200, { name: SCENARIO, commit: MERGED, mainHead: MAIN_HEAD });
    }
    return undefined;
  };
  return { state, routes };
}

async function openScenario(
  role: UserRole,
  server: ReturnType<typeof scenarioServer>,
  options: { readonly audience?: Audience; readonly locale?: "de" | "en" } = {},
) {
  if (options.audience !== undefined) saveAudience("u-dirk", options.audience);
  const app = await renderApp({
    url: URL,
    session: session({ role }),
    routes: server.routes,
    ...(options.locale === undefined ? {} : { locale: options.locale }),
  });
  return app;
}

/** A promise and the function that settles it. */
function deferred(): { promise: Promise<void>; settle: () => void } {
  let settle = () => {};
  const promise = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

function notice(text = NOTICE): HTMLElement {
  return screen.getByText(text).closest('[role="status"]') as HTMLElement;
}

describe("who sees what at the end of the notice", () => {
  test.each<UserRole>(["expert", "admin"])(
    "an %s in Expert mode gets a secondary 36px 'Aus main aktualisieren'",
    async (role) => {
      await openScenario(role, scenarioServer(), { audience: "expert" });
      await screen.findByText(NOTICE);
      const action = within(notice()).getByRole("button", { name: BUTTON });
      expect(action.className).toContain("min-h-9");
      expect(action.className).not.toContain("bg-accent-fill");
      expect(screen.queryByText(KEYUSER_LINE, { exact: false })).toBeNull();
    },
  );

  test.each<[UserRole, Audience]>([
    ["expert", "keyuser"],
    ["keyuser", "keyuser"],
    ["keyuser", "expert"],
    ["viewer", "expert"],
  ])("a %s in %s mode reads the plain note without an action", async (role, audience) => {
    await openScenario(role, scenarioServer(), { audience });
    await screen.findByText(NOTICE);
    expect(notice().textContent).toBe(`${NOTICE} ${KEYUSER_LINE}`);
    expect(within(notice()).queryByRole("button")).toBeNull();
  });

  test("Management mode keeps the notice as it is", async () => {
    await openScenario("expert", scenarioServer(), { audience: "management" });
    await screen.findByText(NOTICE);
    expect(notice().textContent).toBe(NOTICE);
    expect(within(notice()).queryByRole("button")).toBeNull();
  });

  test("in English", async () => {
    await openScenario("expert", scenarioServer(), { audience: "expert", locale: "en" });
    const text = "main has changed since the branch point (4 commits).";
    await screen.findByText(text);
    expect(within(notice(text)).getByRole("button", { name: "Update from main" })).toBeTruthy();
  });

  test("the Key-User line in English", async () => {
    await openScenario("keyuser", scenarioServer(), { locale: "en" });
    const text = "main has changed since the branch point (4 commits).";
    await screen.findByText(text);
    expect(notice(text).textContent).toBe(`${text} An Expert has to update the scenario.`);
  });
});

describe("a clean refresh", () => {
  test("runs at once with both heads, and the notice goes as the count drops to 0", async () => {
    const reload = deferred();
    const server = scenarioServer({ reload: reload.promise });
    const { user } = await openScenario("expert", server, { audience: "expert" });
    await screen.findByText(NOTICE);
    const compares = server.state.compares;

    await user.click(within(notice()).getByRole("button", { name: BUTTON }));

    await waitFor(() => expect(server.state.refreshes).toHaveLength(1));
    expect(server.state.refreshes[0]).toEqual({
      expectedHead: HEAD,
      expectedMainHead: MAIN_HEAD,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    // Until the scenario's queries have reloaded the button stays pending, as the proposal's does.
    await waitFor(() => expect(server.state.compares).toBeGreaterThan(compares));
    const pending = within(notice()).getByRole("button", { name: "Wird aktualisiert …" });
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    reload.settle();
    await waitFor(() => expect(screen.queryByText(/seit dem Abzweig/)).toBeNull());
    expect(server.state.compares).toBeGreaterThanOrEqual(2);
  });

  test("a refusal goes under the notice and reloads it: a head moved", async () => {
    const server = scenarioServer({
      refuse: {
        status: 409,
        code: "ref_changed",
        details: { expected: MAIN_HEAD, actual: MERGED },
      },
    });
    const { user } = await openScenario("expert", server, { audience: "expert" });
    await screen.findByText(NOTICE);
    const compares = server.state.compares;

    await user.click(within(notice()).getByRole("button", { name: BUTTON }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "Das Szenario oder main hat sich inzwischen geändert. Der Hinweis zeigt jetzt den aktuellen Stand; bitte aktualisieren Sie noch einmal.",
    );
    await waitFor(() => expect(server.state.compares).toBeGreaterThan(compares));
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });

  test("new errors are refused without reloading, and the note lists them", async () => {
    // The scenario renamed crm; main gained an interface that still names it.
    const server = scenarioServer({
      refuse: { status: 422, code: "compile_errors", details: { introduced: [RENAMED_REFERENCE] } },
    });
    const { user } = await openScenario("expert", server, { audience: "expert" });
    await screen.findByText(NOTICE);

    await user.click(within(notice()).getByRole("button", { name: BUTTON }));

    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-refresh-notice")).toBe("compileErrors");
    // Which error, where, and how to get past it: in the scenario, or with git.
    expect(alert.querySelector("p")?.textContent).toBe(
      "Die Aktualisierung brächte 1 neuen Fehler. Er entsteht erst zusammen mit dem neuen Stand von main; nichts wurde geändert. Beheben Sie ihn zuerst im Szenario (zum Beispiel die Umbenennung oder das Entfernen zurücknehmen, aktualisieren, dann erneut ändern) oder führen Sie die Stände mit git zusammen.",
    );
    expect(
      [...alert.querySelectorAll("[data-blocking-error]")].map((item) => item.textContent),
    ).toEqual([
      "Unbekannter Verweis: „crm“ wurde nicht gefunden. catalog/interfaces.c4v:19 · C4V-REF-001",
    ]);
    expect(alert.querySelector("[data-error-source]")?.className).toContain("font-mono");
    expect(within(notice()).getByRole("button", { name: BUTTON })).toBeTruthy();
  });

  test("new errors: an Expert opens the dialog from the note to edit the files they point to", async () => {
    const server = scenarioServer({
      refuse: { status: 422, code: "compile_errors", details: { introduced: [RENAMED_REFERENCE] } },
    });
    const { user } = await openScenario("expert", server, { audience: "expert" });
    await screen.findByText(NOTICE);
    await user.click(within(notice()).getByRole("button", { name: BUTTON }));
    const alert = await screen.findByRole("alert");
    expect(server.state.conflictReads).toBe(1);

    await user.click(
      within(alert).getByRole("button", { name: "Dateien im Vergleich bearbeiten" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Szenario erp-2027 aus main aktualisieren",
    });
    // The dialog shows the merge the press just read and asks the gate, which names the files.
    await within(dialog).findByRole("heading", { name: "Dateien" });
    await waitFor(() => expect(server.state.previews).toHaveLength(1));
  });

  test("new errors in English", async () => {
    const server = scenarioServer({
      refuse: { status: 422, code: "compile_errors", details: { introduced: [RENAMED_REFERENCE] } },
    });
    const { user } = await openScenario("expert", server, { audience: "expert", locale: "en" });
    await user.click(await screen.findByRole("button", { name: "Update from main" }));

    const alert = await screen.findByRole("alert");
    expect(alert.querySelector("p")?.textContent).toBe(
      "The update would bring 1 new error. It only arises together with the new state of main; nothing was changed. Fix it in the scenario first (for example undo the rename or the removal, update, then redo it), or merge with git.",
    );
    expect(alert.querySelector("[data-blocking-error]")?.textContent).toBe(
      "Unknown reference: “crm” was not found. catalog/interfaces.c4v:19 · C4V-REF-001",
    );
  });

  test("new errors the server does not name: the count alone", async () => {
    const server = scenarioServer({
      refuse: { status: 422, code: "compile_errors", details: { introduced: [] } },
    });
    const { user } = await openScenario("expert", server, { audience: "expert" });
    await screen.findByText(NOTICE);

    await user.click(within(notice()).getByRole("button", { name: BUTTON }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Die Aktualisierung brächte 0 neue Fehler.");
    expect(alert.querySelector("ul")).toBeNull();
  });
});

describe("a conflicting refresh", () => {
  test("opens 'Szenario <slug> aus main aktualisieren' and commits the resolution", async () => {
    const reload = deferred();
    const server = scenarioServer({ conflicts: [textConflict()], reload: reload.promise });
    const { user } = await openScenario("expert", server, { audience: "expert" });
    await screen.findByText(NOTICE);

    await user.click(within(notice()).getByRole("button", { name: BUTTON }));

    const dialog = await screen.findByRole("dialog", {
      name: "Szenario erp-2027 aus main aktualisieren",
    });
    expect(dialog.className).toContain("w-[1100px]");
    expect(server.state.refreshes).toEqual([]);
    expect(within(dialog).getByText(/^main wird in das Szenario übernommen/).textContent).toBe(
      `main wird in das Szenario übernommen: ein Merge-Commit auf ${SCENARIO}, kein Rebase. Gemeinsamer Stand mit main: 3333333; main steht jetzt auf 2222222.`,
    );
    const box = dialog.querySelector(`[data-conflict-file="${INTERFACES}"]`) as HTMLElement;
    expect(within(box).getByText("auf beiden Seiten geändert")).toBeTruthy();
    const group = within(box).getByRole("group");
    expect(
      within(group)
        .getAllByRole("button")
        .map((option) => option.textContent),
    ).toEqual(["Fassung des Szenarios", "Fassung aus main", "Im Vergleich bearbeiten"]);
    const kept = dialog.querySelector(`[data-kept="${VERTRIEB}"]`) as HTMLElement;
    expect(kept.textContent).toBe(`${VERTRIEB}nur im Szenario geändertbleibt`);
    const taken = dialog.querySelector(`[data-target-only="${SYSTEMS}"]`) as HTMLElement;
    expect(taken.textContent).toBe(`${SYSTEMS}nur in main geändertwird übernommen`);
    expect(within(dialog).getByText(/Seine bisherigen Commits bleiben/).textContent).toBe(
      "Danach enthält das Szenario den Stand von main. Seine bisherigen Commits bleiben, denn nichts wird umgeschrieben.",
    );

    await user.click(within(group).getByRole("button", { name: "Fassung des Szenarios" }));
    expect(
      within(dialog).getByText(
        "Die Fassung des Szenarios bleibt; die Änderungen aus main an dieser Datei entfallen.",
      ),
    ).toBeTruthy();
    await within(dialog).findByText("Keine neuen Fehler");
    expect(within(dialog).getByText(/^Ergebnis geprüft gegen main/).textContent).toBe(
      "Ergebnis geprüft gegen main, Stand 2222222",
    );
    expect(server.state.previews.at(-1)).toEqual({
      expectedHead: HEAD,
      expectedMainHead: MAIN_HEAD,
      resolutions: [{ path: INTERFACES, take: "proposal" }],
    });

    await user.click(within(dialog).getByRole("button", { name: "Aktualisieren" }));

    await waitFor(() => expect(server.state.refreshes).toHaveLength(1));
    expect(server.state.refreshes[0]).toEqual({
      expectedHead: HEAD,
      expectedMainHead: MAIN_HEAD,
      resolutions: [{ path: INTERFACES, take: "proposal" }],
    });
    // The dialog's "Aktualisieren" stays pending until the scenario's queries have reloaded.
    const pending = await within(dialog).findByRole("button", { name: "Wird aktualisiert …" });
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    reload.settle();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.queryByText(/seit dem Abzweig/)).toBeNull());
  });

  test("a document starts with the scenario's own text and says that it is not merged", async () => {
    const path = "departments/vertrieb/anleitungen/angebot.md";
    const document = { ...textConflict(), path, wholeFile: true, marked: null };
    const server = scenarioServer({ conflicts: [{ ...document, preselected: "proposal" }] });
    const { user } = await openScenario("expert", server, { audience: "expert" });
    await screen.findByText(NOTICE);
    await user.click(within(notice()).getByRole("button", { name: BUTTON }));

    const dialog = await screen.findByRole("dialog", {
      name: "Szenario erp-2027 aus main aktualisieren",
    });
    const box = await waitFor(() => {
      const found = dialog.querySelector(`[data-conflict-file="${path}"]`);
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(
      within(box)
        .getAllByRole("button")
        .map((option) => [option.textContent, option.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Fassung des Szenarios", "true"],
      ["Fassung aus main", "false"],
    ]);
    expect(box.textContent).toContain(
      "Der Text eines Dokuments wird nicht zusammengeführt: Die Fassung des Szenarios bleibt ganz, die aus main entfällt.",
    );
    await within(dialog).findByText("Keine neuen Fehler");
    expect(server.state.previews.at(-1)).toMatchObject({
      resolutions: [{ path, take: "proposal" }],
    });
  });

  test("a moved head keeps typed resolutions and offers the new heads", async () => {
    const server = scenarioServer({
      conflicts: [textConflict()],
      refuse: { status: 409, code: "ref_changed" },
    });
    const paths = { conflicts: `/api/v1/scenarios/${SLUG}/refresh` };
    const { user, queryClient } = await openScenario(
      "expert",
      {
        ...server,
        routes: (request) => {
          if (
            request.method === "GET" &&
            request.url === paths.conflicts &&
            server.state.refreshes.length > 0
          ) {
            return json(200, { ...conflictsAnswer([textConflict()]), targetHead: MERGED });
          }
          return server.routes(request);
        },
      },
      { audience: "expert" },
    );
    await user.click(await screen.findByRole("button", { name: BUTTON }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      await within(dialog).findByRole("button", { name: "Im Vergleich bearbeiten" }),
    );
    const field = () =>
      within(dialog).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${INTERFACES}`,
      });
    const text = 'interface crm_erp {\n  protocol "HTTPS"\n}\n';
    fireEvent.change(await field(), { target: { value: text } });
    const submit = within(dialog).getByRole("button", { name: "Aktualisieren" });
    await waitFor(() => expect(submit).toHaveProperty("disabled", false));
    await user.click(submit);
    await user.click(
      await within(dialog).findByRole("button", { name: "Meine Entscheidungen behalten" }),
    );
    expect(await field()).toHaveProperty("value", text);

    // Refetching the fork comparison can hide the notice while the user is still editing.
    server.state.count = 0;
    await queryClient.invalidateQueries({ queryKey: compareQuery("main", SCENARIO).queryKey });
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
    expect(await field()).toHaveProperty("value", text);
  });

  test("in English", async () => {
    const server = scenarioServer({ conflicts: [textConflict()] });
    const { user } = await openScenario("admin", server, { audience: "expert", locale: "en" });
    const text = "main has changed since the branch point (4 commits).";
    await screen.findByText(text);

    await user.click(within(notice(text)).getByRole("button", { name: "Update from main" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Update scenario erp-2027 from main",
    });
    const group = within(dialog).getByRole("group");
    expect(
      within(group)
        .getAllByRole("button")
        .map((option) => option.textContent),
    ).toEqual(["Scenario's version", "Version from main", "Edit side by side"]);
    const kept = dialog.querySelector(`[data-kept="${VERTRIEB}"]`) as HTMLElement;
    expect(kept.textContent).toBe(`${VERTRIEB}changed only in the scenariokept`);
  });

  test("'Abbrechen' closes the dialog and sends nothing; the next press reads the conflicts again", async () => {
    const server = scenarioServer({ conflicts: [textConflict()] });
    const { user } = await openScenario("expert", server, { audience: "expert" });
    await screen.findByText(NOTICE);

    await user.click(within(notice()).getByRole("button", { name: BUTTON }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.state.refreshes).toEqual([]);

    await user.click(within(notice()).getByRole("button", { name: BUTTON }));
    await screen.findByRole("dialog");
    expect(server.state.conflictReads).toBe(2);
  });
});

describe("the rules", () => {
  test.each<[UserRole | undefined, Audience, string]>([
    ["expert", "expert", "refresh"],
    ["admin", "expert", "refresh"],
    ["keyuser", "expert", "note"],
    ["viewer", "expert", "note"],
    [undefined, "expert", "note"],
    ["expert", "keyuser", "note"],
    ["keyuser", "keyuser", "note"],
    ["expert", "management", "none"],
    ["viewer", "management", "none"],
  ])("a %s in %s mode: %s", (role, audience, action) => {
    expect(scenarioRefreshAction(role, audience)).toBe(action);
  });

  test("the request names both heads, and resolutions only when there are some", () => {
    const heads = { head: HEAD, targetHead: MAIN_HEAD };
    expect(scenarioRefreshRequest({ heads })).toEqual({
      expectedHead: HEAD,
      expectedMainHead: MAIN_HEAD,
    });
    expect(scenarioRefreshRequest({ heads, resolutions: [] })).toEqual({
      expectedHead: HEAD,
      expectedMainHead: MAIN_HEAD,
    });
    expect(
      scenarioRefreshRequest({ heads, resolutions: [{ path: INTERFACES, take: "target" }] }),
    ).toEqual({
      expectedHead: HEAD,
      expectedMainHead: MAIN_HEAD,
      resolutions: [{ path: INTERFACES, take: "target" }],
    });
  });

  test.each<{
    code: string;
    status: number;
    details: unknown;
    key: string;
    reload: boolean;
  }>([
    {
      code: "ref_changed",
      status: 409,
      details: { expected: HEAD, actual: MERGED },
      key: "scenarios.refresh.problem.moved",
      reload: true,
    },
    {
      code: "merge_conflict",
      status: 409,
      details: { conflicts: [] },
      key: "scenarios.refresh.problem.conflict",
      reload: true,
    },
    {
      code: "merge_conflict",
      status: 409,
      details: { conflicts: [], reason: "unrelated-histories" },
      key: "scenarios.refresh.problem.unrelatedHistories",
      reload: true,
    },
    {
      code: "invalid_changes",
      status: 422,
      details: { reason: "up-to-date" },
      key: "scenarios.refresh.problem.upToDate",
      reload: true,
    },
    {
      code: "ref_not_found",
      status: 404,
      details: { ref: SCENARIO },
      key: "scenarios.refresh.problem.notFound",
      reload: true,
    },
    {
      code: "compile_errors",
      status: 422,
      details: { introduced: [] },
      // The scenario's own text: it says to fix the errors in the scenario.
      key: "scenarios.refresh.problem.compileErrors",
      reload: false,
    },
    {
      code: "invalid_resolution",
      status: 422,
      details: { reason: "conflict-markers", path: INTERFACES },
      key: "proposals.refresh.problem.markers",
      reload: false,
    },
    {
      code: "forbidden",
      status: 403,
      details: undefined,
      key: "proposals.actions.problem.forbidden",
      reload: false,
    },
    {
      code: "network_error",
      status: 0,
      details: undefined,
      key: "proposals.actions.problem.network",
      reload: false,
    },
  ])("$code ($status) reads as $key", ({ code, status, details, key, reload }) => {
    const problem = scenarioRefreshProblem(
      new ApiRequestError(code as never, status, code, details),
    );
    expect(problem.key).toBe(key);
    expect(problem.reload).toBe(reload);
    expect(problem.params.target).toBe("main");
  });

  test("new errors keep the errors the server names", () => {
    const problem = scenarioRefreshProblem(
      new ApiRequestError("compile_errors", 422, "errors", { introduced: [RENAMED_REFERENCE] }),
    );
    expect(problem).toEqual({
      key: "scenarios.refresh.problem.compileErrors",
      params: { target: "main", count: 1 },
      reload: false,
      errors: [RENAMED_REFERENCE],
    });
    expect(isCompileErrors(problem)).toBe(true);
  });

  test("only a conflict of the button's refresh opens the dialog", () => {
    const conflict = scenarioRefreshProblem(new ApiRequestError("merge_conflict", 409, "c", {}));
    const moved = scenarioRefreshProblem(new ApiRequestError("ref_changed", 409, "m"));
    expect(opensConflictDialog(conflict)).toBe(true);
    expect(opensConflictDialog(moved)).toBe(false);
  });

  test("an unknown failure reads as 'Das hat nicht geklappt'", () => {
    expect(scenarioRefreshProblem(new Error("boom")).key).toBe("proposals.actions.problem.failed");
  });
});
