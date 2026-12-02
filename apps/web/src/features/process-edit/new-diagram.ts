/**
 * A BPMN diagram for a process without one (web-process-new-diagram, ADR-0025 "What the modeler
 * does not do"): what the journey offers per kind of process (`diagramEntry`), and the
 * template the process editor starts a new diagram from (`newDiagramTemplate`, one pool named
 * after the process with one start event, ids derived from the process id) at its new path
 * (`newDiagramPath`; on a ref's new head again when that path is taken there,
 * `rebasedDiagramPath`). Saving writes that file and `setProcessBpmn` in one change. Processes
 * whose steps exist only in the DSL get no template: a diagram from their steps comes from the
 * interview's BPMN generator (ADR-0017). Pure.
 */
import {
  allElements,
  type CompanyModel,
  caseFoldedPath,
  isPortablePathSegment,
  type Process,
  type SetLanePerformer,
} from "@c4visual/model";
import { dslPath } from "../views/names";

/**
 * What the journey header offers for a process: `edit` ("BPMN bearbeiten", it has a `.bpmn`),
 * `create` ("Diagramm anlegen": no `.bpmn` and no steps, the editor starts from the template) or
 * `generator` (steps only in the DSL: explicit canonical generation, no empty template).
 */
export type DiagramEntry = "edit" | "create" | "generator";

export function diagramEntry(process: Pick<Process, "bpmnFile" | "steps">): DiagramEntry {
  if (process.bpmnFile !== undefined) return "edit";
  return process.steps.length === 0 ? "create" : "generator";
}

/** A new diagram of a process: where the save writes it and the text the modeler starts from. */
export interface NewDiagram {
  /** Workspace path: `departments/<id>/processes/<process>.bpmn`. */
  readonly path: string;
  readonly xml: string;
  /** Canonical generated lane mappings, reapplied before manual edits on a rebase. */
  readonly lanes?: readonly SetLanePerformer[];
  readonly generated?: true;
}

/** The paths of the loaded commit's files (a `FileSet`, `LinkWorkingCopy.loaded`). */
export interface ExistingFiles {
  has(path: string): boolean;
  keys(): Iterable<string>;
}

/** The folded spellings (`caseFoldedPath`) of `paths`: the names a case-insensitive disk sees. */
function foldedPaths(paths: Iterable<string>): Set<string> {
  const folded = new Set<string>();
  for (const path of paths) folded.add(caseFoldedPath(path));
  return folded;
}

/**
 * Where a new diagram of `process` goes: `departments/<id>/processes/<process id>.bpmn`, `<id>`
 * the department folder of the declaring `.c4v` (spec §3: a department's `.bpmn` files lie in its
 * folder). A path another process of `model` already names as its `bpmn`, or one of `files` (the
 * loaded commit's, also a `.bpmn` no process names) has, gets `-2`, `-3`, … so a new diagram never
 * overwrites a file that is already there. A process whose id is a Windows device name (`aux`,
 * `nul`, `prn`, `con`, `com1`, …) gets the suffix too (`aux-2.bpmn`): Windows cannot check out
 * `aux.bpmn`, and the save refuses such a path (`isPortablePathSegment`). Paths compare
 * as a case-insensitive disk does (`caseFoldedPath`): process `O2C` beside `o2c.bpmn` gets
 * `O2C-2.bpmn`, since every save refuses a case twin of a file that is there. Without `files`
 * only the folder is certain (enough for `processEditAccess`).
 */
export function newDiagramPath(
  process: Pick<Process, "key" | "id" | "provenance" | "department">,
  model: CompanyModel,
  files?: ExistingFiles,
): string {
  const [root, folder] = process.provenance.file.split("/");
  const department =
    root === "departments" && folder !== undefined ? folder : dslPath(process.department);
  const taken = foldedPaths([
    ...allElements(model).flatMap((element) =>
      element.kind === "process" && element.key !== process.key && element.bpmnFile !== undefined
        ? [element.bpmnFile]
        : [],
    ),
    ...(files?.keys() ?? []),
  ]);
  const base = `departments/${department}/processes/${process.id}`;
  const exists = (candidate: string) => taken.has(caseFoldedPath(candidate));
  // The file name alone is judged: the folder is the department's, which is there already.
  let suffix = isPortablePathSegment(`${process.id}.bpmn`) ? 1 : 2;
  const candidate = () => (suffix === 1 ? `${base}.bpmn` : `${base}-${suffix}.bpmn`);
  while (exists(candidate())) suffix++;
  return candidate();
}

/**
 * Where a new diagram goes once the editor moves to the ref's new head (the rebase dialog's
 * "Aktualisieren"): `path` while it stays free there, else a free path again
 * (`newDiagramPath` on the head's `model` and `files`), so two processes never share one `.bpmn`.
 * `path` is taken when another process of the head names it, or the head has the file and
 * `process` (as the head has it) does not name it: the same path made meanwhile is
 * the process's own diagram, which "Mein neues Diagramm" replaces. Paths compare as a
 * case-insensitive disk does (`caseFoldedPath`): a case twin of `path` takes it too.
 */
export function rebasedDiagramPath(
  path: string,
  process: Pick<Process, "key" | "id" | "provenance" | "department" | "bpmnFile">,
  model: CompanyModel,
  files: ExistingFiles,
): string {
  const folded = caseFoldedPath(path);
  const named = allElements(model).some(
    (element) =>
      element.kind === "process" &&
      element.key !== process.key &&
      element.bpmnFile !== undefined &&
      caseFoldedPath(element.bpmnFile) === folded,
  );
  const twin = [...files.keys()].some((file) => file !== path && caseFoldedPath(file) === folded);
  const free = !named && !twin && (process.bpmnFile === path || !files.has(path));
  return free ? path : newDiagramPath(process, model, files);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The template of a new diagram: plain BPMN 2.0 with diagram interchange (ADR-0006, no
 * extensions), one pool (a participant named after the process, as bpmn-js draws a collaboration)
 * with one start event. The ids derive from the process id (`o2c`: `Participant_o2c`,
 * `Process_o2c`, `StartEvent_o2c`, …), so the same process always gets the same text; DSL ids are
 * identifiers (`[A-Za-z_][A-Za-z0-9_]*`, spec §2), so they are valid XML ids.
 */
export function newDiagramTemplate(input: {
  /** The process id (its DSL path, `o2c`). */
  readonly id: string;
  /** The process's display name: the pool's name. */
  readonly name: string;
  /** The app version (`exporterVersion`, as the modeler writes it). */
  readonly exporterVersion: string;
}): string {
  const { id } = input;
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions_${id}" targetNamespace="http://bpmn.io/schema/bpmn" exporter="C4visual" exporterVersion="${escapeXml(input.exporterVersion)}">
  <bpmn:collaboration id="Collaboration_${id}">
    <bpmn:participant id="Participant_${id}" name="${escapeXml(input.name)}" processRef="Process_${id}" />
  </bpmn:collaboration>
  <bpmn:process id="Process_${id}" isExecutable="false">
    <bpmn:startEvent id="StartEvent_${id}" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_${id}">
    <bpmndi:BPMNPlane id="BPMNPlane_${id}" bpmnElement="Collaboration_${id}">
      <bpmndi:BPMNShape id="Participant_${id}_di" bpmnElement="Participant_${id}" isHorizontal="true">
        <dc:Bounds x="160" y="80" width="600" height="250" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="StartEvent_${id}_di" bpmnElement="StartEvent_${id}">
        <dc:Bounds x="232" y="187" width="36" height="36" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}

/** The new diagram of `process` (see the module comment); `files` as for `newDiagramPath`. */
export function newDiagram(
  process: Pick<Process, "key" | "id" | "name" | "provenance" | "department">,
  model: CompanyModel,
  exporterVersion: string,
  files?: ExistingFiles,
): NewDiagram {
  return {
    path: newDiagramPath(process, model, files),
    xml: newDiagramTemplate({ id: process.id, name: process.name, exporterVersion }),
  };
}
