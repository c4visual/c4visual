import type { ProcessDescription, ProcessDescriptionNode } from "@c4visual/model";
import type { DraftLayout } from "../src/generate-layout";

/** Where a flow's segment runs strictly through a node's or flow's label box, as text. */
export function labelCrossings(layout: DraftLayout): string[] {
  const boxes = [
    ...[...layout.labels].map(([id, box]) => [`node ${id}`, box] as const),
    ...[...layout.edges].flatMap(([id, edge]) =>
      edge.label ? [[`flow ${id}`, edge.label] as const] : [],
    ),
  ];
  const found: string[] = [];
  for (const [id, edge] of layout.edges)
    for (const [index, a] of edge.points.entries()) {
      const b = edge.points[index + 1];
      if (!b) continue;
      for (const [name, box] of boxes) {
        const crosses =
          a.x === b.x
            ? a.x > box.x &&
              a.x < box.x + box.width &&
              Math.max(a.y, b.y) > box.y &&
              Math.min(a.y, b.y) < box.y + box.height
            : a.y > box.y &&
              a.y < box.y + box.height &&
              Math.max(a.x, b.x) > box.x &&
              Math.min(a.x, b.x) < box.x + box.width;
        if (crosses) found.push(`${id} crosses the label of ${name} at x ${a.x}`);
      }
    }
  return found;
}

const WORDS = [
  "Ware",
  "Menge",
  "prüfen",
  "klären",
  "Auftrag",
  "Lager",
  "Einkauf",
  "Rechnung",
  "buchen",
  "freigeben",
  "Lieferant",
];

/**
 * A pseudo-random nested process (seeded, deterministic): sequences of tasks, exclusive and
 * parallel blocks with two or three branches (some empty) and loops, two levels deep, over
 * `laneCount` lanes, with realistic label lengths (answers of 40–65 characters). Not every
 * result is valid for the generator; callers skip the refused ones.
 */
export function randomProcess(seed: number, laneCount: number): ProcessDescription {
  let state = seed >>> 0 || 1;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const text = (length: number) => {
    let value = "";
    while (value.length < length) value += `${WORDS[Math.floor(random() * WORDS.length)]} `;
    return value.trim().slice(0, length);
  };
  const lanes = Array.from({ length: laneCount }, (_, index) => ({
    id: `Lane_${index}`,
    name: `Lane ${index}`,
    performer: index === 0 ? ("org:x" as const) : (`role:x.r${index}` as const),
  }));
  const nodes: ProcessDescriptionNode[] = [];
  const flows: { id: string; source: string; target: string }[] = [];
  let counter = 0;
  const next = (prefix: string) => `${prefix}_${counter++}`;
  const lane = () => lanes[Math.floor(random() * laneCount)]?.id ?? "";
  const flow = (source: string, target: string, id = next("Flow")) => {
    flows.push({ id, source, target });
    return id;
  };
  const segment = (depth: number, mayBeEmpty: boolean): [string, string] | undefined => {
    const length = mayBeEmpty && random() < 0.25 ? 0 : 1 + Math.floor(random() * 3);
    let first: string | undefined;
    let last: string | undefined;
    const append = (start: string, end: string) => {
      if (last) flow(last, start);
      else first = start;
      last = end;
    };
    for (let item = 0; item < length; item++) {
      const pick = random();
      if (depth < 2 && pick < 0.3) {
        const exclusive = random() < 0.5;
        const split = next("Split");
        const join = next("Join");
        const at = lane();
        const count = random() < 0.3 ? 3 : 2;
        const branches: { flow: string; label: string }[] = [];
        for (let index = 0; index < count; index++) {
          const inner = segment(depth + 1, true);
          branches.push({
            flow: flow(split, inner ? inner[0] : join),
            label: text(40 + Math.floor(random() * 25)),
          });
          if (inner) flow(inner[1], join);
        }
        nodes.push(
          exclusive
            ? { id: split, kind: "xorSplit", lane: at, name: text(30), branches, pairedJoin: join }
            : {
                id: split,
                kind: "parallelSplit",
                lane: at,
                branches: branches.map(({ flow }) => ({ flow })),
                pairedJoin: join,
              },
          exclusive
            ? { id: join, kind: "xorJoin", lane: at, split }
            : { id: join, kind: "parallelJoin", lane: at, split },
        );
        append(split, join);
      } else if (depth < 2 && pick < 0.45) {
        const loopJoin = next("LoopJoin");
        const loopSplit = next("LoopSplit");
        const inner = segment(depth + 1, false) ?? ["", ""];
        flow(loopJoin, inner[0]);
        flow(inner[1], loopSplit);
        nodes.push(
          { id: loopJoin, kind: "loopJoin", lane: lane(), loop: loopSplit },
          {
            id: loopSplit,
            kind: "loopSplit",
            lane: lane(),
            name: text(20),
            join: loopJoin,
            repeat: {
              flow: flow(loopSplit, loopJoin),
              label: text(20 + Math.floor(random() * 20)),
            },
            // The exit flow is set below, once the flow after the loop exists.
            exit: { flow: "", label: text(10 + Math.floor(random() * 20)) },
          },
        );
        append(loopJoin, loopSplit);
      } else {
        const task = next("Task");
        nodes.push({
          id: task,
          kind: "task",
          lane: lane(),
          name: text(15 + Math.floor(random() * 40)),
        });
        append(task, task);
      }
    }
    return first && last ? [first, last] : undefined;
  };
  const body = segment(0, false) ?? ["End", "Start"];
  nodes.push(
    { id: "Start", kind: "noneStart", lane: lane() },
    { id: "End", kind: "noneEnd", lane: lane() },
  );
  flow("Start", body[0]);
  flow(body[1], "End");
  const exits = nodes.map((node) =>
    node.kind === "loopSplit"
      ? {
          ...node,
          exit: {
            ...node.exit,
            flow:
              flows.find(({ id, source }) => source === node.id && id !== node.repeat.flow)?.id ??
              "",
          },
        }
      : node,
  );
  return {
    id: "Process",
    name: "Process",
    department: "org:x",
    pool: { id: "Pool" },
    lanes,
    nodes: exits,
    flows,
    openPoints: [],
  };
}
