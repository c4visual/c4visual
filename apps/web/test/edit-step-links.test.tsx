// "Verknüpfung bearbeiten" in the journey's step details (the
// ProcessEntry and EditSections designs): who gets it and what it does (`stepLinkEntry`: a BPMN
// task deep-links to the process editor, a step of a process without BPMN opens the step-link
// form), the one `linkStep` the form's picks make, and the form through the plumbing (previewEdits
// → createProposal with source "operations", an Expert's commitEdits) with the findings delta as
// the footer's line, the gate and the sent state, also on the Key-User's own proposal ref with the
// proposal-author fetch ("Zum Vorschlag hinzufügen"). BpmnView is stubbed as in
// process-journey.test.
import type {
  CommitEditsRequest,
  CommitOperationsToProposalRequest,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
  RefInfo,
  UserPreferences,
} from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { Diagnostic, LinkStep, Provenance } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import { editPreviewText, sectionDeltaLine } from "../src/features/edit/preview-text";
import { UNLINKED } from "../src/features/process-edit/link-options";
import {
  type StepLinkEntryInput,
  stepLinkAccess,
  stepLinkEntry,
  stepLinkOperations,
} from "../src/features/process-journey/step-links";
import { createI18n } from "../src/i18n";
import { refQueryKey } from "../src/lib/api";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { BASE_COMMIT, REF_ERROR } from "./review-fixtures";
import { previewSettled, queriesSettled, viewsSettled } from "./settle";

vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  return { ...actual, BpmnView: () => <div data-testid="bpmn-view" /> };
});

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const COMMIT_URL = "/api/v1/refs/main/edits";
const PROPOSALS_URL = "/api/v1/proposals";

const EINKAUF_KEYUSER = session({ role: "keyuser", departments: ["org:einkauf"] });
const VERTRIEB_KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

/** "Bestellung freigeben (Unterschrift)" of Procure-to-Pay: manual, the Einkäufer/in's. */
const FREIGABE: LinkStep = {
  op: "linkStep",
  process: "process:p2p",
  step: "freigabe",
  system: "element:dms",
  manual: false,
};

/** A (mocked) new warning of the plan: the Medienbruch of the EditSections design. */
const NEW_MEDIENBRUCH: Diagnostic = {
  code: "C4V-PR-003",
  severity: "warning",
  params: {
    process: "process:p2p",
    fromStep: "freigabe",
    toStep: "versenden",
    data: "data:bestellung",
    fromSystem: "element:dms",
    toSystem: "element:edi",
  },
  target: "process:p2p",
  source: {
    file: "departments/einkauf/einkauf.c4v",
    range: { start: { line: 42, character: 4 }, end: { line: 42, character: 12 } },
  },
};

/** The preview of `FREIGABE` on main: one changed process, `introduced` as given. */
function freigabePreview(overrides: Partial<EditPreview> = {}): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0363",
    files: [{ path: "departments/einkauf/einkauf.c4v", change: "modified" }],
    changes: {
      added: [],
      removed: [],
      changed: [
        {
          key: "process:p2p",
          kind: "process",
          fields: [{ type: "value", path: ["steps", "freigabe", "system"], after: "element:dms" }],
        },
      ],
    },
    renamedKeys: {},
    introduced: [NEW_MEDIENBRUCH],
    resolved: [],
    names: {},
    parents: {},
    steps: {},
    summaries: [
      {
        op: "linkStep",
        params: { process: "process:p2p", step: "freigabe", system: "element:dms" },
      },
    ],
    canSubmit: true,
    ...overrides,
  };
}

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

type Routes = (request: ApiRequest) => Response | undefined;

/** The journey of `process`, its step `step` selected. */
async function renderJourney(options: {
  readonly routes?: Routes;
  readonly session?: ReturnType<typeof session>;
  readonly process?: string;
  readonly step?: string | RegExp;
  /** Default: main. */
  readonly ref?: string;
  readonly refs?: readonly RefInfo[];
  readonly preferences?: UserPreferences;
}) {
  const rendered = await renderApp({
    url: `/r/${encodeURIComponent(options.ref ?? "main")}/process/${options.process ?? "p2p"}`,
    session: options.session ?? EINKAUF_KEYUSER,
    workspace: await workspace(),
    routes: options.routes ?? (() => undefined),
    ...(options.refs === undefined ? {} : { refs: options.refs }),
    ...(options.preferences === undefined ? {} : { preferences: options.preferences }),
  });
  if (options.step !== undefined) {
    const list = await screen.findByRole("region", { name: "Ablauf" });
    await rendered.user.click(within(list).getByRole("button", { name: options.step }));
  }
  const details = await screen.findByRole("region", { name: "Schritt-Details" });
  return { ...rendered, details };
}

/** Opens the form of "Bestellung freigeben (Unterschrift)" and links it to the DMS. */
async function linkFreigabeToDms(rendered: Awaited<ReturnType<typeof renderJourney>>) {
  const { user, details } = rendered;
  await user.click(within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }));
  const form = screen.getByRole("region", { name: "Schritt verknüpfen" });
  // "ohne IT" off, then the DMS.
  await user.click(within(form).getByRole("checkbox", { name: "ohne IT (von Hand)" }));
  await user.click(within(form).getByRole("button", { name: /^System/ }));
  const menu = await screen.findByRole("dialog");
  await user.type(within(menu).getByRole("combobox", { name: "Systeme suchen" }), "DMS");
  await user.click(within(menu).getByRole("option", { name: /DMS/ }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  return form;
}

/** Waits until the preview of the whole input is there: the submit button `name` is enabled. */
async function ready(form: HTMLElement, name: string) {
  const button = within(form).getByRole("button", { name }) as HTMLButtonElement;
  await previewSettled();
  await waitFor(() => expect(button.disabled).toBe(false));
}

describe("who gets 'Verknüpfung bearbeiten' and what it does", () => {
  // What the rule reads of a process: its department, its `.c4v` and its `.bpmn`.
  const p2p: StepLinkEntryInput["process"] = {
    department: "org:einkauf",
    provenance: { file: "departments/einkauf/einkauf.c4v" } as Provenance,
  };
  const o2c: StepLinkEntryInput["process"] = {
    department: "org:vertrieb",
    provenance: { file: "departments/vertrieb/vertrieb.c4v" } as Provenance,
    bpmnFile: "departments/vertrieb/processes/order-to-cash.bpmn",
  };
  const base = {
    session: EINKAUF_KEYUSER,
    ref: "main",
    audience: "keyuser",
    process: p2p,
  } as const;

  test("without BPMN, the form where a guided form submits; with BPMN, the editor", () => {
    expect(stepLinkEntry(base)).toEqual({ kind: "form", modes: { primary: "propose" } });
    expect(stepLinkEntry({ ...base, ref: "scenario/erp-2027" })).toEqual({
      kind: "form",
      modes: { primary: "propose" },
    });
    expect(stepLinkEntry({ ...base, session: EXPERT, audience: "expert" })).toEqual({
      kind: "form",
      modes: { primary: "commit", alternative: "propose" },
    });
    // An Expert on a proposal ref appends a commit to it.
    expect(
      stepLinkEntry({ ...base, session: EXPERT, audience: "expert", ref: "proposal/12" }),
    ).toEqual({ kind: "form", modes: { primary: "commit" } });
    expect(stepLinkEntry({ ...base, session: VERTRIEB_KEYUSER, process: o2c })).toEqual({
      kind: "editor",
    });
    // A Key-User's own proposal: the form adds one more commit to it ("Zum Vorschlag
    // hinzufügen"); a BPMN task still links to the editor page.
    const own = { ...base, ref: "proposal/12", proposalAuthor: EINKAUF_KEYUSER.user.id };
    expect(stepLinkEntry(own)).toEqual({ kind: "form", modes: { primary: "append" } });
    expect(stepLinkEntry({ ...own, session: VERTRIEB_KEYUSER, process: o2c })).toEqual({
      kind: "editor",
    });
  });

  test("nobody else, nowhere else", () => {
    expect(stepLinkEntry({ ...base, session: VERTRIEB_KEYUSER })).toBeUndefined();
    expect(stepLinkEntry({ ...base, process: o2c })).toBeUndefined();
    expect(stepLinkEntry({ ...base, session: session({ role: "viewer" }) })).toBeUndefined();
    expect(stepLinkEntry({ ...base, session: session({ role: null }) })).toBeUndefined();
    expect(stepLinkEntry({ ...base, session: undefined })).toBeUndefined();
    expect(stepLinkEntry({ ...base, audience: "management" })).toBeUndefined();
    expect(
      stepLinkEntry({ ...base, session: EXPERT, audience: "management", process: o2c }),
    ).toBeUndefined();
    expect(stepLinkEntry({ ...base, ref: "snapshot/ist-2026-q4" })).toBeUndefined();
    expect(
      stepLinkEntry({ ...base, ref: "0123456789abcdef0123456789abcdef01234567" }),
    ).toBeUndefined();
    expect(stepLinkEntry({ ...base, ref: "proposal/12", proposalAuthor: null })).toBeUndefined();
  });

  test("an interview proposal: a Key-User reads, reason interview; an Expert amends", () => {
    // The interview flag decides, not the author: also the keyuser's own interview proposal reads.
    const interview = {
      ...base,
      ref: "proposal/12",
      proposalAuthor: EINKAUF_KEYUSER.user.id,
      interviewProposal: true,
    };
    expect(stepLinkAccess(interview)).toEqual({ writable: false, reason: "interview" });
    expect(stepLinkEntry(interview)).toBeUndefined();
    expect(stepLinkAccess({ ...interview, proposalAuthor: null })).toEqual({
      writable: false,
      reason: "interview",
    });
    expect(stepLinkAccess({ ...interview, interviewProposal: false })).toEqual({ writable: true });
    const expert = { ...interview, session: EXPERT, audience: "expert" as const };
    expect(stepLinkAccess(expert)).toEqual({ writable: true });
    expect(stepLinkEntry(expert)).toEqual({ kind: "form", modes: { primary: "commit" } });
  });
});

describe("the form's operation", () => {
  const before = {
    ...UNLINKED,
    system: "element:erp.einkauf",
    reads: ["data:lieferant", "data:material"],
    writes: ["data:bestellung"],
    performer: "role:einkauf.einkaeufer",
  } as const;

  test("nothing changed, nothing to preview; a list in another order is unchanged", () => {
    expect(stepLinkOperations("process:p2p", "bestellen", before, before)).toEqual([]);
    expect(
      stepLinkOperations("process:p2p", "bestellen", before, {
        ...before,
        reads: ["data:material", "data:lieferant"],
      }),
    ).toEqual([]);
  });

  test("the fields go out in one fixed order: the request and the preview's key are the same text", () => {
    const [operation] = stepLinkOperations("process:p2p", "bestellen", before, {
      calls: "process:o2c",
      performer: "role:einkauf.leitung",
      via: ["interface:erp_edi_bestellung"],
      writes: [],
      reads: ["data:lieferant"],
      manual: true,
      system: "element:dms",
    });
    expect(Object.keys(operation ?? {})).toEqual([
      "op",
      "process",
      "step",
      "system",
      "manual",
      "reads",
      "writes",
      "via",
      "performer",
      "calls",
    ]);
  });

  test("the process that describes the step: set, changed and removed, nothing else", () => {
    const link = { op: "linkStep", process: "process:p2p", step: "bestellen" };
    const called = { ...before, calls: "process:ware_annehmen" } as const;
    expect(stepLinkOperations("process:p2p", "bestellen", before, called)).toEqual([
      { ...link, calls: "process:ware_annehmen" },
    ]);
    expect(
      stepLinkOperations("process:p2p", "bestellen", called, { ...called, calls: "process:o2c" }),
    ).toEqual([{ ...link, calls: "process:o2c" }]);
    expect(stepLinkOperations("process:p2p", "bestellen", called, before)).toEqual([
      { ...link, calls: null },
    ]);
    expect(stepLinkOperations("process:p2p", "bestellen", called, called)).toEqual([]);
  });

  test("one linkStep with only the changed fields; null removes the system and the role", () => {
    const { system: _system, performer: _performer, ...rest } = before;
    expect(
      stepLinkOperations("process:p2p", "bestellen", before, {
        ...rest,
        manual: true,
        reads: ["data:lieferant"],
      }),
    ).toEqual([
      {
        op: "linkStep",
        process: "process:p2p",
        step: "bestellen",
        system: null,
        manual: true,
        reads: ["data:lieferant"],
        performer: null,
      },
    ]);
    expect(
      stepLinkOperations("process:p2p", "bestellen", before, {
        ...before,
        system: "element:dms",
        via: ["interface:erp_edi_bestellung"],
      }),
    ).toEqual([
      {
        op: "linkStep",
        process: "process:p2p",
        step: "bestellen",
        system: "element:dms",
        via: ["interface:erp_edi_bestellung"],
      },
    ]);
  });

  test("the findings delta in one line, de and en", async () => {
    const { model } = await compiledExample();
    for (const [locale, unchanged, introduced, resolved] of [
      ["de", "Befunde unverändert", "Warnung: ", "Behoben: "],
      ["en", "Findings unchanged", "Warning: ", "Resolved: "],
    ] as const) {
      const i18n = createI18n(locale);
      const options = { t: i18n.t, locale, audience: "keyuser", model } as const;
      const line = (overrides: Partial<EditPreview>) =>
        sectionDeltaLine(editPreviewText(freigabePreview(overrides), "main", options), options);
      expect(line({ introduced: [] })).toBe(unchanged);
      expect(line({ introduced: [], resolved: [NEW_MEDIENBRUCH] }).startsWith(resolved)).toBe(true);
      // One sentence: an introduced finding wins over a resolved one, and only it is named.
      const both = line({ resolved: [{ ...NEW_MEDIENBRUCH, code: "C4V-PR-001" }] });
      expect(both.startsWith(introduced)).toBe(true);
      expect(both).not.toContain(resolved);
    }
  });
});

describe("the journey", () => {
  test("a BPMN task deep-links to the process editor with the task selected", async () => {
    const { details } = await renderJourney({ session: VERTRIEB_KEYUSER, process: "o2c" });
    const link = within(details).getByRole("link", { name: "Verknüpfung bearbeiten" });
    expect(link.getAttribute("href")).toBe("/r/main/process/o2c/edit?task=Task_Auftrag");
    expect(within(details).queryByRole("button", { name: "Verknüpfung bearbeiten" })).toBeNull();
  });

  test("no entry for another department's Key-User, a viewer or in Management mode", async () => {
    for (const shown of [
      VERTRIEB_KEYUSER,
      session({ role: "viewer" }),
      session({ role: "admin" }),
    ]) {
      const { details, unmount } = await renderJourney({ session: shown });
      expect(within(details).queryByText("Verknüpfung bearbeiten")).toBeNull();
      unmount();
    }
  });

  test("a Key-User links a step and sends the proposal; the details show main again", async () => {
    const previews: PreviewEditsRequest[] = [];
    const proposals: CreateOperationsProposalRequest[] = [];
    const rendered = await renderJourney({
      step: /Bestellung freigeben/,
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) {
          previews.push(request.body as PreviewEditsRequest);
          return json(200, freigabePreview());
        }
        if (request.url === PROPOSALS_URL) {
          proposals.push(request.body as CreateOperationsProposalRequest);
          return json(
            201,
            proposal(17, {
              title: "Procure-to-Pay: Bestellung freigeben im DMS",
              origin: "form",
              departments: ["org:einkauf"],
            }),
          );
        }
        return undefined;
      },
    });
    const { user, details } = rendered;
    expect(within(details).getByRole("heading", { level: 2 }).textContent).toBe(
      "Bestellung freigeben (Unterschrift)",
    );
    await user.click(within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }));
    const form = screen.getByRole("region", { name: "Schritt verknüpfen" });
    expect(screen.queryByRole("region", { name: "Schritt-Details" })).toBeNull();
    // StepLinkForm's pickers, the step as loaded, the Rolle after System. The step is manual, so
    // System is disabled and the focus is on "ohne IT".
    const system = within(form).getByRole("button", { name: /^System/ });
    expect((system as HTMLButtonElement).disabled).toBe(true);
    const manual = within(form).getByRole("checkbox", { name: "ohne IT (von Hand)" });
    expect((manual as HTMLInputElement).checked).toBe(true);
    expect(document.activeElement).toBe(manual);
    const role = within(form).getByRole("button", { name: "Rolle Einkäufer/in" });
    expect(within(form).getByRole("group", { name: "Liest" })).toBeTruthy();
    expect(within(form).getByRole("group", { name: "Schreibt" })).toBeTruthy();
    expect(within(form).queryByRole("group", { name: "Über" })).toBeNull();
    expect(system.compareDocumentPosition(role) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Untouched: nothing to preview, nothing to send.
    expect(
      (within(form).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(within(form).queryByRole("button", { name: "Speichern" })).toBeNull();

    await linkFreigabeToDms(rendered);
    // The last preview plans the whole form (an earlier one may plan "ohne IT" off alone, if
    // the input rested while the menu opened).
    await previewSettled();
    await waitFor(() => expect(previews.at(-1)).toEqual({ operations: [FREIGABE] }));
    await ready(form, "Vorschlag senden");
    const footer = form.querySelector<HTMLElement>("[data-section-footer]");
    if (footer === null) throw new Error("no footer");
    expect(within(footer).getByText("Keine neuen Fehler").getAttribute("data-tone")).toBe("ok");
    expect(within(footer).getByText("1 neu")).toBeTruthy();
    expect(footer.textContent).toContain("Warnung: ");
    expect(footer.textContent).toContain("DMS");
    // The change line names the change, above the delta.
    const changes = footer.querySelector("[data-changes-line]");
    expect(changes?.textContent).toBe(
      "Schritt Bestellung freigeben (Unterschrift) in Procure-to-Pay mit DMS verknüpfen",
    );
    expect(
      changes?.compareDocumentPosition(within(footer).getByText("Keine neuen Fehler")) ?? 0,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await user.click(within(form).getByRole("button", { name: "Vorschlag senden" }));
    const shown = await screen.findByRole("region", { name: "Schritt-Details" });
    const status = within(shown).getByRole("status");
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      source: "operations",
      target: "main",
      base: BASE_COMMIT,
      operations: [FREIGABE],
    });
    expect(proposals[0]?.title).not.toBe("");
    expect(within(status).getByText("Vorschlag gesendet")).toBeTruthy();
    expect(status.textContent).toContain("#17 „Procure-to-Pay: Bestellung freigeben im DMS“ ·");
    expect(
      within(status).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/main/review/proposals/17");
    expect(status.textContent).toContain(
      "Die Schritt-Details zeigen bis zur Übernahme den Stand von main.",
    );
    // A successful submit focuses its outcome; cancellation still returns to the edit button.
    await waitFor(() => expect(document.activeElement).toBe(status));
  });

  test("the form links a process alone, and clears the one a step has", async () => {
    const previews: PreviewEditsRequest[] = [];
    const routes: Routes = (request) => {
      if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
      previews.push(request.body as PreviewEditsRequest);
      return json(200, freigabePreview({ introduced: [] }));
    };
    const rendered = await renderJourney({ step: /Bestellung freigeben/, routes });
    const { user } = rendered;
    const process = (form: HTMLElement) =>
      within(form).getByRole("button", { name: /^Beschrieben in Prozess/ });
    const openForm = async (details: HTMLElement) => {
      await user.click(within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }));
      return screen.getByRole("region", { name: "Schritt verknüpfen" });
    };
    const pickProcess = async (form: HTMLElement, query: string) => {
      await user.click(process(form));
      const menu = await screen.findByRole("dialog");
      await user.type(within(menu).getByRole("combobox", { name: "Prozesse suchen" }), query);
      await user.keyboard("{Enter}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };

    const form = await openForm(rendered.details);
    expect(process(form).textContent).toContain("Prozess wählen");
    await pickProcess(form, "order");
    expect(process(form).textContent).toContain("Order-to-Cash · Vertrieb");
    await previewSettled();
    await waitFor(() =>
      expect(previews.at(-1)).toEqual({
        operations: [
          { op: "linkStep", process: "process:p2p", step: "freigabe", calls: "process:o2c" },
        ],
      }),
    );
    await user.click(within(form).getByRole("button", { name: "Abbrechen" }));

    // "Wareneingang buchen" is described in Logistik's process.
    const list = await screen.findByRole("region", { name: "Ablauf" });
    await user.click(within(list).getByRole("button", { name: /Wareneingang buchen/ }));
    const linked = await openForm(screen.getByRole("region", { name: "Schritt-Details" }));
    expect(process(linked).textContent).toContain("Ware annehmen und einlagern · Logistik");
    await pickProcess(linked, "kein");
    await previewSettled();
    await waitFor(() =>
      expect(previews.at(-1)).toEqual({
        operations: [{ op: "linkStep", process: "process:p2p", step: "wareneingang", calls: null }],
      }),
    );
  });

  test("a process that leads back is named in the footer and blocks nothing", async () => {
    const loop: Diagnostic = {
      code: "C4V-PR-010",
      severity: "warning",
      params: { process: "process:p2p", cycle: ["process:p2p", "process:o2c", "process:p2p"] },
      target: "process:p2p",
      source: NEW_MEDIENBRUCH.source,
    };
    const routes: Routes = (request) =>
      request.method === "POST" && request.url === PREVIEW_URL
        ? json(200, freigabePreview({ introduced: [loop] }))
        : undefined;
    const { user, details } = await renderJourney({ step: /Bestellung freigeben/, routes });
    await user.click(within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }));
    const form = screen.getByRole("region", { name: "Schritt verknüpfen" });
    await user.click(within(form).getByRole("button", { name: /^Beschrieben in Prozess/ }));
    const menu = await screen.findByRole("dialog");
    await user.click(within(menu).getByRole("option", { name: "Order-to-Cash" }));
    await ready(form, "Vorschlag senden");
    const footer = form.querySelector<HTMLElement>("[data-section-footer]");
    expect(footer?.textContent).toContain("1 neu");
    expect(footer?.textContent).toContain(
      "Warnung: Der Prozess „Procure-to-Pay“ ruft sich über seine Schritte selbst auf: Procure-to-Pay → Order-to-Cash → Procure-to-Pay.",
    );
  });

  test("on the Key-User's own proposal ref the form adds to it: 'Zum Vorschlag hinzufügen'", async () => {
    // The proposal-author fetch (`useProposalAuthor`: the own open proposals) decides the footer.
    const previews: PreviewEditsRequest[] = [];
    const commits: CommitOperationsToProposalRequest[] = [];
    const own = proposal(12, {
      title: "Procure-to-Pay: Freigabe im DMS",
      origin: "form",
      departments: ["org:einkauf"],
      createdBy: EINKAUF_KEYUSER.user,
    });
    const rendered = await renderJourney({
      ref: "proposal/12",
      refs: [
        ...REFS,
        {
          ...refInfo("proposal/12", "proposal"),
          proposal: { number: 12, title: "Procure-to-Pay: Freigabe im DMS" },
        },
      ],
      step: /Bestellung freigeben/,
      routes: (request) => {
        if (request.method === "GET" && request.url.startsWith("/api/v1/proposals?")) {
          return json(200, page([own]));
        }
        if (request.method !== "POST") return undefined;
        if (request.url === "/api/v1/refs/proposal%2F12/edits/preview") {
          previews.push(request.body as PreviewEditsRequest);
          return json(200, freigabePreview());
        }
        if (request.url === "/api/v1/proposals/12/commits") {
          commits.push(request.body as CommitOperationsToProposalRequest);
          return json(200, own);
        }
        return undefined;
      },
    });
    const form = await linkFreigabeToDms(rendered);
    // A Key-User's form: no "Über".
    expect(within(form).queryByRole("group", { name: "Über" })).toBeNull();
    await previewSettled();
    await waitFor(() => expect(previews.at(-1)).toEqual({ operations: [FREIGABE] }));
    await ready(form, "Zum Vorschlag hinzufügen");
    expect(within(form).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();
    expect(within(form).queryByRole("button", { name: "Speichern" })).toBeNull();
    expect(within(form).getByText("Keine neuen Fehler").getAttribute("data-tone")).toBe("ok");

    await rendered.user.click(
      within(form).getByRole("button", { name: "Zum Vorschlag hinzufügen" }),
    );
    const shown = await screen.findByRole("region", { name: "Schritt-Details" });
    const status = within(shown).getByRole("status");
    expect(commits).toEqual([
      { source: "operations", expectedHead: BASE_COMMIT, operations: [FREIGABE] },
    ]);
    expect(within(status).getByText("Zum Vorschlag hinzugefügt")).toBeTruthy();
    expect(status.textContent).toContain(
      "Die Änderung ist jetzt ein weiterer Stand von #12 „Procure-to-Pay: Freigabe im DMS“.",
    );
    // No "bis zur Übernahme" note: the proposal's ref shows the change once it reloads.
    expect(status.textContent).not.toContain("bis zur Übernahme");
    expect(
      within(status).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/proposal%2F12/review/proposals/12");
  });

  test("the Rolle field reads the process editor's 'Keine Rolle' and 'Rolle wählen'", async () => {
    const rendered = await renderJourney({
      step: /Bestellung freigeben/,
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, freigabePreview())
          : undefined,
    });
    const { user, details } = rendered;
    await user.click(within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }));
    const form = screen.getByRole("region", { name: "Schritt verknüpfen" });
    await user.click(within(form).getByRole("button", { name: "Rolle Einkäufer/in" }));
    const menu = await screen.findByRole("dialog");
    const none = within(menu).getAllByRole("option")[0] as HTMLElement;
    expect(none.textContent).toBe("Keine Rolle");
    await user.click(none);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(form).getByRole("button", { name: "Rolle Rolle wählen" })).toBeTruthy();
  });

  test("for Experts the closed Rolle field has name and path as a title", async () => {
    const { user, details } = await renderJourney({
      step: /Bestellung freigeben/,
      session: EXPERT,
      preferences: { audience: "expert" },
    });
    await user.click(within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }));
    const form = screen.getByRole("region", { name: "Schritt verknüpfen" });
    const role = within(form).getByRole("button", { name: "Rolle Einkäufer/in" });
    expect(within(role).getByTitle("Einkäufer/in · einkauf.einkaeufer")).toBeTruthy();
  });

  test("'Abbrechen' closes the form; focus returns to 'Verknüpfung bearbeiten'", async () => {
    const rendered = await renderJourney({
      step: /Bestellung freigeben/,
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, freigabePreview())
          : undefined,
    });
    const form = await linkFreigabeToDms(rendered);
    await previewSettled();
    await within(form).findByText("1 neu");
    await rendered.user.click(within(form).getByRole("button", { name: "Abbrechen" }));
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    expect(screen.queryByRole("region", { name: "Schritt verknüpfen" })).toBeNull();
    expect(document.activeElement).toBe(
      within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }),
    );
    // Opened again: the step as loaded.
    await rendered.user.click(document.activeElement as HTMLElement);
    const again = screen.getByRole("region", { name: "Schritt verknüpfen" });
    expect(
      (within(again).getByRole("checkbox", { name: "ohne IT (von Hand)" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  test("another step over the form's input asks 'Änderungen verwerfen?'", async () => {
    const rendered = await renderJourney({
      step: /Bestellung freigeben/,
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, freigabePreview())
          : undefined,
    });
    const { user } = rendered;
    await linkFreigabeToDms(rendered);
    const list = screen.getByRole("region", { name: "Ablauf" });
    const other = within(list)
      .getAllByRole("button")
      .find((button) => button.getAttribute("aria-pressed") === "false");
    if (other === undefined) throw new Error("no other step");
    await user.click(other);
    const dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    expect(
      within(dialog).getByText("Ihre Eingaben in „Schritt verknüpfen“ gehen verloren."),
    ).toBeTruthy();

    // "Weiter bearbeiten": the form keeps its picks, the step stays selected.
    await user.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const form = screen.getByRole("region", { name: "Schritt verknüpfen" });
    expect(
      (within(form).getByRole("checkbox", { name: "ohne IT (von Hand)" }) as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(other.getAttribute("aria-pressed")).toBe("false");
    await waitFor(() => expect(document.activeElement).toBe(other));
    // The address names the step shown, not the one refused (`?step=`, #489).
    expect(rendered.router.state.location.search).toEqual({ step: "freigabe" });

    // "Verwerfen": the form closes and the other step shows.
    await user.click(other);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Verwerfen" }),
    );
    await waitFor(() => expect(other.getAttribute("aria-pressed")).toBe("true"));
    expect(screen.queryByRole("region", { name: "Schritt verknüpfen" })).toBeNull();
    expect(screen.getByRole("region", { name: "Schritt-Details" })).toBeTruthy();
  });

  test("without input another step closes the form silently", async () => {
    const { user, details } = await renderJourney({ step: /Bestellung freigeben/ });
    await user.click(within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }));
    expect(screen.getByRole("region", { name: "Schritt verknüpfen" })).toBeTruthy();
    const list = screen.getByRole("region", { name: "Ablauf" });
    const other = within(list)
      .getAllByRole("button")
      .find((button) => button.getAttribute("aria-pressed") === "false");
    if (other === undefined) throw new Error("no other step");
    await user.click(other);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(other.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("region", { name: "Schritt verknüpfen" })).toBeNull();
  });

  test("the gate: a new error blocks the send and is named", async () => {
    const rendered = await renderJourney({
      step: /Bestellung freigeben/,
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL
          ? json(200, freigabePreview({ introduced: [REF_ERROR], canSubmit: false }))
          : undefined,
    });
    const form = await linkFreigabeToDms(rendered);
    await previewSettled();
    const note = await within(form).findByRole("alert");
    expect(note.className).toContain("border-error-line");
    expect(within(form).getByText("1 neuer Fehler").getAttribute("data-tone")).toBe("error");
    expect(
      (within(form).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(within(form).getByText("Erst den Fehler beheben")).toBeTruthy();
  });

  test("an Expert saves onto main: 'Über', the Expert footer, 'Gespeichert'", async () => {
    const commits: CommitEditsRequest[] = [];
    const rendered = await renderJourney({
      session: EXPERT,
      step: /Bestellung freigeben/,
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) return json(200, freigabePreview({ introduced: [] }));
        if (request.url === COMMIT_URL) {
          commits.push(request.body as CommitEditsRequest);
          return json(200, { ref: "main", commit: "e4f5a6b".padEnd(40, "0"), parent: BASE_COMMIT });
        }
        return undefined;
      },
    });
    const form = await linkFreigabeToDms(rendered);
    expect(within(form).getByRole("group", { name: "Über" })).toBeTruthy();
    expect(within(form).getByText("freigabe")).toBeTruthy();
    await ready(form, "Speichern");
    expect(within(form).getByText("Befunde unverändert")).toBeTruthy();
    expect(within(form).getByRole("button", { name: "Als Vorschlag speichern" })).toBeTruthy();
    expect(within(form).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();

    await rendered.user.click(within(form).getByRole("button", { name: "Speichern" }));
    const details = await screen.findByRole("region", { name: "Schritt-Details" });
    const status = within(details).getByRole("status");
    expect(within(status).getByText("Gespeichert")).toBeTruthy();
    expect(status.textContent).toContain("main steht jetzt auf e4f5a6b.");
    expect(commits).toEqual([
      { operations: [FREIGABE], expectedHead: BASE_COMMIT, planHash: "planhash-0363" },
    ]);
  });

  test("another ref starts afresh: the open form and its picks stay behind", async () => {
    const previews: string[] = [];
    // The scenario's journey is cached: it shows at once when the ref switches back to it.
    const rendered = await renderJourney({
      ref: "scenario/erp-2027",
      routes: (request) => {
        if (request.method !== "POST" || !request.url.endsWith("/edits/preview")) return undefined;
        previews.push(request.url);
        return json(200, freigabePreview());
      },
    });
    const { router, queryClient, user } = rendered;
    const goTo = (ref: string) =>
      act(() => router.navigate({ to: "/r/$ref/process/$id", params: { ref, id: "p2p" } }));
    await goTo("main");
    await viewsSettled(queryClient);
    const list = await screen.findByRole("region", { name: "Ablauf" });
    await user.click(within(list).getByRole("button", { name: /Bestellung freigeben/ }));
    await linkFreigabeToDms({
      ...rendered,
      details: screen.getByRole("region", { name: "Schritt-Details" }),
    });
    await previewSettled();
    expect(previews.every((url) => url === PREVIEW_URL)).toBe(true);

    await goTo("scenario/erp-2027");
    await viewsSettled(queryClient);
    expect(screen.queryByRole("region", { name: "Schritt verknüpfen" })).toBeNull();
    expect(screen.getByRole("region", { name: "Schritt-Details" })).toBeTruthy();
    await queriesSettled(queryClient);
    // Nothing of main's picks is previewed against the scenario.
    expect(previews.every((url) => url === PREVIEW_URL)).toBe(true);
  });

  test("a newer model meanwhile: only the user's own picks become the operation", async () => {
    const previews: PreviewEditsRequest[] = [];
    const rendered = await renderJourney({
      step: /Bestellung freigeben/,
      routes: (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        previews.push(request.body as PreviewEditsRequest);
        return json(200, freigabePreview());
      },
    });
    const { queryClient } = rendered;
    await linkFreigabeToDms(rendered);
    await previewSettled();
    await waitFor(() => expect(previews.at(-1)).toEqual({ operations: [FREIGABE] }));
    // Someone else adds a read to the step; main's model is refetched at their commit.
    const compiled = await exampleCompiled();
    const p2p = compiled.model.elements["process:p2p"];
    if (p2p?.kind !== "process") throw new Error("no p2p");
    const newer = {
      ...compiled,
      commit: "a1b2c3d".padEnd(40, "0"),
      model: {
        ...compiled.model,
        elements: {
          ...compiled.model.elements,
          [p2p.key]: {
            ...p2p,
            steps: p2p.steps.map((step) =>
              step.id === "freigabe" ? { ...step, reads: ["data:bestellung" as const] } : step,
            ),
          },
        },
      },
    };
    act(() => queryClient.setQueryData([...refQueryKey("main"), "compiled"], newer));
    await viewsSettled(queryClient);
    expect(screen.getByRole("region", { name: "Schritt verknüpfen" })).toBeTruthy();
    // A new pick previews again: still only the system, never the other user's read undone.
    const form = screen.getByRole("region", { name: "Schritt verknüpfen" });
    await rendered.user.click(within(form).getByRole("button", { name: "Rolle Einkäufer/in" }));
    const menu = await screen.findByRole("dialog");
    await rendered.user.click(within(menu).getAllByRole("option")[0] as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await previewSettled();
    await waitFor(() =>
      expect(previews.at(-1)).toEqual({ operations: [{ ...FREIGABE, performer: null }] }),
    );
  });
});

// --- no hard-coded strings ----------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

/** German resources with every ui, diagnostics and enums text marked ⟦…⟧. */
function markedI18n() {
  const marked = {
    ...resources.de,
    ui: mark(resources.de.ui) as LocaleResources["ui"],
    diagnostics: mark(resources.de.diagnostics) as LocaleResources["diagnostics"],
    enums: mark(resources.de.enums) as LocaleResources["enums"],
  };
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: marked },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** Texts with letters that are neither marked nor company data (names, keys, step names). */
async function unmarkedTexts(root: HTMLElement): Promise<string[]> {
  const { model } = await exampleCompiled();
  const known = new Set<string>(["main", "freigabe"]);
  for (const element of Object.values(model.elements)) {
    if (element === undefined) continue;
    known.add(element.name);
    if (element.kind === "process") for (const step of element.steps) known.add(step.name ?? "");
  }
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const marked = text.includes("⟦") || text.includes("⟧");
    if (/\p{L}/u.test(text) && !marked && !known.has(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value === null || known.has(value)) continue;
      if (/\p{L}/u.test(value) && !value.includes("⟦")) found.push(value);
    }
  }
  return found;
}

describe("no hard-coded strings in the step-link form", () => {
  test("the button, the form, its footer and the sent state", async () => {
    const preview = freigabePreview();
    const { model } = await exampleCompiled();
    const rendered = await renderApp({
      url: "/r/main/process/p2p",
      session: EINKAUF_KEYUSER,
      workspace: await workspace(),
      i18n: markedI18n(),
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) return json(200, preview);
        if (request.url === PROPOSALS_URL) return json(201, proposal(17, { origin: "form" }));
        return undefined;
      },
    });
    const { user } = rendered;
    const list = await screen.findByRole("region", { name: "⟦Ablauf⟧" });
    await user.click(within(list).getByRole("button", { name: /Bestellung freigeben/ }));
    const details = screen.getByRole("region", { name: "⟦Schritt-Details⟧" });
    await user.click(within(details).getByRole("button", { name: "⟦Verknüpfung bearbeiten⟧" }));
    const form = screen.getByRole("region", { name: "⟦Schritt verknüpfen⟧" });
    await user.click(within(form).getByRole("checkbox", { name: "⟦ohne IT (von Hand)⟧" }));
    await previewSettled();
    await within(form).findByText("⟦1 neu⟧");
    // The finding's message comes from the shared renderer, inside the marked line.
    const message = diagnosticMessage("de", NEW_MEDIENBRUCH, diagnosticLabels(model, "keyuser"));
    expect(form.textContent).toContain(message);
    expect(await unmarkedTexts(form)).toEqual([]);

    await user.click(within(form).getByRole("button", { name: "⟦Vorschlag senden⟧" }));
    const sent = await screen.findByRole("region", { name: "⟦Schritt-Details⟧" });
    expect(within(sent).getByRole("status")).toBeTruthy();
    expect(await unmarkedTexts(sent)).toEqual([]);
  });
});
