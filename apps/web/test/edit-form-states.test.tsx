// The guided forms that start from what the model holds („Beschreibung korrigieren“, „Feld
// beschreiben“, „Pflege ändern“) compare their input with what they were filled from, not with a
// newer model: a model that changes while such a form is open (a commit elsewhere, a refetch) never
// turns its untouched fields into a change back. „Feld beschreiben“ shows a stored list the
// textareas cannot show unchanged read-only, and an untouched form sends nothing. „Bericht
// vorschlagen“'s Kennzahlen and Empfänger follow a running submit and name their refusal.
import type { CompanyModel, EditOperation, ElementKey, ModelElement } from "@c4visual/model";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import type { EditFormProps } from "../src/features/edit/edit-form";
import { DataFieldForm } from "../src/features/edit/forms/data-field-form";
import { departmentFieldHolders } from "../src/features/edit/forms/data-fields";
import { DescriptionForm } from "../src/features/edit/forms/description-form";
import { MaintenanceForm } from "../src/features/edit/forms/maintenance-form";
import { ReportForm } from "../src/features/edit/forms/report-form";
import { createI18n } from "../src/i18n";
import { createQueryClient } from "../src/lib/query-client";
import { exampleCompiled } from "./example";

const compare = new Intl.Collator("de").compare;

/** `model` with `key` changed by `change` (a newer head's model). */
function changed(
  model: CompanyModel,
  key: string,
  change: (element: ModelElement) => ModelElement,
): CompanyModel {
  const elements = model.elements as Readonly<Record<string, ModelElement>>;
  const element = elements[key];
  if (element === undefined) throw new Error(`no ${key}`);
  return { ...model, elements: { ...elements, [key]: change(element) } } as CompanyModel;
}

/** Renders `Form` for Vertrieb on `model`; `rerender` gives it a newer model, as a refetch does. */
function renderForm(
  Form: ComponentType<EditFormProps>,
  model: CompanyModel,
  extra: Partial<EditFormProps> = {},
) {
  const reported: (readonly EditOperation[])[] = [];
  const i18n = createI18n("de");
  const queryClient = createQueryClient();
  const onOperations = (operations: readonly EditOperation[]) => {
    reported.push(operations);
  };
  const tree = (current: CompanyModel) => (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <Form
          model={current}
          department="org:vertrieb"
          technical={false}
          onOperations={onOperations}
          fieldError={() => undefined}
          disabled={false}
          {...extra}
        />
      </I18nextProvider>
    </QueryClientProvider>
  );
  const view = render(tree(model));
  return {
    last: () => reported.at(-1) ?? [],
    rerender: (next: CompanyModel) => view.rerender(tree(next)),
  };
}

function select(name: string): HTMLSelectElement {
  return screen.getByRole("combobox", { name }) as HTMLSelectElement;
}

function textbox(name: string): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
}

describe("a newer model is no input", () => {
  test("„Beschreibung korrigieren“: the text is compared with the description it was filled with", async () => {
    const { model } = await exampleCompiled();
    const form = renderForm(DescriptionForm, model);
    const element = select("Was beschreiben Sie?").value as ElementKey;
    const before = textbox("Beschreibung").value;
    expect(form.last()).toEqual([]);

    form.rerender(changed(model, element, (it) => ({ ...it, description: "Inzwischen neu." })));
    expect(form.last()).toEqual([]);
    expect(textbox("Beschreibung").value).toBe(before);

    fireEvent.change(textbox("Beschreibung"), { target: { value: "Getippt." } });
    expect(form.last()).toEqual([{ op: "setDescription", element, description: "Getippt." }]);
  });

  test("„Feld beschreiben“: the texts are compared with the field they were filled from", async () => {
    const { model } = await exampleCompiled();
    const form = renderForm(DataFieldForm, model, {
      dataField: { holder: "data:kunde.kontakt", describe: true },
    });
    const field = select("Feld").value;
    expect(form.last()).toEqual([]);

    form.rerender(
      changed(model, field, (it) => ({ ...it, description: "Inzwischen neu.", aliases: ["Neu"] })),
    );
    expect(form.last()).toEqual([]);

    fireEvent.change(textbox("Bedeutung"), { target: { value: "Getippt." } });
    expect(form.last()).toEqual([
      { op: "setElementField", element: field, description: "Getippt." },
    ]);
  });

  test("„Pflege ändern“: the boxes are compared with what the department maintained then", async () => {
    const { model } = await exampleCompiled();
    const form = renderForm(MaintenanceForm, model);
    expect(form.last()).toEqual([]);
    // Another session took Vertrieb out of the group meanwhile: the checked box is no new input.
    form.rerender(
      changed(model, "data:kunde.kontakt", (it) =>
        it.kind === "attributeGroup"
          ? { ...it, maintainedBy: it.maintainedBy.filter((key) => key !== "org:vertrieb") }
          : it,
      ),
    );
    expect(form.last()).toEqual([]);
  });
});

describe("a selection that went away with a newer model", () => {
  test("„Feld beschreiben“: the form starts afresh on the field it shows, never sends the other", async () => {
    const { model } = await exampleCompiled();
    const form = renderForm(DataFieldForm, model, {
      dataField: { holder: "data:kunde.kontakt", describe: true },
    });
    const fields = [...select("Feld").options].map((option) => option.value);
    const second = fields[1];
    if (second === undefined) throw new Error("one field only");
    fireEvent.change(select("Feld"), { target: { value: second } });
    fireEvent.change(textbox("Bedeutung"), { target: { value: "Getippt." } });
    expect(form.last()).toEqual([
      { op: "setElementField", element: second, description: "Getippt." },
    ]);

    // A refresh: the field is gone.
    const elements = { ...(model.elements as Readonly<Record<string, ModelElement>>) };
    delete elements[second];
    form.rerender({ ...model, elements } as CompanyModel);
    const shown = select("Feld").value;
    expect(shown).not.toBe(second);
    expect(form.last()).toEqual([]);
    fireEvent.change(textbox("Bedeutung"), { target: { value: "Neu getippt." } });
    expect(form.last()).toEqual([
      { op: "setElementField", element: shown, description: "Neu getippt." },
    ]);
  });

  test("„Beschreibung korrigieren“: the form starts afresh on the first element", async () => {
    const { model } = await exampleCompiled();
    const form = renderForm(DescriptionForm, model);
    const options = [...select("Was beschreiben Sie?").options].map((option) => option.value);
    const other = options[1] as ElementKey | undefined;
    if (other === undefined) throw new Error("one element only");
    fireEvent.change(select("Was beschreiben Sie?"), { target: { value: other } });
    fireEvent.change(textbox("Beschreibung"), { target: { value: "Getippt." } });
    expect(form.last()).toEqual([
      { op: "setDescription", element: other, description: "Getippt." },
    ]);

    const elements = { ...(model.elements as Readonly<Record<string, ModelElement>>) };
    delete elements[other];
    form.rerender({ ...model, elements } as CompanyModel);
    expect(select("Was beschreiben Sie?").value).toBe(options[0]);
    expect(form.last()).toEqual([]);
  });
});

describe("„Feld beschreiben“: a stored list the form cannot show unchanged", () => {
  test("is read-only with why, and an untouched field sends nothing", async () => {
    const { model } = await exampleCompiled();
    const holder = departmentFieldHolders(model, "org:vertrieb", compare).find(
      (entry) => entry.key === "data:kunde.kontakt",
    );
    const field = holder?.fields[0]?.field;
    if (field === undefined) throw new Error("no field");
    // A code with "=", an empty label and a doubled alias, as the DSL allows them.
    const odd = changed(model, field, (it) =>
      it.kind === "field"
        ? {
            ...it,
            values: [
              { code: ">=100", label: "Großabnehmer" },
              { code: "MB", label: "" },
            ],
            aliases: ["Kd-Nr ", "Kd-Nr "],
          }
        : it,
    );
    const form = renderForm(DataFieldForm, odd, {
      dataField: { holder: "data:kunde.kontakt", describe: true },
    });
    expect(select("Feld").value).toBe(field);
    expect(textbox("Werte").readOnly).toBe(true);
    expect(textbox("Andere Namen").readOnly).toBe(true);
    expect(textbox("Hinweise").readOnly).toBe(false);
    expect(screen.getAllByText(/die das Formular nicht unverändert zeigen kann/u)).toHaveLength(2);
    expect(form.last()).toEqual([]);

    fireEvent.change(textbox("Bedeutung"), { target: { value: "Getippt." } });
    expect(form.last()).toEqual([
      { op: "setElementField", element: field, description: "Getippt." },
    ]);
  });
});

describe("„Bericht vorschlagen“: Kennzahlen and Empfänger", () => {
  test("no chip is added or removed while a submit runs; a refusal is the group's description", async () => {
    const { model } = await exampleCompiled();
    renderForm(ReportForm, model, {
      disabled: true,
      fieldError: (_index, field) =>
        field === "measures" ? "Diese Kennzahl gibt es nicht." : undefined,
    });
    const measures = screen.getByRole("group", { name: "Kennzahlen" });
    const recipients = screen.getByRole("group", { name: "Empfänger" });
    const add = screen.getByRole("button", { name: "Kennzahl hinzufügen" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Empfänger hinzufügen" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    for (const remove of screen.queryAllByRole("button", { name: /^Entfernen: / })) {
      expect((remove as HTMLButtonElement).disabled).toBe(true);
    }
    const error = screen.getByText("Diese Kennzahl gibt es nicht.");
    expect(measures.getAttribute("aria-invalid")).toBe("true");
    expect(measures.getAttribute("aria-describedby")).toBe(error.id);
    expect(add.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    expect(recipients.getAttribute("aria-invalid")).toBeNull();
    expect(recipients.getAttribute("aria-describedby")).toBeNull();
  });
});
