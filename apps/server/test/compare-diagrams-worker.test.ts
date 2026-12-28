// The real production worker parses the selected immutable XML pairs. The lightweight fixture
// separately proves this operation uses the existing queue/deadline/heap safeguards unchanged.
import { afterEach, expect, test, vi } from "vitest";
import type { CompareDiagramPair } from "../src/model/compare-diagrams.ts";
import { CompilePool, type CompilePoolOptions } from "../src/model/compile-pool.ts";
import { CompileGate } from "./fixtures/compile-gate.ts";

const pools: CompilePool[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});
const xml = (task = "", x = 10, flowName = "") =>
  `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" targetNamespace="urn:test"><process id="P"><startEvent id="S"/><task id="T"/>${task}<endEvent id="E"/><sequenceFlow id="F" sourceRef="S" targetRef="T" name="${flowName}"/></process><bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="Plane" bpmnElement="P"><bpmndi:BPMNShape id="T_di" bpmnElement="T"><dc:Bounds x="${x}" y="20" width="100" height="80"/></bpmndi:BPMNShape></bpmndi:BPMNPlane></bpmndi:BPMNDiagram></definitions>`;
function pair(id: string, after = xml()): CompareDiagramPair {
  return {
    process: `process:${id}`,
    beforePath: `${id}.bpmn`,
    bpmnFile: `${id}.bpmn`,
    before: xml(),
    after,
  };
}
function fixture(diagramCommand: string, limits: Partial<CompilePoolOptions> = {}) {
  const gate = new CompileGate();
  const pool = new CompilePool({
    size: 1,
    workerUrl: new URL("./fixtures/compile-worker.ts", import.meta.url),
    workerData: { gate: gate.buffer, diagramCommand },
    ...limits,
  });
  pools.push(pool);
  return { gate, pool };
}

test("production worker compares structural changes, malformed XML, unsupported metadata and real DI-only edits in one task", async () => {
  const pool = new CompilePool({ size: 1 });
  pools.push(pool);
  expect(pool.workers).toBe(0);
  const answer = await pool.compareDiagrams([
    pair("added", xml('<task id="New"/>')),
    pair("invalid", "<invalid"),
    pair("metadata", xml("", 10, "New name")),
    pair("layout", xml("", 200)),
  ]);
  expect(answer).toEqual([
    { process: "process:added", bpmnFile: "added.bpmn", file: "modified", comparison: "available" },
    {
      process: "process:invalid",
      bpmnFile: "invalid.bpmn",
      file: "modified",
      comparison: "unavailable",
    },
    {
      process: "process:metadata",
      bpmnFile: "metadata.bpmn",
      file: "modified",
      comparison: "unavailable",
    },
  ]);
  expect(pool.stats).toMatchObject({ completed: 1, failed: 0, workers: 1 });
});

test("production worker reads a diagram's flow nodes with their labels", async () => {
  const pool = new CompilePool({ size: 1 });
  pools.push(pool);
  expect(await pool.diagramNodes(xml('<task id="New" name="Prüfen"/>'))).toEqual([
    { id: "E", task: false },
    { id: "New", name: "Prüfen", task: true },
    { id: "S", task: false },
    { id: "T", task: true },
  ]);
  expect(await pool.diagramNodes("<invalid")).toBeNull();
});

test("production worker reads the branches a diagram draws", async () => {
  const pool = new CompilePool({ size: 1 });
  pools.push(pool);
  const choice =
    '<exclusiveGateway id="G" name="Neu?"/><task id="A"/><task id="B"/>' +
    '<sequenceFlow id="Ja" name="Ja" sourceRef="G" targetRef="A"/>' +
    '<sequenceFlow id="Nein" name="Nein" sourceRef="G" targetRef="B"/>';
  expect((await pool.diagramBranches(xml(choice)))?.nodes).toEqual({ A: "Ja", B: "Nein" });
  expect(await pool.diagramBranches("<invalid")).toBeNull();
});

test("a comparison waiting behind an interactive compile propagates the existing queue refusal", async () => {
  const { pool, gate } = fixture("echo", { queueWaitMs: 10_000, executionMs: 20_000 });
  await pool.compile(new Map());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const held = pool.compile(new Map([["command", "hold"]]));
  await gate.waitForStarted(2);
  const refused = pool.compareDiagrams([pair("queued")]).catch((error) => error);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await refused).toMatchObject({ reason: "queue_timeout", retryable: true });
  expect(gate.started).toBe(2);
  gate.release();
  await held;
});

test("a running comparison propagates the existing execution deadline and retires its worker", async () => {
  const { pool, gate } = fixture("hold", { executionMs: 10_000 });
  await pool.compile(new Map());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const refused = pool.compareDiagrams([pair("deadline")]).catch((error) => error);
  await gate.waitForStarted(2);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await refused).toMatchObject({ reason: "execution_timeout", retryable: false });
  expect(pool.stats.executionTimeouts).toBe(1);
  gate.release();
});

test("a comparison exceeding the configured worker heap propagates its resource failure", async () => {
  const { pool } = fixture("allocate", { memoryLimitMb: 32 });
  await expect(pool.compareDiagrams([pair("memory")])).rejects.toMatchObject({
    code: "ERR_WORKER_OUT_OF_MEMORY",
  });
  await pool.compile(new Map());
  expect(pool.stats).toMatchObject({ crashes: 1, failed: 1, completed: 1 });
});
