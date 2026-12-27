// "Änderung vorschlagen" on Mein Bereich (web-edit-panel): who sees the panel and where
// (`editPanelAccess`, the page), the description form through the plumbing (previewEdits →
// createProposal with source "operations", an Expert's commitEdits, the author's
// commitToProposal on their own proposal's ref) and the refusals as the EditPanelStates
// design draws them: a field marked by the planner, the neutral notes, the gate's error note and
// "Erneut versuchen".
import type {
  CommitEditsRequest,
  CommitOperationsToProposalRequest,
  CreateOperationsProposalRequest,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { describableElements, descriptionOperations } from "../src/features/edit/forms/description";
import { editPanelAccess } from "../src/features/edit/panel-access";
import { AUSSENDIENST, descriptionPreview } from "./edit-fixtures";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  json,
  openEditPanel,
  pasteInto,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { BASE_COMMIT, REF_ERROR } from "./review-fixtures";
import { previewSettled, queriesSettled } from "./settle";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const COMMIT_URL = "/api/v1/refs/main/edits";
const PROPOSALS_URL = "/api/v1/proposals";

const VERTRIEB_KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

type Routes = (request: ApiRequest) => Response | undefined;

/**
 * The panel, opened by the header's button (it opens at the top of the rail), with
 * "Beschreibung korrigieren" chosen unless `firstForm` keeps the first segment.
 */
async function renderPanel(options: {
  readonly routes: Routes;
  readonly session?: ReturnType<typeof session>;
  readonly url?: string;
  /** Stay on the form the panel opens with ("Wir nutzen ein Werkzeug, das fehlt"). */
  readonly firstForm?: boolean;
}) {
  const rendered = await renderApp({
    url: options.url ?? "/r/main/my-area",
    session: options.session ?? VERTRIEB_KEYUSER,
    workspace: await workspace(),
    routes: options.routes,
  });
  const panel = await openEditPanel(rendered.user);
  if (options.firstForm !== true) await chooseDescription(rendered.user, panel);
  return { ...rendered, panel };
}

/** The segment "Beschreibung korrigieren", the design's last. */
async function chooseDescription(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  panel: HTMLElement,
) {
  await user.click(within(panel).getByRole("radio", { name: "Beschreibung korrigieren" }));
}

/** Picks Außendienst and types its description: the design's description flow. */
async function describeAussendienst(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  panel: HTMLElement,
) {
  await user.selectOptions(
    within(panel).getByRole("combobox", { name: "Was beschreiben Sie?" }),
    "role:vertrieb.aussendienst",
  );
  const text = within(panel).getByRole("textbox", { name: "Beschreibung" });
  await pasteInto(user, text, AUSSENDIENST.description ?? "");
}

describe("who sees the panel", () => {
  const base = {
    role: "keyuser",
    scope: ["org:vertrieb"],
    department: "org:vertrieb",
    ref: "main",
    audience: "keyuser",
  } as const;

  test("the department's Key-Users, Experts and admins, on main and scenarios", () => {
    expect(editPanelAccess(base)).toEqual({ primary: "propose" });
    expect(editPanelAccess({ ...base, ref: "scenario/erp-2027" })).toEqual({ primary: "propose" });
    expect(editPanelAccess({ ...base, role: "expert", scope: [], audience: "expert" })).toEqual({
      primary: "commit",
      alternative: "propose",
    });
    expect(editPanelAccess({ ...base, role: "admin", scope: [], audience: "expert" })).toEqual({
      primary: "commit",
      alternative: "propose",
    });
  });

  test("nobody else, nowhere else", () => {
    expect(editPanelAccess({ ...base, department: "org:logistik" })).toBeUndefined();
    expect(editPanelAccess({ ...base, role: "viewer" })).toBeUndefined();
    expect(editPanelAccess({ ...base, role: null })).toBeUndefined();
    expect(editPanelAccess({ ...base, audience: "management" })).toBeUndefined();
    expect(editPanelAccess({ ...base, role: "expert", audience: "management" })).toBeUndefined();
    expect(editPanelAccess({ ...base, ref: "snapshot/ist-2026-q4" })).toBeUndefined();
    expect(editPanelAccess({ ...base, ref: "0123456789abcdef0123456789abcdef01234567" })).toBe(
      undefined,
    );
  });

  test("on a proposal ref: its author adds to it, Experts and admins commit; nobody else", () => {
    const proposalRef = { ...base, ref: "proposal/12" } as const;
    expect(editPanelAccess({ ...proposalRef, ownProposal: true })).toEqual({ primary: "append" });
    expect(editPanelAccess(proposalRef)).toBeUndefined();
    expect(editPanelAccess({ ...proposalRef, ownProposal: false })).toBeUndefined();
    expect(
      editPanelAccess({ ...proposalRef, ownProposal: true, department: "org:logistik" }),
    ).toBeUndefined();
    expect(
      editPanelAccess({ ...proposalRef, ownProposal: true, audience: "management" }),
    ).toBeUndefined();
    for (const role of ["expert", "admin"] as const) {
      expect(editPanelAccess({ ...proposalRef, role, scope: [], audience: "expert" })).toEqual({
        primary: "commit",
      });
    }
  });

  test("a Key-User of Vertrieb: the design's panel and the header's primary button", async () => {
    const { panel, user } = await renderPanel({ routes: () => undefined, firstForm: true });
    expect(within(panel).getByRole("heading", { name: "Änderung vorschlagen" })).toBeTruthy();
    expect(
      within(panel).getByText("Ohne Code. Die IT prüft den Vorschlag und übernimmt ihn."),
    ).toBeTruthy();
    const forms = within(panel).getByRole("radiogroup", { name: "Was möchten Sie erfassen?" });
    // The KeyUser segments in their order, then the KPI forms and the field form,
    // the first one open.
    expect(
      within(forms)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual([
      "Wir nutzen ein Werkzeug, das fehlt",
      "Daten fließen anders",
      "Beschreibung korrigieren",
      "Kennzahl vorschlagen",
      "Bericht vorschlagen",
      "Feld vorschlagen / beschreiben",
    ]);
    const first = within(forms).getByRole("radio", { name: "Wir nutzen ein Werkzeug, das fehlt" });
    expect((first as HTMLInputElement).checked).toBe(true);
    // Untouched: nothing to preview, nothing to send.
    expect(within(panel).getByRole("button", { name: "Abbrechen" })).toBeTruthy();
    expect(
      (within(panel).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(within(panel).queryByRole("button", { name: "Speichern" })).toBeNull();
    // The header's button opened it at the top of the rail, above "Zu prüfen" and
    // "Meine Vorschläge", its form choice with the focus.
    const rail = document.querySelector("[data-rail]");
    expect(rail?.firstElementChild).toBe(panel);
    expect(document.activeElement).toBe(first);
    expect(document.querySelector("[data-content-grid]")?.contains(panel)).toBe(false);

    // Pressed again while it is open, it keeps the panel as it is.
    await user.click(screen.getByRole("button", { name: "Änderung vorschlagen" }));
    expect(screen.getByRole("region", { name: "Änderung vorschlagen" })).toBe(panel);
    expect(document.activeElement).toBe(first);
  });

  test("not for a Key-User on another department, a viewer or in Management mode", async () => {
    await renderApp({
      url: "/r/main/my-area?department=org%3Alogistik",
      session: VERTRIEB_KEYUSER,
      workspace: await workspace(),
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Logistik" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Änderung vorschlagen" })).toBeNull();
  });

  test("not for a viewer, nor for an admin in Management mode (the admin's default)", async () => {
    for (const role of ["viewer", "admin"] as const) {
      const { unmount } = await renderApp({
        url: "/r/main/my-area",
        session: session({ role }),
        workspace: await workspace(),
      });
      expect(await screen.findByRole("region", { name: "Zu prüfen" })).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
      unmount();
    }
  });

  test("an Expert on a scenario: the Expert footer; not on a snapshot", async () => {
    const { panel } = await renderPanel({
      routes: () => undefined,
      session: EXPERT,
      url: "/r/scenario%2Ferp-2027/my-area?department=org%3Avertrieb",
    });
    expect(within(panel).getByRole("button", { name: "Als Vorschlag speichern" })).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Speichern" })).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();
  });

  test("the panel follows the page's department select, no second one", async () => {
    const { panel, user } = await renderPanel({
      routes: () => undefined,
      session: EXPERT,
      url: "/r/main/my-area?department=org%3Avertrieb",
    });
    expect(within(panel).queryByRole("combobox", { name: "Abteilung" })).toBeNull();
    const element = within(panel).getByRole("combobox", { name: "Was beschreiben Sie?" });
    expect((element as HTMLSelectElement).value).toBe("org:vertrieb");
    await user.selectOptions(screen.getByRole("combobox", { name: "Abteilung" }), "org:logistik");
    await screen.findByRole("heading", { level: 1, name: /Logistik/ });
    // Another department closes the form; opened again, the panel starts afresh on its first form.
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    const next = await openEditPanel(user);
    await chooseDescription(user, next);
    expect(
      (within(next).getByRole("combobox", { name: "Was beschreiben Sie?" }) as HTMLSelectElement)
        .value,
    ).toBe("org:logistik");
  });
});

describe("the description form", () => {
  test("the department's own declarations, the department first; no catalog element", async () => {
    const { model } = await exampleCompiled();
    const groups = describableElements(model, "org:vertrieb", "de");
    expect(
      groups.map((group) => [group.kind, group.elements.map((element) => element.key)]),
    ).toEqual([
      ["department", ["org:vertrieb"]],
      ["role", ["role:vertrieb.aussendienst", "role:vertrieb.innendienst"]],
      // The archived process (#272) can still be described: it stays in the editor.
      ["process", ["process:auftrag_fax", "process:o2c"]],
      // A measure's description is its definition (spec 1.1, C4V-KPI-001).
      ["measure", ["measure:umsatz"]],
    ]);
  });

  test("a changed text sets the description, an emptied one removes it", () => {
    expect(descriptionOperations("org:vertrieb", "Vertrieb", "Vertrieb")).toEqual([]);
    expect(descriptionOperations("org:vertrieb", "Vertrieb", "  Vertrieb \n")).toEqual([]);
    expect(descriptionOperations("org:vertrieb", undefined, "")).toEqual([]);
    expect(descriptionOperations("org:vertrieb", "Vertrieb", " Verkauf ")).toEqual([
      { op: "setDescription", element: "org:vertrieb", description: "Verkauf" },
    ]);
    expect(descriptionOperations("org:vertrieb", "Vertrieb", " ")).toEqual([
      { op: "setDescription", element: "org:vertrieb", description: null },
    ]);
  });

  test("a Key-User fixes a description and sees the proposal it creates", async () => {
    const previews: PreviewEditsRequest[] = [];
    const proposals: CreateOperationsProposalRequest[] = [];
    const { panel, user } = await renderPanel({
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) {
          previews.push(request.body as PreviewEditsRequest);
          return json(200, descriptionPreview());
        }
        if (request.url === PROPOSALS_URL) {
          proposals.push(request.body as CreateOperationsProposalRequest);
          return json(
            201,
            proposal(15, { title: "Beschreibung von Außendienst ändern", origin: "form" }),
          );
        }
        return undefined;
      },
    });
    const text = within(panel).getByRole("textbox", {
      name: "Beschreibung",
    }) as HTMLTextAreaElement;
    // The department's current description, ready to correct.
    expect(text.value).toBe("Vertrieb von Komponenten und Ersatzteilen");

    await describeAussendienst(user, panel);
    await previewSettled();
    expect(await within(panel).findByText("Geprüft gegen main, Stand 0123456")).toBeTruthy();
    // The newest preview is of the whole text, pasted in one step (edit-plumbing.test.tsx
    // tests the debounce).
    expect(previews.at(-1)).toEqual({ operations: [AUSSENDIENST] });

    const announcement = panel.querySelector<HTMLElement>("[data-preview-announcement]");
    expect.soft(announcement?.getAttribute("role")).toBe("status");
    expect.soft(announcement?.textContent).toContain("Keine neuen Fehler");
    const block = panel.querySelector<HTMLElement>("[data-preview]");
    if (block === null) throw new Error("no preview block");
    expect(within(block).getByText("Keine neuen Fehler").getAttribute("data-tone")).toBe("ok");
    expect(within(block).getByText("1 neu")).toBeTruthy();
    const changes = within(block).getByRole("region", { name: "Änderungen" });
    expect(within(changes).getByText("Geändert · 1")).toBeTruthy();
    expect(within(changes).getByText("Außendienst")).toBeTruthy();
    expect(
      changes
        .querySelector("[data-field='description']")
        ?.textContent?.includes("Kundenbesuche vor Ort"),
    ).toBe(true);
    // Key-User mode: no file paths.
    expect(within(block).queryByText("departments/vertrieb/vertrieb.c4v")).toBeNull();
    const findings = within(block).getByRole("region", { name: "Befunde" });
    const card = findings.querySelector("[data-code='C4V-LOC-001']");
    expect(card?.getAttribute("data-state")).toBe("introduced");
    expect(within(card as HTMLElement).getByText("neu")).toBeTruthy();
    const title = within(block).getByRole("textbox", {
      name: "Titel des Vorschlags",
    }) as HTMLInputElement;
    expect(title.value).toBe("Beschreibung von Außendienst ändern");
    await pasteInto(
      user,
      within(block).getByRole("textbox", { name: "Nachricht an die IT (optional)" }),
      "Bitte prüfen",
    );

    await user.click(within(panel).getByRole("button", { name: "Vorschlag senden" }));
    const status = await within(panel).findByRole("status");
    expect(within(status).getByText("Vorschlag gesendet")).toBeTruthy();
    expect.soft(document.activeElement).toBe(status);
    expect(status.textContent).toContain(
      "#15 „Beschreibung von Außendienst ändern“ wartet auf die Prüfung. Sie finden ihn unter „Meine Vorschläge“. Bis zur Übernahme zeigt Mein Bereich den Stand von main.",
    );
    expect(proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title: "Beschreibung von Außendienst ändern",
        target: "main",
        base: BASE_COMMIT,
        operations: [AUSSENDIENST],
        note: "Bitte prüfen",
      },
    ]);
    expect(within(panel).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href")).toBe(
      "/r/main/review/proposals/15",
    );

    // "Weitere Änderung": the form afresh.
    await user.click(within(panel).getByRole("button", { name: "Weitere Änderung" }));
    expect(
      (within(panel).getByRole("textbox", { name: "Beschreibung" }) as HTMLTextAreaElement).value,
    ).toBe("Vertrieb von Komponenten und Ersatzteilen");
    expect(panel.querySelector("[data-preview]")).toBeNull();
  });

  test("a message added after a lost answer goes out with the proposal", async () => {
    const proposals: Record<string, unknown>[] = [];
    const { panel, user } = await renderPanel({
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) return json(200, descriptionPreview());
        if (request.url !== "/api/v1/proposals") return undefined;
        proposals.push(request.body as Record<string, unknown>);
        return proposals.length === 1
          ? json(502, { code: "internal_error", message: "lost response" })
          : json(201, proposal(15, { origin: "form" }));
      },
    });
    await describeAussendienst(user, panel);
    await previewSettled();
    const send = () => within(panel).getByRole("button", { name: "Vorschlag senden" });
    await user.click(send());
    await within(panel).findByRole("button", { name: "Erneut versuchen" });
    const message = within(panel).getByRole("textbox", { name: "Nachricht an die IT (optional)" });
    await pasteInto(user, message, "Bitte prüfen");
    // It would send the proposal without the message.
    expect(within(panel).queryByRole("button", { name: "Erneut versuchen" })).toBeNull();
    await user.click(send());
    await within(panel).findByText("Vorschlag gesendet");
    expect(proposals[1]).toMatchObject({ note: "Bitte prüfen" });
    expect(proposals[1]?.requestId).not.toBe(proposals[0]?.requestId);
  });

  test("'Abbrechen' closes the form; opened again it starts afresh; an emptied title blocks the send", async () => {
    const { panel, user } = await renderPanel({
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, descriptionPreview())
          : undefined,
    });
    await describeAussendienst(user, panel);
    await previewSettled();
    const title = await within(panel).findByRole("textbox", { name: "Titel des Vorschlags" });
    await user.clear(title);
    const send = within(panel).getByRole("button", {
      name: "Vorschlag senden",
    }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(within(panel).getByText("Erst einen Titel eingeben")).toBeTruthy();

    // "Abbrechen" closes the form at the top of the rail; the focus goes back to the
    // header's button that opened it.
    await user.click(within(panel).getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Änderung vorschlagen" }),
      ),
    );
    const again = await openEditPanel(user);
    expect(
      (
        within(again).getByRole("radio", {
          name: "Wir nutzen ein Werkzeug, das fehlt",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    await chooseDescription(user, again);
    expect(
      (within(again).getByRole("combobox", { name: "Was beschreiben Sie?" }) as HTMLSelectElement)
        .value,
    ).toBe("org:vertrieb");
    expect(again.querySelector("[data-preview]")).toBeNull();
  });

  test("an Expert saves onto main: files in Plex Mono, keys, 'Gespeichert'", async () => {
    const commits: CommitEditsRequest[] = [];
    const { panel, user } = await renderPanel({
      session: EXPERT,
      url: "/r/main/my-area?department=org%3Avertrieb",
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) return json(200, descriptionPreview());
        if (request.url === COMMIT_URL) {
          commits.push(request.body as CommitEditsRequest);
          return json(200, { ref: "main", commit: "e4f5a6b".padEnd(40, "0"), parent: BASE_COMMIT });
        }
        return undefined;
      },
    });
    const element = within(panel).getByRole("combobox", { name: "Was beschreiben Sie?" });
    expect(
      within(element).getByRole("option", { name: "Außendienst · role:vertrieb.aussendienst" }),
    ).toBeTruthy();
    await describeAussendienst(user, panel);
    await previewSettled();
    const files = await within(panel).findByRole("region", { name: "Dateien" });
    expect(within(files).getByText("departments/vertrieb/vertrieb.c4v").className).toContain(
      "font-mono",
    );
    expect(within(files).getByText("geändert")).toBeTruthy();
    // Experts send no title: no VORSCHLAG.
    expect(within(panel).queryByRole("textbox", { name: "Titel des Vorschlags" })).toBeNull();

    await user.click(within(panel).getByRole("button", { name: "Speichern" }));
    const status = await within(panel).findByRole("status");
    expect(within(status).getByText("Gespeichert")).toBeTruthy();
    expect(status.textContent).toContain("main steht jetzt auf e4f5a6b.");
    expect(commits).toEqual([
      { operations: [AUSSENDIENST], expectedHead: BASE_COMMIT, planHash: "planhash-0001" },
    ]);
  });
});

describe("refusals", () => {
  test("the planner marks the field; a refusal without a field is a neutral note", async () => {
    let answer = json(422, {
      code: "invalid_edit",
      message: "not found",
      details: { index: 0, reason: "not_found", params: { element: AUSSENDIENST.element } },
    });
    const { panel, user } = await renderPanel({
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL ? answer.clone() : undefined,
    });
    await describeAussendienst(user, panel);
    const element = within(panel).getByRole("combobox", { name: "Was beschreiben Sie?" });
    await previewSettled();
    await waitFor(() => expect(element.getAttribute("aria-invalid")).toBe("true"));
    const error = document.getElementById(element.getAttribute("aria-describedby") ?? "");
    expect(error?.textContent).toBe("Außendienst gibt es in main nicht (mehr).");
    expect(error?.className).toContain("text-error-text");
    expect(element.className).toContain("border-error-line");
    expect(within(panel).queryByRole("alert")).toBeNull();
    expect(within(panel).getByText("Erst den Fehler beheben")).toBeTruthy();

    answer = json(422, {
      code: "invalid_edit",
      message: "syntax error",
      details: {
        index: 0,
        reason: "file_has_errors",
        params: { file: "departments/vertrieb/vertrieb.c4v" },
      },
    });
    await user.type(within(panel).getByRole("textbox", { name: "Beschreibung" }), " und Messen");
    await previewSettled();
    const note = await within(panel).findByRole("alert");
    // Key-User mode: the department's name, no path; the first sentence in bold.
    expect(note.textContent).toBe(
      "Die Datei von Vertrieb enthält einen Fehler, deshalb lässt sie sich hier nicht ändern. Die IT behebt ihn im Editor.",
    );
    expect(note.querySelector("b")?.textContent).toBe(
      "Die Datei von Vertrieb enthält einen Fehler, deshalb lässt sie sich hier nicht ändern.",
    );
    expect(element.getAttribute("aria-invalid")).toBeNull();
  });

  test("no permission: the department and the role", async () => {
    const { panel, user } = await renderPanel({
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(403, { code: "forbidden", message: "no", details: { reason: "department" } })
          : undefined,
    });
    await describeAussendienst(user, panel);
    await previewSettled();
    const note = await within(panel).findByRole("alert");
    expect(note.textContent).toBe(
      "Sie dürfen für Vertrieb keine Vorschläge senden. Ihre Rolle: Key-User.",
    );
    expect(within(panel).queryByRole("button", { name: "Erneut versuchen" })).toBeNull();
  });

  test("a network failure offers 'Erneut versuchen', which previews again", async () => {
    let fail = true;
    const { panel, user } = await renderPanel({
      routes: (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        return fail
          ? json(500, { code: "internal_error", message: "boom" })
          : json(200, descriptionPreview());
      },
    });
    await describeAussendienst(user, panel);
    await previewSettled();
    const note = await within(panel).findByRole("alert");
    expect(note.textContent).toContain("Das hat nicht geklappt.");
    fail = false;
    await user.click(within(note).getByRole("button", { name: "Erneut versuchen" }));
    await previewSettled();
    expect(await within(panel).findByText("Geprüft gegen main, Stand 0123456")).toBeTruthy();
    expect(within(panel).queryByRole("alert")).toBeNull();
  });

  test("the gate: a new error blocks the send and the error note names it", async () => {
    const { panel, user } = await renderPanel({
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, descriptionPreview({ introduced: [REF_ERROR], canSubmit: false }))
          : undefined,
    });
    await describeAussendienst(user, panel);
    await previewSettled();
    const note = await within(panel).findByRole("alert");
    expect(note.className).toContain("border-error-line");
    expect(note.textContent).toContain(
      "Die Änderung bringt neue Fehler und wird so nicht übernommen.",
    );
    expect(note.textContent).toContain("erp.vertreib");
    expect(within(panel).getByText("1 neuer Fehler").getAttribute("data-tone")).toBe("error");
    expect(
      (within(panel).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(within(panel).getByText("Erst den Fehler beheben")).toBeTruthy();
  });

  test("the gate at submit (422 compile_errors): the panel stays open with the note", async () => {
    const { panel, user } = await renderPanel({
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) return json(200, descriptionPreview());
        if (request.url === PROPOSALS_URL) {
          return json(422, {
            code: "compile_errors",
            message: "new errors",
            details: { introduced: [REF_ERROR] },
          });
        }
        return undefined;
      },
    });
    await describeAussendienst(user, panel);
    await previewSettled();
    await within(panel).findByText("Geprüft gegen main, Stand 0123456");
    await user.click(within(panel).getByRole("button", { name: "Vorschlag senden" }));
    const note = await within(panel).findByRole("alert");
    expect(note.textContent).toContain("Die Änderung bringt neue Fehler");
    expect(within(panel).queryByText("Vorschlag gesendet")).toBeNull();
    expect(within(panel).getByRole("textbox", { name: "Beschreibung" })).toBeTruthy();
  });
});

describe("adding to the author's own proposal", () => {
  const PROPOSAL_PREVIEW_URL = "/api/v1/refs/proposal%2F12/edits/preview";
  const PROPOSAL_COMMITS_URL = "/api/v1/proposals/12/commits";
  const REFS_WITH_PROPOSAL = [
    ...REFS,
    { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Messeleads" } },
  ];

  /** Mein Bereich at proposal/12 as the Rückfrage note's "Vorschlag ändern" opens it. */
  async function openProposalRef(options: {
    /** Whether proposal #12 is the Key-User's own; `interview`: their own interview proposal. */
    readonly own: boolean | "interview";
    readonly commit?: (body: CommitOperationsToProposalRequest) => Response;
    readonly previews?: PreviewEditsRequest[];
  }) {
    return renderApp({
      url: "/r/proposal%2F12/my-area?department=org%3Avertrieb&edit=true",
      session: VERTRIEB_KEYUSER,
      refs: REFS_WITH_PROPOSAL,
      workspace: await workspace(),
      routes: (request) => {
        if (request.method === "GET" && request.url.startsWith("/api/v1/proposals?")) {
          const own = proposal(12, {
            title: "Messeleads",
            createdBy: VERTRIEB_KEYUSER.user,
            ...(options.own === "interview" ? { origin: "interview" as const } : {}),
          });
          return json(200, page(options.own === false ? [] : [own]));
        }
        if (request.method !== "POST") return undefined;
        if (request.url === PROPOSAL_PREVIEW_URL) {
          options.previews?.push(request.body as PreviewEditsRequest);
          return json(200, descriptionPreview());
        }
        if (request.url === PROPOSAL_COMMITS_URL && options.commit !== undefined) {
          return options.commit(request.body as CommitOperationsToProposalRequest);
        }
        return undefined;
      },
    });
  }

  test("the author's form opens and its submit is one more commit of the proposal", async () => {
    const commits: CommitOperationsToProposalRequest[] = [];
    const previews: PreviewEditsRequest[] = [];
    const { user } = await openProposalRef({
      own: true,
      previews,
      commit: (body) => {
        commits.push(body);
        return json(200, proposal(12, { title: "Messeleads", createdBy: VERTRIEB_KEYUSER.user }));
      },
    });
    const panel = await screen.findByRole("region", { name: "Änderung vorschlagen" });
    // `?edit=true` opens the panel: its form choice (the first segment) has the focus.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel).getByRole("radio", { name: "Wir nutzen ein Werkzeug, das fehlt" }),
      ),
    );
    await chooseDescription(user, panel);
    await describeAussendienst(user, panel);
    await previewSettled();
    expect(await within(panel).findByText("Geprüft gegen proposal/12, Stand 0123456")).toBeTruthy();
    expect(previews.at(-1)).toEqual({ operations: [AUSSENDIENST] });
    // The proposal has its title: no VORSCHLAG fields, no "Vorschlag senden".
    expect(within(panel).queryByRole("textbox", { name: "Titel des Vorschlags" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();

    await user.click(within(panel).getByRole("button", { name: "Zum Vorschlag hinzufügen" }));
    const status = await within(panel).findByRole("status");
    expect(within(status).getByText("Zum Vorschlag hinzugefügt")).toBeTruthy();
    expect(status.textContent).toContain(
      "Die Änderung ist jetzt ein weiterer Stand von #12 „Messeleads“. Danach geht die Prüfung weiter.",
    );
    expect(commits).toEqual([
      { source: "operations", expectedHead: BASE_COMMIT, operations: [AUSSENDIENST] },
    ]);
    expect(within(panel).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href")).toBe(
      "/r/proposal%2F12/review/proposals/12",
    );
  });

  test("a moved proposal plans the preview again; someone else's proposal shows no panel", async () => {
    const previews: PreviewEditsRequest[] = [];
    const { user, unmount } = await openProposalRef({
      own: true,
      previews,
      commit: () => apiErrorResponse(409, "proposal_changed"),
    });
    const panel = await screen.findByRole("region", { name: "Änderung vorschlagen" });
    await chooseDescription(user, panel);
    await describeAussendienst(user, panel);
    await previewSettled();
    await within(panel).findByText("Geprüft gegen proposal/12, Stand 0123456");
    // A slow runner may have planned a part of the text first: count from here.
    const planned = previews.length;
    await user.click(within(panel).getByRole("button", { name: "Zum Vorschlag hinzufügen" }));
    expect((await within(panel).findByRole("alert")).textContent).toBe(
      "Der Vorschlag proposal/12 wurde inzwischen geändert. Prüfen Sie die Vorschau erneut.",
    );
    // Planned again, once.
    await previewSettled();
    expect(previews).toHaveLength(planned + 1);
    unmount();

    await openProposalRef({ own: false });
    expect(await screen.findByRole("region", { name: "Zu prüfen" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Änderung vorschlagen" })).toBeNull();
  });

  test("the Key-User's own interview proposal shows no panel", async () => {
    // ADR-0017: after the submit the self-started KeyUser reads and comments only;
    // Experts amend the proposal, so "Änderung vorschlagen" offers no "Zum Vorschlag hinzufügen".
    const { queryClient } = await openProposalRef({ own: "interview" });
    expect(await screen.findByRole("region", { name: "Zu prüfen" })).toBeTruthy();
    // The own-proposals query decides; without it settled the panel would be missing anyway.
    await queriesSettled(queryClient);
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Änderung vorschlagen" })).toBeNull();
  });

  test("a proposal whose head commit is gone (404 proposal_head_missing): the restore note", async () => {
    // The review page's text and that an admin must restore the backup; no new preview.
    const previews: PreviewEditsRequest[] = [];
    const { user } = await openProposalRef({
      own: true,
      previews,
      commit: () => apiErrorResponse(404, "proposal_head_missing"),
    });
    const panel = await screen.findByRole("region", { name: "Änderung vorschlagen" });
    await chooseDescription(user, panel);
    await describeAussendienst(user, panel);
    await previewSettled();
    await within(panel).findByText("Geprüft gegen proposal/12, Stand 0123456");
    // A slow runner may have planned a part of the text first: count from here.
    const planned = previews.length;
    await user.click(within(panel).getByRole("button", { name: "Zum Vorschlag hinzufügen" }));
    expect((await within(panel).findByRole("alert")).textContent).toBe(
      "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
    );
    expect(within(panel).queryByRole("button", { name: "Erneut versuchen" })).toBeNull();
    expect(previews).toHaveLength(planned);
  });
});
