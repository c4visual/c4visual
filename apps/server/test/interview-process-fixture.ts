// A small company for the process interview (ADR-0017, update 2026-12-12): Sales's process
// „Auftrag annehmen“ with a drawn diagram whose steps are written in the DSL in reverse order, a
// lane, a Medienbruch, an unlinked step, an unmapped task, a stage, a follow-up and a hand-off
// hint to another department's process.

export const ORDER_BPMN_PATH = "departments/sales/order.bpmn";
export const ORDER_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="order_process" isExecutable="false">
    <bpmn:laneSet id="lanes">
      <bpmn:lane id="Lane_clerk" name="Innendienst">
        <bpmn:flowNodeRef>start</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>pruefen</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>erfassen</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>freigeben</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>archivieren</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>end</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="start" />
    <bpmn:task id="pruefen" name="Anfrage prüfen" />
    <bpmn:task id="erfassen" name="Auftrag erfassen" />
    <bpmn:task id="freigeben" name="Auftrag freigeben" />
    <bpmn:task id="archivieren" name="Ablegen" />
    <bpmn:endEvent id="end" />
    <bpmn:sequenceFlow id="f1" sourceRef="start" targetRef="pruefen" />
    <bpmn:sequenceFlow id="f2" sourceRef="pruefen" targetRef="erfassen" />
    <bpmn:sequenceFlow id="f3" sourceRef="erfassen" targetRef="freigeben" />
    <bpmn:sequenceFlow id="f4" sourceRef="freigeben" targetRef="archivieren" />
    <bpmn:sequenceFlow id="f5" sourceRef="archivieren" targetRef="end" />
  </bpmn:process>
</bpmn:definitions>
`;

export const PROCESS_FILES: Readonly<Record<string, string>> = {
  "catalog/value-streams.c4v":
    'valueStream o2c "Order-to-Cash" { stage auftrag "Auftrag" stage versand "Versand" }\n',
  "catalog/data.c4v": 'transactionData auftrag "Kundenauftrag" { origin erp }\n',
  "departments/sales/sales.c4v": [
    'department sales "Sales" {',
    '  role clerk "Innendienst" {}',
    '  process order "Auftrag annehmen" {',
    "    category core",
    '    description "Vom Anruf bis zum freigegebenen Auftrag"',
    '    bpmn "order.bpmn"',
    "    stage o2c.auftrag",
    "    triggers quote",
    "    lane Lane_clerk { role clerk }",
    "    step freigeben {}",
    "    step erfassen { system erp reads auftrag }",
    "    step pruefen { system crm writes auftrag }",
    "  }",
    '  process quote "Angebot nachfassen" { category support step anrufen "Kunde anrufen" { manual } }',
    "}",
    "",
  ].join("\n"),
  [ORDER_BPMN_PATH]: ORDER_BPMN,
  "departments/other/other.c4v": [
    'department other "Other" {',
    '  process liefern "Liefern" { category core stage o2c.versand description "OTHER_PROCESS_DETAIL"',
    '    step packen "OTHER_STEP_NAME" { system erp reads auftrag } }',
    "}",
    "",
  ].join("\n"),
};
