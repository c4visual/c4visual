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
 * The most steps one member's search may take (a node taken from the queue or a successor read),
 * so a component of n members costs at most n times this, whatever its shape.
 */
export const MAX_CYCLE_SEARCH_STEPS = MAX_CYCLE_KEYS * 16;

/**
 * The cycle through each member of a cyclic `component` (sorted by key), from the member back to
 * it, at most `MAX_CYCLE_KEYS` keys. Each member's cycle depends only on the cycles through it, never
 * on the rest of the component, so fixing one cycle leaves the findings of every other cycle as
 * they are (the "no new errors" gate leaves the param `cycle` out, diagnostics-delta.ts):
 *
 * - a member that names itself: `[member, member]`;
 * - else, when its shortest cycle has at most `MAX_CYCLE_KEYS` keys: that cycle, the first in key
 *   order of the shortest (a breadth-first search, successors by key, at most
 *   `MAX_CYCLE_SEARCH_STEPS` steps and no deeper than the cap);
 * - else (a longer cycle, or a search that ends without one): as far as every cycle through it
 *   agrees (`forcedPath`), so at least the member itself; a pure ring is given by its first
 *   `MAX_CYCLE_KEYS` keys.
 */
export function componentCycles<K extends ElementKey>(
  graph: CycleGraph<K>,
  component: readonly K[],
): ReadonlyMap<K, readonly K[]> {
  const members = new Set(component);
  const cycles = new Map<K, readonly K[]>();
  let only: ReadonlyMap<K, K | undefined> | undefined;
  for (const key of component) {
    if (successors(graph, key).includes(key)) {
      cycles.set(key, [key, key]);
      continue;
    }
    const cycle = shortestCycle(graph, members, key);
    if (cycle !== undefined) {
      cycles.set(key, cycle);
      continue;
    }
    only ??= onlySuccessors(graph, component, members);
    cycles.set(key, forcedPath(only, key));
  }
  return cycles;
}

/** Every key of `graph` on a cycle with its cycle (`componentCycles`), component by component. */
export function keysOnCycles<K extends ElementKey>(
  graph: CycleGraph<K>,
): { readonly key: K; readonly cycle: readonly K[] }[] {
  return cyclicComponents(graph).flatMap((component) =>
    [...componentCycles(graph, component)].map(([key, cycle]) => ({ key, cycle })),
  );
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
 * `undefined` when none has at most `MAX_CYCLE_KEYS` keys or the search takes more than
 * `MAX_CYCLE_SEARCH_STEPS` steps first (each node taken from the queue and each successor read is
 * one). Breadth first, successors by key: of the shortest cycles the first in key order.
 */
function shortestCycle<K extends ElementKey>(
  graph: CycleGraph<K>,
  members: ReadonlySet<K>,
  start: K,
): K[] | undefined {
  let left = MAX_CYCLE_SEARCH_STEPS;
  const previous = new Map<K, K>();
  const depth = new Map<K, number>([[start, 0]]);
  const queue: K[] = [start];
  for (let at = 0; at < queue.length; at++) {
    const key = queue[at] as K;
    const steps = depth.get(key) ?? 0;
    // A cycle through `key` has at least `steps + 2` keys.
    if (steps + 2 > MAX_CYCLE_KEYS) return undefined;
    if (--left < 0) return undefined;
    for (const next of successors(graph, key)) {
      if (--left < 0) return undefined;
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
 * Each member's only successor in the component, or `undefined` for a member with several (every
 * member of a cycle has at least one).
 */
function onlySuccessors<K extends ElementKey>(
  graph: CycleGraph<K>,
  component: readonly K[],
  members: ReadonlySet<K>,
): ReadonlyMap<K, K | undefined> {
  const only = new Map<K, K | undefined>();
  for (const key of component) {
    const inside = successors(graph, key).filter((successor) => members.has(successor));
    only.set(key, inside.length === 1 ? inside[0] : undefined);
  }
  return only;
}

/**
 * The forced start of every cycle through `start`: from it along each member's only successor in
 * the component, until it is back at `start`, reaches a member with several, or holds
 * `MAX_CYCLE_KEYS` keys. Every cycle through `start` begins so, its shortest included.
 */
function forcedPath<K extends ElementKey>(only: ReadonlyMap<K, K | undefined>, start: K): K[] {
  const path: K[] = [start];
  for (let at = only.get(start); at !== undefined && path.length < MAX_CYCLE_KEYS; ) {
    path.push(at);
    if (at === start) break;
    at = only.get(at);
  }
  return path;
}
