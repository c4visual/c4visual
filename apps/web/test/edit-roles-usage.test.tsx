// "Wer nutzt was" in edit mode on Mein Bereich (web-form-roles-usage; EditSections design):
// the drafts and their operations (pure), what "System hinzufügen" offers, and the section form
// through the plumbing: a Key-User adds, changes and removes roles and systems and sends them as
// one proposal (addRole, updateRole, removeDeclaration, addUsage, removeUsage); removing a role
// Order-to-Cash still uses shows what would break (the gate's note, "Rolle wird noch verwendet",
// the disabled send) and "Rückgängig" brings it back; refused fields; an Expert's "Speichern".
// The previews are the real plans of the example (`applyOperations`), so the batch is one the
// planner accepts.
import {
  type CommitEditsRequest,
  type CreateOperationsProposalRequest,
  type EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { applyOperations } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { EditOperation, ModelElement, Usage } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import {
  brokenLanes,
  newRoleDraft,
  parseCount,
  type RoleDraft,
  removedRoleOf,
  roleDrafts,
  roleFieldOf,
  rolesUsageOperations,
  usageOptions,
} from "../src/features/edit/forms/roles-usage";
import { findElement, qualifiedName } from "../src/features/views/names";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, json, pasteInto, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { holds, previewSettled } from "./settle";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const COMMIT_URL = "/api/v1/refs/main/edits";
const PROPOSALS_URL = "/api/v1/proposals";

const VERTRIEB_KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

const AUSSENDIENST = "role:vertrieb.aussendienst";
const INNENDIENST = "role:vertrieb.innendienst";

/** The design's change, plus a removed role and a new one: every operation of the form. */
const BATCH: readonly EditOperation[] = [
  { op: "removeDeclaration", element: AUSSENDIENST },
  { op: "updateRole", role: INNENDIENST, count: 14 },
  { op: "removeUsage", by: INNENDIENST, target: "element:dms" },
  { op: "addUsage", by: INNENDIENST, target: "element:webshop" },
  {
    op: "addRole",
    department: "org:vertrieb",
    name: "Vertriebsleitung",
    count: 2,
    uses: [{ target: "element:crm" }],
  },
];

/** Removing the role Order-to-Cash's lane Lane_Innendienst still uses. */
const REMOVE_INNENDIENST: readonly EditOperation[] = [
  { op: "removeDeclaration", element: INNENDIENST },
];

/** The `EditPreview` of `operations` on the example, from the engine's real plan. */
async function planned(operations: readonly EditOperation[]): Promise<EditPreview> {
  const applied = await applyOperations(EXAMPLE_FILES, operations);
  if (!applied.ok) throw new Error(`refused: ${applied.failure.reason}`);
  const names = Object.fromEntries(
    (Object.values(applied.result.model.elements) as ModelElement[]).map((element) => [
      element.key,
      element.name,
    ]),
  );
  return {
    baseCommit: BASE_COMMIT,
    planHash: applied.planHash,
    files: [...applied.files.keys()].map((path) => ({ path, change: "modified" as const })),
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: applied.renamedKeys,
    introduced: [...applied.introduced],
    resolved: [...applied.resolved],
    names,
    parents: {},
    steps: {},
    summaries: [...applied.summaries],
    canSubmit: !applied.introduced.some((diagnostic) => diagnostic.severity === "error"),
  };
}

// Planned while the file loads (the first plan runs the engine cold), not in a test's time.
const BATCH_PREVIEW = await planned(BATCH);
const BLOCKED_PREVIEW = await planned(REMOVE_INNENDIENST);
// Plan-to-Produce's steps (no lanes) name the role Fertigungsplaner/in.
const STEPS_PREVIEW = await planned([
  { op: "removeDeclaration", element: "role:produktion.fertigungsplaner" },
]);

/** Any other batch the form previews on the way: no file, no finding changed. */
function quietPreview(operations: readonly EditOperation[]): EditPreview {
  return {
    ...BATCH_PREVIEW,
    planHash: "planhash-quiet",
    introduced: [],
    resolved: [],
    summaries: operations.map((operation) => ({ op: operation.op, params: {} })),
  };
}

function previewOf(body: PreviewEditsRequest): EditPreview {
  const sent = JSON.stringify(body.operations);
  if (sent === JSON.stringify(BATCH_PREVIEW_REQUEST)) return BATCH_PREVIEW;
  if (sent === JSON.stringify(BLOCKED_PREVIEW_REQUEST)) return BLOCKED_PREVIEW;
  return quietPreview(body.operations);
}

// The operations as the client sends them: parsed by the schema (its key order).
const BATCH_PREVIEW_REQUEST = PreviewEditsRequest.parse({ operations: BATCH }).operations;
const BLOCKED_PREVIEW_REQUEST = PreviewEditsRequest.parse({
  operations: REMOVE_INNENDIENST,
}).operations;

type Routes = (request: ApiRequest) => Response | Promise<Response> | undefined;

async function renderSection(options: {
  readonly routes: Routes;
  readonly session?: ReturnType<typeof session>;
  readonly url?: string;
  readonly locale?: "de" | "en";
}) {
  const rendered = await renderApp({
    ...(options.locale === undefined ? {} : { locale: options.locale }),
    url: options.url ?? "/r/main/my-area",
    session: options.session ?? VERTRIEB_KEYUSER,
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: options.routes,
  });
  const section = await screen.findByRole("region", {
    name: options.locale === "en" ? "Roles and systems" : "Rollen und Systeme",
  });
  return { ...rendered, section };
}

type User = Awaited<ReturnType<typeof renderApp>>["user"];

/** "Wer nutzt was · Bearbeiten" at the top of the rail. */
function usageForm(name = "Wer nutzt was"): HTMLElement {
  return screen.getByRole("region", { name });
}

function roleBox(section: HTMLElement, name: string): HTMLElement {
  return within(section).getByRole("group", { name: `Rolle ${name}` });
}

/** Opens the box's "System hinzufügen" menu and picks `name` through its search field (pasted). */
async function addSystem(user: User, box: HTMLElement, name: string) {
  within(box).getByRole("button", { name: "System hinzufügen" }).focus();
  await user.keyboard("{Enter}");
  const menu = await screen.findByRole("dialog");
  const search = within(menu).getByRole("combobox", { name: "Systeme suchen" });
  await holds(() => document.activeElement === search);
  await user.paste(name);
  await user.keyboard("{Enter}");
  await holds(() => document.querySelector('[data-slot="dropdown-menu-content"]') === null);
}

function footer(section: HTMLElement): HTMLElement {
  const found = section.querySelector<HTMLElement>("[data-section-footer]");
  if (found === null) throw new Error("no footer");
  return found;
}

describe("the drafts and their operations", () => {
  test("the roles as they are; a new box is empty", async () => {
    const { model } = await exampleCompiled();
    const drafts = roleDrafts(
      ([AUSSENDIENST, INNENDIENST] as const).map((key) => {
        const role = findElement(model, key);
        if (role?.kind !== "role") throw new Error(key);
        return { role, uses: role.uses.map((usage: Usage) => usage.target) };
      }),
    );
    expect(drafts).toEqual([
      {
        id: AUSSENDIENST,
        role: AUSSENDIENST,
        name: "Außendienst",
        count: "5",
        uses: ["element:crm"],
        removed: false,
      },
      {
        id: INNENDIENST,
        role: INNENDIENST,
        name: "Vertriebsinnendienst",
        count: "7",
        uses: ["element:crm", "element:erp.vertrieb", "element:erp.fibu", "element:dms"],
        removed: false,
      },
    ]);
    expect(newRoleDraft("new:1")).toEqual({
      id: "new:1",
      name: "",
      count: "",
      uses: [],
      removed: false,
    });
    expect(rolesUsageOperations("org:vertrieb", drafts, drafts)).toEqual({
      operations: [],
      rows: [],
    });
  });

  test("addRole, updateRole, removeDeclaration, addUsage and removeUsage in one batch", () => {
    const initial = roleDrafts([
      { role: { key: AUSSENDIENST, name: "Außendienst", count: 10 }, uses: ["element:crm"] },
      {
        role: { key: INNENDIENST, name: "Vertriebsinnendienst", count: 12 },
        uses: ["element:crm", "element:dms"],
      },
    ]);
    const [aussendienst, innendienst] = initial;
    if (aussendienst === undefined || innendienst === undefined) throw new Error("drafts");
    const drafts: RoleDraft[] = [
      { ...aussendienst, removed: true },
      { ...innendienst, count: " 14 ", uses: ["element:crm", "element:webshop"] },
      { ...newRoleDraft("new:1"), name: " Vertriebsleitung ", count: "2", uses: ["element:crm"] },
      // Added and removed again: nothing.
      { ...newRoleDraft("new:2"), name: "Messe", removed: true },
    ];
    expect(rolesUsageOperations("org:vertrieb", initial, drafts)).toEqual({
      operations: BATCH,
      rows: [AUSSENDIENST, INNENDIENST, INNENDIENST, INNENDIENST, "new:1"],
    });
  });

  test("a rename trims; an emptied head count removes it; a new role without one has none", () => {
    const initial = roleDrafts([
      { role: { key: AUSSENDIENST, name: "Außendienst", count: 10 }, uses: [] },
    ]);
    const [draft] = initial;
    if (draft === undefined) throw new Error("draft");
    expect(
      rolesUsageOperations("org:vertrieb", initial, [
        { ...draft, name: " Außendienst Süd ", count: "" },
        { ...newRoleDraft("new:1"), name: "Messe" },
      ]).operations,
    ).toEqual([
      { op: "updateRole", role: AUSSENDIENST, name: "Außendienst Süd", count: null },
      { op: "addRole", department: "org:vertrieb", name: "Messe" },
    ]);
    expect(parseCount("")).toBeUndefined();
    expect(parseCount(" 7 ")).toBe(7);
    expect(parseCount("1.5")).toBe(1.5);
    // Not a number: a value the schema refuses for the field (NaN would read as "remove").
    expect(parseCount("x")).toBe(-1);
  });

  test("refused fields go under Name, Personen or Systeme; a removed role's to a note", () => {
    expect(roleFieldOf(BATCH[4] as EditOperation, "name")).toBe("name");
    expect(roleFieldOf(BATCH[4] as EditOperation, "uses")).toBe("systems");
    expect(roleFieldOf(BATCH[1] as EditOperation, "count")).toBe("count");
    expect(roleFieldOf(BATCH[3] as EditOperation, "target")).toBe("systems");
    expect(roleFieldOf(BATCH[2] as EditOperation, "by")).toBeUndefined();
    expect(roleFieldOf(BATCH[0] as EditOperation, "element")).toBeUndefined();
  });

  test("a new unknown reference to a removed role is what would break", () => {
    const [error] = BLOCKED_PREVIEW.introduced;
    if (error === undefined) throw new Error("no error");
    expect(error.code).toBe("C4V-REF-001");
    expect(error.target).toBe("process:o2c");
    expect(removedRoleOf(error, [INNENDIENST])).toBe(INNENDIENST);
    expect(
      removedRoleOf({ ...error, params: { reference: "vertrieb.innendienst" } }, [INNENDIENST]),
    ).toBe(INNENDIENST);
    expect(removedRoleOf(error, [AUSSENDIENST])).toBeUndefined();
    expect(removedRoleOf({ ...error, code: "C4V-REF-002" }, [INNENDIENST])).toBeUndefined();
  });

  test("the lane it is on: Order-to-Cash's Lane_Innendienst; none for a step's role", async () => {
    const { model } = await exampleCompiled();
    const errors = BLOCKED_PREVIEW.introduced;
    const [error] = errors;
    if (error === undefined) throw new Error("no error");
    expect([...brokenLanes(model, errors, [INNENDIENST])]).toEqual([
      [
        error,
        { lane: "Lane_Innendienst", bpmnFile: "departments/vertrieb/processes/order-to-cash.bpmn" },
      ],
    ]);
    // Not a removed role's error, or one error more than the process has statements: no lane.
    expect(brokenLanes(model, errors, [AUSSENDIENST]).size).toBe(0);
    expect(brokenLanes(model, [error, { ...error }], [INNENDIENST]).size).toBe(0);
    // The errors on steps' `role` statements: about the role, on no lane.
    const fertigungsplaner = "role:produktion.fertigungsplaner";
    const stepErrors = STEPS_PREVIEW.introduced.filter(
      (diagnostic) => removedRoleOf(diagnostic, [fertigungsplaner]) !== undefined,
    );
    expect(stepErrors.length).toBeGreaterThan(1);
    expect(brokenLanes(model, stepErrors, [fertigungsplaner]).size).toBe(0);
  });

  test("System hinzufügen: the catalog's systems, modules, containers, assets, own tools", async () => {
    const { model } = await exampleCompiled();
    const t = (key: string) => key;
    const einkauf = usageOptions(model, "org:einkauf", "de", t);
    expect(einkauf.map((group) => group.heading)).toEqual([
      "elementKind.system",
      "elementKind.module",
      "elementKind.container",
      "elementKind.asset",
      "edit.forms.roles.localTools",
    ]);
    const keys = einkauf.flatMap((group) => group.options.map((option) => option.key));
    expect(keys).toContain("element:webshop");
    expect(keys).toContain("element:erp.vertrieb");
    expect(keys).toContain("element:erp.db");
    expect(keys).toContain("element:cnc_01");
    expect(einkauf.at(-1)?.options.map((option) => option.key)).toEqual([
      "element:einkauf.lieferantenbewertung",
    ]);
    // Another department's local tool is never offered; Vertrieb has none of its own.
    expect(keys).not.toContain("element:produktion.schichtplan");
    const vertrieb = usageOptions(model, "org:vertrieb", "de", t);
    expect(vertrieb.map((group) => group.heading)).not.toContain("edit.forms.roles.localTools");
    expect(vertrieb.flatMap((group) => group.options.map((option) => option.key))).not.toContain(
      "element:einkauf.lieferantenbewertung",
    );
  });
});

describe("'Wer nutzt was' in edit mode", () => {
  test("only with the edit panel: not for a viewer or another department's Key-User", async () => {
    const { section, unmount } = await renderSection({
      routes: () => undefined,
      session: session({ role: "viewer" }),
    });
    expect(within(section).queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    unmount();
    const other = await renderSection({
      routes: () => undefined,
      url: "/r/main/my-area?department=org%3Alogistik",
    });
    expect(within(other.section).queryByRole("button", { name: "Bearbeiten" })).toBeNull();
  });

  test("'Bearbeiten' opens the form on the roles as they are, with nothing to send", async () => {
    const { section, user } = await renderSection({ routes: () => undefined });
    await user.click(within(section).getByRole("button", { name: "Bearbeiten" }));
    // The form opens at the top of the rail; the card keeps its roles and button.
    expect(document.querySelector("[data-rail]")?.firstElementChild).toBe(usageForm());
    expect(within(section).getByRole("button", { name: "Bearbeiten" })).toBeTruthy();
    expect(section.querySelector("[data-role='role:vertrieb.innendienst']")).toBeTruthy();
    // The focus moves into the form: its first input, the first role's Name.
    expect(document.activeElement).toBe(
      within(usageForm()).getAllByRole("textbox", { name: "Name" })[0],
    );
    expect(
      within(usageForm()).getByText("Nur Rollen und ihre Anzahl, keine Namen von Personen."),
    ).toBeTruthy();
    expect(within(usageForm()).getByText("Eigentum trägt die IT im Katalog ein.")).toBeTruthy();
    const innendienst = roleBox(usageForm(), "Vertriebsinnendienst");
    expect(
      (within(innendienst).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value,
    ).toBe("Vertriebsinnendienst");
    const count = within(innendienst).getByRole("textbox", { name: "Personen" });
    expect((count as HTMLInputElement).value).toBe("7");
    // Untouched: nothing to send.
    const send = () =>
      within(usageForm()).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement;
    expect(send().disabled).toBe(true);
  });

  test("a head count that is no number is marked under Personen, never sent as no count", async () => {
    const previews: PreviewEditsRequest[] = [];
    const { section, user } = await renderSection({
      routes: (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        const body = request.body as PreviewEditsRequest;
        previews.push(body);
        return json(200, previewOf(body));
      },
    });
    await user.click(within(section).getByRole("button", { name: "Bearbeiten" }));
    const innendienst = roleBox(usageForm(), "Vertriebsinnendienst");
    const count = within(innendienst).getByRole("textbox", { name: "Personen" });
    // Typed over the 7 at once: the field never reads empty in between.
    await user.tripleClick(count);
    await user.keyboard("sieben");
    expect((count as HTMLInputElement).value).toBe("sieben");
    await waitFor(() => expect(count.getAttribute("aria-invalid")).toBe("true"));
    expect(
      within(innendienst).getByText("Eine Angabe passt so nicht. Prüfen Sie das markierte Feld."),
    ).toBeTruthy();
    expect(previews).toEqual([]);
  });

  test("a Key-User changes roles and systems and sends them as one proposal", async () => {
    const previews: PreviewEditsRequest[] = [];
    const proposals: CreateOperationsProposalRequest[] = [];
    const { section, user } = await renderSection({
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) {
          const body = request.body as PreviewEditsRequest;
          previews.push(body);
          return json(200, previewOf(body));
        }
        if (request.url === PROPOSALS_URL) {
          proposals.push(request.body as CreateOperationsProposalRequest);
          const body = request.body as CreateOperationsProposalRequest;
          return json(201, proposal(16, { title: body.title, origin: "form" }));
        }
        return undefined;
      },
    });
    await user.click(within(section).getByRole("button", { name: "Bearbeiten" }));
    const innendienst = roleBox(usageForm(), "Vertriebsinnendienst");
    const count = within(innendienst).getByRole("textbox", { name: "Personen" });
    const send = () =>
      within(usageForm()).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement;
    await user.clear(count);
    await user.type(count, "14");
    await user.click(within(innendienst).getByRole("button", { name: "Entfernen: DMS" }));
    await addSystem(user, innendienst, "Ersatzteil");
    expect(within(innendienst).getByText("Ersatzteil-Webshop")).toBeTruthy();

    // A removed role stays as one line until it is sent.
    await user.click(
      within(roleBox(usageForm(), "Außendienst")).getByRole("button", { name: "Rolle entfernen" }),
    );
    const removed = usageForm().querySelector<HTMLElement>(`[data-role='${AUSSENDIENST}']`);
    expect(removed?.hasAttribute("data-removed")).toBe(true);
    expect(within(removed as HTMLElement).getByText("wird entfernt")).toBeTruthy();
    expect(within(removed as HTMLElement).getByRole("button", { name: "Rückgängig" })).toBeTruthy();

    await user.click(within(usageForm()).getByRole("button", { name: "Rolle hinzufügen" }));
    const fresh = within(usageForm()).getByRole("group", { name: "Neue Rolle" });
    const name = within(fresh).getByRole("textbox", { name: "Name" });
    expect(document.activeElement).toBe(name);
    await pasteInto(user, name, "Vertriebsleitung");
    const leitung = roleBox(usageForm(), "Vertriebsleitung");
    await user.type(within(leitung).getByRole("textbox", { name: "Personen" }), "2");
    await addSystem(user, leitung, "CRM");

    await previewSettled();
    await holds(() => !send().disabled);
    expect(previews.at(-1)?.operations).toEqual(BATCH_PREVIEW_REQUEST);
    const line = footer(usageForm());
    expect(within(line).getByText("Keine neuen Fehler").getAttribute("data-tone")).toBe("ok");
    // The footer names what changes before the delta: the first three summaries, the rest
    // counted.
    expect(line.querySelector("[data-changes-line]")?.textContent).toBe(
      "Außendienst entfernen; Anzahl der Rolle Vertriebsinnendienst auf 14 setzen; Vertriebsinnendienst nutzt DMS nicht mehr und 2 weitere Änderungen",
    );
    expect(within(usageForm()).queryByRole("alert")).toBeNull();

    await user.click(send());
    const status = await within(section).findByRole("status");
    expect(within(status).getByText("Vorschlag gesendet").getAttribute("data-tone")).toBe("ok");
    const [sent] = proposals;
    expect(sent?.source).toBe("operations");
    expect(sent?.target).toBe("main");
    expect(sent?.base).toBe(BASE_COMMIT);
    expect(sent?.operations).toEqual(BATCH_PREVIEW_REQUEST);
    // The title comes from the summaries; there is no title field.
    expect(sent?.title).toBe("Außendienst entfernen und 4 weitere Änderungen");
    expect(status.textContent).toContain("#16 „Außendienst entfernen und 4 weitere Änderungen“");
    expect(status.textContent).toContain(
      "Bis zur Übernahme zeigt Mein Bereich den Stand von main.",
    );
    expect(
      within(status).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/main/review/proposals/16");
    // The section shows main again; submission focuses its outcome, while cancel still returns to Bearbeiten.
    const edit = within(section).getByRole("button", { name: "Bearbeiten" });
    expect(document.activeElement).toBe(status);
    expect(section.querySelector(`[data-role='${AUSSENDIENST}']`)).toBeTruthy();
    expect(within(section).queryByRole("textbox", { name: "Name" })).toBeNull();

    // "Bearbeiten" again: a fresh form from main, the status line gone.
    await user.click(edit);
    expect(within(section).queryByRole("status")).toBeNull();
    expect(
      (
        within(roleBox(usageForm(), "Vertriebsinnendienst")).getByRole("textbox", {
          name: "Personen",
        }) as HTMLInputElement
      ).value,
    ).toBe("7");
  });

  test("while the proposal is sent, the whole form is frozen: chips, the menu and 'Rückgängig'", async () => {
    let release: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const { section, user } = await renderSection({
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) {
          return json(200, previewOf(request.body as PreviewEditsRequest));
        }
        return request.url === PROPOSALS_URL ? pending : undefined;
      },
    });
    await user.click(within(section).getByRole("button", { name: "Bearbeiten" }));
    await user.click(
      within(roleBox(usageForm(), "Außendienst")).getByRole("button", { name: "Rolle entfernen" }),
    );
    const send = () =>
      within(usageForm()).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement;
    await previewSettled();
    await holds(() => !send().disabled);

    await user.click(send());
    const innendienst = roleBox(usageForm(), "Vertriebsinnendienst");
    await waitFor(() =>
      expect(
        (within(innendienst).getByRole("textbox", { name: "Name" }) as HTMLInputElement).disabled,
      ).toBe(true),
    );
    const buttons = (container: HTMLElement, name: string | RegExp) =>
      within(container)
        .getAllByRole("button", { name })
        .map((button) => (button as HTMLButtonElement).disabled);
    expect(buttons(innendienst, /^Entfernen: /)).not.toContain(false);
    expect(buttons(innendienst, "System hinzufügen")).toEqual([true]);
    const removed = usageForm().querySelector<HTMLElement>(`[data-role='${AUSSENDIENST}']`);
    expect(buttons(removed as HTMLElement, "Rückgängig")).toEqual([true]);

    release(json(201, proposal(17, { title: "Außendienst entfernen", origin: "form" })));
    expect(await within(section).findByRole("status")).toBeTruthy();
  });

  test("removing a role Order-to-Cash still uses: what would break, then 'Rückgängig'", async () => {
    const { section, user } = await renderSection({
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, previewOf(request.body as PreviewEditsRequest))
          : undefined,
    });
    // The real plan: the removal leaves the lane's reference dangling.
    expect(BLOCKED_PREVIEW.introduced.some((diagnostic) => diagnostic.severity === "error")).toBe(
      true,
    );
    await user.click(within(section).getByRole("button", { name: "Bearbeiten" }));
    await user.click(
      within(roleBox(usageForm(), "Vertriebsinnendienst")).getByRole("button", {
        name: "Rolle entfernen",
      }),
    );
    await previewSettled();
    const note = await within(usageForm()).findByRole("alert");
    expect(note.className).toContain("border-error-line");
    expect(note.querySelector("b")?.textContent).toBe("1 neuer Fehler verhindert das Senden.");
    expect(note.textContent).toContain(
      "Behalten Sie die Rolle oder ändern Sie zuerst den Prozess.",
    );
    // What would break, by name: not the unknown reference with its misleading suggestion; the
    // lane as the drawing names it, once the drawing is loaded (the EditSections design).
    await waitFor(() =>
      expect(note.textContent).toBe(
        "1 neuer Fehler verhindert das Senden. Order-to-Cash nutzt die Rolle „Vertriebsinnendienst“ noch (Lane „Vertriebsinnendienst“). Behalten Sie die Rolle oder ändern Sie zuerst den Prozess.",
      ),
    );
    const line = footer(usageForm());
    expect(within(line).getByText("1 neuer Fehler").getAttribute("data-tone")).toBe("error");
    expect(within(line).getByText("Rolle wird noch verwendet")).toBeTruthy();
    expect(
      (within(line).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(within(line).getByText("Erst den Fehler beheben")).toBeTruthy();

    await user.click(within(usageForm()).getByRole("button", { name: "Rückgängig" }));
    const back = roleBox(usageForm(), "Vertriebsinnendienst");
    expect(document.activeElement).toBe(within(back).getByRole("textbox", { name: "Name" }));
    await waitFor(() => expect(within(usageForm()).queryByRole("alert")).toBeNull());

    // "Abbrechen": the usageForm() as it was, the focus on "Bearbeiten".
    await user.click(within(usageForm()).getByRole("button", { name: "Abbrechen" }));
    expect(document.activeElement).toBe(
      within(section).getByRole("button", { name: "Bearbeiten" }),
    );
    expect(screen.queryByRole("region", { name: "Wer nutzt was" })).toBeNull();
  });

  test("the lane in English, and its id for a drawing without the lane's name", async () => {
    // The drawing at the plan's base commit: Lane_Innendienst without a name.
    const drawing = "departments/vertrieb/processes/order-to-cash.bpmn";
    const unnamed = (EXAMPLE_FILES.get(drawing) ?? "").replace(
      '<bpmn:lane id="Lane_Innendienst" name="Vertriebsinnendienst">',
      '<bpmn:lane id="Lane_Innendienst">',
    );
    for (const [locale, named, expected] of [
      [
        "en",
        true,
        "1 new error prevents sending. Order-to-Cash still uses the role “Vertriebsinnendienst” (lane “Vertriebsinnendienst”). Keep the role or change the process first.",
      ],
      [
        "de",
        false,
        "1 neuer Fehler verhindert das Senden. Order-to-Cash nutzt die Rolle „Vertriebsinnendienst“ noch (Lane „Lane_Innendienst“). Behalten Sie die Rolle oder ändern Sie zuerst den Prozess.",
      ],
    ] as const) {
      const { section, user, unmount } = await renderSection({
        locale,
        routes: (request) => {
          if (request.method === "POST" && request.url === PREVIEW_URL) {
            return json(200, previewOf(request.body as PreviewEditsRequest));
          }
          if (!named && request.url.startsWith(`/api/v1/refs/${BASE_COMMIT}/files/`)) {
            return json(200, { commit: BASE_COMMIT, path: drawing, content: unnamed });
          }
          return undefined;
        },
      });
      const edit = locale === "en" ? "Edit" : "Bearbeiten";
      const remove = locale === "en" ? "Remove role" : "Rolle entfernen";
      const box = locale === "en" ? "Role Vertriebsinnendienst" : "Rolle Vertriebsinnendienst";
      await user.click(within(section).getByRole("button", { name: edit }));
      await user.click(
        within(
          within(usageForm(locale === "en" ? "Who uses what" : undefined)).getByRole("group", {
            name: box,
          }),
        ).getByRole("button", {
          name: remove,
        }),
      );
      await previewSettled();
      const note = await within(
        usageForm(locale === "en" ? "Who uses what" : undefined),
      ).findByRole("alert");
      await waitFor(() => expect(note.textContent).toBe(expected));
      unmount();
    }
  });

  test("refusals: an empty name under Name, a system main lost under Systeme", async () => {
    const { section, user } = await renderSection({
      routes: (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        const body = request.body as PreviewEditsRequest;
        const index = body.operations.findIndex((operation) => operation.op === "addUsage");
        if (index === -1) return json(200, previewOf(body));
        return json(422, {
          code: "invalid_edit",
          message: "not found",
          details: { index, reason: "not_found", params: { element: "element:webshop" } },
        });
      },
    });
    await user.click(within(section).getByRole("button", { name: "Bearbeiten" }));
    await user.click(within(usageForm()).getByRole("button", { name: "Rolle hinzufügen" }));
    // A new role without a name: the schema refuses it before anything is sent.
    const count = within(within(usageForm()).getByRole("group", { name: "Neue Rolle" })).getByRole(
      "textbox",
      { name: "Personen" },
    );
    await user.type(count, "3");
    const name = within(within(usageForm()).getByRole("group", { name: "Neue Rolle" })).getByRole(
      "textbox",
      { name: "Name" },
    );
    await previewSettled();
    await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    expect(document.getElementById(name.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Eine Angabe passt so nicht. Prüfen Sie das markierte Feld.",
    );
    expect(name.className).toContain("border-error-line");
    await user.click(
      within(within(usageForm()).getByRole("group", { name: "Neue Rolle" })).getByRole("button", {
        name: "Rolle entfernen",
      }),
    );

    await addSystem(user, roleBox(usageForm(), "Außendienst"), "Ersatzteil");
    const box = roleBox(usageForm(), "Außendienst");
    await previewSettled();
    await waitFor(() =>
      expect(box.querySelector("[data-field='systems']")?.textContent).toContain(
        "Ersatzteil-Webshop gibt es in main nicht (mehr).",
      ),
    );
    expect(within(usageForm()).queryByRole("alert")).toBeNull();
    expect(within(footer(usageForm())).getByText("Erst den Fehler beheben")).toBeTruthy();
  });

  test("an Expert saves onto main: keys in Plex Mono, the Expert footer, 'Gespeichert'", async () => {
    const commits: CommitEditsRequest[] = [];
    const { section, user } = await renderSection({
      session: EXPERT,
      url: "/r/main/my-area?department=org%3Avertrieb",
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) {
          return json(200, previewOf(request.body as PreviewEditsRequest));
        }
        if (request.url === COMMIT_URL) {
          commits.push(request.body as CommitEditsRequest);
          return json(200, { ref: "main", commit: "e4f5a6b".padEnd(40, "0"), parent: BASE_COMMIT });
        }
        return undefined;
      },
    });
    await user.click(within(section).getByRole("button", { name: "Bearbeiten" }));
    const box = roleBox(usageForm(), "Außendienst");
    expect(within(box).getByText(AUSSENDIENST).className).toContain("font-mono");
    const line = footer(usageForm());
    expect(within(line).getByRole("button", { name: "Als Vorschlag speichern" })).toBeTruthy();
    expect(within(line).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();
    const count = within(box).getByRole("textbox", { name: "Personen" });
    await user.clear(count);
    await user.type(count, "11");
    const save = within(line).getByRole("button", { name: "Speichern" }) as HTMLButtonElement;
    await previewSettled();
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(within(line).getByText("Befunde unverändert")).toBeTruthy();
    await user.click(save);
    const status = await within(section).findByRole("status");
    expect(within(status).getByText("Gespeichert")).toBeTruthy();
    expect(status.textContent).toContain("main steht jetzt auf e4f5a6b.");
    expect(commits).toEqual([
      {
        operations: [{ op: "updateRole", role: AUSSENDIENST, count: 11 }],
        expectedHead: BASE_COMMIT,
        planHash: "planhash-quiet",
      },
    ]);
  });
});

// No hard-coded strings (as test/edit-i18n.test.tsx for the panel): every text of the section form
// comes from `@c4visual/i18n` (marked ⟦…⟧ here); the rest is company data and the diagnostic
// messages of the shared renderer.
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
        diagnostics: mark(resources.de.diagnostics) as LocaleResources["diagnostics"],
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

async function knownData(): Promise<ReadonlySet<string>> {
  const { model } = await exampleCompiled();
  const elements = Object.values(model.elements) as ModelElement[];
  return new Set([
    ...elements.flatMap((element) => [element.name, element.key]),
    ...elements.map((element) => qualifiedName(model, element.key)),
  ]);
}

/** DSL paths and keys (Expert mode). */
const CODE = /^(?:[a-z]+:)?[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)*$/;

function unmarkedTexts(root: HTMLElement, known: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const marked = text.includes("⟦") || text.includes("⟧");
    if (/\p{L}/u.test(text) && !marked && !known.has(text) && !CODE.test(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦") && !known.has(value)) {
        found.push(value);
      }
    }
  }
  return found;
}

describe("no hard-coded strings in 'Wer nutzt was'", () => {
  test("Key-User: the boxes, a removed role, the gate's note, the footer, the sent line", async () => {
    const known = await knownData();
    const { user } = await renderApp({
      i18n: markedI18n(),
      url: "/r/main/my-area",
      session: VERTRIEB_KEYUSER,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) {
          return json(200, previewOf(request.body as PreviewEditsRequest));
        }
        if (request.url === PROPOSALS_URL) return json(201, proposal(16, { origin: "form" }));
        return undefined;
      },
    });
    const section = await screen.findByRole("region", { name: "⟦Rollen und Systeme⟧" });
    await user.click(within(section).getByRole("button", { name: "⟦Bearbeiten⟧" }));
    const boxes = within(usageForm("⟦Wer nutzt was⟧")).getAllByRole("button", {
      name: "⟦Rolle entfernen⟧",
    });
    // Innendienst (the second box): what would break.
    await user.click(boxes[1] as HTMLElement);
    await previewSettled();
    await within(usageForm("⟦Wer nutzt was⟧")).findByRole("alert");
    expect(unmarkedTexts(usageForm("⟦Wer nutzt was⟧"), known)).toEqual([]);
    await user.click(
      within(usageForm("⟦Wer nutzt was⟧")).getByRole("button", { name: "⟦Rückgängig⟧" }),
    );

    // A new box without a name: the field's error.
    await user.click(
      within(usageForm("⟦Wer nutzt was⟧")).getByRole("button", { name: "⟦Rolle hinzufügen⟧" }),
    );
    const fresh = within(usageForm("⟦Wer nutzt was⟧")).getByRole("group", { name: "⟦Neue Rolle⟧" });
    await previewSettled();
    await waitFor(() =>
      expect(
        within(fresh).getByRole("textbox", { name: "⟦Name⟧" }).getAttribute("aria-invalid"),
      ).toBe("true"),
    );
    expect(unmarkedTexts(usageForm("⟦Wer nutzt was⟧"), known)).toEqual([]);
    await user.click(within(fresh).getByRole("button", { name: "⟦Rolle entfernen⟧" }));
    const count = within(usageForm("⟦Wer nutzt was⟧")).getAllByRole("textbox", {
      name: "⟦Personen⟧",
    })[0] as HTMLElement;
    await user.type(count, "1");
    const send = within(usageForm("⟦Wer nutzt was⟧")).getByRole("button", {
      name: "⟦Vorschlag senden⟧",
    });
    await previewSettled();
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    expect(unmarkedTexts(usageForm("⟦Wer nutzt was⟧"), known)).toEqual([]);
    await user.click(send);
    await within(section).findByRole("status");
    expect(unmarkedTexts(section, known)).toEqual([]);
  });
});
