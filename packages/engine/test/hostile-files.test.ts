import { compile } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { fileSet, summary } from "./helpers";

// A `.c4v` file built to stop the compile gives findings, never a thrown error: the
// server answered 500 to such an upload, and the CLI and the workers disagreed on the depth that
// still compiled (invariant 2: same files, same result in every runtime).

const ORG = { "catalog/org.c4v": `company muster "Muster GmbH" { }` };

/** `depth` capabilities, each in the one before, one per line. */
function nested(depth: number): string {
  const open = Array.from({ length: depth }, (_, level) => `capability c${level} "C${level}" {`);
  return `${open.join("\n")}\n${"}\n".repeat(depth)}`;
}

function errors(findings: readonly string[]): string[] {
  return findings.filter((finding) => finding.startsWith("error "));
}

describe("compile() of hostile .c4v files", () => {
  test.each([250, 1000, 5000])(
    "%i nested capabilities: C4V-SYN-005 at the 33rd block, and the model of the first 33",
    async (depth) => {
      const result = await compile(fileSet({ ...ORG, "catalog/capabilities.c4v": nested(depth) }));
      // Line 32 is the 33rd capability; its `{` is the last character of the line.
      const brace = `capability c32 "C32" {`.length - 1;
      expect(errors(summary(result.diagnostics))).toEqual([
        `error C4V-SYN-005 - @catalog/capabilities.c4v:32:${brace}-32:${brace + 1}`,
      ]);
      const capabilities = Object.values(result.model.elements).filter(
        (element) => element.kind === "capability",
      );
      expect(capabilities).toHaveLength(33);
    },
  );

  test("the other files of the workspace compile as before", async () => {
    const result = await compile(
      fileSet({
        ...ORG,
        "catalog/capabilities.c4v": nested(1000),
        "catalog/systems.c4v": `system erp "ERP" { }`,
      }),
    );
    expect(Object.values(result.model.elements).map((element) => element.name)).toContain("ERP");
  });

  test("a description of 150,000 lines compiles", async () => {
    const text = `actor kunde "Kunde" {\n  description """\n${"    x\n".repeat(150_000)}  """\n}\n`;
    const result = await compile(fileSet({ ...ORG, "catalog/actors.c4v": text }));
    expect(errors(summary(result.diagnostics))).toEqual([]);
  });

  test("a file of unclosed block comments has one syntax error", async () => {
    const result = await compile(fileSet({ ...ORG, "catalog/comments.c4v": "/* ".repeat(80_000) }));
    expect(errors(summary(result.diagnostics))).toEqual([
      "error C4V-SYN-001 - @catalog/comments.c4v:0:0-0:2",
    ]);
  });
});

// The same for BPMN files: a diagram built to stop the compile is C4V-PR-007 or compiles, with the
// flow graph growing with the file, not with the product of its node sets (link events with several
// catches of one name aside, #148).

const VERTRIEB = [
  `department vertrieb "Vertrieb" {`,
  `  process p "Prozess" {`,
  `    bpmn "processes/p.bpmn"`,
  `  }`,
  `}`,
].join("\n");

const DEFINITIONS = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">`;

/** A process with `depth` sub-processes, each in the one before, and a task innermost. */
function nestedSubProcesses(depth: number): string {
  const open = Array.from({ length: depth }, (_, i) => `<bpmn:subProcess id="S${i}">`).join("");
  return `${DEFINITIONS}<bpmn:process id="P"><bpmn:startEvent id="Start" />${open}<bpmn:task id="T" />${"</bpmn:subProcess>".repeat(depth)}<bpmn:sequenceFlow id="F" sourceRef="Start" targetRef="S0" /></bpmn:process></bpmn:definitions>`;
}

/** Two pools of `n` tasks each whose borders send messages to each other. */
function talkingPools(n: number): string {
  const tasks = (prefix: string) =>
    Array.from({ length: n }, (_, i) => `<bpmn:task id="${prefix}${i}" />`).join("");
  return `${DEFINITIONS}<bpmn:collaboration id="C"><bpmn:participant id="A" processRef="PA" /><bpmn:participant id="B" processRef="PB" /><bpmn:messageFlow id="M1" sourceRef="A" targetRef="B" /><bpmn:messageFlow id="M2" sourceRef="B" targetRef="A" /></bpmn:collaboration><bpmn:process id="PA">${tasks("a")}</bpmn:process><bpmn:process id="PB">${tasks("b")}</bpmn:process></bpmn:definitions>`;
}

function bpmnWorkspace(bpmn: string) {
  return fileSet({
    ...ORG,
    "departments/vertrieb/vertrieb.c4v": VERTRIEB,
    "departments/vertrieb/processes/p.bpmn": bpmn,
  });
}

describe("compile() of hostile .bpmn files", () => {
  test.each([500, 5000, 20_000])(
    "%i nested sub-processes: C4V-PR-007 tooDeep, whatever the runtime's stack",
    async (depth) => {
      const result = await compile(bpmnWorkspace(nestedSubProcesses(depth)));
      expect(errors(summary(result.diagnostics))).toEqual([
        "error C4V-PR-007 process:p @departments/vertrieb/vertrieb.c4v:1:10-1:11",
      ]);
      expect(result.diagnostics.find((d) => d.code === "C4V-PR-007")?.params.reason).toBe(
        "tooDeep",
      );
    },
  );

  test("sub-processes nested as deep as allowed compile", async () => {
    // The root, the process and 97 sub-processes: the task is the 100th level.
    const result = await compile(bpmnWorkspace(nestedSubProcesses(97)));
    expect(errors(summary(result.diagnostics))).toEqual([]);
    expect(result.stepSequences["process:p"]?.flow?.successors.S96).toEqual(["T"]);
  });

  test("two pools of 2,000 tasks talking border to border: two edges per task", async () => {
    const n = 2000;
    const result = await compile(bpmnWorkspace(talkingPools(n)));
    const flow = result.stepSequences["process:p"]?.flow;
    const edges = Object.values(flow?.successors ?? {}).reduce((sum, list) => sum + list.length, 0);
    // Written out pairwise: 2 × 2,000 × 2,000 edges.
    expect(edges).toBe(4 * n);
  });
});
