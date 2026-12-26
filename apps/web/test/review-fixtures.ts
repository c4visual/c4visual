// Fixtures for the diagnostics list and the upload dialog: a tiny compiled model, diagnostics of
// several severities, an upload preview, and a mocked API for the per-ref and upload routes.
import type { CommitUploadResponse, ProposalSummary, UploadPreview } from "@c4visual/api-contract";
import type { CompanyModel, Diagnostic } from "@c4visual/model";
import { type ApiRequest, apiErrorResponse, json } from "./helpers";

export const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
export const NEW_COMMIT = "89abcdef0123456789abcdef0123456789abcdef";

function element(kind: string, key: string, name: string, extra: object = {}) {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  const provenance = { file: "catalog/test.c4v", range, selectionRange: range, local: false };
  const id = key.split(/[:.]/).at(-1);
  return { kind, key, id, name, tags: [], properties: {}, provenance, ...extra };
}

/**
 * The parts of a compiled model the pages read (kind, key, name, process steps). Real models carry
 * provenance and more; the API schema checks only the shape.
 */
export const MODEL = {
  elements: {
    "capability:qualitaetspruefung": element(
      "capability",
      "capability:qualitaetspruefung",
      "Qualitätsprüfung",
    ),
    "data:angebot": element("transactionData", "data:angebot", "Angebot"),
    "element:crm": element("system", "element:crm", "CRM"),
    "element:einkauf.lieferantenbewertung": element(
      "system",
      "element:einkauf.lieferantenbewertung",
      "Lieferantenbewertung.xlsx",
    ),
    "element:erp": element("system", "element:erp", "ERP"),
    "org:einkauf": element("department", "org:einkauf", "Einkauf"),
    "org:muster": element("company", "org:muster", "Muster Fertigung"),
    "org:vertrieb": element("department", "org:vertrieb", "Vertrieb"),
    "process:o2c": element("process", "process:o2c", "Order-to-Cash", {
      department: "org:vertrieb",
      steps: [
        { id: "Task_Angebot", name: "Angebot erstellen" },
        { id: "Task_Auftrag", name: "Auftrag erfassen" },
      ],
    }),
  },
} as unknown as CompanyModel;

function at(file: string, line: number) {
  return {
    file,
    range: { start: { line: line - 1, character: 2 }, end: { line: line - 1, character: 12 } },
  };
}

export const REF_ERROR: Diagnostic = {
  code: "C4V-REF-001",
  severity: "error",
  params: { reference: "erp.vertreib", suggestion: "erp.vertrieb" },
  target: "element:crm",
  source: at("departments/vertrieb/vertrieb.c4v", 11),
};

export const MEDIENBRUCH: Diagnostic = {
  code: "C4V-PR-003",
  severity: "warning",
  params: {
    process: "process:o2c",
    data: "data:angebot",
    fromStep: "Task_Angebot",
    fromSystem: "element:crm",
    toStep: "Task_Auftrag",
    toSystem: "element:erp",
  },
  target: "process:o2c",
  source: at("departments/vertrieb/vertrieb.c4v", 34),
};

export const SHADOW_IT: Diagnostic = {
  code: "C4V-LOC-001",
  severity: "warning",
  params: { element: "element:einkauf.lieferantenbewertung", department: "org:einkauf" },
  target: "element:einkauf.lieferantenbewertung",
  source: at("departments/einkauf/einkauf.c4v", 20),
};

export const GAP: Diagnostic = {
  code: "C4V-CAP-001",
  severity: "info",
  params: { capability: "capability:qualitaetspruefung" },
  target: "capability:qualitaetspruefung",
  source: at("catalog/capabilities.c4v", 12),
};

export const NO_COMPANY: Diagnostic = {
  code: "C4V-ORG-002",
  severity: "info",
  params: { companies: 0 },
};

export const DIAGNOSTICS: readonly Diagnostic[] = [
  NO_COMPANY,
  GAP,
  SHADOW_IT,
  REF_ERROR,
  MEDIENBRUCH,
];

/** What the server answers for `?department=org:vertrieb`. */
export const VERTRIEB_DIAGNOSTICS: readonly Diagnostic[] = [REF_ERROR, MEDIENBRUCH];

/** The steps of `process:o2c` as a preview names them (`UploadPreview.steps`). */
const O2C_STEPS = {
  "process:o2c": { Task_Angebot: "Angebot erstellen", Task_Auftrag: "Auftrag erfassen" },
} as const;

/**
 * A staged upload's preview. Unless `overrides` say otherwise, every finding is new (the branch
 * had none): `delta.introduced` is `diagnostics`, `introduced` its errors.
 */
export function uploadPreview(overrides: Partial<UploadPreview> = {}): UploadPreview {
  const diagnostics = overrides.diagnostics ?? [MEDIENBRUCH];
  const delta = overrides.delta ?? { introduced: diagnostics, resolved: [] };
  return {
    id: "upload-0001",
    ref: "main",
    baseCommit: BASE_COMMIT,
    expiresAt: "2026-11-05T12:30:00.000Z",
    files: [
      { path: "departments/vertrieb/order-to-cash.bpmn", change: "unchanged" },
      { path: "departments/vertrieb/vertrieb.c4v", change: "modified" },
    ],
    ignored: [],
    diagnostics,
    introduced: delta.introduced.filter((diagnostic) => diagnostic.severity === "error"),
    delta,
    elements: { added: ["element:vertrieb.messeleads"], removed: [], changed: ["process:o2c"] },
    diff: {
      added: [{ key: "element:vertrieb.messeleads", kind: "system", department: "org:vertrieb" }],
      removed: [],
      changed: [
        {
          key: "process:o2c",
          kind: "process",
          department: "org:vertrieb",
          fields: [
            {
              type: "value",
              path: ["steps", "Task_Angebot", "system"],
              before: "element:erp",
              after: "element:crm",
            },
          ],
        },
      ],
    },
    // What the server names: the diff and the Medienbruch's target and key params.
    names: {
      "data:angebot": "Angebot",
      "element:crm": "CRM",
      "element:erp": "ERP",
      "element:vertrieb.messeleads": "Messeleads",
      "process:o2c": "Order-to-Cash",
    },
    parents: {},
    steps: O2C_STEPS,
    canCommit: true,
    ...overrides,
  };
}

/**
 * A first upload into an empty `main` (no commit, so the web app has no model): every element is
 * new, and the preview names all of them, the ERP's PPS module with its parent.
 */
export function firstUploadPreview(): UploadPreview {
  const names = {
    "capability:qualitaetspruefung": "Qualitätsprüfung",
    "data:angebot": "Angebot",
    "element:crm": "CRM",
    "element:einkauf.lieferantenbewertung": "Lieferantenbewertung.xlsx",
    "element:erp": "ERP",
    "element:erp.pps": "Produktionsplanung",
    "org:einkauf": "Einkauf",
    "org:muster": "Muster Fertigung",
    "org:vertrieb": "Vertrieb",
    "process:o2c": "Order-to-Cash",
  } as const;
  return uploadPreview({
    baseCommit: null,
    files: [
      { path: "c4visual.json", change: "added" },
      { path: "catalog/systems.c4v", change: "added" },
      { path: "departments/vertrieb/vertrieb.c4v", change: "added" },
    ],
    ignored: ["README.md"],
    diagnostics: [GAP, SHADOW_IT, MEDIENBRUCH],
    elements: { added: Object.keys(names) as (keyof typeof names)[], removed: [], changed: [] },
    diff: {
      added: [
        { key: "capability:qualitaetspruefung", kind: "capability" },
        { key: "data:angebot", kind: "transactionData" },
        { key: "element:crm", kind: "system" },
        { key: "element:einkauf.lieferantenbewertung", kind: "system", department: "org:einkauf" },
        { key: "element:erp", kind: "system" },
        { key: "element:erp.pps", kind: "module" },
        { key: "org:einkauf", kind: "department", department: "org:einkauf" },
        { key: "org:muster", kind: "company" },
        { key: "org:vertrieb", kind: "department", department: "org:vertrieb" },
        { key: "process:o2c", kind: "process", department: "org:vertrieb" },
      ],
      removed: [],
      changed: [],
    },
    names,
    parents: { "element:erp.pps": "element:erp" },
    steps: O2C_STEPS,
  });
}

export const COMMITTED: CommitUploadResponse = {
  ref: "main",
  commit: NEW_COMMIT,
  parent: BASE_COMMIT,
};

/** The answer of the propose route: proposal #14 of Dirk on `main`, from an upload. */
export function proposedUpload(overrides: Partial<ProposalSummary> = {}): ProposalSummary {
  return {
    number: 14,
    ref: "proposal/14",
    title: "Vertriebsinnendienst: 14 Personen",
    status: "open",
    origin: "upload",
    target: "main",
    departments: ["org:vertrieb"],
    touchesCatalog: false,
    createdBy: { id: "u-dirk", displayName: "Dirk Mertens" },
    createdAt: "2026-11-05T12:10:00.000Z",
    updatedAt: "2026-11-05T12:10:00.000Z",
    head: NEW_COMMIT,
    base: BASE_COMMIT,
    stale: false,
    commentCount: 0,
    ...overrides,
  };
}

export interface ReviewApiOptions {
  /** Diagnostics at the ref, or a status to fail with (404 → `ref_not_found`). */
  readonly diagnostics?: readonly Diagnostic[] | number;
  /** Answer for `?department=…`; default: `VERTRIEB_DIAGNOSTICS` for `org:vertrieb`. */
  readonly departmentDiagnostics?: (department: string) => readonly Diagnostic[];
  /** The model at the ref, or a status to fail with. */
  readonly model?: CompanyModel | number;
  /** Answer of the stage route; default: `uploadPreview()`. */
  readonly stage?: (body: unknown, call: number) => Response;
  /** Answer of the commit route; default: `COMMITTED`. */
  readonly commit?: (uploadId: string, body: unknown) => Response;
  /** Answer of the propose route; default: `proposedUpload()` (201). */
  readonly propose?: (uploadId: string, body: unknown, ref: string) => Response;
}

/** `ApiFixture.routes` for the model, diagnostics and upload routes of `main` and other refs. */
export function reviewRoutes(options: ReviewApiOptions = {}) {
  let stages = 0;
  return (request: ApiRequest): Response | undefined => {
    const url = new URL(request.url, "http://localhost");
    const match =
      /^\/api\/v1\/refs\/([^/]+)\/(model|diagnostics|uploads)(?:\/([^/]+)\/(commit|propose))?$/.exec(
        url.pathname,
      );
    if (match === null) return undefined;
    const [, ref = "", route, uploadId, step] = match;
    const fail = (status: number) =>
      apiErrorResponse(status, status === 404 ? "ref_not_found" : "internal_error");
    if (request.method === "GET" && route === "model") {
      const model = options.model ?? MODEL;
      return typeof model === "number"
        ? fail(model)
        : json(200, { commit: BASE_COMMIT, model, stepSequences: {}, bpmnCoverage: [] });
    }
    if (request.method === "GET" && route === "diagnostics") {
      const diagnostics = options.diagnostics ?? DIAGNOSTICS;
      if (typeof diagnostics === "number") return fail(diagnostics);
      const department = url.searchParams.get("department");
      const answer =
        department === null
          ? diagnostics
          : (options.departmentDiagnostics?.(department) ??
            (department === "org:vertrieb" ? VERTRIEB_DIAGNOSTICS : []));
      return json(200, { commit: BASE_COMMIT, diagnostics: answer });
    }
    if (request.method === "POST" && route === "uploads" && uploadId === undefined) {
      stages += 1;
      return (
        options.stage?.(request.body, stages) ??
        json(201, uploadPreview({ ref: decodeURIComponent(ref) }))
      );
    }
    if (request.method === "POST" && route === "uploads" && step === "propose" && uploadId) {
      return (
        options.propose?.(uploadId, request.body, decodeURIComponent(ref)) ??
        json(201, proposedUpload())
      );
    }
    if (request.method === "POST" && route === "uploads" && uploadId !== undefined) {
      return options.commit?.(uploadId, request.body) ?? json(200, COMMITTED);
    }
    return undefined;
  };
}
