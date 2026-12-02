/**
 * The modeler surface of the process editor, loaded with `React.lazy` from the editor page only
 * (`process-edit-page.tsx`), so no other page imports it. `BpmnModelerView` imports the bpmn-js
 * Modeler itself on first use (packages/diagram-ui), and the bundle guard keeps the Modeler out of
 * the initial download.
 */
export { BpmnModelerView as ProcessModeler } from "@c4visual/diagram-ui";
