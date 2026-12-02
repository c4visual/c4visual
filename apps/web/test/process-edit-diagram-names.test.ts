// The names in the sentences under a diagram change: the type names (the modeler's labels),
// the flows by their ends, the cut-off after five names, and an event, gateway or lane with its
// changes; each name through a `NameWriter` (in Expert mode with its BPMN id). The save
// dialog's and the review's renders are in process-edit-save.test.tsx and
// proposal-review-bpmn.test.tsx.
import { describe, expect, test } from "vitest";
import {
  type ChangedFlow,
  flowsSentence,
  NAMED_LIMIT,
  namedList,
  nodeName,
  typeName,
} from "../src/features/process-edit/diagram-names";
import { otherText } from "../src/features/proposals/process-changes-panel";
import type { Translate } from "../src/features/views/names";
import { createI18n } from "../src/i18n";

function translate(locale: "de" | "en"): Translate {
  const i18n = createI18n(locale);
  const t = i18n.t as unknown as (key: string, options?: object) => unknown;
  return (key, options) => String(t(key, { ...options }));
}

const de = translate("de");
const en = translate("en");

describe("the names in the diagram sentences", () => {
  test("type names reuse the modeler's labels; a type without one gets its kind", () => {
    expect(typeName(de, "bpmn:EndEvent")).toBe("Endereignis");
    expect(typeName(de, "bpmn:IntermediateThrowEvent")).toBe("Zwischenereignis");
    expect(typeName(de, "bpmn:ExclusiveGateway")).toBe("Exklusives Gateway");
    expect(typeName(en, "bpmn:ParallelGateway")).toBe("Parallel gateway");
    expect(typeName(de, "bpmn:UserTask")).toBe("Benutzeraufgabe");
    expect(typeName(de, "bpmn:IntermediateCatchEvent")).toBe("Ereignis");
    expect(typeName(en, "bpmn:IntermediateCatchEvent")).toBe("Event");
    expect(typeName(de, "bpmn:SomeGateway")).toBe("Gateway");
  });

  test("an unnamed node: a task is 'Aufgabe ohne Namen', anything else its type", () => {
    expect(nodeName(de, { id: "E", type: "bpmn:StartEvent", task: false })).toBe("Startereignis");
    expect(nodeName(de, { id: "T", type: "bpmn:UserTask", task: true })).toBe("Aufgabe ohne Namen");
    expect(nodeName(de, { id: "T", name: "Prüfen", type: "bpmn:Task", task: true })).toBe("Prüfen");
    // A flow end no side has: its id.
    expect(nodeName(de, { id: "Gone", task: false })).toBe("Gone");
  });

  test(`at most ${NAMED_LIMIT} names, then "und n weitere" / "and n more"`, () => {
    const names = ["A", "B", "C", "D", "E", "F", "G"];
    expect(namedList(de, names.slice(0, 5))).toBe("A, B, C, D, E");
    expect(namedList(de, names)).toBe("A, B, C, D, E und 2 weitere");
    expect(namedList(en, names.slice(0, 6))).toBe("A, B, C, D, E and 1 more");
  });

  test("the flow sentence: each flow by its ends, drawn '(neu)', deleted '(entfernt)'", () => {
    const end = (id: string, name: string) => ({ id, name, type: "bpmn:Task", task: true });
    const flows: ChangedFlow[] = [
      { id: "F1", change: "added", source: end("A", "Auftrag prüfen"), target: end("B", "Ok") },
      {
        id: "F2",
        change: "removed",
        source: { id: "S", type: "bpmn:StartEvent", task: false },
        target: end("A", "Auftrag prüfen"),
      },
      {
        id: "F3",
        change: "reconnected",
        source: end("B", "Ok"),
        target: end("A", "Auftrag prüfen"),
      },
    ];
    expect(flowsSentence(de, flows)).toBe(
      "Die Verbindungen im Ablauf haben sich geändert (3): Auftrag prüfen → Ok (neu), " +
        "Startereignis → Auftrag prüfen (entfernt), Ok → Auftrag prüfen",
    );
    expect(flowsSentence(en, flows.slice(0, 2))).toBe(
      "The connections in the flow changed (2): Auftrag prüfen → Ok (new), " +
        "Start event → Auftrag prüfen (removed)",
    );
  });

  test("an event, gateway or lane with its changes", () => {
    expect(
      otherText(
        {
          id: "End",
          lane: false,
          name: "Ende",
          type: "bpmn:IntermediateThrowEvent",
          changes: [
            { kind: "retyped", before: "bpmn:EndEvent", after: "bpmn:IntermediateThrowEvent" },
          ],
        },
        de,
      ),
    ).toBe("Ende (Endereignis → Zwischenereignis)");
    expect(
      otherText({ id: "Lane_V", lane: true, name: "Versand", changes: [{ kind: "added" }] }, de),
    ).toBe("Lane Versand (neu)");
    expect(otherText({ id: "Lane_X", lane: true, changes: [{ kind: "added" }] }, en)).toBe(
      "Unnamed lane (new)",
    );
    expect(
      otherText(
        {
          id: "Gw",
          lane: false,
          type: "bpmn:ExclusiveGateway",
          changes: [
            { kind: "renamed" },
            { kind: "moved", after: { id: "Lane_V", name: "Versand" } },
          ],
        },
        de,
      ),
    ).toBe("Exklusives Gateway (umbenannt, ohne Lane → Versand)");
  });
  test("each name goes through the writer with its BPMN id", () => {
    const write = (id: string, text: string) => `${text} [${id}]`;
    const flows: ChangedFlow[] = [
      {
        id: "F1",
        change: "added",
        source: { id: "Gw_1", type: "bpmn:ExclusiveGateway", task: false },
        target: { id: "T", name: "Prüfen", type: "bpmn:Task", task: true },
      },
      {
        id: "F2",
        change: "reconnected",
        source: { id: "Gone", task: false },
        target: { id: "T", name: "Prüfen", type: "bpmn:Task", task: true },
      },
    ];
    expect(flowsSentence(de, flows, write)).toBe(
      "Die Verbindungen im Ablauf haben sich geändert (2): " +
        "Exklusives Gateway [Gw_1] → Prüfen [T] (neu), Gone [Gone] → Prüfen [T]",
    );
    expect(
      otherText(
        { id: "Lane_V", lane: true, name: "Versand", changes: [{ kind: "added" }] },
        de,
        write,
      ),
    ).toBe("Lane Versand [Lane_V] (neu)");
    // Without a writer the names stay as they are.
    expect(flowsSentence(de, flows.slice(1))).toBe(
      "Die Verbindungen im Ablauf haben sich geändert (1): Gone → Prüfen",
    );
  });
});
