import { classifyFile, compile } from "@c4visual/engine";
import {
  affectedDocuments,
  type DocumentTargetChange,
  documentChanges,
  documentFacts,
  elementsOfKind,
  type FileSet,
} from "@c4visual/model";
import { expect, test } from "vitest";
import { applyPatch, demoFile, readDemoCompany } from "./demo-layer";
import { documentsOf } from "./helpers";

// How often a text would read „Schritt seit der Freigabe geändert“ (#571): what the documents of the demo company
// were approved for in its earlier state, against `main` and the scenario. Only the nine with a text of their own can
// have the mark; the others, which are links, are compared here as well, so that the measure has some weight.
const company: FileSet = new Map(
  [...readDemoCompany()].filter(([path]) => classifyFile(path).kind !== "ignored"),
);
const compiled = (files: FileSet) => compile(files, documentsOf(files));
const [predecessor, main, scenario] = await Promise.all([
  compiled(applyPatch(company, demoFile("predecessor.patch"))),
  compiled(company),
  compiled(applyPatch(company, demoFile("scenario.patch"))),
]);
type Version = typeof main;

function marks(before: Version, after: Version): { text: string[]; link: string[] } {
  const found: { text: string[]; link: string[] } = { text: [], link: [] };
  for (const document of elementsOfKind(after.model, "document")) {
    const then = before.model.elements[document.key];
    if (then?.kind !== "document") continue;
    const basis = documentFacts(before.model, before.stepSequences, then);
    const changes = documentChanges(after.model, after.stepSequences, document, basis);
    found[document.file === undefined ? "link" : "text"].push(
      ...changes.map((change) => `${document.key}: ${told(change)}`),
    );
  }
  return found;
}

const told = ({ parts }: DocumentTargetChange) =>
  parts
    .map(({ name, state, facts }) => {
      const names = (list: (typeof facts)[number]["before"]) =>
        list.map((one) => one.name).join(", ") || "-";
      const what = facts.map((one) => `${one.fact} ${names(one.before)} -> ${names(one.after)}`);
      return `${name} ${state} ${what.join("; ")}`;
    })
    .join(" | ");

const ORDER = "Bestellung anlegen changed system Einkauf & Materialwirtschaft -> Neues ERP";

test("the texts at the step that moves to the new ERP get the mark in the scenario, no other text ever", () => {
  expect(elementsOfKind(main.model, "document").filter(({ file }) => file)).toHaveLength(9);
  expect(marks(predecessor, main).text).toEqual([]);
  const atTheStep = [
    `document:einkauf.bestellung_anlegen: ${ORDER}`,
    `document:einkauf.bestellung_testen: ${ORDER}`,
  ];
  expect(marks(main, scenario).text).toEqual(atTheStep);
  expect(marks(predecessor, scenario).text).toEqual(atTheStep);
});

test("of all 32 documents two would have it on main, and two in the scenario, each for a real change", () => {
  expect(elementsOfKind(main.model, "document")).toHaveLength(32);
  expect(marks(predecessor, main).link).toEqual([
    "document:versand_export.va_auftragsversand: Versandauftrag an den Spediteur übergeben changed via - -> Versandaufträge",
    "document:vertrieb.va_o2c: Versand an Spediteur übergeben changed via - -> Versandaufträge",
  ]);
  expect(marks(main, scenario).link).toEqual([
    "document:montage.va_montage: Fehlteile im ERP des Montagewerks klären changed system ERP Montagewerk -> Produktionsplanung (PPS)",
    "document:vertrieb.va_o2c: Montageauftrag im Montagewerk anlegen changed system ERP Montagewerk -> Produktionsplanung (PPS)",
  ]);
});

// The guide to the system, and two links into document control, are touched by the plant's move onto the ERP.
test("„Betroffene Dokumente“ of the scenario: the texts at that step with their old text, not the approval's", () => {
  const { documents, processes } = affectedDocuments(main, scenario);
  expect(
    documents.map(({ document, sameText, reasons }) => [
      document,
      sameText,
      reasons.map(({ reason }) => reason),
    ]),
  ).toEqual([
    ["document:einkauf.bestellung_anlegen", true, ["facts"]],
    ["document:einkauf.bestellung_testen", true, ["facts"]],
    ["document:erp_fehlermeldungen", true, ["element"]],
    ["document:montage.va_montage", true, ["facts"]],
    ["document:vertrieb.va_o2c", true, ["facts"]],
  ]);
  expect(processes.find(({ process }) => process === "process:p2p")).toMatchObject({
    change: "changed",
    testCases: ["document:einkauf.bestellung_testen"],
  });
});

test("a change to the layout, the drawing or a comment alone marks nothing", async () => {
  const redrawn = new Map(
    [...company].map(([path, text]) => [
      path,
      path.endsWith(".bpmn")
        ? text.replaceAll(/(<dc:Bounds x=")(\d+)/g, (_, start, x) => `${start}${Number(x) + 40}`)
        : path.endsWith(".c4v")
          ? `// Ein neuer Kommentar.\n\n${text}`
          : text,
    ]),
  );
  const changed = [...redrawn].filter(([path, text]) => company.get(path) !== text);
  expect(changed.filter(([path]) => path.endsWith(".bpmn")).length).toBeGreaterThan(10);
  expect(marks(main, await compiled(redrawn))).toEqual({ text: [], link: [] });
});
