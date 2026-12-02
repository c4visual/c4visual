/**
 * "Neuer Prozess" on Mein Bereich (web-process-new; ADR-0006: KeyUsers draw processes;
 * ADR-0022), pure: the dialog's fields as edit operations, and the new diagram that comes with
 * them.
 *
 * - **Schritte auflisten** (`steps`): `addProcess` with the named steps (blank rows left out),
 *   then `setDescription` of the new process when a Kurzbeschreibung was typed. An operation
 *   proposal, or an Expert's `commitEdits`.
 * - **Diagramm zeichnen** (`draw`): the same batch is previewed, and the proposal adds `bpmn` to
 *   `addProcess` and sends the template of `newDiagramTemplate` (one pool named after the process,
 *   one start event) at `newDiagramPath` as `extraChanges` (`newProcessProposal`), in one
 *   proposal. The preview leaves `bpmn` out: the template is not in the ref yet, so planned alone
 *   the file would be missing. A new process and a process without a diagram ("Diagramm anlegen")
 *   so start from the same template at the same path, which skips every file of the proposal's
 *   base commit (`newProcessDiagram` with its `files`): the template never overwrites a `.bpmn`
 *   that is already there, also one that no process names.
 *
 * The page picks the id (`newProcessId`, the planner's `suggestId` rule over every process id,
 * spec §4: process ids are global), since `setDescription`, the path of the diagram and the
 * editor page after the proposal need it. The planner stays the authority: an id it finds taken
 * refuses with `id_taken` or `invalid_id` and its suggestion, which the dialog takes
 * (`suggestedProcessId`).
 */
import type { FileChanges } from "@c4visual/api-contract";
import {
  type AddProcess,
  type CompanyModel,
  type EditFailure,
  type EditOperation,
  elementsOfKind,
  type OrgKey,
  type ProcessKey,
  suggestId,
} from "@c4visual/model";
import { type ExistingFiles, type NewDiagram, newDiagram } from "../process-edit/new-diagram";

/** How the dialog describes the process: "Diagramm zeichnen" or "Schritte auflisten". */
export type NewProcessMode = "draw" | "steps";

/** The dialog's fields as typed. */
export interface NewProcessInput {
  readonly department: OrgKey;
  readonly name: string;
  /** The id to declare (`newProcessId`, or the Expert's). */
  readonly id: string;
  /** "Kurzbeschreibung"; blank: none. */
  readonly description: string;
  readonly mode: NewProcessMode;
  /** The step rows in order ("Schritte auflisten" only); blank rows are left out. */
  readonly steps: readonly string[];
}

/** `process:<id>`. */
export function processKeyOf(id: string): ProcessKey {
  return `process:${id}` as ProcessKey;
}

/**
 * The id of a new process named `name`: `Reklamation` → `reklamation`, `Angebot & Auftrag` →
 * `angebot_auftrag`, a leading digit gets `process_`, an id another process has `_2`, `_3`, ….
 */
export function newProcessId(name: string, model: CompanyModel): string {
  const taken = new Set(elementsOfKind(model, "process").map((process) => process.id));
  return suggestId(name, taken, "process");
}

/** The planner's suggestion for a taken or invalid id, else `undefined`. */
export function suggestedProcessId(failure: EditFailure | undefined): string | undefined {
  const suggestion = failure?.params.suggestion;
  return (failure?.reason === "id_taken" || failure?.reason === "invalid_id") &&
    typeof suggestion === "string"
    ? suggestion
    : undefined;
}

/**
 * The batch the dialog previews: `addProcess` (with the named steps in `steps` mode), then
 * `setDescription` of the new process for a Kurzbeschreibung. Empty while the name is blank.
 */
export function newProcessOperations(input: NewProcessInput): EditOperation[] {
  const name = input.name.trim();
  if (name === "") return [];
  const steps =
    input.mode === "steps"
      ? input.steps.map((step) => step.trim()).filter((step) => step !== "")
      : [];
  const add: AddProcess = {
    op: "addProcess",
    department: input.department,
    name,
    id: input.id.trim(),
    ...(steps.length === 0 ? {} : { steps: steps.map((step) => ({ name: step })) }),
  };
  const description = input.description.trim();
  return description === ""
    ? [add]
    : [add, { op: "setDescription", element: processKeyOf(add.id ?? ""), description }];
}

/**
 * The new process's diagram: `newDiagramTemplate` at `newDiagramPath`, as "Diagramm anlegen"
 * starts a process without one (`departments/<id>/processes/<process>.bpmn`, `<id>` the folder of
 * the department's declaration). `files` are those of the commit the proposal starts from (the
 * preview's `baseCommit`, `commitFilesQuery`): a path one of them has, also a `.bpmn` that no
 * process names, gets `-2`, `-3`, …, as in the process editor. `undefined` while they
 * load (the Expert's file list): then only the folder and the paths the processes name count.
 */
export function newProcessDiagram(
  input: { readonly department: OrgKey; readonly id: string; readonly name: string },
  model: CompanyModel,
  exporterVersion: string,
  files: ExistingFiles | undefined,
): NewDiagram {
  const department = model.elements[input.department];
  if (department === undefined) throw new RangeError(`no department ${input.department}`);
  return newDiagram(
    {
      key: processKeyOf(input.id),
      id: input.id,
      name: input.name.trim(),
      department: input.department,
      // Where the process is declared: in the department's folder, as its declaration is.
      provenance: department.provenance,
    },
    model,
    exporterVersion,
    files,
  );
}

/** What "Weiter zum Diagramm" sends: the batch with `bpmn`, and the template as `extraChanges`. */
export interface NewProcessProposal {
  readonly operations: readonly EditOperation[];
  readonly extraChanges: FileChanges;
}

/** The previewed batch of "Diagramm zeichnen" as the proposal sends it (see the module comment). */
export function newProcessProposal(
  operations: readonly EditOperation[],
  diagram: NewDiagram,
): NewProcessProposal {
  return {
    operations: operations.map((operation) =>
      operation.op === "addProcess" ? { ...operation, bpmn: diagram.path } : operation,
    ),
    extraChanges: { upsert: [{ path: diagram.path, content: diagram.xml }], delete: [] },
  };
}
