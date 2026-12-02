/**
 * The tasks of the diagram as it is drawn (web-step-linking-panel): what the linking panel names
 * a task by (renamed on the canvas), its lane, whether it is new in this session, the order the
 * unlinked-task navigation walks, and the task list of a file without a drawing; its lanes and
 * pools, and the lanes around each task, for the lane performers (web-step-linking-lanes-expert);
 * the drawing's text and the parsed loaded `.bpmn` (web-process-editor-live-findings: the working
 * copy compiles the drawing, and the links whose element it deleted are links the save removes,
 * `orphanedLinks`). Parsed with `@c4visual/bpmn` (`parseBpmn`, `stepOrder`): the loaded `.bpmn`
 * at once, then the modeler's drawing (`saveXML`) shortly after each change. After a rebase that
 * keeps "Meine Fassung" the drawing is compared with the new head's `.bpmn` (`base`
 * and 842), not with the old commit's the modeler imported: the save bar's counts, the 'neu'
 * chips and the orphan check all see what the save diffs against.
 */
import { type BpmnDocument, type BpmnFlowNode, parseBpmn, stepOrder } from "@c4visual/bpmn";
import { useEffect, useMemo, useState } from "react";

/** How long the drawing rests after a change before it is read again (ms). */
export const DRAWING_DEBOUNCE_MS = 200;

export interface DrawingTask {
  readonly id: string;
  /** The task's name on the canvas, whitespace collapsed. */
  readonly name?: string;
  /** The innermost lane listing it. */
  readonly lane?: { readonly id: string; readonly name?: string };
  /** Drawn in this session: not in the `.bpmn` the drawing is compared with (`Drawing.base`). */
  readonly isNew: boolean;
}

/** A lane or a pool (participant): what a `lane <id>` statement can name (spec §13). */
export interface DrawingLane {
  readonly id: string;
  readonly name?: string;
  /** A pool (participant), not a lane. */
  readonly pool: boolean;
}

export interface Drawing {
  /** The parsed document (the coverage counts its tasks with `processCoverage`). */
  readonly document: BpmnDocument;
  /** Flow nodes (tasks, events, gateways, …) by BPMN id. */
  readonly nodes: ReadonlyMap<string, BpmnFlowNode>;
  /** Lanes and pools by BPMN id. */
  readonly lanes: ReadonlyMap<string, DrawingLane>;
  /**
   * The lanes around a flow node, innermost first: its lane, the lanes enclosing it, then its
   * pool. The engine takes the first the process maps (`stepSequences`' `lanes`).
   */
  readonly laneChain: (id: string) => readonly string[];
  /** Ids of the tasks (`BpmnFlowNode.task`) in step order: the task list and the navigation. */
  readonly tasks: readonly string[];
  /** The task (or other flow node) with this id, or `undefined`. */
  readonly task: (id: string) => DrawingTask | undefined;
  /** The loaded `.bpmn` (what the modeler imported), parsed; `undefined` when it does not parse. */
  readonly loaded: BpmnDocument | undefined;
  /**
   * What the drawing is compared with (the save bar's counts, `DrawingTask.isNew`, the orphan
   * check): `loaded`, or after a rebase that kept "Meine Fassung" the new head's `.bpmn`, parsed,
   * as the save diffs against it.
   */
  readonly base: BpmnDocument | undefined;
  /** The drawing's `.bpmn` text (`saveXML`) once it changed; `undefined` while it is as loaded. */
  readonly xml?: string;
  /** The modeler change (`useDrawing`'s `revision`) the drawing was read at; 0 as loaded. */
  readonly revision: number;
}

/**
 * A parsed document as the page reads it; `base` (else `loaded`) tells the drawn tasks from the
 * loaded ones; `drawn` is the drawing's text and modeler revision when it is not the loaded one.
 */
export function drawingOf(
  document: BpmnDocument,
  loaded: BpmnDocument | undefined,
  drawn?: { readonly xml: string; readonly revision: number },
  base: BpmnDocument | undefined = loaded,
): Drawing {
  const nodes = new Map(document.flowNodes.map((node) => [node.id, node]));
  const lanes = new Map(document.lanes.map((lane) => [lane.id, lane]));
  const pools = new Map(
    document.processes.flatMap((process) =>
      process.participant === undefined ? [] : [[process.id, process.participant] as const],
    ),
  );
  const shapes = new Map<string, DrawingLane>();
  for (const participant of document.participants) {
    const { id, name } = participant;
    shapes.set(id, { id, ...(name === undefined ? {} : { name }), pool: true });
  }
  for (const { id, name } of document.lanes) {
    shapes.set(id, { id, ...(name === undefined ? {} : { name }), pool: false });
  }
  const baseIds = new Set((base ?? document).flowNodes.map((node) => node.id));
  const tasks = stepOrder(document).filter((id) => nodes.get(id)?.task === true);
  return {
    document,
    nodes,
    lanes: shapes,
    laneChain: (id) => {
      const node = nodes.get(id);
      if (node === undefined) return [];
      const chain: string[] = [];
      for (let lane = node.lane; lane !== undefined; lane = lanes.get(lane)?.parent) {
        if (chain.includes(lane)) break;
        chain.push(lane);
      }
      const pool = pools.get(node.process);
      if (pool !== undefined) chain.push(pool);
      return chain;
    },
    tasks,
    loaded,
    base,
    revision: drawn?.revision ?? 0,
    ...(drawn === undefined ? {} : { xml: drawn.xml }),
    task: (id) => {
      const node = nodes.get(id);
      if (node === undefined) return undefined;
      const lane = node.lane === undefined ? undefined : lanes.get(node.lane);
      return {
        id,
        ...(node.name === undefined ? {} : { name: node.name }),
        ...(lane === undefined
          ? {}
          : { lane: { id: lane.id, ...(lane.name === undefined ? {} : { name: lane.name }) } }),
        isNew: !baseIds.has(id),
      };
    },
  };
}

async function parsed(xml: string): Promise<BpmnDocument | undefined> {
  const result = await parseBpmn(xml);
  return result.ok ? result.document : undefined;
}

/** `xml` parsed; `undefined` while it parses, when it does not parse, and for no `xml`. */
function useParsedBpmn(xml: string | undefined): BpmnDocument | undefined {
  const [done, setDone] = useState<{ xml: string; document: BpmnDocument | undefined }>();
  useEffect(() => {
    if (xml === undefined) return;
    let current = true;
    void parsed(xml).then((document) => {
      if (current) setDone({ xml, document });
    });
    return () => {
      current = false;
    };
  }, [xml]);
  return xml !== undefined && done?.xml === xml ? done.document : undefined;
}

/**
 * The drawing: `loadedXml` parsed at once, and after each `revision` (a modeler change) what
 * `read` returns (`saveXML`), once the drawing rested `DRAWING_DEBOUNCE_MS`. `undefined` until the
 * first parse, or when the `.bpmn` does not parse. `baseXml` is what the drawing is compared with
 * when it is not `loadedXml` (`LoadedDiagram.base`, after a rebase that kept "Meine Fassung");
 * while it parses, or when it does not parse, the drawing is compared with `loadedXml`.
 */
export function useDrawing(
  loadedXml: string | undefined,
  revision: number,
  read: () => Promise<string | undefined>,
  baseXml?: string,
): Drawing | undefined {
  const [loaded, setLoaded] = useState<{ xml: string; document: BpmnDocument | undefined }>();
  const [drawn, setDrawn] = useState<{ revision: number; xml: string; document: BpmnDocument }>();

  useEffect(() => {
    if (loadedXml === undefined) return;
    let current = true;
    void parsed(loadedXml).then((document) => {
      if (current) setLoaded({ xml: loadedXml, document });
    });
    return () => {
      current = false;
    };
  }, [loadedXml]);

  useEffect(() => {
    if (revision === 0) {
      setDrawn(undefined);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      void read()
        .then(async (xml) => {
          if (xml === undefined) return;
          const document = await parsed(xml);
          if (current && document !== undefined) setDrawn({ revision, xml, document });
        })
        // A drawing that cannot be read right now (no diagram loaded): the last one stays.
        .catch(() => undefined);
    }, DRAWING_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [revision, read]);

  const loadedDocument = loaded?.xml === loadedXml ? loaded?.document : undefined;
  const baseDocument = useParsedBpmn(baseXml) ?? loadedDocument;
  return useMemo(() => {
    const document = drawn?.document ?? loadedDocument;
    if (document === undefined) return undefined;
    return drawingOf(
      document,
      loadedDocument,
      drawn === undefined ? undefined : { xml: drawn.xml, revision: drawn.revision },
      baseDocument,
    );
  }, [drawn, loadedDocument, baseDocument]);
}
