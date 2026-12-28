import { parseBpmn, processBranches } from "@c4visual/bpmn";
import type { ProcessBranches } from "@c4visual/model";

/** One flow node of a BPMN file: its id, its drawn label and whether it is a task. */
export interface DiagramNode {
  readonly id: string;
  readonly name?: string;
  readonly task: boolean;
}

/** The flow nodes of a BPMN file, `null` for text that is no BPMN file the parser reads. */
export type DiagramNodesFunction = (xml: string) => Promise<readonly DiagramNode[] | null>;

/** Worker-only: parses one file. The request thread asks `ModelService.diagramNodes`. */
export const diagramNodes: DiagramNodesFunction = async (xml) => {
  const parsed = await parseBpmn(xml);
  if (!parsed.ok) return null;
  return parsed.document.flowNodes.map(({ id, name, task }) => ({
    id,
    ...(name === undefined ? {} : { name }),
    task,
  }));
};

/** The branches a BPMN file draws, `null` for text that is no BPMN file the parser reads. */
export type DiagramBranchesFunction = (xml: string) => Promise<ProcessBranches | null>;

/** Worker-only, as {@link diagramNodes}. The request thread asks `ModelService.diagramBranches`. */
export const diagramBranches: DiagramBranchesFunction = async (xml) => {
  const parsed = await parseBpmn(xml);
  return parsed.ok ? processBranches(parsed.document) : null;
};
