import type {
  ProcessDescription,
  ProcessDescriptionFlow,
  ProcessDescriptionNode,
} from "@c4visual/model";

export function sequential(tasks = 1): ProcessDescription {
  const ids = Array.from({ length: tasks }, (_, index) => `Task_${index}`);
  const order = ["Start", ...ids, "End"];
  return {
    id: "Process_Sales",
    name: "Angebote",
    department: "org:sales",
    pool: { id: "Pool_Sales" },
    lanes: [{ id: "Lane_Sales", name: "Vertrieb", performer: "org:sales" }],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane_Sales" },
      ...ids.map((id) => ({ id, kind: "task" as const, lane: "Lane_Sales", name: id })),
      { id: "End", kind: "noneEnd", lane: "Lane_Sales" },
    ],
    flows: order
      .slice(1)
      .map((target, index) => ({ id: `Flow_${index}`, source: order[index] ?? "", target })),
    openPoints: [],
  };
}
/** Structured diamonds; nested branch A, branch B is a task. Sequential choices don't deepen nesting. */
export function choices(depth = 1, count = 1): ProcessDescription {
  const base = sequential();
  const nodes: ProcessDescriptionNode[] = [
    { id: "Start", kind: "noneStart", lane: "Lane_Sales" },
    { id: "End", kind: "noneEnd", lane: "Lane_Sales" },
  ];
  const flows: ProcessDescriptionFlow[] = [];
  const edge = (source: string, target: string, id = `Flow_${flows.length}`) => {
    flows.push({ id, source, target });
  };
  const choice = (prefix: string, level: number): { entry: string; exit: string } => {
    const entry = `Split_${prefix}`;
    const exit = `Join_${prefix}`;
    const branchB = `Task_B_${prefix}`;
    const a =
      level > 1
        ? choice(`${prefix}_nested`, level - 1)
        : { entry: `Task_A_${prefix}`, exit: `Task_A_${prefix}` };
    if (level === 1) nodes.push({ id: a.entry, kind: "task", name: "Prüfen", lane: "Lane_Sales" });
    nodes.push(
      { id: branchB, kind: "task", name: "Ablehnen", lane: "Lane_Sales" },
      {
        id: entry,
        kind: "xorSplit",
        name: "Freigeben?",
        lane: "Lane_Sales",
        pairedJoin: exit,
        branches: [
          { flow: `Branch_A_${prefix}`, label: "Ja" },
          { flow: `Branch_B_${prefix}`, label: "Nein" },
        ],
      },
      { id: exit, kind: "xorJoin", split: entry, lane: "Lane_Sales" },
    );
    edge(entry, a.entry, `Branch_A_${prefix}`);
    edge(entry, branchB, `Branch_B_${prefix}`);
    edge(a.exit, exit);
    edge(branchB, exit);
    return { entry, exit };
  };
  let previous = "Start";
  for (let index = 0; index < count; index++) {
    const next = choice(String(index), depth);
    edge(previous, next.entry);
    previous = next.exit;
  }
  edge(previous, "End");
  return { ...base, nodes, flows };
}
export function terminalChoice(depth = 1): ProcessDescription {
  const base = choices(depth);
  return {
    ...base,
    nodes: base.nodes
      .filter((node) => node.id !== "Join_0" && node.id !== "End")
      .map((node) =>
        node.kind === "xorSplit" && node.id === "Split_0"
          ? { ...node, pairedJoin: undefined }
          : node,
      )
      .concat([
        { id: "End_A", kind: "noneEnd", lane: "Lane_Sales" },
        { id: "End_B", kind: "noneEnd", lane: "Lane_Sales" },
      ]),
    flows: base.flows
      .filter((flow) => flow.source !== "Join_0")
      .map((flow) =>
        flow.target === "Join_0"
          ? { ...flow, target: flow.source === "Task_B_0" ? "End_B" : "End_A" }
          : flow,
      ),
  };
}
/** One parallel split whose two branches both run and meet at the paired parallel join. */
export function parallel(): ProcessDescription {
  const base = sequential();
  return {
    ...base,
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane_Sales" },
      {
        id: "Fork",
        kind: "parallelSplit",
        lane: "Lane_Sales",
        pairedJoin: "Merge",
        branches: [{ flow: "Fork_A" }, { flow: "Fork_B" }],
      },
      { id: "Task_P_A", kind: "task", name: "Unterlagen sammeln", lane: "Lane_Sales" },
      { id: "Task_P_B", kind: "task", name: "Preis kalkulieren", lane: "Lane_Sales" },
      { id: "Merge", kind: "parallelJoin", split: "Fork", lane: "Lane_Sales" },
      { id: "End", kind: "noneEnd", lane: "Lane_Sales" },
    ],
    flows: [
      { id: "Begin", source: "Start", target: "Fork" },
      { id: "Fork_A", source: "Fork", target: "Task_P_A" },
      { id: "Fork_B", source: "Fork", target: "Task_P_B" },
      { id: "Merge_A", source: "Task_P_A", target: "Merge" },
      { id: "Merge_B", source: "Task_P_B", target: "Merge" },
      { id: "Finish", source: "Merge", target: "End" },
    ],
  };
}
/**
 * A loop: the repeated part runs from the loop join to the loop split, whose repeat flow
 * goes back. With `nested`, the repeated part is a parallel block instead of two tasks.
 */
export function loop(nested = false): ProcessDescription {
  const base = sequential();
  const part: ProcessDescriptionNode[] = nested
    ? [
        {
          id: "Fork",
          kind: "parallelSplit",
          name: "Gleichzeitig",
          lane: "Lane_Sales",
          pairedJoin: "Merge",
          branches: [{ flow: "Fork_A" }, { flow: "Fork_B" }],
        },
        { id: "Task_P_A", kind: "task", name: "Unterlagen sammeln", lane: "Lane_Sales" },
        { id: "Task_P_B", kind: "task", name: "Preis kalkulieren", lane: "Lane_Sales" },
        { id: "Merge", kind: "parallelJoin", split: "Fork", lane: "Lane_Sales" },
      ]
    : [
        { id: "Task_Rework", kind: "task", name: "Angebot überarbeiten", lane: "Lane_Sales" },
        { id: "Task_Check", kind: "task", name: "Angebot prüfen", lane: "Lane_Sales" },
      ];
  const inner: ProcessDescriptionFlow[] = nested
    ? [
        { id: "Enter", source: "Loop_Join", target: "Fork" },
        { id: "Fork_A", source: "Fork", target: "Task_P_A" },
        { id: "Fork_B", source: "Fork", target: "Task_P_B" },
        { id: "Merge_A", source: "Task_P_A", target: "Merge" },
        { id: "Merge_B", source: "Task_P_B", target: "Merge" },
        { id: "Ask", source: "Merge", target: "Loop_Split" },
      ]
    : [
        { id: "Enter", source: "Loop_Join", target: "Task_Rework" },
        { id: "Check", source: "Task_Rework", target: "Task_Check" },
        { id: "Ask", source: "Task_Check", target: "Loop_Split" },
      ];
  return {
    ...base,
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane_Sales" },
      { id: "Loop_Join", kind: "loopJoin", loop: "Loop_Split", lane: "Lane_Sales" },
      ...part,
      {
        id: "Loop_Split",
        kind: "loopSplit",
        name: "Angebot freigegeben?",
        lane: "Lane_Sales",
        join: "Loop_Join",
        repeat: { flow: "Repeat", label: "Nein, nacharbeiten" },
        exit: { flow: "Leave", label: "Ja" },
      },
      { id: "End", kind: "noneEnd", lane: "Lane_Sales" },
    ],
    flows: [
      { id: "Begin", source: "Start", target: "Loop_Join" },
      ...inner,
      { id: "Repeat", source: "Loop_Split", target: "Loop_Join" },
      { id: "Leave", source: "Loop_Split", target: "End" },
    ],
  };
}
