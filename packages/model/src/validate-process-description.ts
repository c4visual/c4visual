import { compareStrings, parseElementKey } from "./keys";
import {
  isProcessDescriptionId,
  isProcessDescriptionText,
  PROCESS_DESCRIPTION_LIMITS as LIMIT,
  PROCESS_OPEN_POINT_REASONS,
  type ProcessDescription,
  type ProcessDescriptionFlow,
  type ProcessDescriptionIssue,
  type ProcessDescriptionIssueReason,
  type ProcessDescriptionNode,
} from "./process-description";

type Path = readonly (string | number)[];
const KINDS: ReadonlySet<string> = new Set([
  "noneStart",
  "noneEnd",
  "xorSplit",
  "xorJoin",
  "parallelSplit",
  "parallelJoin",
  "loopJoin",
  "loopSplit",
]);
/**
 * Structural validation after shape decoding. No workspace existence or auth checks; the draft
 * planner owns those.
 */
export function validateProcessDescription(
  value: ProcessDescription,
): readonly ProcessDescriptionIssue[] {
  const issues: ProcessDescriptionIssue[] = [];
  const add = (reason: ProcessDescriptionIssueReason, path: Path) => {
    issues.push({ reason, path });
  };
  const finish = () =>
    issues.sort((a, b) => {
      const left = JSON.stringify([a.path, a.reason]);
      const right = JSON.stringify([b.path, b.reason]);
      return compareStrings(left, right);
    });
  for (const [field, max] of [
    ["lanes", LIMIT.lanes],
    ["nodes", LIMIT.nodes],
    ["flows", LIMIT.flows],
    ["openPoints", LIMIT.openPoints],
  ] as const) {
    if (value[field].length > max || (field !== "openPoints" && value[field].length === 0))
      add("limit_exceeded", [field]);
  }
  // Check bounds before graph allocation/traversal, including on typed direct callers.
  if (issues.length > 0) return finish();
  const ids = new Set<string>();
  const id = (text: string, path: Path) => {
    if (!isProcessDescriptionId(text)) add("invalid_id", path);
    if (ids.has(text)) add("duplicate_id", path);
    ids.add(text);
  };
  const text = (name: string, path: Path, max: number = LIMIT.name, multiline = false) => {
    if (!isProcessDescriptionText(name, max, multiline)) add("invalid_text", path);
  };
  const key = (text: string, namespace: string) => {
    const parsed = parseElementKey(text);
    // Existing DSL keys are not generated XML IDs: retain their own syntax and overall bound.
    return text.length <= LIMIT.key && parsed?.namespace === namespace ? parsed : undefined;
  };
  id(value.id, ["id"]);
  id(value.pool.id, ["pool", "id"]);
  text(value.name, ["name"]);
  const department = key(value.department, "org");
  if (department?.segments.length !== 1) add("invalid_reference", ["department"]);
  const lanes = new Set<string>();
  const performers = new Set<string>();
  value.lanes.forEach((lane, index) => {
    id(lane.id, ["lanes", index, "id"]);
    text(lane.name, ["lanes", index, "name"]);
    lanes.add(lane.id);
    // A lane is this department or a role of any department: another department's existing role
    // is referenced read-only (ADR-0017, 2026-11-11). Existence and kind are the caller's check.
    const role = key(lane.performer, "role");
    if (
      !(lane.performer === value.department || role?.segments.length === 2) ||
      performers.has(lane.performer)
    )
      add("invalid_performer", ["lanes", index, "performer"]);
    performers.add(lane.performer);
  });
  const nodes = new Map<string, ProcessDescriptionNode>();
  const nodeIndex = new Map<string, number>();
  let tasks = 0;
  value.nodes.forEach((node, index) => {
    id(node.id, ["nodes", index, "id"]);
    nodes.set(node.id, node);
    nodeIndex.set(node.id, index);
    if (!lanes.has(node.lane)) add("invalid_reference", ["nodes", index, "lane"]);
    if ("name" in node && node.name !== undefined) text(node.name, ["nodes", index, "name"]);
    if (node.kind === "task") {
      tasks++;
      if (node.links?.system !== undefined && !key(node.links.system, "element"))
        add("invalid_links", ["nodes", index, "links", "system"]);
      if (node.links?.manual !== undefined && typeof node.links.manual !== "boolean")
        add("invalid_links", ["nodes", index, "links", "manual"]);
      for (const field of ["reads", "writes", "via"] as const) {
        const links = node.links?.[field] ?? [];
        if (links.length > LIMIT.links) {
          add("invalid_links", ["nodes", index, "links", field]);
          continue;
        }
        if (new Set(links).size !== links.length)
          add("invalid_links", ["nodes", index, "links", field]);
        links.forEach((link, at) => {
          if (!key(link, field === "via" ? "interface" : "data"))
            add("invalid_links", ["nodes", index, "links", field, at]);
        });
      }
    } else if (!KINDS.has(node.kind)) add("unsupported_kind", ["nodes", index, "kind"]);
    if (node.kind === "xorSplit" || node.kind === "parallelSplit") {
      if (node.branches.length < 2 || node.branches.length > 3) {
        add("invalid_branch", ["nodes", index, "branches"]);
        return;
      }
      const labels = new Set<string>();
      const branches = new Set<string>();
      node.branches.forEach((branch, at) => {
        // Parallel branches are unconditional: they carry no label to check or compare.
        const label = node.kind === "xorSplit" ? node.branches[at]?.label : undefined;
        if (label !== undefined) text(label, ["nodes", index, "branches", at, "label"]);
        if ((label !== undefined && labels.has(label.trim())) || branches.has(branch.flow))
          add("invalid_branch", ["nodes", index, "branches", at]);
        if (label !== undefined) labels.add(label.trim());
        branches.add(branch.flow);
      });
    }
    if (node.kind === "loopSplit") {
      text(node.repeat.label, ["nodes", index, "repeat", "label"]);
      text(node.exit.label, ["nodes", index, "exit", "label"]);
      if (
        node.repeat.label.trim() === node.exit.label.trim() ||
        node.repeat.flow === node.exit.flow
      )
        add("invalid_branch", ["nodes", index, "exit"]);
    }
  });
  if (tasks < 1 || tasks > LIMIT.tasks) add("limit_exceeded", ["nodes"]);
  value.openPoints.forEach((point, index) => {
    if (!PROCESS_OPEN_POINT_REASONS.includes(point.reason))
      add("unsupported_kind", ["openPoints", index, "reason"]);
    text(point.statement, ["openPoints", index, "statement"], LIMIT.statement, true);
  });
  const incoming = new Map<string, ProcessDescriptionFlow[]>();
  const outgoing = new Map<string, ProcessDescriptionFlow[]>();
  for (const node of value.nodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
  }
  const flows = new Map<string, ProcessDescriptionFlow>();
  value.flows.forEach((flow, index) => {
    id(flow.id, ["flows", index, "id"]);
    flows.set(flow.id, flow);
    if (!nodes.has(flow.source)) add("invalid_reference", ["flows", index, "source"]);
    if (!nodes.has(flow.target)) add("invalid_reference", ["flows", index, "target"]);
    outgoing.get(flow.source)?.push(flow);
    incoming.get(flow.target)?.push(flow);
  });
  if (issues.length > 0) return finish();
  // A loop's repeat flow is the one permitted backward edge; the pair checks below confirm it.
  const repeats = new Set<string>();
  for (const node of value.nodes)
    if (node.kind === "loopSplit" && flows.get(node.repeat.flow)?.target === node.join)
      repeats.add(node.repeat.flow);
  const starts = value.nodes.filter((node) => node.kind === "noneStart");
  const ends = value.nodes.filter((node) => node.kind === "noneEnd");
  if (starts.length !== 1 || ends.length === 0) add("invalid_degree", ["nodes"]);
  for (const [index, node] of value.nodes.entries()) {
    const before = incoming.get(node.id)?.length ?? 0;
    const after = outgoing.get(node.id)?.length ?? 0;
    const degree =
      node.kind === "noneStart"
        ? before === 0 && after === 1
        : node.kind === "noneEnd"
          ? before === 1 && after === 0
          : node.kind === "xorSplit" || node.kind === "parallelSplit"
            ? before === 1 && after >= 2 && after <= 3
            : node.kind === "xorJoin" || node.kind === "parallelJoin"
              ? before >= 2 && before <= 3 && after === 1
              : node.kind === "loopJoin"
                ? before === 2 && after === 1
                : node.kind === "loopSplit"
                  ? before === 1 && after === 2
                  : before === 1 && after === 1;
    if (!degree) add("invalid_degree", ["nodes", index]);
    if (node.kind === "xorSplit" || node.kind === "parallelSplit") {
      if (
        node.branches.length !== after ||
        node.branches.some((branch) => flows.get(branch.flow)?.source !== node.id)
      )
        add("invalid_branch", ["nodes", index, "branches"]);
      // Every parallel split is paired: branches that end separately are not drawn.
      if (node.kind === "parallelSplit" && node.pairedJoin === undefined)
        add("invalid_pair", ["nodes", index, "pairedJoin"]);
      if (node.pairedJoin !== undefined) {
        const join = nodes.get(node.pairedJoin);
        const kind = node.kind === "xorSplit" ? "xorJoin" : "parallelJoin";
        if (
          join?.kind !== kind ||
          !("split" in join) ||
          join.split !== node.id ||
          (incoming.get(join.id)?.length ?? 0) !== node.branches.length
        )
          add("invalid_pair", ["nodes", index, "pairedJoin"]);
      }
    } else if (node.kind === "xorJoin" || node.kind === "parallelJoin") {
      const split = nodes.get(node.split);
      const kind = node.kind === "xorJoin" ? "xorSplit" : "parallelSplit";
      if (split?.kind !== kind || !("pairedJoin" in split) || split.pairedJoin !== node.id)
        add("invalid_pair", ["nodes", index, "split"]);
    } else if (node.kind === "loopSplit") {
      if (
        flows.get(node.repeat.flow)?.source !== node.id ||
        flows.get(node.exit.flow)?.source !== node.id
      )
        add("invalid_branch", ["nodes", index, "repeat"]);
      const join = nodes.get(node.join);
      if (join?.kind !== "loopJoin" || join.loop !== node.id || !repeats.has(node.repeat.flow))
        add("invalid_pair", ["nodes", index, "join"]);
    } else if (node.kind === "loopJoin") {
      const split = nodes.get(node.loop);
      if (split?.kind !== "loopSplit" || split.join !== node.id)
        add("invalid_pair", ["nodes", index, "loop"]);
    }
  }
  // Kahn traversal catches cycles even in disconnected fragments, without enumerating paths.
  // Only a loop's own repeat flow is left out: every other cycle stays refused.
  const degree = new Map(
    [...incoming].map(([key, edges]) => [
      key,
      edges.filter((edge) => !repeats.has(edge.id)).length,
    ]),
  );
  const ready = [...degree].filter(([, count]) => count === 0).map(([key]) => key);
  for (let at = 0; at < ready.length; at++) {
    for (const edge of outgoing.get(ready[at] ?? "") ?? []) {
      if (repeats.has(edge.id)) continue;
      const count = (degree.get(edge.target) ?? 0) - 1;
      degree.set(edge.target, count);
      if (count === 0) ready.push(edge.target);
    }
  }
  if (ready.length !== nodes.size) add("cycle", ["flows"]);
  const reachable = new Set<string>();
  const pending = starts.map((node) => node.id);
  for (let at = 0; at < pending.length; at++) {
    const current = pending[at] ?? "";
    if (reachable.has(current)) continue;
    reachable.add(current);
    for (const edge of outgoing.get(current) ?? []) pending.push(edge.target);
  }
  if (reachable.size !== nodes.size) add("unreachable", ["nodes"]);
  if (issues.length > 0) return finish();
  // Every node is visited at most once; a paired join, or a loop join for its own repeat flow, is
  // the sole permitted convergence. Sequential blocks therefore remain linear work, not
  // exponential path enumeration.
  const visited = new Set<string>();
  const walk = (first: string, stop: string | undefined, depth: number): boolean => {
    let current = first;
    for (;;) {
      if (current === stop) return true;
      if (visited.has(current)) {
        add("unstructured_flow", ["nodes", nodeIndex.get(current) ?? 0]);
        return false;
      }
      visited.add(current);
      const node = nodes.get(current);
      if (node === undefined) return false;
      const path: Path = ["nodes", nodeIndex.get(current) ?? 0];
      if (node.kind === "noneEnd") {
        if (stop !== undefined) add("invalid_pair", path);
        return stop === undefined;
      }
      if (node.kind === "xorJoin" || node.kind === "parallelJoin" || node.kind === "loopSplit") {
        add("unstructured_flow", path);
        return false;
      }
      if (node.kind === "loopJoin") {
        if (depth >= LIMIT.nestingDepth) {
          add("nesting_too_deep", path);
          return false;
        }
        const split = nodes.get(node.loop);
        if (split?.kind !== "loopSplit") return false;
        const body = outgoing.get(node.id)?.[0]?.target ?? "";
        // A loop repeats at least one step; an empty body would only draw the question twice.
        if (body === split.id) {
          add("invalid_pair", path);
          return false;
        }
        if (!walk(body, split.id, depth + 1)) return false;
        if (visited.has(split.id)) {
          add("unstructured_flow", path);
          return false;
        }
        visited.add(split.id);
        current = flows.get(split.exit.flow)?.target ?? "";
        continue;
      }
      if (node.kind === "xorSplit" || node.kind === "parallelSplit") {
        if (depth >= LIMIT.nestingDepth) {
          add("nesting_too_deep", path);
          return false;
        }
        if (node.pairedJoin === undefined && stop !== undefined) {
          add("invalid_pair", path);
          return false;
        }
        let valid = true;
        for (const branch of node.branches) {
          const target = flows.get(branch.flow)?.target;
          if (target === undefined || !walk(target, node.pairedJoin, depth + 1)) valid = false;
        }
        if (!valid || node.pairedJoin === undefined) return valid;
        if (visited.has(node.pairedJoin)) {
          add("unstructured_flow", path);
          return false;
        }
        visited.add(node.pairedJoin);
        current = outgoing.get(node.pairedJoin)?.[0]?.target ?? "";
      } else current = outgoing.get(current)?.[0]?.target ?? "";
    }
  };
  walk(starts[0]?.id ?? "", undefined, 0);
  if (visited.size !== nodes.size && issues.length === 0) add("unstructured_flow", ["nodes"]);
  return finish();
}
