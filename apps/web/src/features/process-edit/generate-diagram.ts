import type { ProcessDraftRefusal } from "@c4visual/engine";
import type { GenerateDiagramRequest, GenerateDiagramResult } from "./generate-diagram-plan";

/** One task per click, terminated on completion, abort or failure. Tests without Worker use the same planner. */
export function generateDiagram(
  request: GenerateDiagramRequest,
  signal: AbortSignal,
): Promise<GenerateDiagramResult> {
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  if (typeof Worker === "undefined")
    return import("./generate-diagram-plan").then(({ planDiagram }) => planDiagram(request));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./process-diagram.worker.ts", import.meta.url), {
      type: "module",
    });
    const finish = () => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      finish();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<GenerateDiagramResult | { readonly error: true }>) => {
      finish();
      if ("error" in event.data) reject(new Error("generation failed"));
      else resolve(event.data);
    };
    worker.onerror = () => {
      finish();
      reject(new Error("generation failed"));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error("generation failed"));
    };
    try {
      worker.postMessage(request);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

/** Plain, bounded explanations; never render compiler payloads, paths or source as product copy. */
export function generationRefusal(
  result: ProcessDraftRefusal,
): "occupied" | "performer" | "unsupported" | "gate" {
  if (result.reason === "invalid_context") {
    if (
      result.issues.some((issue) =>
        ["path_exists", "path_referenced", "already_has_bpmn"].includes(issue.reason),
      )
    )
      return "occupied";
    if (result.issues.some((issue) => issue.reason === "unsupported_performer")) return "performer";
  }
  return result.reason === "unsafe_result" || result.reason === "operation_refused"
    ? "gate"
    : "unsupported";
}
