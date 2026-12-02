// "Wir nutzen ein Werkzeug, das fehlt" (web-form-local-tool): the KeyUser design's fields
// (Name, Art, "Wer nutzt es?") mapped to addLocalSystem, the id only in Expert mode, the design's
// LOC-001 note as information, the emptied name of the EditPanelStates design and the panel's
// "Änderungen verwerfen?" when another form opens over this one's input; on the author's own
// proposal ref "Zum Vorschlag hinzufügen".
import type {
  CommitOperationsToProposalRequest,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
  RefInfo,
} from "@c4visual/api-contract";
import { summarizeOperation } from "@c4visual/engine";
import type { AddLocalSystem, Diagnostic, ModelElement } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { localToolOperations, localToolUsers } from "../src/features/edit/forms/local-tool";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, json, openEditPanel, REFS, refInfo, renderApp, session } from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { previewSettled } from "./settle";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const PROPOSALS_URL = "/api/v1/proposals";
const PROPOSAL_PREVIEW_URL = "/api/v1/refs/proposal%2F12/edits/preview";
const PROPOSAL_COMMITS_URL = "/api/v1/proposals/12/commits";
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });

const TOOL_KEY = "element:vertrieb.messeleads_xlsx";

const MESSELEADS: AddLocalSystem = {
  op: "addLocalSystem",
  department: "org:vertrieb",
  name: "Messeleads.xlsx",
  category: "spreadsheet",
  usedBy: ["role:vertrieb.aussendienst"],
};

const NEW_TOOL: Diagnostic = {
  code: "C4V-LOC-001",
  severity: "warning",
  params: { element: TOOL_KEY, department: "org:vertrieb" },
  target: TOOL_KEY,
  source: {
    file: "departments/vertrieb/vertrieb.c4v",
    range: { start: { line: 29, character: 2 }, end: { line: 29, character: 14 } },
  },
};

/** The preview of `MESSELEADS` on main, as the server plans it: one new system, its LOC-001. */
function toolPreview(operation: AddLocalSystem = MESSELEADS): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0360",
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    changes: {
      added: [{ key: TOOL_KEY, kind: "system", department: "org:vertrieb" }],
      removed: [],
      changed: [
        {
          key: "role:vertrieb.aussendienst",
          kind: "role",
          department: "org:vertrieb",
          fields: [{ type: "items", path: ["uses"], added: [{ target: TOOL_KEY }], removed: [] }],
        },
      ],
    },
    renamedKeys: {},
    introduced: [NEW_TOOL],
    resolved: [],
    names: {
      [TOOL_KEY]: operation.name,
      "role:vertrieb.aussendienst": "Außendienst",
      "org:vertrieb": "Vertrieb",
    },
    parents: {},
    steps: {},
    summaries: [summarizeOperation(operation)],
    canSubmit: true,
  };
}

async function renderPanel(options: {
  readonly routes: (request: ApiRequest) => Response | undefined;
  readonly role?: "keyuser" | "expert";
  /** Default: main. */
  readonly ref?: string;
  readonly refs?: readonly RefInfo[];
}) {
  const rendered = await renderApp({
    url: `/r/${encodeURIComponent(options.ref ?? "main")}/my-area?department=org%3Avertrieb`,
    session: session({ role: options.role ?? "keyuser", departments: ["org:vertrieb"] }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: options.routes,
    ...(options.refs === undefined ? {} : { refs: options.refs }),
  });
  const panel = await openEditPanel(rendered.user, "Änderung vorschlagen");
  return { ...rendered, panel };
}

function optionTexts(select: HTMLElement): string[] {
  return [...(select as HTMLSelectElement).options].map((option) => option.text);
}

describe("the form's operation", () => {
  test("the design's kinds as categories, the user as usedBy, the trimmed name", () => {
    const base = {
      department: "org:vertrieb",
      name: " Messeleads.xlsx ",
      kind: "spreadsheet",
      user: "role:vertrieb.aussendienst",
    } as const;
    expect(localToolOperations(base)).toEqual([MESSELEADS]);
    // "Software": nothing more specific, no category; a partner's portal is "other" and
    // `external`, the other kinds carry no flag at all.
    expect(localToolOperations({ ...base, kind: "software" })).toEqual([
      { ...MESSELEADS, category: undefined },
    ]);
    expect(localToolOperations({ ...base, kind: "software" })[0]).not.toHaveProperty("category");
    expect(localToolOperations({ ...base, kind: "partnerPortal" })).toEqual([
      { ...MESSELEADS, category: "other", external: true },
    ]);
    for (const kind of ["spreadsheet", "software"] as const) {
      expect(localToolOperations({ ...base, kind })[0]).not.toHaveProperty("external");
    }
    // Expert mode: a typed id goes along; a blank one lets the planner derive it.
    expect(localToolOperations({ ...base, id: " messeleads " })).toEqual([
      { ...MESSELEADS, id: "messeleads" },
    ]);
    expect(localToolOperations({ ...base, id: "  " })[0]).not.toHaveProperty("id");
    // An emptied name stays in the batch for the schema to refuse (the field gets marked).
    expect(localToolOperations({ ...base, name: "  " })[0]?.name).toBe("");
  });

  test("'Wer nutzt es?' offers the department's roles by name, else the department", async () => {
    const { model } = await exampleCompiled();
    expect(localToolUsers(model, "org:vertrieb", "de").map((element) => element.key)).toEqual([
      "role:vertrieb.aussendienst",
      "role:vertrieb.innendienst",
    ]);
    const withoutRoles = {
      ...model,
      elements: Object.fromEntries(
        (Object.entries(model.elements) as [string, ModelElement][]).filter(
          ([, element]) => element.kind !== "role" || element.department !== "org:vertrieb",
        ),
      ),
    } as typeof model;
    expect(
      localToolUsers(withoutRoles, "org:vertrieb", "de").map((element) => element.key),
    ).toEqual(["org:vertrieb"]);
  });
});

describe("the form on Mein Bereich", () => {
  test("a Key-User records a tool and sends it as a proposal; no id anywhere", async () => {
    const previews: PreviewEditsRequest[] = [];
    const proposals: CreateOperationsProposalRequest[] = [];
    const { panel, user } = await renderPanel({
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) {
          previews.push(request.body as PreviewEditsRequest);
          return json(200, toolPreview());
        }
        if (request.url === PROPOSALS_URL) {
          proposals.push(request.body as CreateOperationsProposalRequest);
          return json(201, proposal(15, { title: "Messeleads", origin: "form" }));
        }
        return undefined;
      },
    });
    // The design's first form, open when the panel starts.
    const radio = within(panel).getByRole("radio", { name: "Wir nutzen ein Werkzeug, das fehlt" });
    expect((radio as HTMLInputElement).checked).toBe(true);
    const name = within(panel).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const kind = within(panel).getByRole("combobox", { name: "Art" });
    const users = within(panel).getByRole("combobox", { name: "Wer nutzt es?" });
    expect(optionTexts(kind)).toEqual(["Excel-Liste", "Software", "Portal eines Partners"]);
    expect(optionTexts(users)).toEqual(["Außendienst", "Vertriebsinnendienst"]);
    expect(within(panel).queryByRole("textbox", { name: "ID" })).toBeNull();
    // The LOC-001 note, as information.
    const note = within(panel).getByText(
      (_, element) =>
        element?.tagName === "P" && element.textContent?.startsWith("Wird als") === true,
    );
    expect(note.textContent).toBe(
      "Wird als lokales System der Abteilung Vertrieb gespeichert und erscheint bis zur Prüfung durch die IT als „Schatten-IT“.",
    );
    expect(within(note).getByText("lokales System").tagName).toBe("B");
    expect(note.getAttribute("role")).toBeNull();
    // Untouched: nothing to preview.
    expect(
      (within(panel).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    await user.type(name, "Messeleads.xlsx");
    await previewSettled();
    const block = await within(panel).findByRole("region", { name: "Vorschlag" });
    // The newest plan: a slow runner may plan a part of the name first (the debounce itself is
    // edit-plumbing.test.tsx's).
    expect(previews.at(-1)).toEqual({ operations: [MESSELEADS] });
    const findings = within(panel).getByRole("region", { name: "Befunde" });
    const card = findings.querySelector("[data-code='C4V-LOC-001']");
    expect(card?.getAttribute("data-state")).toBe("introduced");
    expect(within(panel).getByText("Keine neuen Fehler").getAttribute("data-tone")).toBe("ok");
    // ÄNDERUNGEN names the tool and the role that uses it: the summary first, then the
    // chips per group and the role's field line, never "mehrere Angaben".
    const changes = within(panel).getByRole("region", { name: "Änderungen" });
    expect(
      [...changes.querySelectorAll("[data-summaries] li")].map((item) => item.textContent),
    ).toEqual([
      "Eigenes Werkzeug „Messeleads.xlsx“ für Vertrieb erfassen, genutzt von Außendienst",
    ]);
    expect(changes.querySelector("[data-changes='added']")?.textContent).toBe(
      "Neu · 1Messeleads.xlsx",
    );
    expect(changes.querySelector("[data-changes='changed']")?.textContent).toBe(
      "Geändert · 1Außendienst",
    );
    expect(
      changes.querySelector("[data-fields='role:vertrieb.aussendienst']")?.textContent,
    ).toContain("Messeleads.xlsx");
    expect(changes.textContent).not.toContain("mehrere Angaben");
    expect(panel.textContent).not.toContain("messeleads_xlsx");
    expect(panel.textContent).not.toContain("departments/vertrieb");
    const title = within(block).getByRole("textbox", { name: "Titel des Vorschlags" });
    expect((title as HTMLInputElement).value).toBe(
      "Eigenes Werkzeug „Messeleads.xlsx“ für Vertrieb erfassen, genutzt von Außendienst",
    );

    await user.click(within(panel).getByRole("button", { name: "Vorschlag senden" }));
    await within(panel).findByRole("status");
    expect(proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title: "Eigenes Werkzeug „Messeleads.xlsx“ für Vertrieb erfassen, genutzt von Außendienst",
        target: "main",
        base: BASE_COMMIT,
        operations: [MESSELEADS],
      },
    ]);
  });

  test("an exact catalog name warns without blocking or changing the local proposal", async () => {
    const previews: PreviewEditsRequest[] = [];
    const { panel, user } = await renderPanel({
      routes: (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        previews.push(request.body as PreviewEditsRequest);
        return json(200, toolPreview({ ...MESSELEADS, name: "CRM" }));
      },
    });
    const input = within(panel).getByRole("textbox", { name: "Name" });
    await user.type(input, "CRM");
    const hint = within(panel).getByText(
      "Gibt es schon im Katalog: CRM. Meinen Sie dieses System?",
    );
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
    expect(input.getAttribute("aria-invalid")).toBeNull();
    await previewSettled();
    expect(previews.at(-1)?.operations).toEqual([
      { ...MESSELEADS, name: "CRM", usedBy: ["role:vertrieb.aussendienst"] },
    ]);
    expect(
      (within(panel).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    await user.clear(input);
    await user.type(input, "Unser anderes Werkzeug");
    expect(within(panel).queryByText(/Gibt es schon im Katalog:/)).toBeNull();
  });

  test("on the author's own proposal ref: no VORSCHLAG block, 'Zum Vorschlag hinzufügen' commits to it", async () => {
    // the guided forms add to the Key-User's own open proposal on its ref.
    const previews: PreviewEditsRequest[] = [];
    const commits: CommitOperationsToProposalRequest[] = [];
    const own = proposal(12, { title: "Messeleads", origin: "form", createdBy: KEYUSER.user });
    const { panel, user } = await renderPanel({
      ref: "proposal/12",
      refs: [
        ...REFS,
        { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Messeleads" } },
      ],
      routes: (request) => {
        if (request.method === "GET" && request.url.startsWith("/api/v1/proposals?")) {
          return json(200, page([own]));
        }
        if (request.method !== "POST") return undefined;
        if (request.url === PROPOSAL_PREVIEW_URL) {
          previews.push(request.body as PreviewEditsRequest);
          return json(200, toolPreview());
        }
        if (request.url === PROPOSAL_COMMITS_URL) {
          commits.push(request.body as CommitOperationsToProposalRequest);
          return json(200, own);
        }
        return undefined;
      },
    });
    await user.type(within(panel).getByRole("textbox", { name: "Name" }), "Messeleads.xlsx");
    await previewSettled();
    await within(panel).findByText("Geprüft gegen proposal/12, Stand 0123456");
    expect(previews.at(-1)).toEqual({ operations: [MESSELEADS] });
    // The proposal has its title: no VORSCHLAG block, no "Vorschlag senden".
    expect(within(panel).queryByRole("region", { name: "Vorschlag" })).toBeNull();
    expect(within(panel).queryByRole("textbox", { name: "Titel des Vorschlags" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();

    await user.click(within(panel).getByRole("button", { name: "Zum Vorschlag hinzufügen" }));
    const status = await within(panel).findByRole("status");
    expect(within(status).getByText("Zum Vorschlag hinzugefügt")).toBeTruthy();
    expect(commits).toEqual([
      { source: "operations", expectedHead: BASE_COMMIT, operations: [MESSELEADS] },
    ]);
    expect(within(panel).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href")).toBe(
      "/r/proposal%2F12/review/proposals/12",
    );
  });

  test("the kind, its external flag and the user go into the operation", async () => {
    const previews: PreviewEditsRequest[] = [];
    const { panel, user } = await renderPanel({
      routes: (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        const body = request.body as PreviewEditsRequest;
        previews.push(body);
        return json(200, toolPreview(body.operations[0] as AddLocalSystem));
      },
    });
    await user.selectOptions(within(panel).getByRole("combobox", { name: "Art" }), "partnerPortal");
    await user.selectOptions(
      within(panel).getByRole("combobox", { name: "Wer nutzt es?" }),
      "role:vertrieb.innendienst",
    );
    await user.type(within(panel).getByRole("textbox", { name: "Name" }), "Händlerportal");
    await previewSettled();
    await within(panel).findByRole("region", { name: "Vorschlag" });
    expect(previews.at(-1)).toEqual({
      operations: [
        {
          op: "addLocalSystem",
          department: "org:vertrieb",
          name: "Händlerportal",
          category: "other",
          external: true,
          usedBy: ["role:vertrieb.innendienst"],
        },
      ],
    });
    // Back to "Software": the flag goes with the partner's portal.
    await user.selectOptions(within(panel).getByRole("combobox", { name: "Art" }), "software");
    await previewSettled();
    expect(previews.at(-1)?.operations[0]).not.toHaveProperty("external");
    expect(previews.at(-1)?.operations[0]).not.toHaveProperty("category");
  });

  test("an emptied name is marked with the design's line and nothing is previewed", async () => {
    const previews: PreviewEditsRequest[] = [];
    const { panel, user } = await renderPanel({
      routes: (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        previews.push(request.body as PreviewEditsRequest);
        return json(200, toolPreview());
      },
    });
    const name = within(panel).getByRole("textbox", { name: "Name" });
    await user.type(name, "x");
    await user.clear(name);
    expect(await within(panel).findByText("Bitte geben Sie einen Namen ein.")).toBeTruthy();
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(
      (within(panel).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    // The empty name never leaves the page: the schema refuses it before a preview.
    expect(previews.every((body) => (body.operations[0] as AddLocalSystem).name === "x")).toBe(
      true,
    );
  });

  test("a Key-User's name clash is marked at the name, without an id", async () => {
    const { panel, user } = await renderPanel({
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(422, {
              code: "invalid_edit",
              message: "id taken",
              details: { index: 0, reason: "id_taken", params: { id: "messeleads_xlsx" } },
            })
          : undefined,
    });
    const name = within(panel).getByRole("textbox", { name: "Name" });
    await user.type(name, "Messeleads.xlsx");
    await previewSettled();
    expect(
      await within(panel).findByText(
        "Es gibt schon ein Element mit diesem Namen. Wählen Sie einen anderen Namen.",
      ),
    ).toBeTruthy();
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(panel.textContent).not.toContain("messeleads_xlsx");
  });

  test("Expert mode: the ID field with the derived id, a typed id and its refusal", async () => {
    const previews: PreviewEditsRequest[] = [];
    let taken = false;
    const { panel, user } = await renderPanel({
      role: "expert",
      routes: (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        previews.push(request.body as PreviewEditsRequest);
        return taken
          ? json(422, {
              code: "invalid_edit",
              message: "id taken",
              details: {
                index: 0,
                reason: "id_taken",
                params: { id: "crm", suggestion: "crm_2" },
              },
            })
          : json(200, toolPreview());
      },
    });
    expect(optionTexts(within(panel).getByRole("combobox", { name: "Wer nutzt es?" }))).toEqual([
      "Außendienst · role:vertrieb.aussendienst",
      "Vertriebsinnendienst · role:vertrieb.innendienst",
    ]);
    const id = within(panel).getByRole("textbox", { name: "ID" });
    expect(id.className).toContain("font-mono");
    expect(
      within(panel).getByText("Leer lassen: Die ID wird aus dem Namen gebildet."),
    ).toBeTruthy();
    await user.type(within(panel).getByRole("textbox", { name: "Name" }), "Messeleads.xlsx");
    const hint = within(panel).getByText(
      (_, element) =>
        element?.tagName === "SPAN" &&
        element.textContent?.startsWith("Leer lassen: Die ID") === true,
    );
    expect(hint.textContent).toBe(
      "Leer lassen: Die ID wird aus dem Namen gebildet, etwa messeleads_xlsx.",
    );
    await previewSettled();
    await within(panel).findByRole("region", { name: "Dateien" });
    expect(previews.at(-1)).toEqual({ operations: [MESSELEADS] });

    taken = true;
    await user.type(id, "crm");
    await previewSettled();
    expect(
      await within(panel).findByText("Die Kennung crm ist schon vergeben. Frei wäre crm_2."),
    ).toBeTruthy();
    expect(id.getAttribute("aria-invalid")).toBe("true");
    expect(previews.at(-1)).toEqual({ operations: [{ ...MESSELEADS, id: "crm" }] });
  });
});

describe("only one form is open", () => {
  test("another form over this one's input asks 'Änderungen verwerfen?'", async () => {
    const { panel, user } = await renderPanel({
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, toolPreview())
          : undefined,
    });
    const name = within(panel).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    await user.type(name, "Messeleads.xlsx");
    await user.click(within(panel).getByRole("radio", { name: "Beschreibung korrigieren" }));
    const dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    expect(
      within(dialog).getByText(
        "Ihre Eingaben in „Wir nutzen ein Werkzeug, das fehlt“ gehen verloren.",
      ),
    ).toBeTruthy();

    // The leave dialog's footer: a 1px top border over the two buttons.
    const keep = within(dialog).getByRole("button", { name: "Weiter bearbeiten" });
    expect(keep.parentElement?.className).toContain("border-t");

    // "Weiter bearbeiten": the input stays, the form too.
    await user.click(keep);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(name.value).toBe("Messeleads.xlsx");
    expect(
      (
        within(panel).getByRole("radio", {
          name: "Wir nutzen ein Werkzeug, das fehlt",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);

    // "Verwerfen": the other form opens; back again, this one starts empty, without asking.
    await user.click(within(panel).getByRole("radio", { name: "Beschreibung korrigieren" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Verwerfen" }),
    );
    expect(
      await within(panel).findByRole("combobox", { name: "Was beschreiben Sie?" }),
    ).toBeTruthy();
    expect(panel.querySelector("[data-preview]")).toBeNull();
    await user.click(
      within(panel).getByRole("radio", { name: "Wir nutzen ein Werkzeug, das fehlt" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((within(panel).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe(
      "",
    );
  });

  test("'Datenfluss erfassen' over this one's input asks too, then opens from the finding", async () => {
    const { panel, user } = await renderPanel({
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, toolPreview())
          : undefined,
    });
    await user.type(within(panel).getByRole("textbox", { name: "Name" }), "Messeleads.xlsx");
    const card = screen
      .getByRole("region", { name: "Zu prüfen" })
      .querySelector<HTMLElement>("[data-code='C4V-PR-003']");
    if (card === null) throw new Error("no Medienbruch card");
    await user.click(within(card).getByRole("button", { name: "Datenfluss erfassen" }));
    const dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    await user.click(within(dialog).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() =>
      expect(
        (within(panel).getByRole("radio", { name: "Daten fließen anders" }) as HTMLInputElement)
          .checked,
      ).toBe(true),
    );
    // The form starts from the finding.
    expect((within(panel).getByRole("combobox", { name: "Von" }) as HTMLSelectElement).value).toBe(
      "element:crm",
    );
  });
});
