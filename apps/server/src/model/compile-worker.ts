// The compile worker thread: runs the engine's `compile` and `applyOperations` for
// `CompilePool`, off the server's event loop. Bundled as `dist/compile-worker.mjs`
// (vite.config.ts, mode `compile-worker`), which the engine version hashes; from the sources it
// starts through compile-worker-source.ts.

import {
  applyOperations,
  compile,
  plannedDeclarations,
  planProcessDiagram,
  planProcessDraft,
} from "@c4visual/engine";
import { translateDemo } from "../demo/demo-exchange.ts";
import { compareDiagramPairs } from "./compare-diagram-pairs.ts";
import { serveCompiles } from "./compile-pool.ts";
import { diagramBranches, diagramNodes } from "./diagram-nodes.ts";

serveCompiles(
  compile,
  applyOperations,
  {
    apply: applyOperations,
    declarations: plannedDeclarations,
    processDraft: planProcessDraft,
    processDiagram: planProcessDiagram,
  },
  compareDiagramPairs,
  diagramNodes,
  diagramBranches,
  translateDemo,
);
