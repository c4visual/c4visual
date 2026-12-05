import { beforeAll, describe, expect, test } from "vitest";
import {
  hasValueStreams,
  mapSearchOf,
  processHandOffView,
} from "../src/features/process-journey/hand-offs";
import { placeText } from "../src/features/process-journey/hand-offs-section";
import type { Compiled } from "../src/features/views/compiled";
import { exampleCompiled } from "./example";

// „Vorher / Nachher“ (#233) on the golden example: Order-to-Cash (Vertrieb, Auftrag) triggers
// Procure-to-Pay and Plan-to-Produce; Procure-to-Pay (Einkauf, Beschaffung) triggers
// Plan-to-Produce (Produktion, Fertigung).

let example: Compiled;
beforeAll(async () => {
  example = await exampleCompiled();
});

describe("a process's hand-offs", () => {
  test("follow-ups in written order, with department and place", () => {
    const view = processHandOffView(example.model, "process:o2c");
    expect(view?.places.map(placeText)).toEqual(["Auftragsabwicklung › Auftrag"]);
    expect(view?.predecessors).toEqual([]);
    expect(view?.followUps.map((entry) => [entry.key, entry.departmentName])).toEqual([
      ["process:p2p", "Einkauf"],
      ["process:plan_to_produce", "Produktion"],
    ]);
    expect(view?.followUps[0]?.place?.stageName).toBe("Beschaffung");
  });

  test("predecessors by key, with the department that declared them", () => {
    const view = processHandOffView(example.model, "process:plan_to_produce");
    expect(view?.predecessors.map((entry) => [entry.key, entry.departmentName])).toEqual([
      ["process:o2c", "Vertrieb"],
      ["process:p2p", "Einkauf"],
    ]);
    expect(view?.followUps).toEqual([]);
  });

  test("no process, no section; the map's address of a place", () => {
    expect(processHandOffView(example.model, "process:nirgends")).toBeUndefined();
    expect(hasValueStreams(example.model)).toBe(true);
    const place = processHandOffView(example.model, "process:o2c")?.places[0];
    expect(mapSearchOf(place, "process:o2c")).toEqual({
      stream: "auftragsabwicklung",
      stage: "auftrag",
      process: "o2c",
    });
    expect(mapSearchOf(undefined, "process:o2c")).toEqual({ process: "o2c" });
  });
});
