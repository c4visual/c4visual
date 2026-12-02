import type { CompanyModel, ElementKind } from "@c4visual/model";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { candidatesFor, fold, searchElements } from "../src/search";
import { compiledExample, connect } from "./helpers";

let model: CompanyModel;

// The example is compiled once for the file before the first test.
beforeAll(async () => {
  model = (await compiledExample()).model;
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The candidate lookup as it was before the one-pass version: one search per query. */
function candidatesBySearches(text: string, kinds?: readonly ElementKind[]): string[] {
  const path = text.includes(":") ? text.slice(text.indexOf(":") + 1) : text;
  const first = path.split(/[._\s-]+/).find((part) => part !== "") ?? path;
  const queries = [path, first];
  for (let length = first.length - 1; length >= 3; length--) queries.push(first.slice(0, length));
  for (const query of queries) {
    const found = searchElements(model, { query, ...(kinds === undefined ? {} : { kinds }) });
    if (found.length > 0) return found.slice(0, 5).map((element) => element.key);
  }
  return [];
}

describe("fold", () => {
  test("a decomposed umlaut folds like the precomposed one", () => {
    const decomposed = "Stückliste";
    expect(decomposed).not.toBe("Stückliste");
    expect(fold(decomposed)).toBe("stueckliste");
    expect(fold("Stückliste")).toBe("stueckliste");
    expect(fold("QUALITÄTSPRÜFUNG")).toBe("qualitaetspruefung");
    expect(fold("Gruße")).toBe("grusse");
  });

  test("search_elements finds a decomposed query", () => {
    const keys = searchElements(model, { query: "Stückliste" }).map((e) => e.key);
    expect(keys[0]).toBe("data:stueckliste");
  });
});

describe("candidatesFor", () => {
  test("answers what one search per shortened prefix answered", () => {
    for (const text of [
      "element:erpp",
      "erpp",
      "material.dipso",
      "data:kundee",
      "o2x",
      "process:o2cc",
      "vertrieb.innendienstt",
      "xy",
      "qqqqqqqq",
      "process:",
      "stueckliste_neu",
      "lieferant bewertung",
    ]) {
      expect(candidatesFor(model, text), text).toEqual(candidatesBySearches(text));
      expect(candidatesFor(model, text, ["system"]), text).toEqual(
        candidatesBySearches(text, ["system"]),
      );
    }
  });

  test("keeps to the namespaces the tool accepts", () => {
    expect(candidatesFor(model, "order")).toEqual([
      "process:o2c",
      "interface:edi_lieferant_bestellung",
    ]);
    expect(candidatesFor(model, "order", undefined, ["process"])).toEqual(["process:o2c"]);
    expect(candidatesFor(model, "auftragx", undefined, ["capability"])).toEqual([
      "capability:auftragsabwicklung",
    ]);
  });

  test("get_process_journey suggests processes only", async () => {
    const session = await connect();
    try {
      const outcome = await session.call("get_process_journey", { process: "order" });
      expect(outcome.json.error).toMatchObject({ code: "not_found", candidates: ["process:o2c"] });
    } finally {
      await session.close();
    }
  });

  test("a long unknown key folds the model's texts once, not once per prefix", () => {
    candidatesFor(model, "warmup");
    const normalize = vi.spyOn(String.prototype, "normalize");
    const found = candidatesFor(model, `element:${"q".repeat(300)}`);
    expect(found).toEqual([]);
    // Only the input itself is folded (two normalizations per fold); the model's texts were
    // folded once when the first lookup built the index.
    expect(normalize.mock.calls.length).toBeLessThanOrEqual(8);
  });
});
