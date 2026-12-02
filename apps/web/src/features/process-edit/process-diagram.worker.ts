/// <reference lib="webworker" />
import { type GenerateDiagramRequest, planDiagram } from "./generate-diagram-plan";

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.addEventListener("message", (event: MessageEvent<GenerateDiagramRequest>) => {
  void planDiagram(event.data).then(
    (result) => scope.postMessage(result),
    () => scope.postMessage({ error: true }),
  );
});
