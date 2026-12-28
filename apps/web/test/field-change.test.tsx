// The one field-change renderer: `FieldLine`, the save dialog's 13px sentence, and
// `FieldRow`, the review page's row, for each kind of `FieldChange` (a value set, removed and
// changed, a whole record, list items added and removed, a new order, a rename), in de and en and
// per audience mode: field names translated, values by name, DSL values in Expert mode only.
import type { StepNames } from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { DiffEntry, FieldChange } from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createInstance, type i18n as I18n } from "i18next";
import type { ReactNode } from "react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import type { DiagnosticLabels } from "../src/features/diagnostics/render";
import { FieldLine, FieldRow } from "../src/features/proposals/field-row";
import { dslPath } from "../src/features/views/names";
import { createI18n } from "../src/i18n";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { session } from "./helpers";

type Mode = "expert" | "keyuser" | "management";

const PROCESS: Pick<DiffEntry, "key" | "kind"> = { key: "process:o2c", kind: "process" };
const SYSTEM: Pick<DiffEntry, "key" | "kind"> = { key: "element:erp", kind: "system" };

const NAMES: Readonly<Record<string, string>> = {
  "interface:crm_erp_angebot": "Angebote",
  "data:kunde": "Kunde",
  "data:artikel": "Artikel",
  "element:erp.app": "ERP · App",
  "element:erp.db": "ERP · DB",
  "element:plm": "PLM",
  "element:plm_system": "PLM",
  "element:messeleads": "Messeleads",
  "role:vertrieb.innendienst": "Innendienst",
  "valueStream:o2c": "Auftrag bis Zahlung",
  "stage:o2c.auftrag": "Auftrag",
  "stage:o2c.versand": "Versand",
};
const STEPS: Readonly<Record<string, string>> = { Task_Auftrag: "Auftrag anlegen" };

/** The labels `diagnosticLabels` gives each mode: names, or DSL paths and step ids for Experts. */
function labels(mode: Mode): DiagnosticLabels {
  if (mode === "expert") return { element: dslPath, step: (_p, step) => step, technical: true };
  return {
    element: (key) => NAMES[key] ?? dslPath(key),
    step: (_process, step) => STEPS[step] ?? step,
    technical: false,
  };
}

function Providers(props: {
  readonly client: QueryClient;
  readonly i18n: I18n;
  readonly children: ReactNode;
}) {
  return (
    <QueryClientProvider client={props.client}>
      <I18nextProvider i18n={props.i18n}>
        <AudienceProvider>{props.children}</AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

/** The text a reader sees: without the screen-reader words of a sign. */
function visible(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove();
  return copy.textContent ?? "";
}

interface Rendered {
  readonly text: string;
  readonly root: HTMLElement;
}

/** `node` rendered for a user whose default audience is `mode` (a viewer's is Management). */
function rendered(node: ReactNode, mode: Mode, locale: "de" | "en" | I18n): Rendered {
  const client = new QueryClient();
  client.setQueryData(["session"], session({ role: mode === "management" ? "viewer" : mode }));
  const { container, unmount } = render(
    <Providers client={client} i18n={typeof locale === "string" ? createI18n(locale) : locale}>
      {node}
    </Providers>,
  );
  const root = container.firstElementChild as HTMLElement;
  const result = { text: visible(root), root: root.cloneNode(true) as HTMLElement };
  unmount();
  return result;
}

function line(
  change: FieldChange,
  options: {
    readonly mode?: Mode;
    readonly locale?: "de" | "en";
    readonly element?: Pick<DiffEntry, "key" | "kind">;
    readonly steps?: StepNames;
  } = {},
): Rendered {
  const mode = options.mode ?? "keyuser";
  return rendered(
    <FieldLine
      change={change}
      element={options.element ?? PROCESS}
      names={labels(mode)}
      {...(options.steps === undefined ? {} : { steps: options.steps })}
    />,
    mode,
    options.locale ?? "de",
  );
}

function row(
  change: FieldChange,
  mode: Mode,
  element = PROCESS,
  locale: "de" | "en" | I18n = "de",
): Rendered {
  return rendered(
    <FieldRow
      change={change}
      element={{ ...element, fields: [change] }}
      review={{ steps: {} }}
      names={labels(mode)}
    />,
    mode,
    locale,
  );
}

function monoTexts(root: HTMLElement): string[] {
  return [...root.querySelectorAll(".font-mono")].map((node) => node.textContent ?? "");
}

const VIA: FieldChange = {
  type: "value",
  path: ["steps", "Task_Auftrag", "via"],
  after: "interface:crm_erp_angebot",
};

describe("FieldLine: the save dialog's sentence", () => {
  test("a value set reads as the Editor design: the step by id and the DSL path for Experts", () => {
    const expert = line(VIA, { mode: "expert" });
    expect(expert.text).toBe("Schritt Task_Auftrag · Über: crm_erp_angebot hinzugefügt");
    expect(monoTexts(expert.root)).toEqual(["Task_Auftrag", "crm_erp_angebot"]);
    expect(line(VIA, { mode: "expert", locale: "en" }).text).toBe(
      "Step Task_Auftrag · Via: crm_erp_angebot added",
    );
  });

  test("Key-User and Management read names, never keys or step ids", () => {
    for (const mode of ["keyuser", "management"] as const) {
      const shown = line(VIA, { mode });
      expect(shown.text, mode).toBe("Schritt Auftrag anlegen · Über: Angebote hinzugefügt");
      expect(monoTexts(shown.root), mode).toEqual([]);
    }
    expect(line(VIA, { locale: "en" }).text).toBe("Step Auftrag anlegen · Via: Angebote added");
  });

  test("step names the caller carries come before the labels'", () => {
    const steps: StepNames = { "process:o2c": { Task_Auftrag: "Auftrag erfassen" } };
    expect(line(VIA, { steps }).text).toBe("Schritt Auftrag erfassen · Über: Angebote hinzugefügt");
  });

  test("a value removed and a value changed", () => {
    const removed: FieldChange = { type: "value", path: ["description"], before: "Alt" };
    expect(line(removed, { element: SYSTEM }).text).toBe("Beschreibung: Alt entfernt");
    expect(line(removed, { element: SYSTEM, locale: "en" }).text).toBe("Description: Alt removed");

    const count: FieldChange = { type: "value", path: ["count"], before: 10, after: 12 };
    const changed = line(count, { element: SYSTEM });
    expect(changed.text).toBe("Personen: 10 → 12");
    // The arrow carries its words for screen readers.
    expect(changed.root.textContent).toBe("Personen: 10 →wird zu 12");
    expect(line(count, { element: SYSTEM, locale: "en" }).text).toBe("People: 10 → 12");
  });

  test("enum values by their label, Experts with the keyword", () => {
    const category: FieldChange = {
      type: "value",
      path: ["category"],
      before: "erp",
      after: "spreadsheet",
    };
    expect(line(category, { element: SYSTEM }).text).toBe("Kategorie: ERP → Tabellenkalkulation");
    const expert = line(category, { element: SYSTEM, mode: "expert" });
    expect(expert.text).toBe("Kategorie: ERP erp → Tabellenkalkulation spreadsheet");
    expect(monoTexts(expert.root)).toEqual(["erp", "spreadsheet"]);
  });

  test("a process's review status reads as one line „Status: Entwurf → Abgestimmt“ (#402)", () => {
    const status: FieldChange = {
      type: "value",
      path: ["properties", "review_status"],
      before: "draft",
      after: "approved",
    };
    expect(line(status).text).toBe("Status: Entwurf → Abgestimmt");
    expect(line(status, { locale: "en" }).text).toBe("Review status: Draft → Approved");
    expect(row(status, "keyuser").text).toContain("Entwurf");
    expect(row(status, "keyuser").text).toContain("Abgestimmt");
    const removed: FieldChange = {
      type: "value",
      path: ["properties", "review_status"],
      before: "rework",
    };
    expect(line(removed).text).toBe("Status: Überarbeitung nötig entfernt");
    // On another element kind it stays a property as written.
    expect(line(status, { element: SYSTEM }).text).toContain("review_status");
  });

  test("who answers for a process reads as in its form (#727)", () => {
    const path = ["properties", "business_owner"];
    const owner: FieldChange = {
      type: "value",
      path,
      before: "Vertrieb",
      after: "Vertriebsleitung",
    };
    expect(line(owner).text).toBe("Fachlich verantwortlich: Vertrieb → Vertriebsleitung");
    expect(row(owner, "keyuser").text).not.toContain("business_owner");
  });

  test("a whole new or removed step, or a changed record, is named by its label alone", () => {
    const added: FieldChange = {
      type: "value",
      path: ["steps", "Task_Pruefen"],
      after: { id: "Task_Pruefen", name: "Auftrag prüfen" },
    };
    const steps: StepNames = { "process:o2c": { Task_Pruefen: "Auftrag prüfen" } };
    expect(line(added, { steps }).text).toBe("Schritt Auftrag prüfen hinzugefügt");
    expect(line(added, { mode: "expert" }).text).toBe("Schritt Task_Pruefen hinzugefügt");
    const removed: FieldChange = {
      type: "value",
      path: ["lanes", "Lane_1"],
      before: { id: "Lane_1", performer: "role:vertrieb.innendienst" },
    };
    expect(line(removed).text).toBe("Lane Innendienst entfernt");
    expect(line(removed, { locale: "en" }).text).toBe("Lane Innendienst removed");
    expect(line(removed, { mode: "expert" }).text).toBe("Lane Lane_1 entfernt");
    const changed: FieldChange = {
      type: "value",
      path: ["mapping"],
      before: { a: 1 },
      after: { a: 2 },
    };
    expect(line(changed, { element: SYSTEM }).text).toBe("mapping geändert");
    expect(line(changed, { element: SYSTEM, locale: "en" }).text).toBe("mapping changed");
  });

  test("list items added, removed, or both, by name; Experts by DSL path", () => {
    const carries = (added: string[], removed: string[]): FieldChange => ({
      type: "items",
      path: ["carries"],
      added,
      removed,
    });
    const element = { key: "interface:crm_erp_angebot", kind: "interface" } as const;
    expect(line(carries(["data:kunde", "data:artikel"], []), { element }).text).toBe(
      "Überträgt: Kunde, Artikel hinzugefügt",
    );
    expect(line(carries([], ["data:kunde"]), { element }).text).toBe("Überträgt: Kunde entfernt");
    expect(line(carries(["data:artikel"], ["data:kunde"]), { element }).text).toBe(
      "Überträgt: Artikel hinzugefügt, Kunde entfernt",
    );
    expect(line(carries(["data:artikel"], ["data:kunde"]), { element, locale: "en" }).text).toBe(
      "Carries: Artikel added, Kunde removed",
    );
    expect(line(carries(["data:artikel"], []), { element, mode: "expert" }).text).toBe(
      "Überträgt: artikel hinzugefügt",
    );
  });

  test("usage and relationship items name their elements with their details", () => {
    const uses: FieldChange = {
      type: "items",
      path: ["uses"],
      added: [{ purpose: "Leads erfassen", target: "element:messeleads" }],
      removed: [],
    };
    const department = { key: "org:vertrieb", kind: "department" } as const;
    expect(line(uses, { element: department }).text).toBe(
      "Nutzt: Messeleads (Leads erfassen) hinzugefügt",
    );
    const relationships: FieldChange = {
      type: "items",
      path: ["relationships"],
      added: [
        {
          source: "element:erp.app",
          target: "element:erp.db",
          label: "Aufträge",
          technology: "REST",
        },
      ],
      removed: [],
    };
    expect(line(relationships, { element: SYSTEM }).text).toBe(
      "Beziehungen: ERP · App → ERP · DB (Aufträge) hinzugefügt",
    );
    expect(line(relationships, { element: SYSTEM, mode: "expert" }).text).toBe(
      "Beziehungen: erp.app → erp.db (Aufträge, REST) hinzugefügt",
    );
  });

  test("list items without anything to name them by are counted", () => {
    const change: FieldChange = {
      type: "items",
      path: ["mappings"],
      added: [{ a: 1 }, { b: 2 }],
      removed: [{ c: 3 }],
    };
    expect(line(change, { element: SYSTEM }).text).toBe(
      "mappings: 2 Einträge hinzugefügt, 1 Eintrag entfernt",
    );
    expect(line(change, { element: SYSTEM, locale: "en" }).text).toBe(
      "mappings: 2 entries added, 1 entry removed",
    );
  });

  test("an item that stands twice (lists keep duplicates) is shown twice, each with its own key", () => {
    const carries: FieldChange = {
      type: "items",
      path: ["carries"],
      added: ["data:kunde", "data:kunde"],
      removed: ["data:artikel", "data:artikel"],
    };
    const element = { key: "interface:crm_erp_angebot", kind: "interface" } as const;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(line(carries, { element }).text).toBe(
        "Überträgt: Kunde, Kunde hinzugefügt, Artikel, Artikel entfernt",
      );
      expect(row(carries, "keyuser", element).text).toBe(
        "Überträgt+ Kunde+ Kunde− Artikel− Artikel",
      );
      const keyWarnings = errors.mock.calls.filter((call) => String(call[0]).includes("same key"));
      expect(keyWarnings).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  test("a new order of the steps", () => {
    const order: FieldChange = {
      type: "order",
      path: ["steps"],
      before: ["a", "b"],
      after: ["b", "a"],
    };
    expect(line(order).text).toBe("Schritte in neuer Reihenfolge");
    expect(line(order, { locale: "en" }).text).toBe("Steps in a new order");
  });

  describe("a new order of a process's stages", () => {
    const order: FieldChange = {
      type: "order",
      path: ["stages"],
      before: ["stage:o2c.auftrag", "stage:o2c.versand"],
      after: ["stage:o2c.versand", "stage:o2c.auftrag"],
    };

    test("the line names the stages, not the steps", () => {
      expect(line(order).text).toBe("Abschnitte in neuer Reihenfolge");
      expect(line(order, { locale: "en" }).text).toBe("Stages in a new order");
    });

    test("the row has its own label and names each stage with its value stream", () => {
      for (const mode of ["keyuser", "management"] as const) {
        expect(row(order, mode).text).toBe(
          "Reihenfolge der Abschnitteneue Reihenfolge: Auftrag bis Zahlung · Versand, Auftrag bis Zahlung · Auftrag",
        );
      }
      expect(row(order, "keyuser", PROCESS, "en").text).toBe(
        "Order of the stagesnew order: Auftrag bis Zahlung · Versand, Auftrag bis Zahlung · Auftrag",
      );
    });

    test("Experts read the stage keys in Plex Mono, beside the field path", () => {
      const expert = row(order, "expert");
      expect(expert.text).toBe(
        "Reihenfolge der Abschnitte stagesneue Reihenfolge: stage:o2c.versand, stage:o2c.auftrag",
      );
      expect(monoTexts(expert.root)).toEqual(["stages", "stage:o2c.versand", "stage:o2c.auftrag"]);
    });

    test("every word of the row is a resource: only the names are data", () => {
      const mark = (node: unknown): unknown =>
        typeof node === "string"
          ? `⟦${node}⟧`
          : Object.fromEntries(
              Object.entries(node as object).map(([key, value]) => [key, mark(value)]),
            );
      const i18n = createInstance();
      i18n.use(initReactI18next);
      void i18n.init({
        resources: { de: { ...resources.de, ui: mark(resources.de.ui) as LocaleResources["ui"] } },
        lng: "de",
        ns: ["ui", "diagnostics", "enums", "glossary"],
        defaultNS: "ui",
        initAsync: false,
        interpolation: { escapeValue: false },
      });
      expect(row(order, "keyuser", PROCESS, i18n).text).toBe(
        "⟦Reihenfolge der Abschnitte⟧⟦neue Reihenfolge⟧: Auftrag bis Zahlung · Versand, Auftrag bis Zahlung · Auftrag",
      );
    });

    test("the steps' order keeps its label and its step names", () => {
      const steps: FieldChange = {
        type: "order",
        path: ["steps"],
        before: ["Task_Auftrag", "b"],
        after: ["b", "Task_Auftrag"],
      };
      expect(row(steps, "keyuser").text).toBe(
        "Schritteneue Reihenfolge: Unbenannter Schritt, Auftrag anlegen",
      );
    });
  });

  test("a rename: both keys for Experts, the identifier change when the names read the same", () => {
    const rename: FieldChange = {
      type: "value",
      path: ["key"],
      before: "element:plm",
      after: "element:plm_system",
    };
    expect(line(rename, { element: SYSTEM }).text).toBe("Umbenannt: Kennung geändert");
    expect(line(rename, { element: SYSTEM, locale: "en" }).text).toBe(
      "Renamed: identifier changed",
    );
    expect(line(rename, { element: SYSTEM, mode: "expert" }).text).toBe(
      "Umbenannt: plm → plm_system",
    );
  });
});

/** The role of a lane changes: the lane reads as its role after the change outside Expert mode. */
const LANE_PERFORMER: FieldChange = {
  type: "value",
  path: ["lanes", "Lane_1", "performer"],
  before: "role:vertrieb.innendienst",
  after: "element:plm",
};

/** A step the proposal and the labels know no name of. */
const NAMELESS_STEP: FieldChange = {
  type: "value",
  path: ["steps", "Task_Neu", "system"],
  after: "element:plm",
};

/** A lane change that carries no role. */
const LANE_WITHOUT_ROLE: FieldChange = {
  type: "value",
  path: ["lanes", "Lane_1"],
  before: { id: "Lane_1" },
};

describe("lanes and nameless steps: ids in Expert mode only", () => {
  test("FieldLine names a lane by its role and a nameless step by the generic words", () => {
    for (const mode of ["keyuser", "management"] as const) {
      expect(line(LANE_PERFORMER, { mode }).text, mode).toBe(
        "Lane PLM · Ausgeführt von: Innendienst → PLM",
      );
      expect(line(NAMELESS_STEP, { mode }).text, mode).toBe(
        "Schritt Unbenannter Schritt · System: PLM hinzugefügt",
      );
      expect(line(LANE_WITHOUT_ROLE, { mode }).text, mode).toBe("Lanes entfernt");
    }
    expect(line(LANE_PERFORMER, { locale: "en" }).text).toBe(
      "Lane PLM · Performed by: Innendienst → PLM",
    );
    expect(line(NAMELESS_STEP, { locale: "en" }).text).toBe(
      "Step Unnamed step · System: PLM added",
    );
    expect(line(LANE_WITHOUT_ROLE, { locale: "en" }).text).toBe("Lanes removed");
  });

  test("FieldLine keeps the ids for Experts", () => {
    expect(line(LANE_PERFORMER, { mode: "expert" }).text).toBe(
      "Lane Lane_1 · Ausgeführt von: vertrieb.innendienst → plm",
    );
    expect(line(NAMELESS_STEP, { mode: "expert" }).text).toBe(
      "Schritt Task_Neu · System: plm hinzugefügt",
    );
  });

  test("FieldRow reads the same, in de and en", () => {
    expect(row(LANE_PERFORMER, "keyuser").text).toBe("Lane PLM · Ausgeführt vonInnendienst → PLM");
    expect(row(LANE_PERFORMER, "management", PROCESS, "en").text).toBe(
      "Lane PLM · Performed byInnendienst → PLM",
    );
    expect(row(NAMELESS_STEP, "keyuser").text).toBe("Schritt Unbenannter Schritt · System+ PLM");
    expect(row(NAMELESS_STEP, "keyuser", PROCESS, "en").text).toBe(
      "Step Unnamed step · System+ PLM",
    );
    expect(row(LANE_PERFORMER, "expert").text).toBe(
      "Lane Lane_1 · Ausgeführt von lanes.Lane_1.performerrole:vertrieb.innendienst → element:plm",
    );
    expect(row(NAMELESS_STEP, "expert").text).toBe(
      "Schritt Task_Neu · System steps.Task_Neu.system+ element:plm",
    );
  });
});

describe("FieldRow: the review's row reads the same", () => {
  test("label and values as the sentence has them, Experts with the field path and the key", () => {
    expect(row(VIA, "keyuser").text).toBe("Schritt Auftrag anlegen · Über+ Angebote");
    const expert = row(VIA, "expert");
    // The Proposal design: the field path after the label, the value as its key.
    expect(expert.text).toBe(
      "Schritt Task_Auftrag · Über steps.Task_Auftrag.via+ interface:crm_erp_angebot",
    );
    const count: FieldChange = { type: "value", path: ["count"], before: 10, after: 12 };
    expect(row(count, "keyuser", SYSTEM).text).toBe("Personen10 → 12");
  });
});
