import type { AssessJson } from "@c4visual/cli";
import { describe, expect, test } from "vitest";
import { CLEAN_FILES, EXAMPLE_ARG, runCli, tempWorkspace } from "./helpers";

// `c4visual assess` (#396): the maturity of each value stream, computed by fixed rules from the
// model. The demo company's scores are pinned here as printed and in the engine's demo-layer test.

const DEMO = "examples/demo-company";

describe("assess", () => {
  test("prints each value stream's score and dimensions (the demo company, English)", async () => {
    const { code, stdout, stderr } = await runCli(["assess", DEMO, "--lang", "en"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout.trimEnd().split("\n")).toEqual([
      "Maschinenauftrag: maturity 8.4 / 10",
      "  Coverage: 90 % (weight 17 %)",
      "  Flow continuity: 93 % (weight 17 %)",
      "  System support: 91 % (weight 17 %)",
      "  Data: 59 % (weight 13 %)",
      "  Steering: 10 % (weight 9 %)",
      "  Consistency: 100 % (weight 13 %)",
      "  Target fit: 95 % (weight 13 %)",
      "",
      "Aftermarket-Auftrag: maturity 7.9 / 10",
      "  Coverage: 78 % (weight 20 %)",
      "  Flow continuity: 94 % (weight 20 %)",
      "  System support: 93 % (weight 20 %)",
      "  Data: 55 % (weight 15 %)",
      "  Steering: 10 % (weight 10 %)",
      "  Consistency: 100 % (weight 15 %)",
    ]);
  });

  test("German with a decimal comma; --stream picks one by id or key", async () => {
    for (const stream of ["aftermarket", "valueStream:aftermarket"]) {
      const { code, stdout } = await runCli(["assess", DEMO, "--stream", stream, "--lang", "de"]);
      expect(code).toBe(0);
      expect(stdout.split("\n").slice(0, 3)).toEqual([
        "Aftermarket-Auftrag: Reifegrad 7,9 / 10",
        "  Abdeckung: 78 % (Gewicht 20 %)",
        "  Durchgängigkeit: 94 % (Gewicht 20 %)",
      ]);
    }
  });

  test("--json prints the analysis as data: dimensions, counts and losses", async () => {
    const { code, stdout, stderr } = await runCli(["assess", DEMO, "--json"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const json = JSON.parse(stdout) as AssessJson;
    expect(json.locale).toBe("de");
    expect(json.valueStreams.map((entry) => entry.valueStream)).toEqual([
      "valueStream:maschinenauftrag",
      "valueStream:aftermarket",
    ]);
    const first = json.valueStreams[0];
    if (first?.assessable !== true) throw new Error("expected a score");
    expect(first.score).toBe(8.4);
    expect(first.dimensions.map((entry) => entry.dimension).at(-1)).toBe("targetFit");
    expect(first.dimensions[0]?.criteria).toEqual([
      { criterion: "stagesWithProcess", met: 8, total: 8 },
      { criterion: "coreProcessesPlaced", met: 25, total: 25 },
      { criterion: "processesWithBpmn", met: 18, total: 23 },
      // #402: the processes whose review status is approved.
      { criterion: "processesApproved", met: 19, total: 23 },
    ]);
    expect(
      first.dimensions[0]?.losses.every(
        (loss) => loss.reason === "processWithoutBpmn" || loss.reason === "processNotApproved",
      ),
    ).toBe(true);
  });

  test("an unknown --stream is a usage failure naming the value streams", async () => {
    const { code, stdout, stderr } = await runCli([
      "assess",
      DEMO,
      "--stream",
      "o2c",
      "--lang",
      "en",
    ]);
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("No value stream “o2c”. There are: maschinenauftrag, aftermarket.");
  });

  test("the golden example and a workspace without value streams", async () => {
    const example = await runCli(["assess", EXAMPLE_ARG, "--lang", "en"]);
    expect(example.code).toBe(0);
    expect(example.stdout).toMatch(/^Auftragsabwicklung: maturity \d+\.\d \/ 10\n/);
    const empty = await runCli(["assess", await tempWorkspace(CLEAN_FILES), "--lang", "en"]);
    expect(empty).toMatchObject({ code: 0, stdout: "The workspace has no value stream.\n" });
  });

  test("a stream without stages is not assessable yet", async () => {
    const root = await tempWorkspace({
      ...CLEAN_FILES,
      "catalog/value-streams.c4v": 'valueStream leer "Leer" {\n}\n',
    });
    const { code, stdout } = await runCli(["assess", root, "--lang", "en"]);
    expect(code).toBe(0);
    expect(stdout).toBe("Leer: not assessable yet, the value stream has no stages.\n");
  });
});
