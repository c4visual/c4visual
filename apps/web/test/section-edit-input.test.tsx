// The section edit modes and the journey's step-link form never close input silently: which of
// them can hold input that is no operation yet, and what they do with it.
//
// - "Wer nutzt was" can: a Name or Personen field changed back to how it was, a Name with only a
//   space more (the next word still to come) or Personen "010" for 10 plan nothing, as the panel's
//   partial input does. It takes the panel's dirty check (`InputWatch`): any field changed since
//   the section opened is input. Typing into a picker's search field is not.
// - "Pflege ändern" can't: each check box is a whole change on its own (one `setMaintainedBy` when
//   it differs from today), and a box set back is the group as it is today, so nothing is lost. It
//   has input exactly while it has an operation.
// - The step-link form can't either: every pick (System, "ohne IT", Rolle, Liest, Schreibt, Über)
//   is a whole field of one `linkStep`, and a pick set back is the step as it is. Its pickers'
//   search fields filter a menu; they are no input.
import type { EditPreview } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { BASE_COMMIT } from "./review-fixtures";

/** Any plan: the forms' input, not the preview, decides whether closing asks. */
function anyPreview(): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0915",
    files: [],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: {},
    parents: {},
    steps: {},
    summaries: [],
    canSubmit: true,
  };
}

/** Every preview the page sends, so a test can tell that the input planned nothing. */
function previewRoutes(ref = "main") {
  const previews: unknown[] = [];
  const routes = (request: ApiRequest) => {
    if (request.method !== "POST" || request.url !== `/api/v1/refs/${ref}/edits/preview`) {
      return undefined;
    }
    previews.push(request.body);
    return json(200, anyPreview());
  };
  return { previews, routes };
}

async function discardDialog() {
  return screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
}

/** Lets effects and a would-be dialog run: nothing may open. */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

/**
 * Mein Bereich of Vertrieb for its Key-User: the cards "Wer nutzt was" (`usage`) and „Unsere
 * Daten“ (`data`) with their buttons; their forms open at the top of the rail.
 */
async function renderMyArea() {
  const { previews, routes } = previewRoutes();
  const rendered = await renderApp({
    url: "/r/main/my-area",
    session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes,
  });
  const usage = await screen.findByRole("region", { name: "Rollen und Systeme" });
  const data = screen.getByRole("region", { name: "Unsere Daten" });
  /** „Pflege ändern“ in the rail. */
  const masterData = () => screen.getByRole("region", { name: "Stammdaten, die wir pflegen" });
  /** "Wer nutzt was · Bearbeiten" in the rail. */
  const usageForm = () => screen.getByRole("region", { name: "Wer nutzt was" });
  return { ...rendered, usage, data, masterData, usageForm, previews };
}

type MyArea = Awaited<ReturnType<typeof renderMyArea>>;

/** "Wer nutzt was" in edit mode: the box of the role "Außendienst" (count 5, uses CRM). */
async function editUsage(rendered: MyArea) {
  const { user, usage } = rendered;
  await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
  const box = within(rendered.usageForm()).getByRole("group", { name: "Rolle Außendienst" });
  return {
    box,
    name: within(box).getByRole("textbox", { name: "Name" }) as HTMLInputElement,
    count: within(box).getByRole("textbox", { name: "Personen" }) as HTMLInputElement,
  };
}

/** "Pflege ändern" over the open section: asks when the section has input. */
async function openMaintenance(rendered: MyArea) {
  await rendered.user.click(within(rendered.data).getByRole("button", { name: "Pflege ändern" }));
}

describe("'Wer nutzt was': input that plans nothing asks first", () => {
  test("a Name typed back to how it was asks; 'Weiter bearbeiten' keeps it", async () => {
    const rendered = await renderMyArea();
    const { user, usage, previews } = rendered;
    const { name } = await editUsage(rendered);
    await user.clear(name);
    await user.type(name, "Außendienst");
    await settle();
    const before = previews.length;

    await openMaintenance(rendered);
    const dialog = await discardDialog();
    expect(
      within(dialog).getByText("Ihre Eingaben in „Wer nutzt was“ gehen verloren."),
    ).toBeTruthy();
    // The input plans nothing: no preview of it.
    expect(previews.length).toBe(before);

    await user.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      (
        within(rendered.usageForm()).getAllByRole("textbox", { name: "Name" })[0] as
          | HTMLInputElement
          | undefined
      )?.value,
    ).toBe("Außendienst");
    expect(screen.queryByRole("region", { name: "Stammdaten, die wir pflegen" })).toBeNull();

    // It still asks; "Verwerfen" opens "Pflege ändern".
    await openMaintenance(rendered);
    await user.click(within(await discardDialog()).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() =>
      expect(within(rendered.masterData()).getAllByRole("checkbox").length).toBeGreaterThan(0),
    );
    expect(within(usage).getByRole("button", { name: "Bearbeiten" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Wer nutzt was" })).toBeNull();
  });

  test("a Name with only a space more, or Personen '010' for 10, asks", async () => {
    for (const enter of [
      async (fields: Awaited<ReturnType<typeof editUsage>>, rendered: MyArea) =>
        rendered.user.type(fields.name, " "),
      async (fields: Awaited<ReturnType<typeof editUsage>>, rendered: MyArea) => {
        await rendered.user.clear(fields.count);
        await rendered.user.type(fields.count, "010");
      },
    ]) {
      const rendered = await renderMyArea();
      const fields = await editUsage(rendered);
      await enter(fields, rendered);
      await openMaintenance(rendered);
      expect(await discardDialog()).toBeTruthy();
      rendered.unmount();
    }
  });

  test("the header's 'Änderung vorschlagen' over a section's input that plans nothing asks", async () => {
    const rendered = await renderMyArea();
    const { user } = rendered;
    const { name } = await editUsage(rendered);
    await user.type(name, " ");

    await user.click(screen.getByRole("button", { name: "Änderung vorschlagen" }));
    const dialog = await discardDialog();
    expect(
      within(dialog).getByText("Ihre Eingaben in „Wer nutzt was“ gehen verloren."),
    ).toBeTruthy();
  });

  test("'Abbrechen' drops it: opened again, the section has no input", async () => {
    const rendered = await renderMyArea();
    const { user } = rendered;
    const { name } = await editUsage(rendered);
    await user.type(name, " ");
    await user.click(within(rendered.usageForm()).getByRole("button", { name: "Abbrechen" }));
    await editUsage(rendered);

    await openMaintenance(rendered);
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(rendered.masterData()).getAllByRole("checkbox").length).toBeGreaterThan(0);
  });

  test("typing into 'System hinzufügen's search is no input", async () => {
    const rendered = await renderMyArea();
    const { user } = rendered;
    const { box } = await editUsage(rendered);
    await user.click(within(box).getByRole("button", { name: "System hinzufügen" }));
    const menu = await screen.findByRole("dialog");
    await user.type(within(menu).getByRole("combobox", { name: "Systeme suchen" }), "DMS");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await openMaintenance(rendered);
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(rendered.masterData()).getAllByRole("checkbox").length).toBeGreaterThan(0);
  });
});

describe("'Pflege ändern' holds no input that is no change", () => {
  // Every box that differs from the group's `maintainedBy` is one `setMaintainedBy`, so a box
  // the user changed is a change at once; one set back is the group as it is today and closes
  // silently, since nothing is lost. Its input is its operations (`useSectionEdit`).
  test("a box changed is a change and asks; set back, the section closes silently", async () => {
    const rendered = await renderMyArea();
    const { user, usage } = rendered;
    await openMaintenance(rendered);
    const box = within(rendered.masterData()).getByRole("checkbox", {
      name: "Kundenstamm · Kaufmännische Daten",
    });
    await user.click(box);
    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    await user.click(
      within(await discardDialog()).getByRole("button", { name: "Weiter bearbeiten" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(box);
    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      within(rendered.usageForm()).getByRole("button", { name: "Rolle hinzufügen" }),
    ).toBeTruthy();
  });

  test("a group added and unchecked again closes silently", async () => {
    const rendered = await renderMyArea();
    const { user, usage } = rendered;
    await openMaintenance(rendered);
    const section = rendered.masterData();
    const before = within(section).getAllByRole("checkbox").length;
    await user.click(within(section).getByRole("button", { name: "Gruppe hinzufügen" }));
    const menu = await screen.findByRole("dialog");
    // The menu always has its search field (the EditSections design): typing into it filters
    // the groups and is no input.
    await user.type(within(menu).getByRole("combobox", { name: "Gruppe suchen" }), "Dispo");
    await waitFor(() => expect(within(menu).getAllByRole("option").length).toBe(1));
    await user.click(within(menu).getAllByRole("option")[0] as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const boxes = within(section).getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.length).toBe(before + 1);
    const added = boxes[boxes.length - 1] as HTMLInputElement;
    expect(added.checked).toBe(true);
    await user.click(added);

    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      within(rendered.usageForm()).getByRole("button", { name: "Rolle hinzufügen" }),
    ).toBeTruthy();
  });
});

describe("the step-link form holds no input that is no change", () => {
  // Every pick is a whole field of one `linkStep` (`stepLinkOperations`), so a pick is a change at
  // once; a pick set back is the step as it is, and nothing is lost. Its input is its operation.
  const EINKAUF_KEYUSER = session({ role: "keyuser", departments: ["org:einkauf"] });

  async function renderFreigabe() {
    const { routes } = previewRoutes();
    const rendered = await renderApp({
      url: "/r/main/process/p2p",
      session: EINKAUF_KEYUSER,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes,
    });
    const list = await screen.findByRole("region", { name: "Ablauf" });
    await rendered.user.click(within(list).getByRole("button", { name: /Bestellung freigeben/ }));
    const details = await screen.findByRole("region", { name: "Schritt-Details" });
    await rendered.user.click(
      within(details).getByRole("button", { name: "Verknüpfung bearbeiten" }),
    );
    const form = screen.getByRole("region", { name: "Schritt verknüpfen" });
    const other = within(list)
      .getAllByRole("button")
      .find((button) => button.getAttribute("aria-pressed") === "false");
    if (other === undefined) throw new Error("no other step");
    return { ...rendered, form, other };
  }

  test("'ohne IT' set back and the System search typed into: another step closes the form silently", async () => {
    const { user, form, other } = await renderFreigabe();
    // The step is manual, so System is enabled only while "ohne IT" is off. The example has more
    // systems than the picker's search threshold, so the System menu has a search field (the data
    // menus have none: 5 objects, 8 groups).
    const manual = within(form).getByRole("checkbox", { name: "ohne IT (von Hand)" });
    await user.click(manual);
    await user.click(within(form).getByRole("button", { name: /^System/ }));
    const menu = await screen.findByRole("dialog");
    await user.type(within(menu).getByRole("combobox", { name: "Systeme suchen" }), "ERP");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(manual);
    expect((manual as HTMLInputElement).checked).toBe(true);

    await user.click(other);
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(other.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("region", { name: "Schritt verknüpfen" })).toBeNull();
  });

  test("a pick is a change at once: another step asks", async () => {
    const { user, form, other } = await renderFreigabe();
    await user.click(within(form).getByRole("checkbox", { name: "ohne IT (von Hand)" }));
    await user.click(other);
    expect(await discardDialog()).toBeTruthy();
  });
});
