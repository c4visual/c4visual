import { compareElementKeys, type ElementKey } from "../keys";

/**
 * The most keys a `cycle` param holds. A cycle of up to this many keys (63 steps) is reported in
 * full; a longer one by its first `MAX_CYCLE_KEYS` keys, which then end with another key than they
 * start with. So a file that declares one long ring cannot make the findings quadratic.
 */
export const MAX_CYCLE_KEYS = 64;

/** Each node's successors (operands, load sources), each once, sorted by key; nodes in key order. */
export type CycleGraph<K extends ElementKey> = ReadonlyMap<K, readonly K[]>;

/** A node of Tarjan's walk and the index of its next successor. */
interface Frame<K> {
  readonly key: K;
  next: number;
}

/**
 * The strongly connected components that hold a cycle (more than one node, or one that names
 * itself), each sorted by key. Tarjan's algorithm with an explicit stack of frames: no walk
 * recurses, so neither a long chain nor a deep one depends on the stack size.
 */
export function cyclicComponents<K extends ElementKey>(graph: CycleGraph<K>): K[][] {
  const index = new Map<K, number>();
  const low = new Map<K, number>();
  const onStack = new Set<K>();
  const stack: K[] = [];
  const found: K[][] = [];
  const frames: Frame<K>[] = [];
  const visit = (key: K): void => {
    index.set(key, index.size);
    low.set(key, index.get(key) ?? 0);
    stack.push(key);
    onStack.add(key);
    frames.push({ key, next: 0 });
  };
  const lower = (key: K, value: number | undefined): void => {
    low.set(key, Math.min(low.get(key) ?? 0, value ?? 0));
  };
  for (const root of graph.keys()) {
    if (index.has(root)) continue;
    visit(root);
    for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
      const next = graph.get(frame.key)?.[frame.next];
      if (next !== undefined) {
        frame.next++;
        if (!index.has(next)) visit(next);
        else if (onStack.has(next)) lower(frame.key, index.get(next));
        continue;
      }
      frames.pop();
      const parent = frames.at(-1);
      if (parent !== undefined) lower(parent.key, low.get(frame.key));
      if (low.get(frame.key) !== index.get(frame.key)) continue;
      const component: K[] = [];
      for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
        onStack.delete(member);
        component.push(member);
        if (member === frame.key) break;
      }
      if (component.length > 1 || (graph.get(frame.key) ?? []).includes(frame.key)) {
        found.push(component.sort(compareElementKeys));
      }
    }
  }
  return found;
}

/**
 * The cycle through each member of a cyclic `component` (sorted by key), from the member back to
 * it, at most `MAX_CYCLE_KEYS` keys. A member whose shortest cycle has at most `MAX_CYCLE_KEYS`
 * keys gets it, the first in key order of the shortest (a breadth-first search, successors by
 * key). The searches of one component share a budget of `MAX_CYCLE_KEYS` steps per member and
 * successor, and no search goes deeper than the cap; a member whose search ends without a cycle
 * gets the first `MAX_CYCLE_KEYS` keys of a closed walk through it instead (`closedWalks`). So the
 * work is linear in the component, whatever its shape.
 */
export function componentCycles<K extends ElementKey>(
  graph: CycleGraph<K>,
  component: readonly K[],
): ReadonlyMap<K, readonly K[]> {
  const members = new Set(component);
  const budget = {
    left:
      MAX_CYCLE_KEYS * component.reduce((sum, key) => sum + 1 + successors(graph, key).length, 0),
  };
  const cycles = new Map<K, readonly K[]>();
  let walk: ((key: K) => readonly K[]) | undefined;
  for (const key of component) {
    const cycle = shortestCycle(graph, members, key, budget);
    if (cycle !== undefined) {
      cycles.set(key, cycle);
      continue;
    }
    walk ??= closedWalks(graph, component, members);
    cycles.set(key, walk(key));
  }
  return cycles;
}

/**
 * Every cycle of a graph in which each node has at most one successor (`partOf`), each once, in
 * successor order from the first node of `starts` that reaches it. Each node is visited once: a
 * walk follows `next` until it reaches a node an earlier walk finished (no new cycle there), the
 * end of the chain, or a node of its own walk (the cycle is the walk from there on).
 */
export function chainCycles<T extends { readonly key: ElementKey }>(
  starts: readonly T[],
  next: (node: T) => T | undefined,
): (readonly T[])[] {
  const finished = new Set<ElementKey>();
  const cycles: T[][] = [];
  for (const start of starts) {
    const walk: T[] = [];
    const onWalk = new Map<ElementKey, number>();
    let current: T | undefined = start;
    while (current !== undefined && !finished.has(current.key)) {
      const seenAt = onWalk.get(current.key);
      if (seenAt !== undefined) {
        cycles.push(walk.slice(seenAt));
        break;
      }
      onWalk.set(current.key, walk.length);
      walk.push(current);
      current = next(current);
    }
    for (const visited of walk) finished.add(visited.key);
  }
  return cycles;
}

/**
 * The keys of the simple `cycle` (in successor order) from its member at `index` back to it, at
 * most `MAX_CYCLE_KEYS` of them.
 */
export function rotation<K extends ElementKey>(cycle: readonly K[], index: number): K[] {
  const length = Math.min(cycle.length + 1, MAX_CYCLE_KEYS);
  return Array.from({ length }, (_, step) => cycle[(index + step) % cycle.length] as K);
}

function successors<K extends ElementKey>(graph: CycleGraph<K>, key: K): readonly K[] {
  return graph.get(key) ?? [];
}

/**
 * A shortest cycle from `start` back to it inside `members`, as keys from `start` to `start`;
 * `undefined` when none has at most `MAX_CYCLE_KEYS` keys or the budget runs out first. Breadth
 * first, successors by key: of the shortest cycles the first in key order. Each node taken from the
 * queue and each successor read costs one step of `budget`.
 */
function shortestCycle<K extends ElementKey>(
  graph: CycleGraph<K>,
  members: ReadonlySet<K>,
  start: K,
  budget: { left: number },
): K[] | undefined {
  const previous = new Map<K, K>();
  const depth = new Map<K, number>([[start, 0]]);
  const queue: K[] = [start];
  for (let at = 0; at < queue.length; at++) {
    const key = queue[at] as K;
    const steps = depth.get(key) ?? 0;
    // A cycle through `key` has at least `steps + 2` keys.
    if (steps + 2 > MAX_CYCLE_KEYS) return undefined;
    if (--budget.left < 0) return undefined;
    for (const next of successors(graph, key)) {
      if (--budget.left < 0) return undefined;
      if (!members.has(next)) continue;
      if (next === start) {
        const back: K[] = [start];
        for (let step: K | undefined = key; step !== start; step = previous.get(step)) {
          if (step === undefined) return undefined;
          back.push(step);
        }
        back.push(start);
        return back.reverse();
      }
      if (previous.has(next)) continue;
      previous.set(next, key);
      depth.set(next, steps + 1);
      queue.push(next);
    }
  }
  return undefined;
}

/**
 * For each member of a cyclic `component`, the first `MAX_CYCLE_KEYS` keys of a closed walk
 * through it: from the member along a shortest path to the component's first key `root` (from
 * `root` itself first to its first successor in the component), then along a shortest path from
 * `root` back to the member. Two breadth-first searches from `root`, forward and against the
 * edges, both in key order; each walk then costs at most `MAX_CYCLE_KEYS` steps.
 */
function closedWalks<K extends ElementKey>(
  graph: CycleGraph<K>,
  component: readonly K[],
  members: ReadonlySet<K>,
): (key: K) => readonly K[] {
  const root = component[0] as K;
  const inside = (key: K): readonly K[] =>
    successors(graph, key).filter((next) => members.has(next));
  const predecessors = new Map<K, K[]>();
  for (const key of component) {
    for (const next of inside(key)) {
      const list = predecessors.get(next);
      if (list === undefined) predecessors.set(next, [key]);
      else list.push(key);
    }
  }
  // Against the edges: the next key on a shortest path from a member to `root`.
  const toward = new Map<K, K>();
  const reached = new Set<K>([root]);
  const backQueue: K[] = [root];
  for (let at = 0; at < backQueue.length; at++) {
    const key = backQueue[at] as K;
    for (const before of predecessors.get(key) ?? []) {
      if (reached.has(before)) continue;
      reached.add(before);
      toward.set(before, key);
      backQueue.push(before);
    }
  }
  // Forward: each member's parent and depth on a shortest path from `root`, and its ancestor at
  // depth `MAX_CYCLE_KEYS - 1` (the member itself when it lies no deeper).
  const parent = new Map<K, K>();
  const depth = new Map<K, number>([[root, 0]]);
  const ancestor = new Map<K, K>([[root, root]]);
  const queue: K[] = [root];
  for (let at = 0; at < queue.length; at++) {
    const key = queue[at] as K;
    const steps = (depth.get(key) ?? 0) + 1;
    for (const next of inside(key)) {
      if (depth.has(next)) continue;
      depth.set(next, steps);
      parent.set(next, key);
      ancestor.set(next, steps < MAX_CYCLE_KEYS ? next : (ancestor.get(key) ?? key));
      queue.push(next);
    }
  }
  return (key) => {
    const walk: K[] = [key];
    let at: K | undefined = key === root ? inside(root)[0] : toward.get(key);
    while (at !== undefined && walk.length < MAX_CYCLE_KEYS) {
      walk.push(at);
      if (at === root) break;
      at = toward.get(at);
    }
    if (key === root || walk.length >= MAX_CYCLE_KEYS) return walk;
    // From `root` to the member: the path to its ancestor, which holds every key that still fits.
    const down: K[] = [];
    for (
      let step = ancestor.get(key);
      step !== undefined && step !== root;
      step = parent.get(step)
    ) {
      down.push(step);
    }
    down.reverse();
    return [...walk, ...down.slice(0, MAX_CYCLE_KEYS - walk.length)];
  };
}
