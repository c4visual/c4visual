// The guided forms' operations and their previews, as the server would plan them: the description
// and "Daten fließen anders".
import type { EditPreview } from "@c4visual/api-contract";
import type { AddLocalInterface, Diagnostic, SetDescription } from "@c4visual/model";
import { exampleCompiled } from "./example";
import { BASE_COMMIT, SHADOW_IT } from "./review-fixtures";

export const AUSSENDIENST: SetDescription = {
  op: "setDescription",
  element: "role:vertrieb.aussendienst",
  description: "Kundenbesuche vor Ort",
};

/** The preview of `AUSSENDIENST` on main: one changed role, a (mocked) new warning. */
export function descriptionPreview(overrides: Partial<EditPreview> = {}): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0001",
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    changes: {
      added: [],
      removed: [],
      changed: [
        {
          key: "role:vertrieb.aussendienst",
          kind: "role",
          fields: [{ type: "value", path: ["description"], after: "Kundenbesuche vor Ort" }],
        },
      ],
    },
    renamedKeys: {},
    introduced: [SHADOW_IT],
    resolved: [],
    names: {
      "role:vertrieb.aussendienst": "Außendienst",
      "element:einkauf.lieferantenbewertung": "Lieferantenbewertung.xlsx",
      "org:einkauf": "Einkauf",
    },
    parents: {},
    steps: {},
    summaries: [
      {
        op: "setDescription",
        params: { element: "role:vertrieb.aussendienst", description: "Kundenbesuche vor Ort" },
      },
    ],
    canSubmit: true,
    ...overrides,
  };
}

export const DATA_FLOW_INTERFACE = "interface:vertrieb.angebot_crm_erp";
export const DATA_FLOW_NAME = "Angebot CRM → ERP";

/** The example's Medienbruch: the quote is re-typed from the CRM into the ERP. */
export async function medienbruch(): Promise<Diagnostic> {
  const { diagnostics } = await exampleCompiled();
  const found = diagnostics.find((diagnostic) => diagnostic.code === "C4V-PR-003");
  if (found === undefined) throw new Error("the example has no C4V-PR-003");
  return found;
}

export function dataFlowOperation(protocol?: string): AddLocalInterface {
  return {
    op: "addLocalInterface",
    department: "org:vertrieb",
    name: DATA_FLOW_NAME,
    source: "element:crm",
    target: "element:erp",
    carries: ["data:angebot"],
    ...(protocol === undefined ? {} : { protocol }),
  };
}

export const LOCAL_INTERFACE: Diagnostic = {
  code: "C4V-LOC-001",
  severity: "warning",
  params: { element: DATA_FLOW_INTERFACE, department: "org:vertrieb" },
  target: DATA_FLOW_INTERFACE,
};

export const MANUAL_INTERFACE: Diagnostic = {
  code: "C4V-IF-002",
  severity: "info",
  params: { interface: DATA_FLOW_INTERFACE },
  target: DATA_FLOW_INTERFACE,
};

/**
 * The plan of `dataFlowOperation(protocol)` as the server makes it: a new local interface (C4V-LOC-001);
 * a manual one is also C4V-IF-002 and keeps the Medienbruch (diagnosticsDelta ignores its new
 * `manualInterfaces` hint), any other resolves it.
 */
export async function dataFlowPreview(protocol: string | undefined): Promise<EditPreview> {
  const manual = protocol === "manual";
  return {
    baseCommit: BASE_COMMIT,
    planHash: `planhash-${protocol ?? "none"}`,
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    changes: { added: [{ key: DATA_FLOW_INTERFACE, kind: "interface" }], removed: [], changed: [] },
    renamedKeys: {},
    introduced: manual ? [LOCAL_INTERFACE, MANUAL_INTERFACE] : [LOCAL_INTERFACE],
    resolved: manual ? [] : [await medienbruch()],
    names: {
      [DATA_FLOW_INTERFACE]: DATA_FLOW_NAME,
      "element:crm": "CRM",
      "element:erp": "ERP",
      "org:vertrieb": "Vertrieb",
    },
    parents: {},
    steps: {},
    summaries: [
      {
        op: "addLocalInterface",
        params: {
          name: DATA_FLOW_NAME,
          source: "element:crm",
          target: "element:erp",
          ...(protocol === undefined ? {} : { protocol }),
        },
      },
    ],
    canSubmit: true,
  };
}
