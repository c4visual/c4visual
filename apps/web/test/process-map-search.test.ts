import { beforeAll, describe, expect, test } from "vitest";
import {
  departmentsBelow,
  parseProcessMapSearch,
  processMapAreas,
  processMapKeys,
} from "../src/features/process-journey/process-map-search";
import {
  initiallyOpen,
  PROCESS_MAP_OPEN_FROM,
} from "../src/features/process-journey/process-map-section";
import type { Compiled } from "../src/features/views/compiled";
import { writePreference } from "../src/preferences/storage";
import { exampleCompiled } from "./example";

// The process map's address and areas (#232): ids in the URL, keys for the request, the area
// chips of a value stream and the departments an area holds, on the golden example.

let example: Compiled;
beforeAll(async () => {
  example = await exampleCompiled();
});

describe("the address", () => {
  test("keeps ids, drops what is no id", () => {
    expect(
      parseProcessMapSearch({
        stream: "o2c",
        area: "vertrieb",
        stage: "auftrag",
        hints: "off",
        process: "auftrag_erfassen",
        list: "archived",
        report: "6f1c2a3b-0000-4000-8000-000000000002",
      }),
    ).toEqual({
      stream: "o2c",
      area: "vertrieb",
      stage: "auftrag",
      hints: "off",
      process: "auftrag_erfassen",
      list: "archived",
      report: "6f1c2a3b-0000-4000-8000-000000000002",
    });
    expect(
      parseProcessMapSearch({
        stream: "",
        area: "org:vertrieb",
        hints: "on",
        process: 3,
        list: "all",
        report: "not-a-report",
      }),
    ).toEqual({});
  });

  test("names the keys; the stage within the drawn stream", () => {
    expect(
      processMapKeys(
        { area: "vertrieb", stage: "auftrag", process: "o2c" },
        "valueStream:a" as never,
      ),
    ).toEqual({
      valueStream: "valueStream:a",
      area: "org:vertrieb",
      stage: "stage:a.auftrag",
      process: "process:o2c",
    });
    expect(processMapKeys({ stream: "b", stage: "x" })).toEqual({
      valueStream: "valueStream:b",
      stage: "stage:b.x",
    });
    expect(processMapKeys({ stage: "x" })).toEqual({});
  });
});

describe("areas", () => {
  test("the chips are the level below a department above all others", () => {
    // Vertrieb, Einkauf and Produktion are part of the Geschäftsführung.
    expect(processMapAreas(example.model, "valueStream:auftragsabwicklung")).toEqual([
      "org:vertrieb",
      "org:einkauf",
      "org:produktion",
    ]);
  });

  test("an area holds the department and those below it", () => {
    const area = departmentsBelow(example.model, "org:geschaeftsfuehrung");
    expect(area.has("org:geschaeftsfuehrung")).toBe(true);
    expect(area.has("org:vertrieb")).toBe(true);
    expect([...departmentsBelow(example.model, "org:vertrieb")]).toEqual(["org:vertrieb"]);
  });
});

describe("show or hide", () => {
  test("the browser's choice, else open from the desktop width on", () => {
    expect(initiallyOpen(PROCESS_MAP_OPEN_FROM)).toBe(true);
    expect(initiallyOpen(PROCESS_MAP_OPEN_FROM - 1)).toBe(false);
    writePreference("processMap.open", "false");
    expect(initiallyOpen(1600)).toBe(false);
    writePreference("processMap.open", "true");
    expect(initiallyOpen(390)).toBe(true);
    globalThis.localStorage.removeItem("c4v.processMap.open");
  });
});
