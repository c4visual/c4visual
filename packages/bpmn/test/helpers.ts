import { type BpmnDocument, type BpmnParseResult, parseBpmn } from "@c4visual/bpmn";
import type {
  CompanyModel,
  Process,
  ProcessKey,
  ProcessLane,
  ProcessStep,
  Provenance,
  SourceRange,
} from "@c4visual/model";

const fixtures = import.meta.glob<string>("./fixtures/*.bpmn", {
  eager: true,
  query: "?raw",
  import: "default",
});

/** The XML of `test/fixtures/<name>`. */
export function fixture(name: string): string {
  const xml = fixtures[`./fixtures/${name}`];
  if (xml === undefined) throw new Error(`No fixture ${name}`);
  return xml;
}

export const FIXTURE_NAMES = Object.keys(fixtures)
  .map((path) => path.slice("./fixtures/".length))
  .sort();

/** Parses a fixture and fails the test if it does not parse. */
export async function parseFixture(name: string): Promise<BpmnDocument> {
  return documentOf(await parseBpmn(fixture(name)));
}

export function documentOf(result: BpmnParseResult): BpmnDocument {
  if (!result.ok) throw new Error(`Expected a parsed document: ${result.error.message}`);
  return result.document;
}

/** A minimal BPMN document around `content` (flow elements of process `P`) and optional DI. */
export function bpmnXml(content: string, shapes = ""): string {
  const di =
    shapes === ""
      ? ""
      : `<bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="P">${shapes}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions" targetNamespace="urn:c4visual:test">
  <bpmn:process id="P">${content}</bpmn:process>
  ${di}
</bpmn:definitions>`;
}

/** A `bpmndi:BPMNShape` for `bpmnXml`. */
export function shape(id: string, x: number, y = 100, width = 100, height = 80): string {
  return `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${x}" y="${y}" width="${width}" height="${height}" /></bpmndi:BPMNShape>`;
}

export interface ProcessSpec {
  readonly bpmnFile?: string;
  /** Step ids (BPMN flow node ids), declared one per line after the lanes. */
  readonly steps?: readonly string[];
  /** Lane ids, declared one per line after the process header. */
  readonly lanes?: readonly string[];
  readonly department?: string;
}

/**
 * A process as the DSL builder would produce it, declared in
 * `departments/<department>/<department>.c4v`: the header on its own line, then one line per
 * lane, then one line per step.
 */
export function process(id: string, spec: ProcessSpec = {}): Process {
  const department = spec.department ?? "vertrieb";
  const file = `departments/${department}/${department}.c4v`;
  let line = 0;
  const at = (identifier: string): Provenance => {
    const current = line++;
    const range: SourceRange = {
      start: { line: current, character: 0 },
      end: { line: current, character: identifier.length + 10 },
    };
    return {
      file,
      range,
      selectionRange: {
        start: { line: current, character: 5 },
        end: { line: current, character: 5 + identifier.length },
      },
      department: `org:${department}`,
      local: false,
    };
  };
  const provenance = at(id);
  const lanes = (spec.lanes ?? []).map(
    (laneId): ProcessLane => ({
      id: laneId,
      performer: `role:${department}.team`,
      provenance: at(laneId),
    }),
  );
  const steps = (spec.steps ?? []).map(
    (stepId): ProcessStep => ({
      id: stepId,
      reads: [],
      writes: [],
      via: [],
      manual: false,
      tags: [],
      properties: {},
      provenance: at(stepId),
    }),
  );
  return {
    kind: "process",
    key: `process:${id}`,
    id,
    name: id,
    tags: [],
    properties: {},
    provenance,
    department: `org:${department}`,
    ...(spec.bpmnFile === undefined ? {} : { bpmnFile: spec.bpmnFile }),
    capabilities: [],
    stages: [],
    triggers: [],
    notTriggers: [],
    lanes,
    steps,
  };
}

/** A model holding just the given processes. */
export function modelOf(...processes: readonly Process[]): CompanyModel {
  const elements: Record<ProcessKey, Process> = {};
  for (const p of processes) elements[p.key] = p;
  return { elements };
}

/** The six tasks of the example's order-to-cash, as mapped in `departments/vertrieb`. */
export const O2C_STEPS = [
  "Task_Angebot",
  "Task_Auftrag",
  "Task_Auftragsbestaetigung",
  "Task_Kommissionieren",
  "Task_Versand",
  "Task_Rechnung",
] as const;
