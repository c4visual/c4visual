// "Prüfung", tab Lokale Elemente: the departments' shadow IT, grouped by department, as on
// the LocalElements design; its action "In den Katalog übernehmen" against mocked routes.
import type {
  CommitEditsRequest,
  CommitEditsResponse,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
  ProposalListItem,
} from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { CompanyModel, Diagnostic, ElementKey, MapLocal, PromoteLocal } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import {
  findingCodes,
  groupsOf,
  localReviewCount,
  localReviewQueue,
  referenceKinds,
} from "../src/features/proposals/local-elements";
import {
  initialMapTarget,
  localReferenceText,
  mapOperation,
  mapTargets,
  rewrittenReferences,
} from "../src/features/proposals/map-local";
import {
  catalogFiles,
  declaresOwner,
  defaultCatalogFile,
  freeId,
  initialPromoteForm,
  localIdOf,
  promotedKey,
  promoteIdState,
  promoteOperations,
  relatedLocals,
  takenCatalogIds,
} from "../src/features/proposals/promote-local";
import { reviewBlockers } from "../src/features/proposals/review-submit";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  renderApp,
  session,
} from "./helpers";
import { page, proposal, proposalRoutes } from "./proposal-fixtures";
import { NEW_COMMIT } from "./review-fixtures";
import { previewSettled } from "./settle";

const EXPERT = session({ user: { id: "u-dirk", displayName: "Dirk Mertens" }, role: "expert" });

// Outside the example (as on the design's "Weitere Zustände"): Schichtplan.xlsx looks like MES.
const SIMILAR: Diagnostic = {
  code: "C4V-LOC-002",
  severity: "warning",
  target: "element:produktion.schichtplan",
  params: { element: "element:produktion.schichtplan", catalogElement: "element:mes" },
};

async function workspace(extra: readonly Diagnostic[] = []) {
  const result: CompileResult = await compiledExample();
  return {
    result: { ...result, diagnostics: [...result.diagnostics, ...extra] },
    files: EXAMPLE_FILES,
    commit: EXAMPLE_COMMIT,
  };
}

async function open(options: {
  readonly role?: "viewer" | "keyuser" | "expert" | "admin";
  readonly audience?: "management" | "keyuser" | "expert";
  readonly url?: string;
  readonly extra?: readonly Diagnostic[];
  readonly locale?: "de" | "en";
}) {
  const role = options.role ?? "expert";
  const user = { id: `u-${role}`, displayName: "Dirk Mertens" };
  if (options.audience !== undefined) {
    localStorage.setItem(`c4v.audience.${user.id}`, options.audience);
  }
  const proposals = proposalRoutes(() => page([proposal(13), proposal(12)]));
  const rendered = await renderApp({
    url: options.url ?? "/r/main/review/local",
    // AI available, as the designs draw the tabs; with AI off Interviews is hidden.
    session: session({
      user,
      role,
      departments: role === "keyuser" ? ["org:vertrieb"] : [],
      aiAvailable: true,
    }),
    workspace: await workspace(options.extra),
    routes: proposals.routes,
    locale: options.locale,
  });
  const panel = await screen.findByRole("region", {
    name: options.locale === "en" ? "Local elements" : "Lokale Elemente",
  });
  await within(panel).findAllByRole("article");
  return { ...rendered, panel, proposals };
}

function groupHeadings(panel: HTMLElement): string[] {
  return within(panel)
    .getAllByRole("heading", { level: 3 })
    .map((heading) => heading.textContent ?? "");
}

function facts(row: HTMLElement): Record<string, string> {
  const terms = [...row.querySelectorAll("dt")];
  return Object.fromEntries(
    terms.map((term) => [term.textContent ?? "", term.nextElementSibling?.textContent ?? ""]),
  );
}

describe("review queue data", () => {
  test("every C4V-LOC-001 element by department, with users, references and findings", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const queue = localReviewQueue(model, [...diagnostics, SIMILAR], "de");

    expect(queue.total).toBe(3);
    expect(localReviewCount(model, diagnostics)).toBe(3);
    expect(
      queue.groups.map((group) => [
        group.department,
        group.name,
        group.items.map((item) => item.element.key),
      ]),
    ).toEqual([
      [
        "org:einkauf",
        "Einkauf",
        ["element:einkauf.lieferantenbewertung", "interface:einkauf.erp_bewertung"],
      ],
      ["org:produktion", "Produktion", ["element:produktion.schichtplan"]],
    ]);

    const [rating, exported] = queue.groups[0]?.items ?? [];
    expect(rating?.users).toEqual([
      { key: "role:einkauf.einkaeufer", name: "Einkäufer/in", count: 4 },
    ]);
    expect(rating?.references.map((element) => element.key)).toEqual([
      "interface:einkauf.erp_bewertung",
      "role:einkauf.einkaeufer",
    ]);
    expect(rating === undefined ? [] : referenceKinds(rating)).toEqual(["interface", "role"]);
    expect(rating?.similar).toBeUndefined();

    expect(exported?.users).toEqual([]);
    expect(exported?.references).toEqual([]);
    expect(exported === undefined ? [] : findingCodes(exported)).toEqual([
      { code: "C4V-IF-002", severity: "info" },
      { code: "C4V-LOC-001", severity: "warning" },
    ]);

    const shifts = queue.groups[1]?.items[0];
    expect(shifts?.similar).toBe("element:mes");
    // Its planning role and its Excel report (C4V-KPI-010, spec 1.1).
    expect(shifts?.references.map((element) => element.kind)).toEqual(["report", "role"]);
  });

  test("one department, and none at all", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const queue = localReviewQueue(model, diagnostics, "de");
    expect(groupsOf(queue, "org:produktion").map((group) => group.department)).toEqual([
      "org:produktion",
    ]);
    expect(groupsOf(queue, "org:vertrieb")).toEqual([]);
    expect(localReviewQueue(model, [], "de")).toEqual({ total: 0, groups: [] });
  });
});

describe("tab Lokale Elemente", () => {
  test("Expert mode: grouped by department, with keys, finding codes and the actions", async () => {
    const { panel } = await open({ role: "expert", extra: [SIMILAR] });

    const tabs = screen.getByRole("group", { name: "Prüfung" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((tab) => tab.textContent),
    ).toEqual(["Vorschläge · 2", "Zu erledigen", "Lokale Elemente · 3", "Interviews"]);
    expect(within(tabs).getByRole("button", { pressed: true }).textContent).toBe(
      "Lokale Elemente · 3",
    );
    expect(within(panel).getByText("3 Warnungen")).toBeTruthy();
    expect(groupHeadings(panel)).toEqual(["Einkauf · 2", "Produktion · 1"]);

    const rating = within(panel).getByRole("article", { name: "Lieferantenbewertung.xlsx" });
    expect(within(rating).getByText("element:einkauf.lieferantenbewertung")).toBeTruthy();
    expect(
      within(rating).getByText(
        "Lokales System · Tabellenkalkulation · Jährliche Bewertung nach Qualität, Termintreue und Preis",
      ),
    ).toBeTruthy();
    expect(facts(rating)).toEqual({
      "Genutzt von": "Einkäufer/in (4)",
      Verweise: "2 · Rolle, Schnittstelle",
      Befunde: "C4V-LOC-001",
    });
    expect(within(rating).getByRole("link", { name: "Lieferantenbewertung.xlsx" })).toHaveProperty(
      "pathname",
      "/r/main/e/element%3Aeinkauf.lieferantenbewertung",
    );
    const promote = within(rating).getByRole("button", { name: "In den Katalog übernehmen" });
    const map = within(rating).getByRole("button", { name: "Vorhandenem Element zuordnen" });
    // Both open their dialog.
    expect(promote).toHaveProperty("disabled", false);
    expect(map).toHaveProperty("disabled", false);

    const exported = within(panel).getByRole("article", { name: "Umsätze je Lieferant" });
    expect(facts(exported)).toEqual({
      "Genutzt von": "–",
      Verweise: "0",
      Befunde: "C4V-IF-002C4V-LOC-001",
    });
    expect(
      within(exported).getByText(/^Lokale Schnittstelle · ERP → Lieferantenbewertung\.xlsx · /),
    ).toBeTruthy();

    // The C4V-LOC-002 hint names the catalog element.
    const shifts = within(panel).getByRole("article", { name: "Schichtplan.xlsx" });
    expect(within(shifts).getByText("ähnelt MES")).toBeTruthy();
    expect(facts(shifts).Befunde).toBe("C4V-LOC-001C4V-LOC-002");
  });

  test("an admin in Expert mode gets the actions too", async () => {
    const { panel } = await open({ role: "admin", audience: "expert" });
    expect(
      within(panel).getAllByRole("button", { name: "In den Katalog übernehmen" }),
    ).toHaveLength(3);
  });

  test.each([
    ["keyuser", "expert"],
    ["viewer", "expert"],
    ["keyuser", "keyuser"],
    ["viewer", "management"],
  ] as const)("no actions for a %s (mode %s)", async (role, audience) => {
    const { panel } = await open({ role, audience });
    expect(groupHeadings(panel)).toEqual(["Einkauf · 2", "Produktion · 1"]);
    expect(screen.queryByRole("button", { name: "Interviews" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "In den Katalog übernehmen" })).toBeNull();
    expect(
      within(panel).queryByRole("button", { name: "Vorhandenem Element zuordnen" }),
    ).toBeNull();
  });

  test("Key-User and Management mode: no ids, finding codes or actions, also for Experts", async () => {
    const { panel } = await open({ role: "expert", audience: "keyuser", extra: [SIMILAR] });
    const rating = within(panel).getByRole("article", { name: "Lieferantenbewertung.xlsx" });
    expect(within(rating).queryByText("element:einkauf.lieferantenbewertung")).toBeNull();
    expect(facts(rating)).toEqual({
      "Genutzt von": "Einkäufer/in (4)",
      Verweise: "2 · Rolle, Schnittstelle",
    });
    expect(within(panel).queryByRole("button", { name: "In den Katalog übernehmen" })).toBeNull();
    // The hint on a similar element stays: it is plain words.
    expect(within(panel).getByText("ähnelt MES")).toBeTruthy();
  });

  test("the department filter lives in the URL", async () => {
    const { panel, user, router } = await open({ role: "expert" });

    await user.selectOptions(within(panel).getByRole("combobox", { name: "Abteilung" }), [
      "org:produktion",
    ]);
    await waitFor(() => expect(groupHeadings(panel)).toEqual(["Produktion · 1"]));
    expect(router.state.location.search).toEqual({ department: "org:produktion" });
    expect(within(panel).getByText("1 Warnung")).toBeTruthy();
    // The tab still counts every local element.
    expect(screen.getByRole("button", { name: "Lokale Elemente · 3" })).toBeTruthy();
    const options = within(within(panel).getByRole("combobox", { name: "Abteilung" }))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["Alle Abteilungen", "Einkauf", "Produktion"]);
  });

  test("a department without local elements: the empty state resets the filter", async () => {
    const proposals = proposalRoutes(() => page([]));
    const { user, router } = await renderApp({
      url: "/r/main/review/local?department=org%3Avertrieb",
      session: EXPERT,
      workspace: await workspace(),
      routes: proposals.routes,
    });
    const status = await screen.findByText("Vertrieb hat keine lokalen Elemente.");
    expect(status).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
    const panel = screen.getByRole("region", { name: "Lokale Elemente" });
    await waitFor(() => expect(groupHeadings(panel)).toEqual(["Einkauf · 2", "Produktion · 1"]));
    expect(router.state.location.search).toEqual({});
  });

  test("no local elements at all", async () => {
    const result = await compiledExample();
    const clean = result.diagnostics.filter((item) => item.code !== "C4V-LOC-001");
    await renderApp({
      url: "/r/main/review/local",
      session: EXPERT,
      workspace: {
        result: { ...result, diagnostics: clean },
        files: EXAMPLE_FILES,
        commit: EXAMPLE_COMMIT,
      },
      routes: proposalRoutes(() => page([])).routes,
    });
    expect(await screen.findByText("Keine lokalen Elemente")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Lokale Elemente · 0" })).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
  });

  test("the tabs switch between the proposals and the local elements", async () => {
    const { user, router } = await open({ role: "expert" });
    const tabs = screen.getByRole("group", { name: "Prüfung" });

    await user.click(within(tabs).getByRole("button", { name: /^Vorschläge/ }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/review"));
    await screen.findByRole("table");
    expect(
      within(screen.getByRole("group", { name: "Prüfung" })).getByRole("button", {
        pressed: true,
      }).textContent,
    ).toBe("Vorschläge · 2");
    // The sidebar keeps "Prüfung" marked on both tabs.
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(within(nav).getByRole("link", { name: "Prüfung" }).getAttribute("aria-current")).toBe(
      "page",
    );

    await user.click(screen.getByRole("button", { name: "Lokale Elemente · 3" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/review/local"));
    expect(router.state.location.search).toEqual({});
  });

  test("English", async () => {
    const { panel } = await open({ role: "expert", locale: "en" });
    expect(screen.getByRole("button", { name: "Local elements · 3" })).toBeTruthy();
    expect(within(panel).getByText("3 warnings")).toBeTruthy();
    const rating = within(panel).getByRole("article", { name: "Lieferantenbewertung.xlsx" });
    expect(Object.keys(facts(rating))).toEqual(["Used by", "References", "Findings"]);
    expect(within(rating).getByRole("button", { name: "Promote to catalog" })).toBeTruthy();
    expect(within(rating).getByRole("button", { name: "Map to existing element" })).toBeTruthy();
    expect(within(rating).getByText(/^Local system · /)).toBeTruthy();
  });
});

// --- "In den Katalog übernehmen" (web-review-queue-promote) -------------------------------------

const RATING = "element:einkauf.lieferantenbewertung";
const EXPORT = "interface:einkauf.erp_bewertung";
const PROMOTED = "element:lieferantenbewertung";
const PREVIEW_ROUTE = /^\/api\/v1\/refs\/([^/]+)\/edits\/preview$/;
const COMMIT_ROUTE = /^\/api\/v1\/refs\/([^/]+)\/edits$/;

async function localReview(key: string): Promise<Diagnostic> {
  const { diagnostics } = await exampleCompiled();
  const found = diagnostics.find((item) => item.code === "C4V-LOC-001" && item.target === key);
  if (found === undefined) throw new Error(`no C4V-LOC-001 on ${key}`);
  return found;
}

/** The server's preview of promoting the operations' locals (what the planner answers). */
async function promotePreview(
  operations: readonly PromoteLocal[],
  overrides: Partial<EditPreview> = {},
): Promise<EditPreview> {
  const renamedKeys: Record<ElementKey, ElementKey> = {};
  for (const operation of operations) {
    renamedKeys[operation.local] = promotedKey(
      operation.local,
      operation.id ?? localIdOf(operation.local),
    );
  }
  const resolved = await Promise.all(operations.map((operation) => localReview(operation.local)));
  return {
    baseCommit: EXAMPLE_COMMIT,
    planHash: `planhash-${operations.length}`,
    files: [
      { path: "catalog/systems.c4v", change: "modified" },
      ...(operations.length > 1
        ? [{ path: "catalog/interfaces.c4v", change: "modified" as const }]
        : []),
      { path: "departments/einkauf/einkauf.c4v", change: "modified" },
    ],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: Object.fromEntries(
      Object.entries(renamedKeys).sort(([a], [b]) => (a < b ? -1 : 1)),
    ) as Record<ElementKey, ElementKey>,
    introduced: [],
    resolved,
    names: { [PROMOTED]: "Lieferantenbewertung.xlsx" },
    parents: {},
    steps: {},
    summaries: operations.map((operation) => ({
      op: "promoteLocal" as const,
      params: { local: operation.local },
    })),
    canSubmit: true,
    ...overrides,
  };
}

interface PromoteApi {
  readonly previews: PreviewEditsRequest[];
  readonly commits: { readonly ref: string; readonly body: CommitEditsRequest }[];
  readonly previewRefs: string[];
  /** The bodies of `createProposal` ("Als Vorschlag senden"). */
  readonly proposals: CreateOperationsProposalRequest[];
}

/** What a test answers before the routes below: a failed commit, the compile after it. */
interface ExtraRoutes {
  /** The answer to the commit with this number (1 for the first); `undefined`: a new commit. */
  readonly commit?: (attempt: number) => Response | undefined;
  /** Any other request first. */
  readonly routes?: (request: ApiRequest, api: PromoteApi) => Response | undefined;
}

/**
 * The proposal list plus `previewEdits` (planned by `answer`, default `promotePreview`),
 * `commitEdits` (a new commit on the ref) at any ref and `createProposal` (proposal #14).
 */
function promoteRoutes(
  answer: (body: PreviewEditsRequest) => Promise<Response> = async (body) =>
    json(200, await promotePreview(body.operations as PromoteLocal[])),
  extra: ExtraRoutes = {},
) {
  const api: PromoteApi = { previews: [], commits: [], previewRefs: [], proposals: [] };
  const proposals = proposalRoutes(() => page([proposal(13)]));
  const routes = (request: ApiRequest): Response | Promise<Response> | undefined => {
    const answered = extra.routes?.(request, api);
    if (answered !== undefined) return answered;
    const preview = PREVIEW_ROUTE.exec(request.url);
    if (request.method === "POST" && preview !== null) {
      const body = request.body as PreviewEditsRequest;
      api.previews.push(body);
      api.previewRefs.push(decodeURIComponent(preview[1] ?? ""));
      return answer(body);
    }
    if (request.method === "POST" && request.url === "/api/v1/proposals") {
      const body = request.body as CreateOperationsProposalRequest;
      api.proposals.push(body);
      return json(201, proposal(14, { title: body.title, base: body.base, origin: "review" }));
    }
    const commit = COMMIT_ROUTE.exec(request.url);
    if (request.method === "POST" && commit !== null) {
      const ref = decodeURIComponent(commit[1] ?? "");
      const body = request.body as CommitEditsRequest;
      api.commits.push({ ref, body });
      const refused = extra.commit?.(api.commits.length);
      if (refused !== undefined) return refused;
      return json(200, {
        ref,
        commit: NEW_COMMIT,
        parent: body.expectedHead,
      } satisfies CommitEditsResponse);
    }
    return proposals.routes(request);
  };
  return { api, routes };
}

// A dialog's preview is awaited with `previewSettled()`: until the input rested
// `EDIT_PREVIEW_DELAY_MS` and the plan is answered, not until a deadline. Call it once the dialog
// is open or the input is made; then a `getBy*` only reads what the preview rendered.

async function openPromote(options: {
  readonly name: string;
  readonly url?: string;
  readonly locale?: "de" | "en";
  readonly answer?: (body: PreviewEditsRequest) => Promise<Response>;
  readonly model?: (model: CompanyModel) => CompanyModel;
  readonly extra?: ExtraRoutes;
}) {
  const { api, routes } = promoteRoutes(options.answer, options.extra);
  const base = await workspace();
  const result =
    options.model === undefined
      ? base.result
      : { ...base.result, model: options.model(base.result.model) };
  const rendered = await renderApp({
    url: options.url ?? "/r/main/review/local",
    session: EXPERT,
    workspace: { ...base, result },
    routes,
    locale: options.locale,
  });
  const row = await screen.findByRole("article", { name: options.name });
  await rendered.user.click(
    within(row).getByRole("button", {
      name: options.locale === "en" ? "Promote to catalog" : "In den Katalog übernehmen",
    }),
  );
  const dialog = await screen.findByRole("dialog");
  return { ...rendered, api, row, dialog };
}

function submitButton(dialog: HTMLElement, name = "Übernehmen") {
  return within(dialog).getByRole("button", { name });
}

/** The 12px reason a disabled button points at. */
function reasonOf(button: HTMLElement): string | undefined {
  const id = button.getAttribute("aria-describedby");
  return id === null ? undefined : (document.getElementById(id)?.textContent ?? undefined);
}

describe("promote: what the dialog offers", () => {
  test("related locals, the default file, a free id and the batch order", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const queue = localReviewQueue(model, diagnostics, "de");
    const items = queue.groups.flatMap((group) => group.items);
    const rating = items.find((item) => item.element.key === RATING);
    const exported = items.find((item) => item.element.key === EXPORT);
    if (rating === undefined || exported === undefined) throw new Error("missing locals");

    // The system: the interface on it may come along; the interface needs the system.
    const forRating = relatedLocals(queue, rating);
    expect(forRating.requires).toEqual([]);
    expect(forRating.dependents.map((item) => item.element.key)).toEqual([EXPORT]);
    const forExport = relatedLocals(queue, exported);
    expect(forExport.requires.map((item) => item.element.key)).toEqual([RATING]);
    expect(forExport.dependents).toEqual([]);

    expect(defaultCatalogFile(model, "system")).toBe("catalog/systems.c4v");
    expect(defaultCatalogFile(model, "interface")).toBe("catalog/interfaces.c4v");
    expect(defaultCatalogFile(model, "data")).toBe("catalog/masterdata.c4v");
    expect(catalogFiles(model, "system")).toContain("catalog/systems.c4v");
    expect(catalogFiles(model, "system").every((path) => path.startsWith("catalog/"))).toBe(true);

    // A taken id gets the planner's suffix; departments take element ids too (C4V-ID-003).
    const taken = takenCatalogIds(model, "element");
    expect(taken.has("erp")).toBe(true);
    expect(taken.has("einkauf")).toBe(true);
    expect(taken.has("lieferantenbewertung")).toBe(false);
    expect(freeId("erp", taken)).toBe("erp_2");
    expect(promoteIdState(model, RATING, "erp")).toEqual({ status: "taken", suggestion: "erp_2" });
    expect(promoteIdState(model, RATING, "2fa")).toEqual({ status: "invalid" });

    const form = initialPromoteForm(model, exported, forExport);
    expect(form).toEqual({
      file: "catalog/interfaces.c4v",
      id: "erp_bewertung",
      along: new Set([RATING]),
    });
    // What the element refers to goes first; the element keeps the form's file and id.
    expect(promoteOperations(model, exported, forExport, form)).toEqual({
      operations: [
        { op: "promoteLocal", local: RATING },
        { op: "promoteLocal", local: EXPORT, file: "catalog/interfaces.c4v", id: "erp_bewertung" },
      ],
      index: 1,
    });
    const system = initialPromoteForm(model, rating, forRating);
    expect(
      promoteOperations(model, rating, forRating, { ...system, along: new Set([EXPORT]) }),
    ).toEqual({
      operations: [
        {
          op: "promoteLocal",
          local: RATING,
          file: "catalog/systems.c4v",
          id: "lieferantenbewertung",
        },
        { op: "promoteLocal", local: EXPORT },
      ],
      index: 0,
    });
  });

  test("whether the declaration states its owner", () => {
    const text = [
      "department einkauf {",
      '  local system tabelle "Tabelle" {',
      "    // owner einkauf would be a comment",
      "    category spreadsheet",
      "  }",
      '  local system tool "Tool" {',
      "    owner einkauf",
      "  }",
      "}",
    ].join("\n");
    const range = (start: number, end: number) => ({
      start: { line: start, character: 2 },
      end: { line: end, character: 3 },
    });
    expect(declaresOwner(text, range(1, 4))).toBe(false);
    expect(declaresOwner(text, range(5, 7))).toBe(true);
  });
});

describe("promote dialog", () => {
  test("previews the system, offers its interface, and commits with the plan's hash", async () => {
    const { dialog, user, api } = await openPromote({ name: "Lieferantenbewertung.xlsx" });

    expect(within(dialog).getByRole("heading", { name: "In den Katalog übernehmen" })).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Lieferantenbewertung.xlsx wird ein System im Katalog. Verweise anderer Abteilungen werden umgeschrieben; Einkauf verweist weiter darauf.",
      ),
    ).toBeTruthy();
    const file = within(dialog).getByRole("combobox", { name: "Zieldatei" });
    expect((file as HTMLSelectElement).value).toBe("catalog/systems.c4v");
    expect(
      within(dialog).getByText("Standard für Systeme; oder eine neue Katalogdatei"),
    ).toBeTruthy();
    const id = within(dialog).getByRole("textbox", { name: "ID im Katalog" });
    expect((id as HTMLInputElement).value).toBe("lieferantenbewertung");
    expect(
      within(dialog).getByText("Frei. Ist die ID vergeben, schlägt der Dialog eine andere vor."),
    ).toBeTruthy();
    const along = within(dialog).getByRole("checkbox", {
      name: /^Auch übernehmen: Umsätze je Lieferant/,
    });
    expect(along).toHaveProperty("checked", false);
    expect(
      within(dialog).getByText(
        "Sonst bleibt die Schnittstelle lokal und verweist auf das Katalog-System.",
      ),
    ).toBeTruthy();

    // The preview: the gate, the key change, the owner the promote writes, files and findings.
    await previewSettled();
    within(dialog).getByText("Keine neuen Fehler");
    expect(api.previews).toEqual([
      {
        operations: [
          {
            op: "promoteLocal",
            local: RATING,
            file: "catalog/systems.c4v",
            id: "lieferantenbewertung",
          },
        ],
      },
    ]);
    expect(within(dialog).getByText(/^Geprüft gegen main, Stand/).textContent).toBe(
      "Geprüft gegen main, Stand 1111111",
    );
    const keys = within(dialog).getByRole("region", { name: "Schlüssel" });
    expect([...keys.querySelectorAll("[data-renamed]")].map((line) => line.textContent)).toEqual([
      `${RATING} → ${PROMOTED}`,
    ]);
    expect(
      await within(keys).findByText(
        /C4visual-Renamed-Key; Kommentare und Verweise folgen dem neuen Schlüssel\. Eigentümer wird Einkauf \(fehlte bisher\)\.$/,
      ),
    ).toBeTruthy();
    const files = within(dialog).getByRole("region", { name: "Dateien" });
    expect([...files.querySelectorAll("[data-file]")].map((line) => line.textContent)).toEqual([
      "catalog/systems.c4vgeändert",
      "departments/einkauf/einkauf.c4vgeändert",
    ]);
    const findings = within(dialog).getByRole("region", { name: "Diagnosen · 1 behoben" });
    const rows = [...findings.querySelectorAll("tbody tr")];
    expect(
      rows.map((row) => [row.getAttribute("data-code"), row.getAttribute("data-state")]),
    ).toEqual([["C4V-LOC-001", "resolved"]]);

    // Promoting the interface as well plans both, the system first.
    await user.click(along);
    await previewSettled();
    expect(api.previews).toHaveLength(2);
    expect(api.previews[1]?.operations).toEqual([
      {
        op: "promoteLocal",
        local: RATING,
        file: "catalog/systems.c4v",
        id: "lieferantenbewertung",
      },
      { op: "promoteLocal", local: EXPORT },
    ]);
    expect([...keys.querySelectorAll("[data-renamed]")].map((line) => line.textContent)).toEqual([
      `${RATING} → ${PROMOTED}`,
      `${EXPORT} → interface:erp_bewertung`,
    ]);
    expect(within(dialog).getByRole("region", { name: "Diagnosen · 2 behoben" })).toBeTruthy();

    // "Übernehmen" commits the previewed plan; the server sets origin review and Renamed-Key.
    await user.click(submitButton(dialog));
    await within(dialog).findByText("Gespeichert");
    expect(api.commits).toEqual([
      {
        ref: "main",
        body: {
          operations: [
            {
              op: "promoteLocal",
              local: RATING,
              file: "catalog/systems.c4v",
              id: "lieferantenbewertung",
            },
            { op: "promoteLocal", local: EXPORT },
          ],
          expectedHead: EXAMPLE_COMMIT,
          planHash: "planhash-2",
        },
      },
    ]);
    expect(within(dialog).getByText("main steht jetzt auf 89abcde.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("the interface needs its local system: the row says so, the dialog brings it along", async () => {
    const { dialog, row, api, user } = await openPromote({
      name: "Umsätze je Lieferant",
      answer: async (body) => {
        const operations = body.operations as PromoteLocal[];
        if (operations.some((operation) => operation.local === RATING)) {
          return json(200, await promotePreview(operations));
        }
        return json(422, {
          code: "invalid_edit",
          message: "depends on a local element",
          details: {
            index: 0,
            reason: "depends_on_local",
            params: { element: EXPORT, local: RATING },
          },
        });
      },
    });
    expect(
      within(row).getByText(
        "Hängt an Lieferantenbewertung.xlsx (lokal): Übernehmen bietet das System mit an.",
      ),
    ).toBeTruthy();

    const required = within(dialog).getByRole("region", {
      name: "Lokale Elemente, auf die es verweist",
    });
    const along = within(required).getByRole("checkbox", {
      name: /^Auch übernehmen: Lieferantenbewertung\.xlsx/,
    });
    expect(along).toHaveProperty("checked", true);
    expect(
      (within(dialog).getByRole("combobox", { name: "Zieldatei" }) as HTMLSelectElement).value,
    ).toBe("catalog/interfaces.c4v");
    await previewSettled();
    expect(api.previews).toHaveLength(1);
    expect(api.previews[0]?.operations).toEqual([
      { op: "promoteLocal", local: RATING },
      { op: "promoteLocal", local: EXPORT, file: "catalog/interfaces.c4v", id: "erp_bewertung" },
    ]);

    // Without the system the planner refuses (depends_on_local), and nothing can be committed.
    await user.click(along);
    await previewSettled();
    within(dialog).getByText(
      "einkauf.erp_bewertung lässt sich noch nicht in den Katalog übernehmen: Es hängt von einkauf.lieferantenbewertung ab, das noch lokal ist.",
    );
    expect(within(dialog).queryByText("Vorschau wird berechnet …")).toBeNull();
    expect(submitButton(dialog)).toHaveProperty("disabled", true);
    expect(reasonOf(submitButton(dialog))).toBe("Erst nach der Vorschau");
  });

  test("a taken id: the dialog suggests a free one, and the planner's refusal marks the field", async () => {
    const { dialog, api, user } = await openPromote({
      name: "Lieferantenbewertung.xlsx",
      // The catalog already has a system with the local's id.
      model: (model) => {
        const erp = model.elements["element:erp"];
        if (erp === undefined) throw new Error("no erp");
        return {
          elements: { ...model.elements, [PROMOTED]: { ...erp, key: PROMOTED, name: "Bewertung" } },
        };
      },
      answer: async (body) => {
        const [operation] = body.operations as PromoteLocal[];
        if (operation?.id === "bewertung") {
          return json(422, {
            code: "invalid_edit",
            message: "id taken",
            details: {
              index: 0,
              reason: "id_taken",
              params: { id: "bewertung", suggestion: "bewertung_2" },
            },
          });
        }
        return json(200, await promotePreview(body.operations as PromoteLocal[]));
      },
    });
    const id = within(dialog).getByRole("textbox", { name: "ID im Katalog" }) as HTMLInputElement;
    expect(id.value).toBe("lieferantenbewertung_2");
    expect(
      within(dialog).getByText("Frei. lieferantenbewertung ist im Katalog schon vergeben."),
    ).toBeTruthy();
    await previewSettled();
    expect(api.previews).toHaveLength(1);
    expect(api.previews[0]?.operations[0]).toMatchObject({ id: "lieferantenbewertung_2" });

    // An id the model shows as taken is not sent.
    await user.clear(id);
    await user.type(id, "erp");
    expect(within(dialog).getByText("Vergeben. Frei wäre erp_2.")).toBeTruthy();
    expect(id.getAttribute("aria-invalid")).toBe("true");
    expect(submitButton(dialog)).toHaveProperty("disabled", true);

    // One the planner finds taken comes back with its suggestion.
    await user.clear(id);
    await user.type(id, "bewertung");
    await previewSettled();
    const alert = within(dialog).getByRole("alert");
    expect(alert.textContent).toBe(
      "Die Kennung bewertung ist schon vergeben. Frei wäre bewertung_2.",
    );
    expect(id.getAttribute("aria-invalid")).toBe("true");
    expect(api.previews).toHaveLength(2);
  });

  test("the id hint: the own id free, a reserved word refused before any preview", async () => {
    const { dialog, api, user } = await openPromote({ name: "Lieferantenbewertung.xlsx" });
    await previewSettled();
    expect(api.previews).toHaveLength(1);
    const id = within(dialog).getByRole("textbox", { name: "ID im Katalog" }) as HTMLInputElement;
    // Another free id: the local's own id is not taken, so nothing says it is.
    await user.clear(id);
    await user.type(id, "bewertung");
    expect(
      within(dialog).getByText("Frei. Ist die ID vergeben, schlägt der Dialog eine andere vor."),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/ist im Katalog schon vergeben/)).toBeNull();
    await previewSettled();
    expect(api.previews).toHaveLength(2);
    // A reserved word is no id: the field says why, and nothing is sent.
    await user.clear(id);
    await user.type(id, "system");
    expect(
      within(dialog).getByText(
        "system ist ein reserviertes Wort der Sprache und keine gültige ID.",
      ),
    ).toBeTruthy();
    expect(id.getAttribute("aria-invalid")).toBe("true");
    await previewSettled();
    expect(api.previews).toHaveLength(2);
    expect(submitButton(dialog)).toHaveProperty("disabled", true);
  });

  test("a failed commit: 'Erneut versuchen' sends it again", async () => {
    const { dialog, api, user } = await openPromote({
      name: "Lieferantenbewertung.xlsx",
      extra: {
        commit: (attempt) => (attempt === 1 ? apiErrorResponse(500, "internal_error") : undefined),
      },
    });
    await previewSettled();
    within(dialog).getByText("Keine neuen Fehler");
    await user.click(submitButton(dialog));
    const alert = await within(dialog).findByRole("alert");
    expect(api.commits).toHaveLength(1);
    const previews = api.previews.length;
    await user.click(within(alert).getByRole("button", { name: "Erneut versuchen" }));
    await within(dialog).findByText("Gespeichert");
    expect(api.commits).toHaveLength(2);
    expect(api.commits[1]?.body).toEqual(api.commits[0]?.body);
    expect(api.previews).toHaveLength(previews);
  });

  test.each([
    ["promote, the server stored it", openPromote, "Lieferantenbewertung.xlsx", true],
    ["promote, the server never stored it", openPromote, "Lieferantenbewertung.xlsx", false],
    ["map, the server stored it", openMap, "Schichtplan.xlsx", true],
    ["map, the server never stored it", openMap, "Schichtplan.xlsx", false],
  ] as const)(
    "retries the same request after a lost proposal answer (%s)",
    async (_case, open, name, stored) => {
      const requests: CreateOperationsProposalRequest[] = [];
      const made = new Map<string, ProposalListItem>();
      let lookups = 0;
      const { dialog, user } = await open({
        name,
        extra: {
          routes: (request) => {
            const url = new URL(request.url, "http://localhost");
            if (url.pathname !== "/api/v1/proposals") return undefined;
            if (request.method === "GET") {
              if (url.searchParams.get("createdBy") !== "u-dirk") return undefined;
              lookups++;
              return json(200, page([proposal(13, { title: requests[0]?.title })]));
            }
            const body = request.body as CreateOperationsProposalRequest;
            requests.push(body);
            const id = body.requestId;
            if (id === undefined) return apiErrorResponse(400, "bad_request");
            const existing = made.get(id);
            const created =
              existing ??
              proposal(14 + made.size, {
                title: body.title,
                base: body.base,
                target: body.target,
                origin: "review",
              });
            if (requests.length > 1 || stored) made.set(id, created);
            return requests.length === 1
              ? apiErrorResponse(502, "internal_error")
              : json(201, created);
          },
        },
      });
      await previewSettled();
      const submit = submitButton(dialog, "Als Vorschlag senden");
      expect(submit).toHaveProperty("disabled", false);
      await user.click(submit);
      const alert = await within(dialog).findByRole("alert");
      await user.click(within(alert).getByRole("button", { name: "Erneut versuchen" }));
      await within(dialog).findByText("Vorschlag gesendet");
      expect(requests).toHaveLength(2);
      expect(requests[0]?.requestId).toEqual(expect.any(String));
      expect(requests[1]).toEqual(requests[0]);
      expect(made.size).toBe(1);
      expect(lookups).toBe(0);
      expect(within(dialog).getByText(/^#14 „/)).toBeTruthy();
    },
  );

  test("closed after the commit took its row away: the focus goes to the heading", async () => {
    const { diagnostics } = await exampleCompiled();
    const { dialog, row, user } = await openPromote({
      name: "Lieferantenbewertung.xlsx",
      extra: {
        // After the commit the compile no longer has the local: it left the list.
        routes: (request, api) => {
          if (api.commits.length === 0 || request.method !== "GET") return undefined;
          if (!/^\/api\/v1\/refs\/[^/]+\/diagnostics/.test(request.url)) return undefined;
          return json(200, {
            commit: EXAMPLE_COMMIT,
            diagnostics: diagnostics.filter((diagnostic) => diagnostic.target !== RATING),
          });
        },
      },
    });
    await previewSettled();
    within(dialog).getByText("Keine neuen Fehler");
    await user.click(submitButton(dialog));
    await within(dialog).findByText("Gespeichert");
    await waitFor(() => expect(row.isConnected).toBe(false));
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { level: 2, name: "Lokale Elemente" }),
      ),
    );
  });

  test("on main the Expert sends the promote as a new proposal instead", async () => {
    const { dialog, user, api } = await openPromote({ name: "Lieferantenbewertung.xlsx" });
    await previewSettled();
    within(dialog).getByText("Keine neuen Fehler");

    // VORSCHLAG: the title suggested from the change, editable; required for the proposal only.
    const section = within(dialog).getByRole("region", { name: "Vorschlag" });
    const title = within(section).getByRole("textbox", { name: "Titel des Vorschlags" });
    expect((title as HTMLInputElement).value).toBe(
      "Lieferantenbewertung.xlsx in den Katalog übernehmen",
    );
    expect(title.getAttribute("maxlength")).toBe("120");
    expect(
      within(section).getByText(
        "Für „Als Vorschlag senden“ · höchstens 120 Zeichen · aus der Änderung vorgeschlagen",
      ),
    ).toBeTruthy();
    await user.clear(title);
    const propose = submitButton(dialog, "Als Vorschlag senden");
    expect(propose).toHaveProperty("disabled", true);
    expect(reasonOf(propose)).toBe("Erst einen Titel eingeben");
    expect(submitButton(dialog)).toHaveProperty("disabled", false);
    await user.type(title, "  Lieferantenbewertung in den Katalog ");
    expect(propose).toHaveProperty("disabled", false);

    // `createProposal` from the previewed operations; the server sets origin review.
    await user.click(propose);
    await within(dialog).findByText("Vorschlag gesendet");
    expect(api.commits).toEqual([]);
    expect(api.proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title: "Lieferantenbewertung in den Katalog",
        target: "main",
        base: EXAMPLE_COMMIT,
        operations: [
          {
            op: "promoteLocal",
            local: RATING,
            file: "catalog/systems.c4v",
            id: "lieferantenbewertung",
          },
        ],
      },
    ]);
    expect(
      within(dialog).getByText(
        "#14 „Lieferantenbewertung in den Katalog“ wartet auf die Prüfung. main bleibt bis zur Übernahme unverändert.",
      ),
    ).toBeTruthy();
    const open = within(dialog).getByRole("link", { name: "Vorschlag öffnen" });
    expect(open.getAttribute("href")).toBe("/r/main/review/proposals/14");
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("a change that adds an error cannot be committed", async () => {
    const { dialog } = await openPromote({
      name: "Lieferantenbewertung.xlsx",
      answer: async (body) => {
        const operations = body.operations as PromoteLocal[];
        const error: Diagnostic = {
          code: "C4V-REF-001",
          severity: "error",
          params: { reference: "lieferantenbewertung", file: "departments/vertrieb/vertrieb.c4v" },
        };
        return json(
          200,
          await promotePreview(operations, { introduced: [error], canSubmit: false }),
        );
      },
    });
    await previewSettled();
    within(dialog).getByText("1 neuer Fehler");
    const submit = submitButton(dialog);
    expect(submit).toHaveProperty("disabled", true);
    expect(reasonOf(submit)).toBe("Erst den Fehler beheben");
    const propose = submitButton(dialog, "Als Vorschlag senden");
    expect(propose).toHaveProperty("disabled", true);
    expect(reasonOf(propose)).toBe("Erst den Fehler beheben");
    expect(
      within(dialog).getByRole("region", { name: "Diagnosen · 1 neu · 1 behoben" }),
    ).toBeTruthy();
  });

  test("a new catalog file: only a catalog/*.c4v path is sent", async () => {
    const { dialog, api, user } = await openPromote({ name: "Schichtplan.xlsx" });
    await previewSettled();
    expect(api.previews).toHaveLength(1);
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Zieldatei" }), [
      "Neue Katalogdatei …",
    ]);
    const path = within(dialog).getByRole("textbox", { name: "Pfad der neuen Katalogdatei" });
    await user.type(path, "werkzeuge.c4v");
    expect(within(dialog).getByText("Ein Pfad unter catalog/, der auf .c4v endet")).toBeTruthy();
    expect(path.getAttribute("aria-invalid")).toBe("true");
    await user.clear(path);
    await user.type(path, "catalog/werkzeuge.c4v");
    await previewSettled();
    expect(api.previews).toHaveLength(2);
    expect(api.previews[1]?.operations).toEqual([
      {
        op: "promoteLocal",
        local: "element:produktion.schichtplan",
        file: "catalog/werkzeuge.c4v",
        id: "schichtplan",
      },
    ]);
  });

  test("on a proposal ref the commit goes onto the proposal", async () => {
    const { dialog, api, user } = await openPromote({
      name: "Schichtplan.xlsx",
      url: "/r/proposal%2F13/review/local",
    });
    await previewSettled();
    within(dialog).getByText("Keine neuen Fehler");
    expect(api.previewRefs).toEqual(["proposal/13"]);
    // The commit is one more commit of proposal 13: no new proposal from here.
    expect(within(dialog).queryByRole("button", { name: "Als Vorschlag senden" })).toBeNull();
    expect(within(dialog).queryByRole("region", { name: "Vorschlag" })).toBeNull();
    await user.click(submitButton(dialog));
    await within(dialog).findByText("Gespeichert");
    expect(api.commits.map((commit) => commit.ref)).toEqual(["proposal/13"]);
  });

  test("a snapshot is read-only", async () => {
    await renderApp({
      url: "/r/snapshot%2Fist-2026-q4/review/local",
      session: EXPERT,
      workspace: await workspace(),
      routes: proposalRoutes(() => page([])).routes,
    });
    const row = await screen.findByRole("article", { name: "Schichtplan.xlsx" });
    const promote = within(row).getByRole("button", { name: "In den Katalog übernehmen" });
    expect(promote).toHaveProperty("disabled", true);
    expect(reasonOf(promote)).toBe("nur auf main, Szenarien und Vorschlägen");
    const map = within(row).getByRole("button", { name: "Vorhandenem Element zuordnen" });
    expect(map).toHaveProperty("disabled", true);
    expect(reasonOf(map)).toBe("nur auf main, Szenarien und Vorschlägen");
  });

  test("English", async () => {
    const { dialog } = await openPromote({ name: "Lieferantenbewertung.xlsx", locale: "en" });
    expect(within(dialog).getByRole("heading", { name: "Promote to catalog" })).toBeTruthy();
    expect(within(dialog).getByRole("combobox", { name: "Target file" })).toBeTruthy();
    expect(within(dialog).getByRole("textbox", { name: "Id in the catalog" })).toBeTruthy();
    await previewSettled();
    within(dialog).getByText("No new errors");
    expect(within(dialog).getByRole("button", { name: "Promote" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Send as proposal" })).toBeTruthy();
    expect(within(dialog).getByRole("textbox", { name: "Proposal title" })).toBeTruthy();
  });
});

// --- "Vorhandenem Element zuordnen" (web-review-queue-map) ---------------------------------------

const SHIFTS = "element:produktion.schichtplan";
const PLANNER_ROLE = "role:produktion.fertigungsplaner";

/** The server's preview of mapping `local` onto `target` (what the planner answers). */
async function mapPreview(
  operation: MapLocal,
  overrides: Partial<EditPreview> = {},
): Promise<EditPreview> {
  const resolved = [await localReview(operation.local)];
  if (operation.local === SHIFTS) resolved.push(SIMILAR);
  return {
    baseCommit: EXAMPLE_COMMIT,
    planHash: "planhash-map",
    files: [
      {
        path:
          operation.local === SHIFTS
            ? "departments/produktion/produktion.c4v"
            : "departments/einkauf/einkauf.c4v",
        change: "modified",
      },
    ],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: { [operation.local]: operation.target },
    introduced: [],
    resolved,
    names: {},
    parents: {},
    steps: {},
    summaries: [{ op: "mapLocal", params: { local: operation.local, target: operation.target } }],
    canSubmit: true,
    ...overrides,
  };
}

const mapAnswer = async (body: PreviewEditsRequest) =>
  json(200, await mapPreview(body.operations[0] as MapLocal));

async function openMap(options: {
  readonly name: string;
  readonly url?: string;
  readonly locale?: "de" | "en";
  readonly answer?: (body: PreviewEditsRequest) => Promise<Response>;
  readonly i18n?: ReturnType<typeof markedI18n>;
  readonly extra?: ExtraRoutes;
}) {
  const { api, routes } = promoteRoutes(options.answer ?? mapAnswer, options.extra);
  const rendered = await renderApp({
    url: options.url ?? "/r/main/review/local",
    session: EXPERT,
    workspace: await workspace([SIMILAR]),
    routes,
    locale: options.locale,
    ...(options.i18n === undefined ? {} : { i18n: options.i18n }),
  });
  const row = await screen.findByRole("article", { name: options.name });
  const name =
    options.i18n !== undefined
      ? "⟦Vorhandenem Element zuordnen⟧"
      : options.locale === "en"
        ? "Map to existing element"
        : "Vorhandenem Element zuordnen";
  await rendered.user.click(within(row).getByRole("button", { name }));
  const dialog = await screen.findByRole("dialog");
  return { ...rendered, api, row, dialog };
}

function referenceLines(root: HTMLElement): string[] {
  return [...root.querySelectorAll("[data-reference]")].map((line) => line.textContent ?? "");
}

describe("map: what the dialog offers", () => {
  test("targets of the same kind, the LOC-002 candidate and the rewritten references", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const queue = localReviewQueue(model, [...diagnostics, SIMILAR], "de");
    const items = queue.groups.flatMap((group) => group.items);
    const shifts = items.find((item) => item.element.key === SHIFTS);
    const rating = items.find((item) => item.element.key === RATING);
    const exported = items.find((item) => item.element.key === EXPORT);
    if (shifts === undefined || rating === undefined || exported === undefined) {
      throw new Error("missing locals");
    }

    // Only top-level catalog systems: no local system, no module, no other kind.
    const systems = mapTargets(model, shifts.element, "de");
    const keys = systems.map((element) => element.key);
    expect(systems.length).toBeGreaterThan(1);
    expect(systems.every((element) => element.kind === "system")).toBe(true);
    expect(keys).toContain("element:mes");
    expect(keys).not.toContain(RATING);
    expect(keys.some((key) => key.includes("."))).toBe(false);
    const names = systems.map((element) => element.name);
    expect(names).toEqual([...names].sort(new Intl.Collator("de").compare));
    expect(
      mapTargets(model, exported.element, "de").every((element) => element.kind === "interface"),
    ).toBe(true);

    expect(initialMapTarget(shifts, systems)).toBe("element:mes");
    expect(initialMapTarget(rating, mapTargets(model, rating.element, "de"))).toBeUndefined();
    // A candidate that is no target (a module) is not preselected.
    expect(initialMapTarget({ ...shifts, similar: "element:erp.pps" }, systems)).toBeUndefined();

    // The planning role uses MES already: the map keeps it once. The report moves to MES.
    const rewritten = rewrittenReferences(shifts, "element:mes");
    expect(rewritten.map(({ element, path, kept }) => [element.key, path, kept])).toEqual([
      ["report:schichtbericht", ["system"], false],
      [PLANNER_ROLE, ["uses"], true],
    ]);
    expect(rewrittenReferences(shifts, "element:erp")[0]?.kept).toBe(false);
    expect(mapOperation(SHIFTS, "element:mes")).toEqual({
      op: "mapLocal",
      local: SHIFTS,
      target: "element:mes",
    });

    // The rating: the local interface's target and the buyer role's uses.
    expect(
      rewrittenReferences(rating, "element:erp").map(({ element, path }) => [element.key, path]),
    ).toEqual([
      [EXPORT, ["target"]],
      ["role:einkauf.einkaeufer", ["uses"]],
    ]);
    const role = rating.references.find((element) => element.key === "role:einkauf.einkaeufer");
    if (role === undefined) throw new Error("no role");
    expect(localReferenceText(rating.element, role)).toBe("lieferantenbewertung");
    const elsewhere = { ...role, provenance: { ...role.provenance, department: "org:vertrieb" } };
    expect(localReferenceText(rating.element, elsewhere as typeof role)).toBe(
      "einkauf.lieferantenbewertung",
    );
  });

  test("a reference to a part of the local element is listed with the part", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const queue = localReviewQueue(model, diagnostics, "de");
    const shifts = queue.groups
      .flatMap((group) => group.items)
      .find((item) => item.element.key === SHIFTS);
    const role = model.elements[PLANNER_ROLE];
    if (shifts === undefined || role?.kind !== "role") throw new Error("missing");
    const part = `${SHIFTS}.halle` as ElementKey;
    const withPart = {
      ...shifts,
      references: [{ ...role, uses: [...role.uses, { target: part }] }],
    } as typeof shifts;
    const rewritten = rewrittenReferences(withPart, "element:mes");
    expect(rewritten).toHaveLength(1);
    expect(rewritten[0]?.part).toBe(part);
    expect(localReferenceText(shifts.element, role, part)).toBe("schichtplan.halle");
  });
});

describe("map dialog", () => {
  test("the LOC-002 candidate preselected, the rewritten references, then a commit", async () => {
    const { dialog, user, api } = await openMap({ name: "Schichtplan.xlsx" });

    expect(
      within(dialog).getByRole("heading", { name: "Vorhandenem Element zuordnen" }),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Schichtplan.xlsx wird durch ein Element des Katalogs ersetzt; die lokale Deklaration entfällt.",
      ),
    ).toBeTruthy();
    const target = within(dialog).getByRole("combobox", { name: "Ziel" }) as HTMLSelectElement;
    expect(target.value).toBe("element:mes");
    expect(target.selectedOptions[0]?.textContent).toBe("MES · mes");
    expect(
      within(dialog).getByText(
        "Vorgeschlagen, weil der Name ähnlich ist (C4V-LOC-002). Nur Elemente derselben Art.",
      ),
    ).toBeTruthy();

    const references = within(dialog).getByRole("region", {
      name: "Verweise, die umgeschrieben werden · 2",
    });
    expect(referenceLines(references)).toEqual([
      "Bericht Schichtbericht · systemschichtplan → mes",
      "Rolle Fertigungsplaner/in · usesschichtplan → mesMES steht dort schon; es wird nur einmal geführt.",
    ]);
    // A namesake of any kind blocks the map, not only a local one.
    expect(
      within(dialog).getByText(/^Nicht möglich, wenn das Ziel eine andere Art hat/).textContent,
    ).toContain("oder wenn ein gleichnamiges Element den neuen Verweis verdecken würde.");

    // The preview: the key change, files and the findings the map resolves.
    await previewSettled();
    within(dialog).getByRole("region", { name: "Dateien" });
    expect(api.previews).toEqual([
      { operations: [{ op: "mapLocal", local: SHIFTS, target: "element:mes" }] },
    ]);
    const keys = within(dialog).getByRole("region", { name: "Schlüssel" });
    expect([...keys.querySelectorAll("[data-renamed]")].map((line) => line.textContent)).toEqual([
      `${SHIFTS} → element:mes`,
    ]);
    const files = within(dialog).getByRole("region", { name: "Dateien" });
    expect([...files.querySelectorAll("[data-file]")].map((line) => line.textContent)).toEqual([
      "departments/produktion/produktion.c4vgeändert",
    ]);
    const findings = within(dialog).getByRole("region", { name: "Diagnosen · 2 behoben" });
    expect(
      [...findings.querySelectorAll("tbody tr")].map((row) => row.getAttribute("data-code")),
    ).toEqual(["C4V-LOC-001", "C4V-LOC-002"]);

    // "Zuordnen" commits the previewed plan; the server sets origin review and Renamed-Key.
    await user.click(submitButton(dialog, "Zuordnen"));
    await within(dialog).findByText("Gespeichert");
    expect(api.commits).toEqual([
      {
        ref: "main",
        body: {
          operations: [{ op: "mapLocal", local: SHIFTS, target: "element:mes" }],
          expectedHead: EXAMPLE_COMMIT,
          planHash: "planhash-map",
        },
      },
    ]);
    expect(within(dialog).getByText("main steht jetzt auf 89abcde.")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("without a candidate the Expert picks the target; a new error blocks the map", async () => {
    const { dialog, user, api } = await openMap({
      name: "Lieferantenbewertung.xlsx",
      answer: async (body) => {
        // The local interface ERP → Lieferantenbewertung.xlsx would connect ERP to itself.
        const error: Diagnostic = {
          code: "C4V-IF-003",
          severity: "error",
          target: EXPORT,
          params: { interface: EXPORT, system: "element:erp" },
        };
        return json(
          200,
          await mapPreview(body.operations[0] as MapLocal, {
            introduced: [error],
            canSubmit: false,
          }),
        );
      },
    });
    const target = within(dialog).getByRole("combobox", { name: "Ziel" }) as HTMLSelectElement;
    expect(target.value).toBe("");
    expect(target.selectedOptions[0]?.textContent).toBe("Element wählen …");
    expect(within(dialog).getByText("Nur Elemente derselben Art.")).toBeTruthy();
    expect(referenceLines(dialog)).toEqual([
      "Schnittstelle Umsätze je Lieferant · targetlieferantenbewertung",
      "Rolle Einkäufer/in · useslieferantenbewertung",
    ]);
    expect(within(dialog).queryByRole("region", { name: "Schlüssel" })).toBeNull();
    expect(submitButton(dialog, "Zuordnen")).toHaveProperty("disabled", true);
    expect(reasonOf(submitButton(dialog, "Zuordnen"))).toBe("Erst nach der Vorschau");

    await user.selectOptions(target, ["element:erp"]);
    expect(referenceLines(dialog)).toEqual([
      "Schnittstelle Umsätze je Lieferant · targetlieferantenbewertung → erp",
      "Rolle Einkäufer/in · useslieferantenbewertung → erp",
    ]);
    await previewSettled();
    within(dialog).getByRole("region", { name: "Diagnosen · 1 neu · 1 behoben" });
    expect(api.previews[0]?.operations).toEqual([
      { op: "mapLocal", local: RATING, target: "element:erp" },
    ]);
    expect(submitButton(dialog, "Zuordnen")).toHaveProperty("disabled", true);
    expect(reasonOf(submitButton(dialog, "Zuordnen"))).toBe("Erst den Fehler beheben");
    expect(api.commits).toEqual([]);
  });

  test.each([
    [
      "part_references",
      { element: SHIFTS, part: `${SHIFTS}.halle`, file: "departments/produktion/produktion.c4v" },
      "Zuordnen nicht möglich: produktion.schichtplan.halle ist ein Teil von produktion.schichtplan und wird in departments/produktion/produktion.c4v noch verwendet. Die lokale Deklaration entfällt mit ihren Teilen; erst diese Verweise ändern.",
    ],
    [
      "shadowed_reference",
      { element: "element:mes" },
      "Zuordnen nicht möglich: An einem Verweis verdeckt ein anderes gleichnamiges Element mes; der neue Verweis träfe das falsche Element.",
    ],
    [
      "shadowed_reference",
      { element: "field:bestellung.datum" },
      "Zuordnen nicht möglich: Ein Verweis auf das Feld bestellung.datum träfe danach ein anderes gleichnamiges Feld oder keines mehr.",
    ],
    [
      "wrong_kind",
      { element: "element:mes" },
      "Zuordnen nicht möglich: mes ist kein Katalog-Element derselben Art. Ein lokales Element lässt sich nur einem Element derselben Art aus dem Katalog zuordnen.",
    ],
    [
      "duplicate_declaration",
      { element: SHIFTS, file: "departments/produktion/zweite.c4v" },
      "Zuordnen nicht möglich: produktion.schichtplan ist mehrfach deklariert, noch einmal in departments/produktion/zweite.c4v. Beim Zuordnen entfiele nur eine Deklaration; erst die übrigen entfernen.",
    ],
    [
      "not_found",
      { element: SHIFTS },
      "produktion.schichtplan gibt es auf main nicht mehr. Die Seite neu laden und erneut wählen.",
    ],
    [
      "not_department_owned",
      { element: SHIFTS },
      "produktion.schichtplan ist kein lokales Element einer Abteilung und lässt sich nicht zuordnen.",
    ],
  ] as const)("the planner refuses (%s): the dialog says why", async (reason, params, text) => {
    const { dialog } = await openMap({
      name: "Schichtplan.xlsx",
      answer: async () =>
        json(422, {
          code: "invalid_edit",
          message: "refused",
          details: { index: 0, reason, params },
        }),
    });
    await previewSettled();
    const alert = within(dialog).getByRole("alert");
    expect(alert.textContent).toBe(text);
    expect(submitButton(dialog, "Zuordnen")).toHaveProperty("disabled", true);
    // The neutral note stays.
    expect(
      within(dialog).getByText(/^Nicht möglich, wenn das Ziel eine andere Art hat/),
    ).toBeTruthy();
  });

  test("on a scenario the map goes out as a proposal with its suggested title", async () => {
    const { dialog, user, api } = await openMap({
      name: "Schichtplan.xlsx",
      url: "/r/scenario%2Ferp-2027/review/local",
    });
    await previewSettled();
    within(dialog).getByRole("region", { name: "Dateien" });
    const title = within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" });
    expect((title as HTMLInputElement).value).toBe(
      "Schichtplan.xlsx dem vorhandenen Element MES zuordnen",
    );
    await user.click(submitButton(dialog, "Als Vorschlag senden"));
    await within(dialog).findByText("Vorschlag gesendet");
    expect(api.commits).toEqual([]);
    expect(api.proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title: "Schichtplan.xlsx dem vorhandenen Element MES zuordnen",
        target: "scenario/erp-2027",
        base: EXAMPLE_COMMIT,
        operations: [{ op: "mapLocal", local: SHIFTS, target: "element:mes" }],
      },
    ]);
    expect(
      within(dialog).getByText(/^#14 „Schichtplan\.xlsx dem vorhandenen Element MES zuordnen“/),
    ).toBeTruthy();
  });

  test("on a proposal ref the commit goes onto the proposal", async () => {
    const { dialog, api, user } = await openMap({
      name: "Schichtplan.xlsx",
      url: "/r/proposal%2F13/review/local",
    });
    await previewSettled();
    within(dialog).getByRole("region", { name: "Dateien" });
    expect(api.previewRefs).toEqual(["proposal/13"]);
    expect(within(dialog).queryByRole("button", { name: "Als Vorschlag senden" })).toBeNull();
    await user.click(submitButton(dialog, "Zuordnen"));
    await within(dialog).findByText("Gespeichert");
    expect(api.commits.map((commit) => commit.ref)).toEqual(["proposal/13"]);
  });

  test("English", async () => {
    const { dialog } = await openMap({ name: "Schichtplan.xlsx", locale: "en" });
    expect(within(dialog).getByRole("heading", { name: "Map to existing element" })).toBeTruthy();
    expect(within(dialog).getByRole("combobox", { name: "Target" })).toBeTruthy();
    expect(
      within(dialog).getByRole("region", { name: "References that are rewritten · 2" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("MES is there already; it is kept once.")).toBeTruthy();
    await previewSettled();
    within(dialog).getByRole("region", { name: "Files" });
    expect(within(dialog).getByRole("button", { name: "Map" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Send as proposal" })).toBeTruthy();
  });
});

describe("review dialogs: the footer's blockers", () => {
  test("both wait for the preview and the gate; the proposal also for a title", async () => {
    const preview = await promotePreview([{ op: "promoteLocal", local: RATING }]);
    const ready = { status: "ready", operations: [], preview } as const;
    expect(reviewBlockers({ status: "pending" }, "Titel")).toEqual({
      commit: "edit.submit.waitForPreview",
      propose: "edit.submit.waitForPreview",
    });
    expect(reviewBlockers({ ...ready, preview: { ...preview, canSubmit: false } }, "T")).toEqual({
      commit: "edit.submit.fixError",
      propose: "edit.submit.fixError",
    });
    expect(reviewBlockers(ready, "Titel")).toEqual({});
    for (const title of ["", "   ", "x".repeat(121), "zwei\nZeilen"]) {
      expect(reviewBlockers(ready, title)).toEqual({
        propose: "proposals.local.proposal.titleMissing",
      });
    }
    expect(reviewBlockers(ready, ` ${"x".repeat(120)} `)).toEqual({});
  });
});

// --- no hard-coded strings -----------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

function markedI18n() {
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: {
      de: {
        ...resources.de,
        ui: mark(resources.de.ui) as LocaleResources["ui"],
        enums: mark(resources.de.enums) as LocaleResources["enums"],
      },
    },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** Company data (element and department names, keys, codes) and refs shown as they are. */
const DATA =
  /^(?:DM|C4visual|main|Dirk Mertens|Einkauf|Produktion|Lieferantenbewertung\.xlsx|Umsätze je Lieferant|Schichtplan\.xlsx|(?:element|interface):[a-z_.]+|C4V-[A-Z]+-\d{3})$/;

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    if (/\p{L}/u.test(text) && !text.includes("⟦") && !DATA.test(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value === null || !/\p{L}/u.test(value) || value.includes("⟦") || DATA.test(value)) {
        continue;
      }
      // A finding's message comes from the diagnostics texts (`@c4visual/diagnostic-text`).
      if (attribute === "title" && element.hasAttribute("data-finding")) continue;
      found.push(value);
    }
  }
  return found;
}

describe("no hard-coded strings on the tab Lokale Elemente", () => {
  test.each(["expert", "keyuser"] as const)("%s mode", async (audience) => {
    const proposals = proposalRoutes(() => page([proposal(13)]));
    localStorage.setItem("c4v.audience.u-dirk", audience);
    await renderApp({
      url: "/r/main/review/local",
      session: session({ user: { id: "u-dirk", displayName: "Dirk Mertens" }, role: "expert" }),
      workspace: await workspace(),
      routes: proposals.routes,
      i18n: markedI18n(),
    });
    await screen.findAllByRole("article");
    expect(unmarkedTexts(document.body)).toEqual([]);
  });

  test("the promote dialog", async () => {
    const { routes } = promoteRoutes(async (body) =>
      json(200, await promotePreview(body.operations as PromoteLocal[], { resolved: [] })),
    );
    const { user } = await renderApp({
      url: "/r/main/review/local",
      session: EXPERT,
      workspace: await workspace(),
      routes,
      i18n: markedI18n(),
    });
    const row = await screen.findByRole("article", { name: "Lieferantenbewertung.xlsx" });
    await user.click(within(row).getByRole("button", { name: "⟦In den Katalog übernehmen⟧" }));
    const dialog = await screen.findByRole("dialog");
    await previewSettled();
    within(dialog).getByText("⟦Keine neuen Fehler⟧");
    await within(dialog).findByText(/⟦Eigentümer wird/);
    // File paths and the short commit are company data, shown as they are.
    const paths = /^(?:catalog|departments)\/[a-z/-]+\.c4v$/;
    expect(unmarkedTexts(dialog).filter((text) => !paths.test(text))).toEqual([]);
  });

  test("the map dialog", async () => {
    // Finding messages come from the diagnostics texts, which are not marked.
    const { dialog } = await openMap({
      name: "Schichtplan.xlsx",
      i18n: markedI18n(),
      answer: async (body) =>
        json(200, await mapPreview(body.operations[0] as MapLocal, { resolved: [] })),
    });
    await previewSettled();
    within(dialog).getByRole("region", { name: "⟦Dateien⟧" });
    // File paths, DSL references and field paths are company data, shown as they are.
    const data = /^(?:departments\/[a-z/]+\.c4v|schichtplan|mes|uses|system)$/;
    expect(unmarkedTexts(dialog).filter((text) => !data.test(text))).toEqual([]);
  });
});
