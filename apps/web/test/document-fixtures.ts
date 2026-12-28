// One small company with documents of every kind, and a server that answers for them: shared by the tests of the documents'
// pages where something fails, is missing or changes meanwhile (#633).
import type { DocumentTextResponse } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { type ApiRequest, json } from "./helpers";

export const DOCUMENT_COMMIT = "6".repeat(40);
export const BESTELLEN = "document:einkauf.bestellen";

export const DOCUMENT_TEXTS = new Map([
  ["departments/einkauf/bestellen.md", "Maske öffnen.\n"],
  ["departments/einkauf/weg.md", "Fax einlegen.\n"],
  ["departments/einkauf/pruefung.md", "Menge prüfen.\n"],
  ["catalog/stoerungen.md", "Neu starten.\n"],
]);
export const DOCUMENT_FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  category erp\n}\n'],
  [
    "catalog/documents.c4v",
    'document stoerungen "Störungen" {\n  kind system_guide\n  file "stoerungen.md"\n  describes erp\n}\n',
  ],
  [
    "departments/einkauf/einkauf.c4v",
    `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  process p2p "Purchase-to-Pay" {
    step bestellen "Bestellung anlegen" { role einkaeufer  system erp }
    step pruefen "Bestellung prüfen" { role einkaeufer  system erp }
  }
  document bestellen "Bestellen im ERP" {
    kind work_instruction
    file "bestellen.md"
    describes p2p step "bestellen"
  }
  document weg "Bestellen per Fax" {
    kind work_instruction
    file "weg.md"
    describes p2p step "faxen"
  }
  document pruefung "Prüfung der Menge" {
    kind test_case
    file "pruefung.md"
    describes p2p step "pruefen"
  }
  document extern "Einkaufsbedingungen" {
    kind work_instruction
    url "https://dms.example/a/1"
    describes p2p
  }
  document unsicher "Alte Ablage" {
    kind work_instruction
    url "javascript:alert(1)"
    describes p2p
  }
}
department lager "Lager" {
  process einlagern "Einlagern" {
    step buchen "Buchen" { manual }
  }
}
`,
  ],
]);
export const documentResult = await compile(
  DOCUMENT_FILES,
  [...DOCUMENT_TEXTS].map(([path, text]) => documentFileOf(path, text)),
);

/** What `renderApp` serves of it. */
export const DOCUMENT_WORKSPACE = {
  result: documentResult,
  files: DOCUMENT_FILES,
  commit: DOCUMENT_COMMIT,
  documents: DOCUMENT_TEXTS,
};

/** The server's answer for a text that is approved and still holds. */
export function textAnswer(
  key: string,
  more: Partial<DocumentTextResponse> = {},
): DocumentTextResponse {
  return {
    document: key as DocumentTextResponse["document"],
    commit: DOCUMENT_COMMIT,
    text:
      DOCUMENT_TEXTS.get(`departments/${key.replace(/^document:(.+)\.(.+)$/, "$1/$2")}.md`) ?? null,
    pictures: [],
    approval: {
      state: "approved",
      person: "Kai Keyuser",
      at: "2026-12-12T09:00:00.000Z",
      commit: DOCUMENT_COMMIT,
      channel: "rest",
    },
    target: null,
    basis: [],
    standing: {
      changes: [],
      confirmation: null,
      comparable: true,
      noKeyUser: false,
      confirm: null,
    },
    ...more,
  };
}

export const failed = () => json(500, { code: "internal_error", message: "" });

/**
 * The routes of the documents. `text` answers for a text at a ref instead of {@link textAnswer} where it gives an answer;
 * `asked` gets each text asked for, as „ref key“.
 */
export function documentRoutes(
  options: {
    readonly text?: (ref: string, key: string) => Response | undefined;
    readonly asked?: string[];
  } = {},
) {
  return ({ method, url }: ApiRequest): Response | undefined => {
    const { pathname } = new URL(url, "http://localhost");
    const path = decodeURIComponent(pathname);
    if (path.endsWith("/documents/states")) {
      return json(200, { commit: DOCUMENT_COMMIT, documents: [] });
    }
    if (method !== "GET") return undefined;
    if (path.startsWith("/api/v1/documents/")) return json(200, { main: null, scenario: null });
    const [, ref = "", key = "", rest] =
      /^\/api\/v1\/refs\/(.+)\/documents\/([^/]+)(\/.+)?$/.exec(path) ?? [];
    if (key === "") return undefined;
    if (rest === "/versions") return json(200, { document: key, versions: [], complete: true });
    if (rest !== undefined) return undefined;
    options.asked?.push(`${ref} ${key}`);
    return options.text?.(ref, key) ?? json(200, textAnswer(key));
  };
}
