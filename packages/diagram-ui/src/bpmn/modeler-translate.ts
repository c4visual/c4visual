/**
 * German and English for the bpmn-js Modeler (plan key diagram-ui-bpmn-modeler-i18n): the texts
 * bpmn-js and diagram-js pass to their `translate` service (palette, context pad, popup menus,
 * search, modeling feedback) map to keys under `bpmn.modeler` in `ui.json`. No translation
 * package (ADR-0011): the Modeler gets this function as its `translate` service.
 * `test/bpmn-modeler-i18n.test.ts` scans bpmn-js and diagram-js for templates and fails on one
 * without a key here or without both texts.
 */
import type { ResourceKey } from "@c4visual/i18n";
import type { Translate } from "../canvas/vocabulary";

/** A key under `bpmn.modeler` in `ui.json`. */
export type ModelerTextKey =
  ResourceKey<"ui"> extends infer K
    ? K extends `bpmn.modeler.${infer Rest}`
      ? Rest
      : never
    : never;

/**
 * Every template of bpmn-js and diagram-js (the English text the libraries pass to `translate`)
 * and its key under `bpmn.modeler`. `{name}` placeholders become `{{name}}` in the texts.
 */
export const MODELER_TEMPLATES = {
  "Align elements": "action.align",
  "Change element": "action.changeElement",
  "Connect to other element": "action.connect",
  "Connect using association": "action.connectAssociation",
  "Connect using data input association": "action.connectDataInput",
  Delete: "action.delete",
  "Distribute elements horizontally": "action.distributeHorizontally",
  "Distribute elements vertically": "action.distributeVertically",
  "Add lane above": "action.laneAbove",
  "Add lane below": "action.laneBelow",
  "Open {element}": "action.open",
  "Search in diagram": "action.search",
  "Divide into three lanes": "action.splitThree",
  "Divide into two lanes": "action.splitTwo",
  "Add text annotation": "action.textAnnotation",
  "Align elements bottom": "align.bottom",
  "Align elements center": "align.center",
  "Align elements left": "align.left",
  "Align elements middle": "align.middle",
  "Align elements right": "align.right",
  "Align elements top": "align.top",
  "Append compensation activity": "append.compensationActivity",
  "Append conditional intermediate catch event": "append.conditionalCatchEvent",
  "Append end event": "append.endEvent",
  "Append gateway": "append.gateway",
  "Append intermediate/boundary event": "append.intermediateEvent",
  "Append message intermediate catch event": "append.messageCatchEvent",
  "Append receive task": "append.receiveTask",
  "Append signal intermediate catch event": "append.signalCatchEvent",
  "Append task": "append.task",
  "Append timer intermediate catch event": "append.timerCatchEvent",
  "Create data object reference": "create.dataObject",
  "Create data store reference": "create.dataStore",
  "Create end event": "create.endEvent",
  "Create gateway": "create.gateway",
  "Create group": "create.group",
  "Create intermediate/boundary event": "create.intermediateEvent",
  "Create pool/participant": "create.pool",
  "Create start event": "create.startEvent",
  "Create expanded sub-process": "create.subProcess",
  "Create task": "create.task",
  "Ad-hoc sub-process": "element.adHocSubProcess",
  "Ad-hoc sub-process (collapsed)": "element.adHocSubProcessCollapsed",
  "Ad-hoc sub-process (expanded)": "element.adHocSubProcessExpanded",
  "Boundary event": "element.boundaryEvent",
  "Business rule task": "element.businessRuleTask",
  "Call activity": "element.callActivity",
  "Cancel boundary event": "element.cancelBoundaryEvent",
  "Cancel end event": "element.cancelEndEvent",
  "Compensation boundary event": "element.compensationBoundaryEvent",
  "Compensation end event": "element.compensationEndEvent",
  "Compensation start event": "element.compensationStartEvent",
  "Compensation intermediate throw event": "element.compensationThrowEvent",
  "Complex gateway": "element.complexGateway",
  "Conditional boundary event": "element.conditionalBoundaryEvent",
  "Conditional boundary event (non-interrupting)":
    "element.conditionalBoundaryEventNonInterrupting",
  "Conditional intermediate catch event": "element.conditionalCatchEvent",
  "Conditional flow": "element.conditionalFlow",
  "Conditional start event": "element.conditionalStartEvent",
  "Conditional start event (non-interrupting)": "element.conditionalStartEventNonInterrupting",
  "Data object reference": "element.dataObject",
  "Data store reference": "element.dataStore",
  "Default flow": "element.defaultFlow",
  "Empty pool/participant": "element.emptyPool",
  "Empty pool/participant (removes content)": "element.emptyPoolRemovesContent",
  "End event": "element.endEvent",
  "Error boundary event": "element.errorBoundaryEvent",
  "Error end event": "element.errorEndEvent",
  "Error start event": "element.errorStartEvent",
  "Escalation boundary event": "element.escalationBoundaryEvent",
  "Escalation boundary event (non-interrupting)": "element.escalationBoundaryEventNonInterrupting",
  "Escalation end event": "element.escalationEndEvent",
  "Escalation start event": "element.escalationStartEvent",
  "Escalation start event (non-interrupting)": "element.escalationStartEventNonInterrupting",
  "Escalation intermediate throw event": "element.escalationThrowEvent",
  "Event-based gateway": "element.eventBasedGateway",
  "Event sub-process": "element.eventSubProcess",
  "Exclusive gateway": "element.exclusiveGateway",
  "Expanded pool/participant": "element.expandedPool",
  "Inclusive gateway": "element.inclusiveGateway",
  "Intermediate throw event": "element.intermediateThrowEvent",
  "Link intermediate catch event": "element.linkCatchEvent",
  "Link intermediate throw event": "element.linkThrowEvent",
  "Manual task": "element.manualTask",
  "Message boundary event": "element.messageBoundaryEvent",
  "Message boundary event (non-interrupting)": "element.messageBoundaryEventNonInterrupting",
  "Message intermediate catch event": "element.messageCatchEvent",
  "Message end event": "element.messageEndEvent",
  "Message start event": "element.messageStartEvent",
  "Message start event (non-interrupting)": "element.messageStartEventNonInterrupting",
  "Message intermediate throw event": "element.messageThrowEvent",
  "Parallel gateway": "element.parallelGateway",
  "Receive task": "element.receiveTask",
  "Script task": "element.scriptTask",
  "Send task": "element.sendTask",
  "Sequence flow": "element.sequenceFlow",
  "Service task": "element.serviceTask",
  "Signal boundary event": "element.signalBoundaryEvent",
  "Signal boundary event (non-interrupting)": "element.signalBoundaryEventNonInterrupting",
  "Signal intermediate catch event": "element.signalCatchEvent",
  "Signal end event": "element.signalEndEvent",
  "Signal start event": "element.signalStartEvent",
  "Signal start event (non-interrupting)": "element.signalStartEventNonInterrupting",
  "Signal intermediate throw event": "element.signalThrowEvent",
  "Start event": "element.startEvent",
  "Sub-process": "element.subProcess",
  "Sub-process (collapsed)": "element.subProcessCollapsed",
  "Sub-process (expanded)": "element.subProcessExpanded",
  Task: "element.task",
  "Terminate end event": "element.terminateEndEvent",
  "Timer boundary event": "element.timerBoundaryEvent",
  "Timer boundary event (non-interrupting)": "element.timerBoundaryEventNonInterrupting",
  "Timer intermediate catch event": "element.timerCatchEvent",
  "Timer start event": "element.timerStartEvent",
  "Timer start event (non-interrupting)": "element.timerStartEventNonInterrupting",
  Transaction: "element.transaction",
  "User task": "element.userTask",
  "Data object must be placed within a pool/participant.": "error.dataObjectOutsidePool",
  "flow elements must be children of pools/participants": "error.flowElementOutsidePool",
  Collection: "marker.collection",
  Loop: "marker.loop",
  "Toggle non-interrupting": "marker.nonInterrupting",
  "Parallel multi-instance": "marker.parallel",
  "Participant multiplicity": "marker.participantMultiplicity",
  "Sequential multi-instance": "marker.sequential",
  "Activate global connect tool": "tool.connect",
  "Activate hand tool": "tool.hand",
  "Activate lasso tool": "tool.lasso",
  "Activate create/remove space tool": "tool.space",
} as const satisfies Readonly<Record<string, ModelerTextKey>>;

/** diagram-js's `translate` service: a template and its `{name}` replacements to the text. */
export type ModelerTranslate = (
  template: string,
  replacements?: Readonly<Record<string, string>>,
) => string;

const KEYS: Readonly<Record<string, ModelerTextKey | undefined>> = MODELER_TEMPLATES;

/**
 * The Modeler's `translate` service for `t` (the `ui` namespace of one language). A template
 * this map does not know (a newer bpmn-js) keeps its English text, with the replacements filled
 * in as diagram-js does.
 */
export function modelerTranslate(t: Translate): ModelerTranslate {
  return (template, replacements = {}) => {
    const key = KEYS[template];
    if (key === undefined) {
      return template.replace(/{([^}]+)}/g, (match, name: string) => replacements[name] ?? match);
    }
    // diagram-js sets the texts as attributes and text content, never as HTML.
    return t(`bpmn.modeler.${key}`, { ...replacements, interpolation: { escapeValue: false } });
  };
}

/**
 * The one module the Modeler gets beyond its defaults: it replaces diagram-js's `translate`
 * service and adds no behaviour, so saves stay as ADR-0025 describes.
 */
export function modelerTranslateModule(t: Translate): { translate: ["value", ModelerTranslate] } {
  return { translate: ["value", modelerTranslate(t)] };
}
