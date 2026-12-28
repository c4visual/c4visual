import { compile } from "@c4visual/engine";
import { type DocumentKey, documentChanges, documentFacts, type OrgKey } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  DOCUMENT_DRAFT_MAX_STEPS,
  type DocumentDraftPlace,
  documentDraftContext,
  documentDraftJson,
} from "../src";
import { readDemoCompany } from "./helpers";

// What the AI reads of the model for one document (#577): names, not keys, the same bytes for the same version.

const EINKAUF = "org:einkauf" as OrgKey;
const filesWith = (change: { system?: string; steps?: string } = {}) =>
  new Map<string, string>([
    ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }'],
    ["catalog/organization.c4v", 'company muster "Muster GmbH" {}'],
    [
      "catalog/systems.c4v",
      `system erp "ERP Alt" {
  description "Das alte ERP."
  owner einkauf
  properties { lifecycle "end_of_life" }
}
system neu "ERP Neu" { owner einkauf }
interface bestell_edi erp -> neu "Bestell-EDI" {
  protocol edi
  carries bestellung
}`,
    ],
    ["catalog/data.c4v", 'transactionData bestellung "Bestellung" { origin erp }'],
    [
      "departments/einkauf/einkauf.c4v",
      `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer"
  process bedarf "Bedarf melden" { triggers p2p }
  process p2p "Beschaffung" {
    description "Vom Bedarf zur Rechnung."
    step pruefen "Bedarf prüfen" { role einkaeufer manual }
    step bestellen "Bestellen" { role einkaeufer system ${change.system ?? "erp"} writes bestellung via bestell_edi }
${change.steps ?? ""}
  }
  document anleitung "Bestellen im ERP" { describes p2p step "bestellen" file "anleitung.md" }
}`,
    ],
    ["departments/einkauf/anleitung.md", "# Bestellen\n"],
  ]);
const place = (...describes: DocumentDraftPlace["describes"]): DocumentDraftPlace => ({
  department: EINKAUF,
  describes,
});

describe("documentDraftContext", () => {
  test("a step: its whole process in order, in words, with the step marked", async () => {
    const compiled = await compile(filesWith());
    const context = documentDraftContext(
      compiled,
      place({ target: "process:p2p", step: "bestellen" }),
    );
    expect(context).toEqual({
      processes: [
        {
          name: "Beschaffung",
          department: "Einkauf",
          description: "Vom Bedarf zur Rechnung.",
          before: ["Bedarf melden"],
          steps: [
            { id: "pruefen", name: "Bedarf prüfen", performedBy: "Einkäufer", manual: true },
            {
              id: "bestellen",
              name: "Bestellen",
              described: true,
              performedBy: "Einkäufer",
              system: "ERP Alt",
              writes: ["Bestellung"],
              via: ["Bestell-EDI"],
            },
          ],
        },
      ],
    });
    const again = documentDraftContext(
      await compile(filesWith()),
      place({ target: "process:p2p", step: "bestellen" }),
    );
    expect(documentDraftJson(again)).toBe(documentDraftJson(context));
  });

  test("a system and an interface of the catalog", async () => {
    const compiled = await compile(filesWith());
    expect(
      documentDraftContext(compiled, {
        describes: [{ target: "interface:bestell_edi" }, { target: "element:erp" }],
      }),
    ).toEqual({
      elements: [
        {
          name: "ERP Alt",
          kind: "system",
          description: "Das alte ERP.",
          lifecycle: "end_of_life",
        },
        { name: "Bestell-EDI", kind: "interface", from: "ERP Alt", to: "ERP Neu" },
      ],
    });
  });

  test("what changed since the approval, before and after", async () => {
    const before = await compile(filesWith());
    const after = await compile(filesWith({ system: "neu" }));
    const document = after.model.elements["document:einkauf.anleitung" as DocumentKey];
    if (document?.kind !== "document") throw new Error("no document");
    const changes = documentChanges(
      after.model,
      after.stepSequences,
      document,
      documentFacts(before.model, before.stepSequences, document),
    );
    expect(documentDraftContext(after, document, changes).changesSinceApproval).toEqual([
      {
        about: "Bestellen",
        state: "changed",
        facts: [{ fact: "system", before: ["ERP Alt"], after: ["ERP Neu"] }],
      },
    ]);
  });

  test("a large process is cut, never by the step the text is about", async () => {
    const steps = Array.from(
      { length: DOCUMENT_DRAFT_MAX_STEPS + 20 },
      (_, index) => `    step s${index} "Schritt ${index}" { manual }`,
    ).join("\n");
    const compiled = await compile(filesWith({ steps }));
    const last = `s${DOCUMENT_DRAFT_MAX_STEPS + 19}`;
    const [process] =
      documentDraftContext(compiled, place({ target: "process:p2p", step: last })).processes ?? [];
    expect(process?.steps).toHaveLength(DOCUMENT_DRAFT_MAX_STEPS);
    expect(process?.steps.at(-1)).toMatchObject({ id: last, described: true });
    expect(process?.stepsLeftOut).toBe(22);
  });

  test("a task that is only drawn is a step as well, at its place in the drawing", async () => {
    const compiled = await compile(filesWith());
    const [process] =
      documentDraftContext(
        {
          ...compiled,
          stepSequences: {
            "process:p2p": {
              order: ["bestellen", "ablegen", "pruefen"],
              tasks: { ablegen: "Beleg ablegen" },
            },
          },
        },
        place({ target: "process:p2p", step: "ablegen" }),
      ).processes ?? [];
    expect(process?.steps.map(({ id, name, described }) => [id, name, described])).toEqual([
      ["bestellen", "Bestellen", undefined],
      ["ablegen", "Beleg ablegen", true],
      ["pruefen", "Bedarf prüfen", undefined],
    ]);
  });

  test("a step without a name of its own is called as it is drawn", async () => {
    const compiled = await compile(readDemoCompany());
    const unnamed = Object.values(compiled.model.elements).flatMap((element) =>
      element.kind !== "process"
        ? []
        : (
            documentDraftContext(compiled, {
              department: element.department,
              describes: [{ target: element.key }],
            }).processes ?? []
          ).flatMap(({ steps }) => steps.filter(({ id, name }) => id === name)),
    );
    expect(unnamed).toEqual([]);
  });

  test("another department's process and what is not there are left out", async () => {
    const compiled = await compile(filesWith());
    expect(
      documentDraftContext(compiled, {
        department: "org:vertrieb" as OrgKey,
        describes: [{ target: "process:p2p" }],
      }),
    ).toEqual({});
  });
});
