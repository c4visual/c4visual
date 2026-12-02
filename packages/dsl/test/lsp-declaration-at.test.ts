import { replaceIndices } from "langium/test";
import { describe, expect, test } from "vitest";
import { createWorkspaceSession, workspaceDocumentUri } from "../src/index.js";
import {
  createC4visualLspServices,
  type DeclarationAt,
  declarationAt,
  referenceAt,
} from "../src/lsp/index.js";

// `c4v/declarationAt` (editor-live-preview): the innermost keyed declaration around a position,
// which picks the editor's preview.

const SYSTEMS = `system <|>erp "ERP" {
  owner it
  module pps "PPS" {
    supports <|>planung
  }<|>
  container app "App" {
    component api "API" {
      technology "<|>REST"
    }
  }
}
<|>
system crm "CRM" {}
`;

const INTERFACES = `// <|>Angebote
interface crm_erp_angebot crm -> erp "Angebote" {
  protocol <|>rest
}
`;

const VERTRIEB = `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {<|>}
  process o2c "Order-to-Cash" {
    step "Task_<|>check" "Prüfen" {
      system erp
    }
  }
  local system <|>tabelle "Tabelle" {}
}
`;

const MASTERDATA = `masterData kunde "Kunde" {
  group <|>vertrieb "Vertriebsdaten" {
    leading crm
  }
}
`;

/** The declarations at every `<|>` of each file, as `key kind`, or `-` where there is none. */
async function declarationsAt(files: Readonly<Record<string, string>>) {
  const services = createC4visualLspServices();
  const texts = new Map<string, string>();
  const markers = new Map<string, number[]>();
  for (const [file, marked] of Object.entries(files)) {
    const { output, indices } = replaceIndices({ text: marked });
    texts.set(file, output);
    markers.set(file, indices);
  }
  await createWorkspaceSession({ shared: services.shared }).load(texts);
  const result: Record<string, string[]> = {};
  for (const [file, offsets] of markers) {
    const document = services.shared.workspace.LangiumDocuments.getDocument(
      workspaceDocumentUri(file),
    );
    if (document === undefined) throw new Error(`no document ${file}`);
    result[file] = offsets.map((offset) => {
      const found: DeclarationAt | undefined = declarationAt(document, offset);
      return found === undefined ? "-" : `${found.key} ${found.kind}`;
    });
  }
  return result;
}

describe("declarationAt", () => {
  test("the innermost keyed declaration around the cursor, by key and keyword", async () => {
    expect(
      await declarationsAt({
        "catalog/systems.c4v": SYSTEMS,
        "catalog/interfaces.c4v": INTERFACES,
        "catalog/masterdata.c4v": MASTERDATA,
        "departments/vertrieb/vertrieb.c4v": VERTRIEB,
      }),
    ).toEqual({
      "catalog/systems.c4v": [
        "element:erp system",
        "element:erp.pps module",
        // Right after a closing brace the cursor still belongs to the block.
        "element:erp.pps module",
        "element:erp.app.api component",
        "-",
      ],
      "catalog/interfaces.c4v": ["-", "interface:crm_erp_angebot interface"],
      "catalog/masterdata.c4v": ["data:kunde.vertrieb group"],
      // A step has no key: its process.
      "departments/vertrieb/vertrieb.c4v": [
        "role:vertrieb.innendienst role",
        "process:o2c process",
        "element:vertrieb.tabelle system",
      ],
    });
  });

  test("the range is the declaration's whole text", async () => {
    const services = createC4visualLspServices();
    const text = 'system erp "ERP" {\n  owner it\n}\n';
    await createWorkspaceSession({ shared: services.shared }).load(
      new Map([["catalog/systems.c4v", text]]),
    );
    const document = services.shared.workspace.LangiumDocuments.getDocument(
      workspaceDocumentUri("catalog/systems.c4v"),
    );
    if (document === undefined) throw new Error("no document");
    expect(declarationAt(document, text.indexOf("owner"))).toEqual({
      key: "element:erp",
      kind: "system",
      range: { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } },
      reference: { keyword: "owner", accepts: ["department"] },
    });
  });
});

// The reference position at the cursor: the editor's „Elemente“ lists what fits there
// first. Also while the statement is being written (`by ` and nothing yet).
const KPIS = `department controlling "Controlling" {
  measure umsatz "Umsatz" {
    from rechnung.<|>betrag
    by <|>
    unit "EUR"<|>
    formula <|>
  }
  report monat "Monat" {
    system <|>
  }
  process p "P" {
    lane l {
      role <|>
    }
    step s "S" {
      system <|>
      role <|>
    }
  }
}
`;

const CATALOG = `interface i crm -> <|>erp "I" {
  protocol <|>rest
}
system erp "ERP" {
  owner <|>it
  app -> <|>db
}
schema erp_dbo "dbo" {
  system <|>erp
  table t "T" {
    column c "C" { references <|> }
  }
}
`;

describe("the reference position at the cursor", () => {
  test("its keyword and accepted kinds, also in an unfinished statement", async () => {
    const services = createC4visualLspServices();
    const files = { "departments/controlling/k.c4v": KPIS, "catalog/c.c4v": CATALOG };
    const texts = new Map<string, string>();
    const markers = new Map<string, number[]>();
    for (const [file, marked] of Object.entries(files)) {
      const { output, indices } = replaceIndices({ text: marked });
      texts.set(file, output);
      markers.set(file, indices);
    }
    await createWorkspaceSession({ shared: services.shared }).load(texts);
    const result: Record<string, string[]> = {};
    for (const [file, offsets] of markers) {
      const document = services.shared.workspace.LangiumDocuments.getDocument(
        workspaceDocumentUri(file),
      );
      if (document === undefined) throw new Error(`no document ${file}`);
      result[file] = offsets.map((offset) => {
        const reference = referenceAt(document, offset);
        return reference === undefined
          ? "-"
          : `${reference.keyword}: ${reference.accepts.join(" ")}`;
      });
    }
    expect(result).toEqual({
      "departments/controlling/k.c4v": [
        "from: field masterData transactionData",
        "by: field",
        // A literal unit is no reference; the line's keyword still names a path position.
        "unit: field",
        "formula: measure",
        "system: system",
        "role: role",
        "system: system module",
        "role: role actor department",
      ],
      "catalog/c.c4v": [
        "interface: system module container component asset actor",
        "-",
        "owner: department",
        "->: module container component",
        "system: system container",
        "references: column",
      ],
    });
  });
});

describe("a header whose target did not parse", () => {
  // Error recovery leaves an interface's or a relationship's `target` out; the header up to the
  // block is then its reference part, which is where the user is choosing the target. The block
  // is not: there each statement has its own position, or none.
  test("the declaration and the reference position at the cursor, never a thrown error", async () => {
    const services = createC4visualLspServices();
    const { output, indices } = replaceIndices({
      text:
        `interface i crm -> <|>"Name" {\n  protocol <|>rest\n  <|>\n  consumers <|>erp\n}\n` +
        `interface j crm -> <|>{\n  protocol <|>\n}\n` +
        `system erp "ERP" {\n  app -><|>\n}\n`,
    });
    await createWorkspaceSession({ shared: services.shared }).load([["catalog/c.c4v", output]]);
    const document = services.shared.workspace.LangiumDocuments.getDocument(
      workspaceDocumentUri("catalog/c.c4v"),
    );
    if (document === undefined) throw new Error("no document");
    expect(
      indices.map((offset) => {
        const found = declarationAt(document, offset);
        const reference = found?.reference;
        return [found?.key, reference?.keyword, reference?.accepts.join(" ")];
      }),
    ).toEqual([
      ["interface:i", "interface", "system module container component asset actor"],
      // In the block: `protocol` takes a value, an empty line nothing, `consumers` its kinds.
      ["interface:i", undefined, undefined],
      ["interface:i", undefined, undefined],
      ["interface:i", "consumers", "system module container asset"],
      // Without a name the parser keeps no interface: nothing, and no error.
      [undefined, undefined, undefined],
      [undefined, undefined, undefined],
      ["element:erp", "->", "module container component"],
    ]);
  });
});
