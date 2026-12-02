/** One-shot, read-only planning. The real browser compiles in a module worker. */
import { type ProcessDraftRefusal, planProcessDiagram } from "@c4visual/engine";
import type { FileSet, OrgKey, ProcessKey, SetLanePerformer } from "@c4visual/model";
import type { NewDiagram } from "./new-diagram";

export interface GenerateDiagramRequest {
  readonly files: FileSet;
  readonly process: ProcessKey;
  readonly department: OrgKey;
}
export type GenerateDiagramResult =
  | { readonly ok: true; readonly diagram: NewDiagram & { readonly generated: true } }
  | ProcessDraftRefusal;

/** Canonical generator, targeted setters and gate; no architecture writes. */
export async function planDiagram(request: GenerateDiagramRequest): Promise<GenerateDiagramResult> {
  const result = await planProcessDiagram(request.files, request.process, {
    department: request.department,
  });
  if (!result.ok) return result;
  const file = [...result.extraChanges.upsert][0];
  if (file === undefined) throw new Error("missing generated diagram");
  return {
    ok: true,
    diagram: {
      path: file.path,
      xml: file.content,
      lanes: result.operations.filter(
        (operation): operation is SetLanePerformer => operation.op === "setLanePerformer",
      ),
      generated: true,
    },
  };
}
