import type { ProcessDescription, ProcessDescriptionNode } from "@c4visual/model";
import { expect, test } from "vitest";
import { generateBpmn } from "../src/generate";
import { layoutDraft } from "../src/generate-layout";
import { labelCrossings, randomProcess } from "./random-process";

// #429: no flow of a generated diagram runs through an answer or a gateway label, also where
// other flows of the column turn or approach the next band.

const lanes = (...names: string[]) =>
  names.map((name, index) => ({
    id: `Lane_${name}`,
    name,
    performer: index === 0 ? ("org:lager" as const) : (`role:lager.r${index}` as const),
  }));
const task = (id: string, lane: string, name: string): ProcessDescriptionNode => ({
  id,
  kind: "task",
  lane: `Lane_${lane}`,
  name,
});
const flows = (...pairs: [string, string, string][]) =>
  pairs.map(([id, source, target]) => ({ id, source, target }));
const describe = (
  laneNames: string[],
  nodes: ProcessDescriptionNode[],
  edges: ReturnType<typeof flows>,
): ProcessDescription => ({
  id: "Process",
  name: "Wareneingang",
  department: "org:lager",
  pool: { id: "Pool" },
  lanes: lanes(...laneNames),
  nodes,
  flows: edges,
  openPoints: [],
});

test("an exclusive choice's answers stay clear of a parallel sibling's vertical across lanes", () => {
  const answer = (text: string) => `${text} ${"und mit dem Lieferanten abgestimmt".slice(0, 30)}`;
  const value = describe(
    ["Einkauf", "Lager", "QS"],
    [
      { id: "Start", kind: "noneStart", lane: "Lane_Lager" },
      {
        id: "Fork",
        kind: "parallelSplit",
        lane: "Lane_Lager",
        branches: [{ flow: "To_Accept" }, { flow: "To_Choice" }],
        pairedJoin: "Merge",
      },
      task("Accept", "QS", "Ware annehmen"),
      task("Store", "Einkauf", "Ware einlagern"),
      {
        id: "Choice",
        kind: "xorSplit",
        lane: "Lane_Lager",
        name: "Menge vollständig?",
        branches: [
          { flow: "To_Book", label: answer("Ja, die Menge stimmt") },
          { flow: "To_Claim", label: answer("Nein, es fehlt Ware") },
        ],
        pairedJoin: "Choice_Join",
      },
      task("Book", "Lager", "Wareneingang buchen"),
      task("Claim", "Lager", "Fehlmenge reklamieren"),
      { id: "Choice_Join", kind: "xorJoin", lane: "Lane_Lager", split: "Choice" },
      { id: "Merge", kind: "parallelJoin", lane: "Lane_Lager", split: "Fork" },
      { id: "End", kind: "noneEnd", lane: "Lane_Lager" },
    ],
    flows(
      ["To_Fork", "Start", "Fork"],
      ["To_Accept", "Fork", "Accept"],
      ["To_Store", "Accept", "Store"],
      ["From_Store", "Store", "Merge"],
      ["To_Choice", "Fork", "Choice"],
      ["To_Book", "Choice", "Book"],
      ["To_Claim", "Choice", "Claim"],
      ["From_Book", "Book", "Choice_Join"],
      ["From_Claim", "Claim", "Choice_Join"],
      ["From_Choice", "Choice_Join", "Merge"],
      ["To_End", "Merge", "End"],
    ),
  );
  expect(generateBpmn(value).ok).toBe(true);
  expect(labelCrossings(layoutDraft(value))).toEqual([]);
});

test("a loop's repeat answer has room before the next band, also when its exit skips columns", () => {
  const value = describe(
    ["Einkauf", "Lager"],
    [
      { id: "Start", kind: "noneStart", lane: "Lane_Lager" },
      {
        id: "Fork",
        kind: "parallelSplit",
        lane: "Lane_Lager",
        branches: [{ flow: "To_Loop" }, { flow: "To_Ask" }],
        pairedJoin: "Merge",
      },
      { id: "Loop", kind: "loopJoin", lane: "Lane_Lager", loop: "Again" },
      task("Check", "Lager", "Ware prüfen"),
      {
        id: "Again",
        kind: "loopSplit",
        lane: "Lane_Lager",
        name: "Menge stimmt?",
        join: "Loop",
        repeat: { flow: "Repeat", label: "Nein, nachzählen" },
        exit: { flow: "Exit", label: "Ja" },
      },
      task("Ask", "Einkauf", "Lieferant anfragen"),
      task("Order", "Einkauf", "Nachlieferung bestellen"),
      task("Clarify", "Einkauf", "Abweichung klären"),
      task("Label", "Lager", "Etikett drucken"),
      { id: "Merge", kind: "parallelJoin", lane: "Lane_Lager", split: "Fork" },
      { id: "End", kind: "noneEnd", lane: "Lane_Lager" },
    ],
    flows(
      ["To_Fork", "Start", "Fork"],
      ["To_Loop", "Fork", "Loop"],
      ["To_Check", "Loop", "Check"],
      ["To_Again", "Check", "Again"],
      ["Repeat", "Again", "Loop"],
      ["Exit", "Again", "Merge"],
      ["To_Ask", "Fork", "Ask"],
      ["To_Order", "Ask", "Order"],
      ["To_Clarify", "Order", "Clarify"],
      ["To_Label", "Clarify", "Label"],
      ["From_Label", "Label", "Merge"],
      ["To_End", "Merge", "End"],
    ),
  );
  expect(generateBpmn(value).ok).toBe(true);
  expect(labelCrossings(layoutDraft(value))).toEqual([]);
});

test("no flow crosses a label in nested two- and three-lane processes with long answers", () => {
  let checked = 0;
  const crossed: string[] = [];
  for (let seed = 1; seed <= 1500; seed++) {
    const value = randomProcess(seed, 2 + (seed % 2));
    if (!generateBpmn(value).ok) continue;
    checked++;
    const found = labelCrossings(layoutDraft(value));
    if (found.length > 0) crossed.push(`seed ${seed}: ${found[0]}`);
  }
  expect(checked).toBeGreaterThan(1000);
  expect(crossed).toEqual([]);
});
