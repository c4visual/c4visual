// "Aktualisieren aus …" in the ref switcher (ADR-0023 update 2026-11-14): a scenario
// refreshed from a source the Expert picks, `main` or another scenario, with the fork notice's
// refresh (a clean one runs at once) and the conflict dialog, the source in place of `main`.
// The refresh from main on the fork notice: scenario-refresh.test.tsx.
import type {
  ProposalConflict,
  RefInfo,
  ScenarioConflicts,
  ScenarioRefreshPreview,
  UserRole,
} from "@c4visual/api-contract";
import type { Diagnostic } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import type { ConflictCompareEditorProps } from "../src/features/proposals/conflict-compare-editor";
import {
  scenarioRefreshProblem,
  scenarioRefreshRequest,
  scenarioRefreshSources,
} from "../src/features/scenarios/scenario-refresh";
import { ApiRequestError } from "../src/lib/api";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";

// Monaco does not run in jsdom (as in scenario-refresh.test.tsx).
vi.mock("../src/features/proposals/conflict-compare-editor", () => ({
  ConflictCompareEditor: function StubCompareEditor(props: ConflictCompareEditorProps) {
    const first = useRef(props);
    useEffect(() => first.current.onUnavailable(), []);
    return null;
  },
}));

const SCENARIO = "scenario/erp-2027";
const SLUG = "erp-2027";
const SOURCE = "scenario/logistik";
const HEAD = "1111111111111111111111111111111111111111";
const SOURCE_HEAD = "2222222222222222222222222222222222222222";
const BASE = "3333333333333333333333333333333333333333";
const MERGED = "4444444444444444444444444444444444444444";
const INTERFACES = "catalog/interfaces.c4v";
const REFS_WITH_SOURCE = [...REFS, refInfo(SOURCE, "scenario")];
const ACTION = "Aktualisieren aus …";
const TITLE = "Szenario erp-2027 aktualisieren";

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
      'interface crm_erp {\n<<<<<<< scenario/erp-2027\n  protocol "REST"\n=======\n  protocol "SOAP"\n>>>>>>> scenario/logistik\n}\n',
  };
}

interface Refusal {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
}

/**
 * The refresh routes like the server: `GET …/refresh` answers per source (`from` in the query,
 * `main` without), `refuse` refuses the refresh.
 */
function refreshServer(
  options: { conflicts?: ProposalConflict[]; refuse?: Refusal; onRefuse?: () => void } = {},
) {
  const state = {
    conflictReads: [] as string[],
    previews: [] as unknown[],
    refreshes: [] as unknown[],
  };
  const answer = (targetHead: string, conflicts: ProposalConflict[]): ScenarioConflicts => ({
    name: SCENARIO,
    head: HEAD,
    targetHead,
    mergeBase: BASE,
    conflicts,
    proposalOnly: [],
    bothChanged: [],
    targetOnly: [],
  });
  const routes = ({ method, url, body }: ApiRequest) => {
    const conflicts = `/api/v1/scenarios/${SLUG}/refresh`;
    if (method === "GET" && url.startsWith(conflicts)) {
      state.conflictReads.push(url);
      return url === `${conflicts}?from=${encodeURIComponent(SOURCE)}`
        ? json(200, answer(SOURCE_HEAD, options.conflicts ?? []))
        : json(200, answer(BASE, []));
    }
    if (method === "POST" && url === `${conflicts}/preview`) {
      state.previews.push(body);
      const preview: ScenarioRefreshPreview = {
        name: SCENARIO,
        head: HEAD,
        targetHead: SOURCE_HEAD,
        introduced: [],
        resolved: [],
        introducedErrors: [],
        names: {},
        parents: {},
        steps: {},
        canRefresh: true,
      };
      return json(200, preview);
    }
    if (method === "POST" && url === conflicts) {
      state.refreshes.push(body);
      const { refuse } = options;
      if (refuse !== undefined) {
        options.onRefuse?.();
        return json(refuse.status, {
          code: refuse.code,
          message: refuse.code,
          details: refuse.details,
        });
      }
      return json(200, { name: SCENARIO, commit: MERGED, mainHead: SOURCE_HEAD });
    }
    return undefined;
  };
  return { state, routes };
}

async function openRefresh(
  role: UserRole,
  server: ReturnType<typeof refreshServer>,
  locale: "de" | "en" = "de",
  refs: readonly RefInfo[] = REFS_WITH_SOURCE,
) {
  const app = await renderApp({
    url: "/r/main/landscape",
    session: session({ role }),
    refs,
    routes: server.routes,
    locale,
  });
  await app.user.click(screen.getByRole("button", { name: /^(Stand|Version): / }));
  const popover = await screen.findByRole("dialog", { name: /^(Stand wählen|Choose a ref)$/ });
  const row = await within(popover).findByRole("button", { name: new RegExp(`^${SCENARIO} · `) });
  return { ...app, popover, row: row.parentElement as HTMLElement };
}

describe("the ref switcher's 'Aktualisieren aus …'", () => {
  test.each<UserRole>(["expert", "admin"])(
    "an %s sees it first on scenario rows, 36px as the row's other buttons",
    async (role) => {
      const { row } = await openRefresh(role, refreshServer());
      expect(
        within(row)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual([`${SCENARIO} · Soll`, ACTION, "Als Vorschlag für main", "Archivieren"]);
      expect(within(row).getByRole("button", { name: ACTION }).className).toContain("min-h-9");
    },
  );

  test.each<UserRole>(["viewer", "keyuser"])("a %s does not see it", async (role) => {
    const { popover } = await openRefresh(role, refreshServer());
    expect(within(popover).queryByRole("button", { name: ACTION })).toBeNull();
  });
});

describe("the dialog", () => {
  test("offers main and the other scenarios; a clean refresh from a scenario runs at once and closes", async () => {
    const server = refreshServer();
    const { user, row } = await openRefresh("expert", server);
    await user.click(within(row).getByRole("button", { name: ACTION }));

    const dialog = await screen.findByRole("dialog", { name: TITLE });
    expect(dialog.className).toContain("w-[520px]");
    const select = within(dialog).getByRole("combobox", { name: "Quelle" }) as HTMLSelectElement;
    expect([...select.options].map((option) => [option.value, option.textContent])).toEqual([
      ["main", "main · Ist-Stand"],
      [SOURCE, SOURCE],
    ]);
    expect(select.value).toBe("main");

    await user.selectOptions(select, SOURCE);
    await user.click(within(dialog).getByRole("button", { name: "Aktualisieren" }));

    await waitFor(() => expect(server.state.refreshes).toHaveLength(1));
    expect(server.state.conflictReads).toEqual([
      `/api/v1/scenarios/${SLUG}/refresh?from=${encodeURIComponent(SOURCE)}`,
    ]);
    expect(server.state.refreshes[0]).toEqual({
      from: SOURCE,
      expectedHead: HEAD,
      expectedMainHead: SOURCE_HEAD,
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: TITLE })).toBeNull());
  });

  test("from main it sends no source, as the fork notice", async () => {
    const server = refreshServer();
    const { user, row } = await openRefresh("expert", server);
    await user.click(within(row).getByRole("button", { name: ACTION }));
    const dialog = await screen.findByRole("dialog", { name: TITLE });

    await user.click(within(dialog).getByRole("button", { name: "Aktualisieren" }));

    await waitFor(() => expect(server.state.refreshes).toHaveLength(1));
    expect(server.state.conflictReads).toEqual([`/api/v1/scenarios/${SLUG}/refresh`]);
    expect(server.state.refreshes[0]).toEqual({ expectedHead: HEAD, expectedMainHead: BASE });
  });

  test("a conflict opens the conflict dialog with the source in place of main and commits the resolution", async () => {
    const server = refreshServer({ conflicts: [textConflict()] });
    const { user, row } = await openRefresh("expert", server);
    await user.click(within(row).getByRole("button", { name: ACTION }));
    await user.selectOptions(
      within(await screen.findByRole("dialog", { name: TITLE })).getByRole("combobox"),
      SOURCE,
    );
    await user.click(
      within(screen.getByRole("dialog", { name: TITLE })).getByRole("button", {
        name: "Aktualisieren",
      }),
    );

    const conflict = await screen.findByRole("dialog", {
      name: `Szenario erp-2027 aus ${SOURCE} aktualisieren`,
    });
    expect(conflict.className).toContain("w-[1100px]");
    expect(screen.queryByRole("dialog", { name: TITLE })).toBeNull();
    const group = within(
      conflict.querySelector(`[data-conflict-file="${INTERFACES}"]`) as HTMLElement,
    ).getByRole("group");
    expect(
      within(group)
        .getAllByRole("button")
        .map((option) => option.textContent),
    ).toEqual(["Fassung des Szenarios", `Fassung aus ${SOURCE}`, "Im Vergleich bearbeiten"]);

    await user.click(within(group).getByRole("button", { name: `Fassung aus ${SOURCE}` }));
    await within(conflict).findByText("Keine neuen Fehler");
    expect(server.state.previews.at(-1)).toEqual({
      from: SOURCE,
      expectedHead: HEAD,
      expectedMainHead: SOURCE_HEAD,
      resolutions: [{ path: INTERFACES, take: "target" }],
    });
    await user.click(within(conflict).getByRole("button", { name: "Aktualisieren" }));

    await waitFor(() => expect(server.state.refreshes).toHaveLength(1));
    expect(server.state.refreshes[0]).toEqual({
      from: SOURCE,
      expectedHead: HEAD,
      expectedMainHead: SOURCE_HEAD,
      resolutions: [{ path: INTERFACES, take: "target" }],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("'Abbrechen' in the conflict dialog comes back to the source", async () => {
    const server = refreshServer({ conflicts: [textConflict()] });
    const { user, row } = await openRefresh("expert", server);
    await user.click(within(row).getByRole("button", { name: ACTION }));
    await user.selectOptions(
      within(await screen.findByRole("dialog", { name: TITLE })).getByRole("combobox"),
      SOURCE,
    );
    await user.click(
      within(screen.getByRole("dialog", { name: TITLE })).getByRole("button", {
        name: "Aktualisieren",
      }),
    );
    const conflict = await screen.findByRole("dialog", { name: /aus scenario\/logistik/ });

    await user.click(within(conflict).getByRole("button", { name: "Abbrechen" }));

    const dialog = await screen.findByRole("dialog", { name: TITLE });
    expect((within(dialog).getByRole("combobox") as HTMLSelectElement).value).toBe(SOURCE);
    expect(server.state.refreshes).toEqual([]);
  });

  test.each<[Refusal, string]>([
    [
      { status: 422, code: "invalid_changes", details: { reason: "up-to-date" } },
      "Schon aktuell. Das Szenario enthält den Stand von scenario/logistik bereits.",
    ],
    [
      { status: 409, code: "ref_changed", details: { expected: SOURCE_HEAD, actual: MERGED } },
      "Das Szenario oder scenario/logistik hat sich inzwischen geändert. Bitte aktualisieren Sie noch einmal.",
    ],
  ])("a refusal is the dialog's note: %j", async (refuse, text) => {
    const server = refreshServer({ refuse });
    const { user, row } = await openRefresh("expert", server);
    await user.click(within(row).getByRole("button", { name: ACTION }));
    const dialog = await screen.findByRole("dialog", { name: TITLE });
    await user.selectOptions(within(dialog).getByRole("combobox"), SOURCE);

    await user.click(within(dialog).getByRole("button", { name: "Aktualisieren" }));

    const note = await within(dialog).findByRole("alert");
    expect(note.textContent).toBe(text);
    // Another source: the note named the one before.
    await user.selectOptions(within(dialog).getByRole("combobox"), "main");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  test("a source archived meanwhile: the select falls back to main, the note stays and names it", async () => {
    // The ref list the mock answers with; the 404 drops the source from it, as an archive does.
    const refs: RefInfo[] = [...REFS_WITH_SOURCE];
    const server = refreshServer({
      refuse: { status: 404, code: "ref_not_found" },
      onRefuse: () =>
        refs.splice(
          refs.findIndex((info) => info.name === SOURCE),
          1,
        ),
    });
    const { user, row } = await openRefresh("expert", server, "de", refs);
    await user.click(within(row).getByRole("button", { name: ACTION }));
    const dialog = await screen.findByRole("dialog", { name: TITLE });
    await user.selectOptions(within(dialog).getByRole("combobox"), SOURCE);

    await user.click(within(dialog).getByRole("button", { name: "Aktualisieren" }));

    const select = within(dialog).getByRole("combobox") as HTMLSelectElement;
    await waitFor(() =>
      expect([...select.options].map((option) => option.value)).toEqual(["main"]),
    );
    expect(select.value).toBe("main");
    expect((await within(dialog).findByRole("alert")).textContent).toContain(SOURCE);

    // The next refresh goes to the source the select shows.
    await user.click(within(dialog).getByRole("button", { name: "Aktualisieren" }));
    await waitFor(() => expect(server.state.refreshes).toHaveLength(2));
    expect(server.state.refreshes[1]).toEqual({ expectedHead: HEAD, expectedMainHead: BASE });
  });

  test("new errors: the dialog's note lists them and stays", async () => {
    const renamed: Diagnostic = {
      code: "C4V-REF-001",
      severity: "error",
      params: { reference: "crm" },
      target: "interface:crm_erp_angebot",
      source: {
        file: INTERFACES,
        range: { start: { line: 18, character: 9 }, end: { line: 18, character: 12 } },
      },
    };
    const server = refreshServer({
      refuse: { status: 422, code: "compile_errors", details: { introduced: [renamed] } },
    });
    const { user, row } = await openRefresh("expert", server);
    await user.click(within(row).getByRole("button", { name: ACTION }));
    const dialog = await screen.findByRole("dialog", { name: TITLE });
    await user.selectOptions(within(dialog).getByRole("combobox"), SOURCE);

    await user.click(within(dialog).getByRole("button", { name: "Aktualisieren" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert.getAttribute("data-refresh-notice")).toBe("compileErrors");
    expect(alert.querySelector("p")?.textContent).toBe(
      `Die Aktualisierung brächte 1 neuen Fehler. Er entsteht erst zusammen mit dem neuen Stand von ${SOURCE}; nichts wurde geändert. Beheben Sie ihn zuerst im Szenario (zum Beispiel die Umbenennung oder das Entfernen zurücknehmen, aktualisieren, dann erneut ändern) oder führen Sie die Stände mit git zusammen.`,
    );
    expect(
      [...alert.querySelectorAll("[data-blocking-error]")].map((item) => item.textContent),
    ).toEqual([
      "Unbekannter Verweis: „crm“ wurde nicht gefunden. catalog/interfaces.c4v:19 · C4V-REF-001",
    ]);
    // Nothing was changed and the dialog stays: another source, or "Abbrechen".
    expect(screen.getByRole("dialog", { name: TITLE })).toBe(dialog);
    await user.selectOptions(within(dialog).getByRole("combobox"), "main");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  test("in English", async () => {
    const { user, row } = await openRefresh("admin", refreshServer(), "en");
    await user.click(within(row).getByRole("button", { name: "Update from …" }));

    const dialog = await screen.findByRole("dialog", { name: "Update scenario erp-2027" });
    const select = within(dialog).getByRole("combobox", { name: "Source" }) as HTMLSelectElement;
    expect(select.options[0]?.textContent).toBe("main · As-is");
    expect(within(dialog).getByRole("button", { name: "Update" })).toBeTruthy();
  });
});

describe("the rules", () => {
  test("the sources: main, then the other scenarios; never the scenario itself or a snapshot", () => {
    const refs = [
      ...REFS_WITH_SOURCE,
      refInfo("proposal/7", "proposal"),
      refInfo("scenario/zoll", "scenario"),
    ];
    expect(scenarioRefreshSources(SCENARIO, refs)).toEqual(["main", SOURCE, "scenario/zoll"]);
    expect(scenarioRefreshSources(SOURCE, refs)).toEqual(["main", SCENARIO, "scenario/zoll"]);
  });

  test("the request names the source only when it is not main; refusals name the source", () => {
    const heads = { head: HEAD, targetHead: SOURCE_HEAD };
    expect(scenarioRefreshRequest({ heads }, "main")).toEqual({
      expectedHead: HEAD,
      expectedMainHead: SOURCE_HEAD,
    });
    expect(scenarioRefreshRequest({ heads }, SOURCE)).toEqual({
      from: SOURCE,
      expectedHead: HEAD,
      expectedMainHead: SOURCE_HEAD,
    });
    for (const error of [
      new ApiRequestError("ref_not_found", 404, "gone"),
      new ApiRequestError("compile_errors", 422, "errors", { introduced: [] }),
    ]) {
      expect(scenarioRefreshProblem(error, SOURCE).params.target).toBe(SOURCE);
    }
    expect(scenarioRefreshProblem(new ApiRequestError("ref_changed", 409, "m")).params.target).toBe(
      "main",
    );
  });
});
