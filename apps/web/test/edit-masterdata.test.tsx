// "Pflege ändern" on "Stammdaten, die wir pflegen" (web-form-masterdata-maintenance;
// ADR-0026): the check list's groups and operations on the example, who sees the section edit
// mode, the Key-User flow as the EditSections design draws it (uncheck a group, add one, one
// proposal of setMaintainedBy operations, the sent status line; also when the first box is
// planned alone and its plan is still on its way), the author's commit to their own
// proposal on its ref, the Expert footer and commit, the refusals in the section, English
// and no hard-coded strings.
import type {
  CommitEditsRequest,
  CommitOperationsToProposalRequest,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { DataKey, Diagnostic, ModelElement, SetMaintainedBy } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import {
  addableSections,
  leavesNoDepartment,
  maintainableGroups,
  maintainedKeys,
  maintenanceOperations,
} from "../src/features/edit/forms/maintenance";
import {
  editPreviewText,
  sectionChangeLine,
  sectionDeltaLine,
} from "../src/features/edit/preview-text";
import { createI18n } from "../src/i18n";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import {
  type ApiRequest,
  apiErrorResponse,
  json,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { BASE_COMMIT, REF_ERROR, SHADOW_IT } from "./review-fixtures";
import { previewSettled, queriesSettled, shown, until } from "./settle";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const COMMIT_URL = "/api/v1/refs/main/edits";
const PROPOSALS_URL = "/api/v1/proposals";

const VERTRIEB_KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });
/** The form at the top of the rail, and the card with its button. */
const TITLE = "Stammdaten, die wir pflegen";
const CARD = "Unsere Daten";

/** „Pflege ändern“ at the top of the rail. */
function maintenanceForm(name = TITLE): HTMLElement {
  return screen.getByRole("region", { name });
}

const KAUFMAENNISCH = "data:kunde.kaufmaennisch" as DataKey;
const KONSTRUKTION = "data:material.konstruktion" as DataKey;

const STOP: SetMaintainedBy = {
  op: "setMaintainedBy",
  group: KAUFMAENNISCH,
  department: "org:vertrieb",
  maintains: false,
};
const START: SetMaintainedBy = {
  op: "setMaintainedBy",
  group: KONSTRUKTION,
  department: "org:vertrieb",
  maintains: true,
};

/** The plan of `operations` on main, as the server would answer it. */
function maintenancePreview(
  operations: readonly SetMaintainedBy[],
  overrides: Partial<EditPreview> = {},
): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0364",
    files: [{ path: "catalog/masterdata.c4v", change: "modified" }],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: {},
    parents: {},
    steps: {},
    summaries: operations.map(({ group, department, maintains }) => ({
      op: "setMaintainedBy",
      params: { group, department, maintains },
    })),
    canSubmit: true,
    ...overrides,
  };
}

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

type Routes = (request: ApiRequest) => Response | Promise<Response | undefined> | undefined;

/**
 * Mein Bereich of Vertrieb; returns its content and rail as `section`: the button
 * „Pflege ändern“ is on the card „Unsere Daten“ (`title`), its form opens at the top of the rail
 * (`maintenanceForm`) and the sent line shows on the card again.
 */
async function renderSection(options: {
  readonly routes?: Routes;
  readonly session?: ReturnType<typeof session>;
  readonly url?: string;
  readonly refs?: typeof REFS;
  readonly locale?: "de" | "en";
  readonly i18n?: ReturnType<typeof markedI18n>;
  readonly title?: string;
}) {
  const rendered = await renderApp({
    url: options.url ?? "/r/main/my-area",
    session: options.session ?? VERTRIEB_KEYUSER,
    workspace: await workspace(),
    routes: options.routes ?? (() => undefined),
    ...(options.refs === undefined ? {} : { refs: options.refs }),
    ...(options.locale === undefined ? {} : { locale: options.locale }),
    ...(options.i18n === undefined ? {} : { i18n: options.i18n }),
  });
  const card = await screen.findByRole("region", { name: options.title ?? CARD });
  const section = card.closest<HTMLElement>("[data-my-area]");
  if (section === null) throw new Error("no content and rail");
  return { ...rendered, section, card };
}

/** Recorded requests of a route table that answers the preview with the plan of its body. */
function recording(
  answers: { readonly preview?: (body: PreviewEditsRequest) => Response | Promise<Response> } = {},
) {
  const previews: PreviewEditsRequest[] = [];
  const proposals: CreateOperationsProposalRequest[] = [];
  const commits: CommitEditsRequest[] = [];
  const routes: Routes = (request) => {
    if (request.method !== "POST") return undefined;
    if (request.url === PREVIEW_URL) {
      const body = request.body as PreviewEditsRequest;
      previews.push(body);
      return (
        answers.preview?.(body) ??
        json(200, maintenancePreview(body.operations as SetMaintainedBy[]))
      );
    }
    if (request.url === PROPOSALS_URL) {
      const body = request.body as CreateOperationsProposalRequest;
      proposals.push(body);
      return json(201, proposal(16, { title: body.title, origin: "form" }));
    }
    if (request.url === COMMIT_URL) {
      commits.push(request.body as CommitEditsRequest);
      return json(200, { ref: "main", commit: "e4f5a6b".padEnd(40, "0"), parent: BASE_COMMIT });
    }
    return undefined;
  };
  return { previews, proposals, commits, routes };
}

function checkbox(section: HTMLElement, name: string): HTMLInputElement {
  return within(section).getByRole("checkbox", { name }) as HTMLInputElement;
}

/** Opens "Gruppe hinzufügen" with the keyboard (Radix opens on Enter). */
async function openAdd(user: Awaited<ReturnType<typeof renderApp>>["user"], section: HTMLElement) {
  within(section).getByRole("button", { name: "Gruppe hinzufügen" }).focus();
  await user.keyboard("{Enter}");
  return screen.findByRole("dialog");
}

/**
 * Waits until the element `find` returns has the focus, checked on every focus change and every
 * change of the document: `shown` alone misses a focus that moves after the last render.
 */
function focused(find: () => HTMLElement | null): Promise<HTMLElement> {
  return until(
    () =>
      new Promise<HTMLElement>((resolve) => {
        const observer = new MutationObserver(() => check());
        const check = (): void => {
          const element = find();
          if (element === null || document.activeElement !== element) return;
          observer.disconnect();
          document.removeEventListener("focusin", check);
          resolve(element);
        };
        document.addEventListener("focusin", check);
        observer.observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
        check();
      }),
  );
}

describe("the check list's groups and operations", () => {
  test("catalog groups and the department's own local ones; Vertrieb's three are checked", async () => {
    const { model } = await exampleCompiled();
    const groups = maintainableGroups(model, "org:vertrieb");
    expect(groups.map(({ group }) => group.key)).toEqual([
      "data:arbeitsplan",
      "data:kunde.kaufmaennisch",
      "data:kunde.kontakt",
      "data:lieferant",
      "data:material.dispo",
      "data:material.einkauf",
      "data:material.konstruktion",
      "data:material.vertrieb",
      "data:stueckliste.fertigung",
      "data:stueckliste.konstruktion",
    ]);
    // An object without groups is its own group.
    const arbeitsplan = groups[0];
    expect(arbeitsplan?.group).toBe(arbeitsplan?.object);
    expect(maintainedKeys(groups, "org:vertrieb")).toEqual([
      "data:kunde.kaufmaennisch",
      "data:kunde.kontakt",
      "data:material.vertrieb",
    ]);
  });

  test("one setMaintainedBy per box that differs from maintainedBy, in the list's order", async () => {
    const { model } = await exampleCompiled();
    const groups = maintainableGroups(model, "org:vertrieb");
    const listed = [...maintainedKeys(groups, "org:vertrieb"), KONSTRUKTION];
    const unchanged = new Set(maintainedKeys(groups, "org:vertrieb"));
    expect(maintenanceOperations(groups, "org:vertrieb", listed, unchanged)).toEqual([]);
    const checked = new Set([...unchanged, KONSTRUKTION]);
    checked.delete(KAUFMAENNISCH);
    expect(maintenanceOperations(groups, "org:vertrieb", listed, checked)).toEqual([STOP, START]);
    // An added group unchecked again changes nothing.
    checked.delete(KONSTRUKTION);
    expect(maintenanceOperations(groups, "org:vertrieb", listed, checked)).toEqual([STOP]);
  });

  test("'danach: keine Abteilung' only when unchecking leaves the group without one", async () => {
    const { model } = await exampleCompiled();
    const groups = maintainableGroups(model, "org:vertrieb");
    const entry = (key: string) => {
      const found = groups.find(({ group }) => group.key === key);
      if (found === undefined) throw new Error(key);
      return found;
    };
    expect(leavesNoDepartment(entry(KAUFMAENNISCH), "org:vertrieb", false)).toBe(true);
    expect(leavesNoDepartment(entry(KAUFMAENNISCH), "org:vertrieb", true)).toBe(false);
    // Not maintained by Vertrieb today: unchecking changes nothing.
    expect(leavesNoDepartment(entry(KONSTRUKTION), "org:vertrieb", false)).toBe(false);
  });

  test("'Gruppe hinzufügen': the listed objects first, the rest under 'Weitere'", async () => {
    const { model } = await exampleCompiled();
    const groups = maintainableGroups(model, "org:vertrieb");
    const sections = addableSections(groups, maintainedKeys(groups, "org:vertrieb"), "de");
    expect(
      sections.map((section) => [
        section.object?.name,
        section.groups.map(({ group }) => group.name),
      ]),
    ).toEqual([
      ["Materialstamm", ["Dispositionsdaten", "Einkaufsdaten", "Konstruktionsdaten"]],
      [
        undefined,
        ["Arbeitsplan", "Lieferantenstamm", "Fertigungsstückliste", "Konstruktionsstückliste"],
      ],
    ]);
    // Everything listed: nothing to add.
    expect(
      addableSections(
        groups,
        groups.map(({ group }) => group.key),
        "de",
      ),
    ).toEqual([]);
  });
});

describe("the footer's one line (sectionDeltaLine)", () => {
  test("unchanged, the first new finding with its severity, else the first resolved one", async () => {
    const { model } = await exampleCompiled();
    for (const [locale, expected] of [
      ["de", ["Befunde unverändert", "Warnung: ", "Behoben: "]],
      ["en", ["Findings unchanged", "Warning: ", "Resolved: "]],
    ] as const) {
      const options = { t: createI18n(locale).t, locale, audience: "keyuser", model } as const;
      const line = (overrides: Partial<EditPreview>) =>
        sectionDeltaLine(
          editPreviewText(maintenancePreview([STOP], overrides), "main", options),
          options,
        );
      expect(line({})).toBe(expected[0]);
      expect(line({ introduced: [SHADOW_IT] }).startsWith(expected[1])).toBe(true);
      expect(line({ resolved: [SHADOW_IT] }).startsWith(expected[2])).toBe(true);
      expect(line({ resolved: [SHADOW_IT] }).length).toBeGreaterThan(expected[2].length);
    }
  });

  // The forms of section-edit-input.test.tsx get such plans too, but whether one is shown before a test ends is chance (#839).
  test("a plan that writes no file says so, whatever findings come with it", async () => {
    const { model } = await exampleCompiled();
    for (const [locale, expected] of [
      ["de", "Die Änderung ändert nichts."],
      ["en", "The change has no effect."],
    ] as const) {
      const options = { t: createI18n(locale).t, locale, audience: "keyuser", model } as const;
      for (const introduced of [[], [SHADOW_IT]]) {
        const nothing = maintenancePreview([STOP], { files: [], introduced });
        expect(sectionDeltaLine(editPreviewText(nothing, "main", options), options)).toBe(expected);
      }
    }
  });

  test("names the most severe new finding, and a missing document only when there is no other", async () => {
    const { model } = await exampleCompiled();
    const options = { t: createI18n("de").t, locale: "de", audience: "keyuser", model } as const;
    const missing: Diagnostic = {
      code: "C4V-DOC-006",
      severity: "warning",
      params: { process: "process:o2c", stage: "stage:auftragsabwicklung.auftrag" },
      target: "process:o2c",
    };
    const line = (introduced: Diagnostic[]) =>
      sectionDeltaLine(
        editPreviewText(maintenancePreview([STOP], { introduced }), "main", options),
        options,
      );
    expect(line([missing])).toContain("hat keine Arbeitsanweisung");
    expect(line([missing, SHADOW_IT])).toBe(line([SHADOW_IT]));
    expect(line([SHADOW_IT, { ...missing, code: "C4V-DOC-001", severity: "error" }])).toMatch(
      /^Fehler: /,
    );
  });

  test("picks the finding by state: a resolved one listed first does not hide a new one", async () => {
    const { model } = await exampleCompiled();
    const options = { t: createI18n("de").t, locale: "de", audience: "keyuser", model } as const;
    const text = editPreviewText(
      maintenancePreview([STOP], { introduced: [SHADOW_IT], resolved: [SHADOW_IT] }),
      "main",
      options,
    );
    const reordered = { ...text, findings: [...text.findings].reverse() };
    expect(reordered.findings[0]?.state).toBe("resolved");
    expect(sectionDeltaLine(reordered, options).startsWith("Warnung: ")).toBe(true);
  });

  test("the change line above it names the maintenance change, in de and en", async () => {
    const { model } = await exampleCompiled();
    for (const [locale, expected] of [
      ["de", "Vertrieb pflegt Kaufmännische Daten (Kundenstamm) nicht mehr"],
      ["en", "Vertrieb no longer maintains Kaufmännische Daten (Kundenstamm)"],
    ] as const) {
      const options = { t: createI18n(locale).t, locale, audience: "keyuser", model } as const;
      const text = editPreviewText(maintenancePreview([STOP]), "main", options);
      expect(sectionChangeLine(text, options)).toBe(expected);
    }
  });
});

describe("who sees 'Pflege ändern' (the edit panel's rule, editPanelAccess)", () => {
  test("a Key-User of the department: the secondary 36px button in the section header", async () => {
    const { section } = await renderSection({});
    const button = within(section).getByRole("button", { name: "Pflege ändern" });
    expect(button.className).toContain("min-h-9");
    expect(button.className).not.toContain("bg-accent-fill");
  });

  test("not for a viewer, a Key-User of another department or in Management mode", async () => {
    for (const options of [
      { session: session({ role: "viewer" }) },
      { url: "/r/main/my-area?department=org%3Alogistik" },
      { session: session({ role: "admin" }) },
    ]) {
      const { section, unmount } = await renderSection(options);
      expect(within(section).queryByRole("button", { name: "Pflege ändern" })).toBeNull();
      unmount();
    }
  });
});

describe("the Key-User flow", () => {
  test("uncheck a group, add one: one proposal of both setMaintainedBy", async () => {
    const recorded = recording();
    const { section, card, user } = await renderSection({ routes: recorded.routes });
    await user.click(within(section).getByRole("button", { name: "Pflege ändern" }));
    expect(
      within(section).getByText("Welche Gruppen gibt Vertrieb ein und hält sie aktuell?"),
    ).toBeTruthy();
    // The form opens at the top of the rail; the card keeps its table and button.
    expect(document.querySelector("[data-rail]")?.firstElementChild).toBe(maintenanceForm());
    expect(within(card).getByRole("table")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Pflege ändern" })).toBeTruthy();
    const kaufmaennisch = checkbox(section, "Kundenstamm · Kaufmännische Daten");
    expect(document.activeElement).toBe(kaufmaennisch);
    expect(checkbox(section, "Kundenstamm · Kontakt- und Vertriebsdaten").checked).toBe(true);
    expect(checkbox(section, "Materialstamm · Vertriebsdaten").checked).toBe(true);
    const meta = () =>
      document.getElementById(kaufmaennisch.getAttribute("aria-describedby") ?? "")?.textContent;
    expect(meta()).toBe("führend: ERP");
    expect(
      within(section).getByText(
        "Geht als Vorschlag an die IT. Führendes System und Attribute ändert nur die IT.",
      ),
    ).toBeTruthy();
    // Untouched: nothing to preview, nothing to send.
    expect(
      (within(section).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    await user.click(kaufmaennisch);
    expect(meta()).toBe("führend: ERP · danach: keine Abteilung");
    const menu = await openAdd(user, section);
    expect(
      [...menu.querySelectorAll('[data-slot="dropdown-menu-label"]')].map(
        (label) => label.textContent,
      ),
    ).toEqual(["Materialstamm", "Weitere"]);
    // Its search field, as the EditSections design draws it: also for these 7 groups.
    const search = within(menu).getByRole("combobox", { name: "Gruppe suchen" });
    expect((search as HTMLInputElement).placeholder).toBe("Gruppe suchen …");
    const item = within(menu).getByRole("option", { name: /Konstruktionsdaten/ });
    expect(item.textContent).toBe("Materialstamm · Konstruktionsdatengepflegt von Konstruktion");
    expect(within(menu).getByRole("option", { name: /Arbeitsplan/ }).textContent).toBe(
      "Arbeitsplan · ohne Gruppengepflegt von Produktion",
    );
    await user.click(item);
    expect(checkbox(section, "Materialstamm · Konstruktionsdaten").checked).toBe(true);

    const footer = section.querySelector<HTMLElement>("[data-section-footer]");
    if (footer === null) throw new Error("no footer");
    // The plan of both boxes is shown once the input rested and its answer arrived: a wait on the
    // preview state and the footer, not a deadline.
    await previewSettled();
    expect(await shown(() => within(footer).queryByText("Befunde unverändert"))).toBeTruthy();
    expect(within(footer).getByText("Keine neuen Fehler").getAttribute("data-tone")).toBe("ok");
    // The footer names what changes before the delta.
    expect(footer.querySelector("[data-changes-line]")?.textContent).toBe(
      "Vertrieb pflegt Kaufmännische Daten (Kundenstamm) nicht mehr; Vertrieb pflegt Konstruktionsdaten (Materialstamm)",
    );
    // The newest preview is of both boxes. Before it, at most one of the uncheck alone: the input
    // rests 300 ms, and opening the menu can take longer on a busy runner (the next test
    // holds that plan on purpose, edit-plumbing.test.tsx tests the debounce).
    expect([
      [{ operations: [STOP, START] }],
      [{ operations: [STOP] }, { operations: [STOP, START] }],
    ]).toContainEqual(recorded.previews);
    // No title field: the title comes from the summaries.
    expect(within(section).queryByRole("textbox")).toBeNull();

    await user.click(within(footer).getByRole("button", { name: "Vorschlag senden" }));
    const status = await shown(() => within(section).queryByRole("status"));
    const title =
      "Vertrieb pflegt Kaufmännische Daten (Kundenstamm) nicht mehr und 1 weitere Änderung";
    expect(recorded.proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title,
        target: "main",
        base: BASE_COMMIT,
        operations: [STOP, START],
      },
    ]);
    expect(within(status).getByText("Vorschlag gesendet").getAttribute("data-tone")).toBe("ok");
    expect(status.textContent).toContain(`#16 „${title}“ · Vorschlag öffnen`);
    expect(status.textContent).toContain(
      "Bis zur Übernahme zeigt Mein Bereich den Stand von main.",
    );
    expect(
      within(status).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/main/review/proposals/16");
    // The section shows main again, and submission focuses its outcome.
    expect(within(section).queryByRole("checkbox")).toBeNull();
    expect(within(section).getByRole("table")).toBeTruthy();
    expect(await focused(() => status)).toBeTruthy();
  });

  test("the uncheck planned alone, a group added while that plan is on its way: one proposal of both", async () => {
    // A user (or a runner) slower than the debounce has the uncheck planned alone. Its answer
    // is held until the second box is added, the plan of both until the first one arrived; the
    // send waits for the plan of both. The test waits for the requests and the footer, not for a
    // deadline.
    const alone = { asked: Promise.withResolvers<void>(), held: Promise.withResolvers<void>() };
    const both = { asked: Promise.withResolvers<void>(), held: Promise.withResolvers<void>() };
    const recorded = recording({
      preview: (body) => {
        const plan = body.operations.length === 1 ? alone : both;
        plan.asked.resolve();
        return plan.held.promise.then(() =>
          json(200, maintenancePreview(body.operations as SetMaintainedBy[])),
        );
      },
    });
    const { section, user, queryClient } = await renderSection({ routes: recorded.routes });
    await user.click(within(section).getByRole("button", { name: "Pflege ändern" }));
    await user.click(checkbox(section, "Kundenstamm · Kaufmännische Daten"));
    await until(() => alone.asked.promise);
    expect(recorded.previews).toEqual([{ operations: [STOP] }]);
    const footer = section.querySelector<HTMLElement>("[data-section-footer]");
    if (footer === null) throw new Error("no footer");
    const send = () =>
      within(footer).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement;
    expect(
      within(footer).getByText("Vorschau wird berechnet …", { selector: "span" }),
    ).toBeTruthy();
    expect(send().disabled).toBe(true);

    const menu = await openAdd(user, section);
    await user.click(within(menu).getByRole("option", { name: /Konstruktionsdaten/ }));
    expect(checkbox(section, "Materialstamm · Konstruktionsdaten").checked).toBe(true);
    // The plan of the uncheck alone arrives: it is not the input any more.
    alone.held.resolve();
    await until(() => both.asked.promise);
    expect(
      within(footer).getByText("Vorschau wird berechnet …", { selector: "span" }),
    ).toBeTruthy();
    expect(send().disabled).toBe(true);
    both.held.resolve();
    await queriesSettled(queryClient);
    // The plan is answered; the footer shows it on the next render.
    expect(await shown(() => within(footer).queryByText("Befunde unverändert"))).toBeTruthy();
    expect(recorded.previews).toEqual([{ operations: [STOP] }, { operations: [STOP, START] }]);

    await user.click(send());
    await shown(() => within(section).queryByRole("status"));
    expect(recorded.proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title:
          "Vertrieb pflegt Kaufmännische Daten (Kundenstamm) nicht mehr und 1 weitere Änderung",
        target: "main",
        base: BASE_COMMIT,
        operations: [STOP, START],
      },
    ]);
  });

  test("on the author's own proposal ref: 'Zum Vorschlag hinzufügen' is one more commit", async () => {
    const commits: CommitOperationsToProposalRequest[] = [];
    const previews: PreviewEditsRequest[] = [];
    const own = proposal(12, { title: "Messeleads", createdBy: VERTRIEB_KEYUSER.user });
    const { section, user } = await renderSection({
      url: "/r/proposal%2F12/my-area?department=org%3Avertrieb",
      refs: [
        ...REFS,
        { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Messeleads" } },
      ],
      routes: (request) => {
        if (request.method === "GET" && request.url.startsWith("/api/v1/proposals?")) {
          return json(200, page([own]));
        }
        if (request.method !== "POST") return undefined;
        if (request.url === "/api/v1/refs/proposal%2F12/edits/preview") {
          const body = request.body as PreviewEditsRequest;
          previews.push(body);
          return json(200, maintenancePreview(body.operations as SetMaintainedBy[]));
        }
        if (request.url === "/api/v1/proposals/12/commits") {
          commits.push(request.body as CommitOperationsToProposalRequest);
          return json(200, own);
        }
        return undefined;
      },
    });
    await user.click(await within(section).findByRole("button", { name: "Pflege ändern" }));
    await user.click(checkbox(section, "Kundenstamm · Kaufmännische Daten"));
    const footer = section.querySelector<HTMLElement>("[data-section-footer]");
    if (footer === null) throw new Error("no footer");
    await previewSettled();
    await within(footer).findByText("Befunde unverändert");
    expect(previews).toEqual([{ operations: [STOP] }]);
    // The proposal has its title: no "Vorschlag senden".
    expect(within(footer).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();

    await user.click(within(footer).getByRole("button", { name: "Zum Vorschlag hinzufügen" }));
    const status = await within(section).findByRole("status");
    expect(commits).toEqual([
      { source: "operations", expectedHead: BASE_COMMIT, operations: [STOP] },
    ]);
    expect(within(status).getByText("Zum Vorschlag hinzugefügt")).toBeTruthy();
    expect(status.textContent).toContain(
      "Die Änderung ist jetzt ein weiterer Stand von #12 „Messeleads“. Danach geht die Prüfung weiter.",
    );
    expect(
      within(status).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/proposal%2F12/review/proposals/12");
  });

  test("on a proposal whose head commit is gone (proposal_head_missing): the restore note in de and en", async () => {
    // The review page's text and that an admin must restore the backup.
    const own = proposal(12, { title: "Messeleads", createdBy: VERTRIEB_KEYUSER.user });
    const words = {
      de: {
        title: CARD,
        form: TITLE,
        open: "Pflege ändern",
        unchanged: "Befunde unverändert",
        append: "Zum Vorschlag hinzufügen",
        text: "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
      },
      en: {
        title: "Our data",
        form: "Master data we maintain",
        open: "Change maintenance",
        unchanged: "Findings unchanged",
        append: "Add to proposal",
        text: "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.",
      },
    };
    for (const locale of ["de", "en"] as const) {
      const said = words[locale];
      const { section, user, unmount } = await renderSection({
        url: "/r/proposal%2F12/my-area?department=org%3Avertrieb",
        refs: [
          ...REFS,
          { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Messeleads" } },
        ],
        locale,
        title: said.title,
        routes: (request) => {
          if (request.method === "GET" && request.url.startsWith("/api/v1/proposals?")) {
            return json(200, page([own]));
          }
          if (request.method !== "POST") return undefined;
          if (request.url === "/api/v1/refs/proposal%2F12/edits/preview") {
            const body = request.body as PreviewEditsRequest;
            return json(200, maintenancePreview(body.operations as SetMaintainedBy[]));
          }
          if (request.url === "/api/v1/proposals/12/commits") {
            return apiErrorResponse(404, "proposal_head_missing");
          }
          return undefined;
        },
      });
      await user.click(await within(section).findByRole("button", { name: said.open }));
      await user.click(checkbox(section, "Kundenstamm · Kaufmännische Daten"));
      const footer = section.querySelector<HTMLElement>("[data-section-footer]");
      if (footer === null) throw new Error("no footer");
      await previewSettled();
      await within(footer).findByText(said.unchanged);
      await user.click(within(footer).getByRole("button", { name: said.append }));
      expect((await within(maintenanceForm(said.form)).findByRole("alert")).textContent).toBe(
        said.text,
      );
      unmount();
    }
  });

  test("'Abbrechen' shows main again and sends nothing", async () => {
    const recorded = recording();
    const { section, user } = await renderSection({ routes: recorded.routes });
    await user.click(within(section).getByRole("button", { name: "Pflege ändern" }));
    await user.click(checkbox(section, "Kundenstamm · Kaufmännische Daten"));
    await user.click(within(section).getByRole("button", { name: "Abbrechen" }));
    expect(within(section).queryByRole("checkbox")).toBeNull();
    expect(within(section).getByRole("table")).toBeTruthy();
    expect(recorded.proposals).toEqual([]);
    // Opened again: the list as main has it.
    await user.click(within(section).getByRole("button", { name: "Pflege ändern" }));
    expect(checkbox(section, "Kundenstamm · Kaufmännische Daten").checked).toBe(true);
  });
});

describe("Experts", () => {
  test("keys in Plex Mono, the Expert footer, no note; 'Speichern' commits the plan", async () => {
    const recorded = recording();
    const { section, user } = await renderSection({
      routes: recorded.routes,
      session: EXPERT,
      url: "/r/main/my-area?department=org%3Avertrieb",
    });
    await user.click(within(section).getByRole("button", { name: "Pflege ändern" }));
    expect(within(section).getByText("kunde.kaufmaennisch").className).toContain("font-mono");
    expect(within(section).queryByText(/Geht als Vorschlag an die IT/)).toBeNull();
    expect(within(section).getByRole("button", { name: "Als Vorschlag speichern" })).toBeTruthy();
    expect(within(section).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();

    await user.click(checkbox(section, "Kundenstamm · Kaufmännische Datenkunde.kaufmaennisch"));
    await previewSettled();
    await within(section).findByText("Befunde unverändert");
    await user.click(within(section).getByRole("button", { name: "Speichern" }));
    const status = await within(section).findByRole("status");
    expect(within(status).getByText("Gespeichert")).toBeTruthy();
    expect(status.textContent).toContain("main steht jetzt auf e4f5a6b.");
    expect(recorded.commits).toEqual([
      { operations: [STOP], expectedHead: BASE_COMMIT, planHash: "planhash-0364" },
    ]);
  });
});

describe("refusals in the section", () => {
  test("the gate: a new error blocks the send; the footer names it", async () => {
    const recorded = recording({
      preview: (body) =>
        json(
          200,
          maintenancePreview(body.operations as SetMaintainedBy[], {
            introduced: [REF_ERROR],
            canSubmit: false,
          }),
        ),
    });
    const { section, user } = await renderSection({ routes: recorded.routes });
    await user.click(within(section).getByRole("button", { name: "Pflege ändern" }));
    await user.click(checkbox(section, "Kundenstamm · Kaufmännische Daten"));
    await previewSettled();
    const note = await within(maintenanceForm()).findByRole("alert");
    expect(note.className).toContain("border-error-line");
    expect(note.textContent).toContain("Die Änderung bringt neue Fehler");
    const footer = section.querySelector<HTMLElement>("[data-section-footer]");
    expect(
      within(footer as HTMLElement)
        .getByText("1 neuer Fehler")
        .getAttribute("data-tone"),
    ).toBe("error");
    expect(footer?.textContent).toContain("Fehler: ");
    expect(
      (within(section).getByRole("button", { name: "Vorschlag senden" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(within(section).getByText("Erst den Fehler beheben")).toBeTruthy();
  });

  test("a group main no longer has: the error under its row", async () => {
    const recorded = recording({
      preview: () =>
        json(422, {
          code: "invalid_edit",
          message: "not found",
          details: { index: 0, reason: "not_found", params: { group: KAUFMAENNISCH } },
        }),
    });
    const { section, user } = await renderSection({ routes: recorded.routes });
    await user.click(within(section).getByRole("button", { name: "Pflege ändern" }));
    const box = checkbox(section, "Kundenstamm · Kaufmännische Daten");
    await user.click(box);
    await previewSettled();
    await waitFor(() => expect(box.getAttribute("aria-invalid")).toBe("true"));
    const error = document.getElementById(box.getAttribute("aria-describedby") ?? "");
    expect(error?.className).toContain("text-error-text");
    expect(error?.textContent).not.toBe("");
    expect(within(maintenanceForm()).queryByRole("alert")).toBeNull();
  });

  test("no permission: the neutral note", async () => {
    const recorded = recording({
      preview: () =>
        json(403, { code: "forbidden", message: "no", details: { reason: "department" } }),
    });
    const { section, user } = await renderSection({ routes: recorded.routes });
    await user.click(within(section).getByRole("button", { name: "Pflege ändern" }));
    await user.click(checkbox(section, "Kundenstamm · Kaufmännische Daten"));
    await previewSettled();
    const note = await within(maintenanceForm()).findByRole("alert");
    expect(note.textContent).toBe(
      "Sie dürfen für Vertrieb keine Vorschläge senden. Ihre Rolle: Key-User.",
    );
  });
});

describe("English", () => {
  test("the button, the list, the menu and the footer", async () => {
    const recorded = recording();
    const { section, user } = await renderSection({
      routes: recorded.routes,
      locale: "en",
      title: "Our data",
    });
    await user.click(within(section).getByRole("button", { name: "Change maintenance" }));
    expect(
      within(section).getByText("Which groups does Vertrieb enter and keep current?"),
    ).toBeTruthy();
    const box = within(section).getByRole("checkbox", {
      name: "Kundenstamm · Kaufmännische Daten",
    });
    await user.click(box);
    expect(document.getElementById(box.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "leading: ERP · then: no department",
    );
    within(section).getByRole("button", { name: "Add group" }).focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("dialog");
    expect(
      (within(menu).getByRole("combobox", { name: "Search group" }) as HTMLInputElement)
        .placeholder,
    ).toBe("Search group …");
    expect(within(menu).getByText("More")).toBeTruthy();
    expect(within(menu).getByRole("option", { name: /Konstruktionsdaten/ }).textContent).toBe(
      "Materialstamm · Konstruktionsdatenmaintained by Konstruktion",
    );
    await user.keyboard("{Escape}");
    await previewSettled();
    expect(await within(section).findByText("Findings unchanged")).toBeTruthy();
    expect(within(section).getByRole("button", { name: "Send proposal" })).toBeTruthy();
  });
});

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

/** German with every ui and enums text marked ⟦…⟧ (as in edit-i18n.test.tsx). */
function markedI18n() {
  const marked = {
    ...resources.de,
    ui: mark(resources.de.ui) as LocaleResources["ui"],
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

/** Texts with letters that are neither marked nor company data (names, keys). */
async function unmarkedTexts(root: HTMLElement): Promise<string[]> {
  const { model } = await exampleCompiled();
  const known = new Set(
    (Object.values(model.elements) as ModelElement[]).flatMap((element) => [
      element.name,
      element.key,
    ]),
  );
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const marked = text.includes("⟦") || text.includes("⟧");
    if (/\p{L}/u.test(text) && !marked && !known.has(text)) found.push(text);
  }
  return found;
}

describe("no hard-coded strings", () => {
  test("the check list, the menu, the note, the footer and the sent line", async () => {
    const recorded = recording();
    const { section, user } = await renderSection({
      routes: recorded.routes,
      i18n: markedI18n(),
      title: `⟦${CARD}⟧`,
    });
    await user.click(within(section).getByRole("button", { name: "⟦Pflege ändern⟧" }));
    await user.click(within(section).getAllByRole("checkbox")[0] as HTMLElement);
    within(section).getByRole("button", { name: "⟦Gruppe hinzufügen⟧" }).focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("dialog");
    expect(await unmarkedTexts(menu)).toEqual([]);
    await user.keyboard("{Escape}");
    await previewSettled();
    await within(section).findByText("⟦Befunde unverändert⟧");
    expect(await unmarkedTexts(maintenanceForm(`⟦${TITLE}⟧`))).toEqual([]);

    await user.click(within(section).getByRole("button", { name: "⟦Vorschlag senden⟧" }));
    const status = await within(section).findByRole("status");
    // The proposal's title is the server's (company data).
    const title = recorded.proposals[0]?.title ?? "";
    expect((await unmarkedTexts(status)).filter((text) => !text.includes(title))).toEqual([]);
  });
});
