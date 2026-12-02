import type { ProcessDescription } from "@c4visual/model";
import { choices, terminalChoice } from "../../model/test/process-description-fixtures";

/** Deliberately mixes long DE/EN labels, umlauts/quotes and two lanes for browser/roundtrip proof. */
export function interviewDescription(terminal = false): ProcessDescription {
  const source = terminal ? terminalChoice(2) : choices(2);
  const rename = (id: string) => `Draft_${id}`;
  const longTask = (id: string) =>
    id.includes("Task_A")
      ? "Kundenanforderung einschließlich Liefertermin, abweichender Konditionen und technischer Rückfragen gemeinsam mit den zuständigen Fachbereichen vollständig prüfen und dokumentieren"
      : "Review the request with the responsible specialist team, clarify outstanding delivery and commercial details, and document the agreed next steps for the requester";
  return {
    ...source,
    id: "Draft_Process",
    name: "Lieferantenanfrage prüfen – Supplier request assessment",
    department: "org:vertrieb",
    pool: { id: "Draft_Pool" },
    lanes: [
      {
        id: "Draft_Lane_Sales",
        name: "Vertriebsinnendienst und internationale Kundenbetreuung",
        performer: "role:vertrieb.innendienst",
      },
      {
        id: "Draft_Lane_Unknown",
        name: "Bereich Vertrieb – noch nicht zugeordnete Verantwortung",
        performer: "org:vertrieb",
      },
    ],
    nodes: source.nodes.map((node) => {
      const base = {
        ...node,
        id: rename(node.id),
        lane: node.id.includes("Task_B") ? "Draft_Lane_Unknown" : "Draft_Lane_Sales",
      };
      if (node.kind === "xorSplit")
        return {
          ...base,
          kind: "xorSplit",
          name:
            node.id === "Split_0"
              ? "Ist die Bestellung nach vollständiger kaufmännischer und technischer Prüfung zur weiteren Bearbeitung freigegeben?"
              : "Has the specialist team checked all request details and approved the proposed next steps?",
          branches: node.branches.map((branch, index) => ({
            flow: rename(branch.flow),
            label:
              index === 0
                ? "Ja – die Angaben sind vollständig und fachlich freigegeben"
                : "Not yet approved; clarify the outstanding points with the requester",
          })),
          ...(node.pairedJoin === undefined
            ? { pairedJoin: undefined }
            : { pairedJoin: rename(node.pairedJoin) }),
        };
      if (node.kind === "xorJoin") return { ...base, kind: "xorJoin", split: rename(node.split) };
      if (node.kind === "task")
        return {
          ...base,
          kind: "task",
          name: longTask(node.id),
          links: {
            manual: true,
            system: "element:metadata_only",
            reads: ["data:metadata_only"],
            via: ["interface:metadata_only"],
          },
        };
      return {
        ...base,
        kind: node.kind,
        name:
          node.kind === "noneStart"
            ? "Anfrage eingegangen / Request received"
            : "Bearbeitung abgeschlossen / Completed",
      };
    }) as ProcessDescription["nodes"],
    flows: source.flows.map((flow) => ({
      id: rename(flow.id),
      source: rename(flow.source),
      target: rename(flow.target),
    })),
    openPoints: [
      {
        reason: "unsupported_event",
        statement: "A timed reminder remains an open point, not an invented event.",
      },
    ],
  };
}
/**
 * A loop around a parallel block, over the same two lanes and with long DE/EN labels: the
 * browser/roundtrip proof for the parallel and loop gateways and the repeat flow's corridor.
 */
export function interviewFlowsDescription(): ProcessDescription {
  const sales = "Draft_Lane_Sales";
  const unknown = "Draft_Lane_Unknown";
  return {
    id: "Draft_Process",
    name: "Angebot erstellen und freigeben – Quotation approval",
    department: "org:vertrieb",
    pool: { id: "Draft_Pool" },
    lanes: [
      {
        id: sales,
        name: "Vertriebsinnendienst und internationale Kundenbetreuung",
        performer: "role:vertrieb.innendienst",
      },
      {
        id: unknown,
        name: "Bereich Vertrieb – noch nicht zugeordnete Verantwortung",
        performer: "org:vertrieb",
      },
    ],
    nodes: [
      {
        id: "Draft_Start",
        kind: "noneStart",
        lane: sales,
        name: "Anfrage eingegangen / Request received",
      },
      { id: "Draft_Join_Loop", kind: "loopJoin", loop: "Draft_Split_Loop", lane: sales },
      {
        id: "Draft_Split_Parallel",
        kind: "parallelSplit",
        name: "Gleichzeitig bearbeiten / Work in parallel",
        lane: sales,
        pairedJoin: "Draft_Join_Parallel",
        branches: [{ flow: "Draft_Fork_Docs" }, { flow: "Draft_Fork_Price" }],
      },
      {
        id: "Draft_Task_A_Docs",
        kind: "task",
        name: "Technische Unterlagen, Zeichnungen und abweichende Lieferbedingungen vollständig zusammenstellen",
        lane: sales,
        links: { manual: true, system: "element:metadata_only" },
      },
      {
        id: "Draft_Task_B_Price",
        kind: "task",
        name: "Calculate the price with current material costs, surcharges and the agreed customer discount",
        lane: unknown,
        links: { manual: true, reads: ["data:metadata_only"] },
      },
      {
        id: "Draft_Join_Parallel",
        kind: "parallelJoin",
        split: "Draft_Split_Parallel",
        lane: sales,
      },
      {
        id: "Draft_Task_Check",
        kind: "task",
        name: "Angebot gemeinsam mit der Vertriebsleitung auf Vollständigkeit und Konditionen prüfen",
        lane: sales,
        links: { manual: true },
      },
      {
        id: "Draft_Split_Loop",
        kind: "loopSplit",
        name: "Hat die Vertriebsleitung das Angebot mit allen Konditionen freigegeben?",
        lane: sales,
        join: "Draft_Join_Loop",
        repeat: {
          flow: "Draft_Repeat",
          label: "Nein – Unterlagen und Preis noch einmal überarbeiten",
        },
        exit: { flow: "Draft_Leave", label: "Yes – the quotation is approved as offered" },
      },
      {
        id: "Draft_Task_Send",
        kind: "task",
        name: "Send the approved quotation to the customer and record the follow-up date",
        lane: unknown,
        links: { manual: true },
      },
      {
        id: "Draft_End",
        kind: "noneEnd",
        lane: unknown,
        name: "Angebot versendet / Quotation sent",
      },
    ],
    flows: [
      { id: "Draft_Begin", source: "Draft_Start", target: "Draft_Join_Loop" },
      { id: "Draft_Enter", source: "Draft_Join_Loop", target: "Draft_Split_Parallel" },
      { id: "Draft_Fork_Docs", source: "Draft_Split_Parallel", target: "Draft_Task_A_Docs" },
      { id: "Draft_Fork_Price", source: "Draft_Split_Parallel", target: "Draft_Task_B_Price" },
      { id: "Draft_Merge_Docs", source: "Draft_Task_A_Docs", target: "Draft_Join_Parallel" },
      { id: "Draft_Merge_Price", source: "Draft_Task_B_Price", target: "Draft_Join_Parallel" },
      { id: "Draft_Check", source: "Draft_Join_Parallel", target: "Draft_Task_Check" },
      { id: "Draft_Ask", source: "Draft_Task_Check", target: "Draft_Split_Loop" },
      { id: "Draft_Repeat", source: "Draft_Split_Loop", target: "Draft_Join_Loop" },
      { id: "Draft_Leave", source: "Draft_Split_Loop", target: "Draft_Task_Send" },
      { id: "Draft_Finish", source: "Draft_Task_Send", target: "Draft_End" },
    ],
    openPoints: [],
  };
}
