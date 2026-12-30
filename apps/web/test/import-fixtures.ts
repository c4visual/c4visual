// The import dialog's server answers: the sample spreadsheet's preview as the server
// would plan it on main, its commit and proposal, and a mocked API for the import routes beside
// the per-ref routes of `reviewRoutes`.
import type {
  CommitImportResponse,
  ImportPreview,
  ImportRowPreview,
  ProposalSummary,
} from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { descriptionPreview } from "./edit-fixtures";
import { type ApiRequest, apiErrorResponse, json } from "./helpers";
import { BASE_COMMIT, NEW_COMMIT, proposedUpload, reviewRoutes } from "./review-fixtures";

function row(
  overrides: Partial<ImportRowPreview> & Pick<ImportRowPreview, "row">,
): ImportRowPreview {
  return {
    sheet: "Systeme",
    kind: "systems",
    action: "new",
    excluded: false,
    changes: [],
    issues: [],
    infos: [],
    operations: 0,
    ...overrides,
  };
}

/**
 * The sample "systeme.xlsx" on main: sheet Systeme with a new MES (Neu), the ERP's vendor changed
 * (Ändern), the CRM as it is (Unverändert) and a row naming an unknown site (Übersprungen); sheet
 * Schnittstellen with an interface whose source is unknown (Übersprungen). 3 operations.
 */
export const SAMPLE_ROWS: readonly ImportRowPreview[] = [
  row({
    row: 2,
    element: "element:mes",
    name: "MES",
    action: "new",
    changes: [{ field: "vendor", column: "Hersteller", new: "MPDV" }],
    operations: 2,
  }),
  row({
    row: 3,
    element: "element:erp",
    name: "ERP",
    action: "changed",
    changes: [{ field: "vendor", column: "Hersteller", old: "SAP", new: "proALPHA" }],
    operations: 1,
  }),
  row({ row: 4, element: "element:crm", name: "CRM", action: "unchanged" }),
  row({
    row: 5,
    name: "Leitstand",
    action: "skipped",
    issues: [
      {
        code: "unknown_reference",
        sheet: "Systeme",
        row: 5,
        column: "Werke",
        params: { value: "Werk A" },
      },
    ],
  }),
  row({
    sheet: "Schnittstellen",
    kind: "interfaces",
    row: 2,
    name: "Aufträge MES",
    action: "skipped",
    issues: [
      {
        code: "unknown_reference",
        sheet: "Schnittstellen",
        row: 2,
        column: "Quelle",
        params: { value: "XYZ" },
      },
    ],
  }),
];

/**
 * A row two planners refused (`planner_failed`): an ID another element has, and an interface
 * whose system is gone; the reasons read from `edit.errors.invalid.*`.
 */
export const PLANNER_FAILED_ROW: ImportRowPreview = row({
  row: 6,
  name: "CAD",
  action: "skipped",
  issues: [
    {
      code: "planner_failed",
      sheet: "Systeme",
      row: 6,
      column: "ID",
      params: { op: "addSystem", reason: "id_taken", id: "cad" },
    },
    {
      code: "planner_failed",
      sheet: "Systeme",
      row: 6,
      column: "Name",
      params: { op: "setProperty", reason: "not_found", element: "element:alt_cad" },
    },
  ],
});

export function importPreview(overrides: Partial<ImportPreview> = {}): ImportPreview {
  return {
    format: "xlsx",
    baseCommit: BASE_COMMIT,
    sheets: [
      { name: "Systeme", kind: "systems", rows: 4 },
      { name: "Schnittstellen", kind: "interfaces", rows: 1 },
    ],
    rows: [...SAMPLE_ROWS],
    infos: [],
    operations: 3,
    maxOperations: 500,
    plan: descriptionPreview({
      planHash: "importhash-0001",
      files: [{ path: "catalog/systems.c4v", change: "modified" }],
      introduced: [],
    }),
    canSubmit: true,
    ...overrides,
  };
}

/** A CSV file of interfaces, as its first preview (without `content`) reads it. */
export function csvPreview(): ImportPreview {
  return importPreview({
    format: "csv",
    csv: { delimiter: ";", encoding: "utf-8" },
    sheets: [{ name: "schnittstellen", kind: "interfaces", rows: 1 }],
    rows: [{ ...SAMPLE_ROWS[4], sheet: "schnittstellen" } as ImportRowPreview],
    operations: 0,
    plan: null,
    canSubmit: false,
  });
}

export const IMPORT_COMMITTED: CommitImportResponse = {
  ref: "main",
  commit: NEW_COMMIT,
  parent: BASE_COMMIT,
  operations: 3,
};

export function importProposal(): ProposalSummary {
  return proposedUpload({
    number: 21,
    ref: "proposal/21",
    title: "Import aus systeme.xlsx",
    origin: "import",
    touchesCatalog: true,
    departments: [],
  });
}

/**
 * A raw schema export as a CSV file: `INFORMATION_SCHEMA` columns without a System
 * column, so each kept row is skipped for its missing system until the request names one; two
 * rows without "Bildet ab" and without a key are counted (`unmapped_rows`).
 */
export function schemaExportPreview(system: boolean): ImportPreview {
  const sheet = "spalten";
  const column = (line: number, name: string, element: string): ImportRowPreview =>
    system
      ? row({ sheet, kind: "tables", row: line, name, element: `schema:${element}`, operations: 1 })
      : row({
          sheet,
          kind: "tables",
          row: line,
          name,
          action: "skipped",
          issues: [{ code: "missing_required", sheet, row: line, column: "System", params: {} }],
        });
  return importPreview({
    format: "csv",
    csv: { delimiter: ";", encoding: "utf-8" },
    sheets: [{ name: sheet, kind: "tables", rows: 2 }],
    rows: [
      column(2, "RECHNUNGSKOPF.RECHNUNG_NR", "erp_dbo.rechnungskopf.nummer"),
      column(3, "RECHNUNGSKOPF.KUNDEN_NR", "erp_dbo.rechnungskopf.kunden_nr"),
    ],
    infos: [{ code: "unmapped_rows", sheet, params: { count: 2 } }],
    operations: system ? 2 : 0,
    plan: system
      ? descriptionPreview({
          planHash: "importhash-0002",
          files: [{ path: "catalog/schemas/erp.c4v", change: "added" }],
          introduced: [],
        })
      : null,
    canSubmit: system,
  });
}

/**
 * A model with a container and a department's local tool: what the tables sheet's
 * system select offers, with the provenance it reads.
 */
export const SCHEMA_MODEL = (() => {
  const element = (kind: string, key: string, name: string, extra: object = {}) => ({
    kind,
    key,
    id: key.split(/[:.]/).at(-1),
    name,
    tags: [],
    properties: {},
    provenance: { local: false },
    ...extra,
  });
  return {
    elements: {
      "element:crm": element("system", "element:crm", "CRM"),
      "element:einkauf.lieferantenbewertung": element(
        "system",
        "element:einkauf.lieferantenbewertung",
        "Lieferantenbewertung.xlsx",
        { provenance: { local: true, department: "org:einkauf" } },
      ),
      "element:erp": element("system", "element:erp", "ERP"),
      "element:erp.db": element("container", "element:erp.db", "ERP-Datenbank", {
        parent: "element:erp",
      }),
      "element:erp.vertrieb": element("module", "element:erp.vertrieb", "Vertrieb", {
        parent: "element:erp",
      }),
      "org:einkauf": element("department", "org:einkauf", "Einkauf"),
      "org:muster": element("company", "org:muster", "Muster Fertigung"),
    },
  } as unknown as CompanyModel;
})();

export interface ImportApiOptions {
  /**
   * Answer of `previewImport` (call counts from 1); default: `importPreview()`. A promise holds
   * the answer, as a busy server does.
   */
  readonly preview?: (body: unknown, call: number) => Response | Promise<Response>;
  /** Answer of `commitImport`; default: `IMPORT_COMMITTED`. */
  readonly commit?: (body: unknown) => Response;
  /** Answer of `proposeImport`; default: `importProposal()` (201). */
  readonly propose?: (body: unknown) => Response;
  /** Answer of `requestOutcome`, for a save whose answer got lost; default: 404. */
  readonly outcome?: () => Response;
  /** The model at the ref; default: `reviewRoutes`' `MODEL`. */
  readonly model?: CompanyModel;
}

/**
 * A request to an import route: its name and parsed body. `localPreview` and `localPropose` are a
 * department's import of local tools.
 */
export interface ImportCall {
  readonly route: "preview" | "commit" | "propose" | "localPreview" | "localPropose";
  readonly ref: string;
  readonly body: unknown;
}

/**
 * `ApiFixture.routes` for the import routes of any ref, then `reviewRoutes` (model, diagnostics,
 * uploads). `calls` lists every import request in order. A department's import answers as
 * the catalog import's preview and proposal do.
 */
export function importRoutes(options: ImportApiOptions = {}) {
  const calls: ImportCall[] = [];
  const review = reviewRoutes(options.model === undefined ? {} : { model: options.model });
  const routes = (request: ApiRequest): Response | Promise<Response> | undefined => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname.startsWith("/api/v1/requests/"))
      return options.outcome?.() ?? apiErrorResponse(404, "not_found");
    const match = /^\/api\/v1\/refs\/([^/]+)\/import(\/local)?(\/preview|\/proposals)?$/.exec(
      url.pathname,
    );
    if (match === null || request.method !== "POST") return review(request);
    const ref = decodeURIComponent(match[1] ?? "");
    const local = match[2] !== undefined;
    const kind =
      match[3] === "/preview" ? "preview" : match[3] === "/proposals" ? "propose" : "commit";
    const route: ImportCall["route"] = !local
      ? kind
      : kind === "preview"
        ? "localPreview"
        : "localPropose";
    calls.push({ route, ref, body: request.body });
    if (kind === "preview") {
      const count = calls.filter((call) => call.route === route).length;
      return options.preview?.(request.body, count) ?? json(200, importPreview());
    }
    if (route === "commit") return options.commit?.(request.body) ?? json(200, IMPORT_COMMITTED);
    return options.propose?.(request.body) ?? json(201, importProposal());
  };
  return { routes, calls };
}
