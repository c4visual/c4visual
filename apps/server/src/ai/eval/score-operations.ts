import {
  allElements,
  type CompanyModel,
  elementFieldKind,
  type InterviewOperation,
  type NewProcessStep,
  type OrgKey,
  suggestId,
} from "@c4visual/model";
import { normalizedName, stableOrder } from "./score-matching.ts";

/**
 * What an operation without an explicit `id` declared, read on the workspace it was planned on
 * (`replayDeclaredTargets`), not on the final model: a later rename or removal in the same
 * draft leaves it the same.
 */
export interface DeclaredTarget {
  /** The key the planner gave the declaration. */
  readonly key: string;
  /** For `addProcess`: each step's id by its index in `steps`; `undefined` where not unique. */
  readonly steps?: readonly (string | undefined)[];
}
/** The declared targets by operation index. */
export type DeclaredTargets = ReadonlyMap<number, DeclaredTarget>;

/**
 * The ids `addProcess` gives its steps, by index: an explicit id, else the suggestion
 * (`suggestId`, prefix `step`) for the step's name that no explicit id of the operation and no
 * earlier step has, as `planAddProcess` plans them. Two steps of the same name get two ids.
 */
export function plannedStepIds(steps: readonly NewProcessStep[]): string[] {
  const explicit = new Set(steps.flatMap((step) => (step.id === undefined ? [] : [step.id])));
  const ids = new Set<string>();
  return steps.map((step) => {
    const id =
      step.id ??
      suggestId(step.name, (candidate) => explicit.has(candidate) || ids.has(candidate), "step");
    ids.add(id);
    return id;
  });
}

/**
 * Mutation-target units, not raw tool-call/operation count. This is not a net diff without a base.
 * An id-less declaration resolves through `declared` (its operation index), else by its unique
 * normalized name in `model`; neither makes it unresolved.
 */
export function scoreOperationShare(
  operations: readonly InterviewOperation[],
  model: CompanyModel,
  department: OrgKey,
  declared: DeclaredTargets = new Map(),
) {
  const units = new Map<string, { kind: "structured" | "freeText"; target: string }>();
  const unresolved: {
    index: number;
    op: InterviewOperation["op"];
    reason: "ambiguous_or_missing_target";
  }[] = [];
  const add = (kind: "structured" | "freeText", ...target: readonly string[]) => {
    const key = JSON.stringify(target);
    units.set(`${kind}:${key}`, { kind, target: key });
  };
  const entity = (key: string) => add("structured", "element", key);
  const usage = (by: string, target: string) => add("structured", "usage", by, target);
  const declaration = (
    op: Extract<
      InterviewOperation,
      { op: "addRole" | "addLocalSystem" | "addLocalInterface" | "addProcess" }
    >,
    index: number,
  ) => {
    const kind =
      op.op === "addRole"
        ? "role"
        : op.op === "addLocalSystem"
          ? "system"
          : op.op === "addLocalInterface"
            ? "interface"
            : "process";
    if (op.id !== undefined)
      return kind === "role"
        ? `role:${op.department.slice(4)}.${op.id}`
        : kind === "system"
          ? `element:${op.department.slice(4)}.${op.id}`
          : kind === "interface"
            ? `interface:${op.department.slice(4)}.${op.id}`
            : `process:${op.id}`;
    const replayed = declared.get(index)?.key;
    if (replayed !== undefined) return replayed;
    const matches = allElements(model).filter(
      (e) =>
        e.kind === kind &&
        normalizedName(e.name) === normalizedName(op.name) &&
        (e.kind === "role" || e.kind === "process"
          ? e.department === department
          : e.provenance.local && e.provenance.department === department),
    );
    if (matches.length === 1) return matches[0]?.key;
    unresolved.push({ index, op: op.op, reason: "ambiguous_or_missing_target" });
    return undefined;
  };
  operations.forEach((op, index) => {
    switch (op.op) {
      case "writeDepartmentText":
        add("freeText", "file", op.path);
        break;
      case "ensureDepartment":
      case "setDepartmentPartOf":
      case "setDepartmentSites":
        entity(op.department);
        break;
      case "setDescription":
      case "removeDeclaration":
        entity(op.element);
        break;
      case "updateRole":
        entity(op.role);
        break;
      case "addUsage":
      case "removeUsage":
        usage(op.by, op.target);
        break;
      case "addRole":
      case "addLocalSystem":
      case "addLocalInterface":
      case "addProcess": {
        const key = declaration(op, index);
        if (key === undefined) break;
        entity(key);
        if (op.op === "addRole") for (const use of op.uses ?? []) usage(key, use.target);
        if (op.op === "addLocalSystem") for (const by of op.usedBy ?? []) usage(by, key);
        if (op.op !== "addProcess") break;
        const planned = plannedStepIds(op.steps ?? []);
        for (const [position, step] of (op.steps ?? []).entries()) {
          const replayed = declared.get(index)?.steps?.[position];
          if (step.id !== undefined) add("structured", "step", key, step.id);
          else if (replayed !== undefined) add("structured", "step", key, replayed);
          else {
            // Without the replay: the planned id where the process has it, else the one step
            // of that name.
            const process = allElements(model).find((e) => e.key === key);
            const steps = process?.kind === "process" ? process.steps : [];
            const id = planned[position];
            const matches = steps.some((s) => s.id === id)
              ? [{ id }]
              : steps.filter((s) => normalizedName(s.name ?? "") === normalizedName(step.name));
            const match = matches.length === 1 ? matches[0]?.id : undefined;
            if (match !== undefined) add("structured", "step", key, match);
            else unresolved.push({ index, op: op.op, reason: "ambiguous_or_missing_target" });
          }
        }
        break;
      }
      case "linkStep":
      case "removeStep":
        add("structured", "step", op.process, op.step);
        break;
      case "setLanePerformer":
        add("structured", "lane", op.process, op.lane);
        break;
      case "setProcessBpmn":
      case "renameProcess":
      case "setProcessCategory":
      case "setProcessCapabilities":
      // A process's place and hand-offs (ADR-0043): the process they edit.
      case "setProcessStage":
      case "addFollowUp":
      case "removeFollowUp":
      case "declineHandOff":
      // A process's review status (#402): the process it marks.
      case "setProcessReviewStatus":
      // A delete, an archive or a restore is no interview operation; a stray one still names its
      // process.
      case "removeProcess":
      case "archiveProcess":
      case "restoreProcess":
        entity(op.process);
        break;
      // The document operations are none of the interview's either (#562).
      case "renameDocument":
      case "setDocumentField":
      case "removeDocument":
        entity(op.document);
        break;
      case "addDocument":
        break;
      case "setMaintainedBy":
        add("structured", "maintenance", op.group, op.department);
        break;
      case "mapLocal":
      case "promoteLocal":
        entity(op.local);
        break;
      // The department's KPIs and reports, which the interview offers.
      case "addMeasure":
      case "addReport": {
        const kind = op.op === "addMeasure" ? "measure" : "report";
        if (op.id !== undefined) {
          entity(`${kind}:${op.id}`);
          break;
        }
        const replayed = declared.get(index)?.key;
        if (replayed !== undefined) {
          entity(replayed);
          break;
        }
        const matches = allElements(model).filter(
          (e) =>
            (e.kind === "measure" || e.kind === "report") &&
            e.kind === kind &&
            e.department === department &&
            normalizedName(e.name) === normalizedName(op.name),
        );
        if (matches.length === 1 && matches[0]) entity(matches[0].key);
        else unresolved.push({ index, op: op.op, reason: "ambiguous_or_missing_target" });
        break;
      }
      case "setMeasureField":
        entity(op.measure);
        break;
      case "setReportField":
        entity(op.report);
        break;
      // ADR-0041's key-user field operations: an `addField` targets the data it
      // joins, a `setElementField` on a field the field. Any other `setElementField` is a
      // catalog operation without a target.
      case "addField":
        entity(op.data);
        break;
      case "setElementField":
        if (elementFieldKind(op.element) === "field") entity(op.element);
        else unresolved.push({ index, op: op.op, reason: "ambiguous_or_missing_target" });
        break;
      // Catalog operations (ADR-0032) are no interview operations; a stray one has no target.
      case "addSystem":
      case "addInterface":
      case "addMasterData":
      case "addMasterDataGroup":
      case "setProperty":
      case "addTransactionData":
      case "setOrigin":
      case "addSite":
      case "addCapability":
      case "supportCapability":
      // The other field and record structure operations are catalog operations too.
      case "attributesToFields":
      case "setGrain":
      case "setPartOf":
      case "setSnapshot":
      // The schema operations are catalog operations, IT's only.
      case "addSchema":
      case "addTable":
      case "addColumn":
      case "setSchemaField":
      case "setTableField":
      case "setColumnField":
      // Value streams and their stages are catalog operations as well (ADR-0043).
      case "addValueStream":
      case "addStage":
        unresolved.push({ index, op: op.op, reason: "ambiguous_or_missing_target" });
        break;
      default: {
        const exhaustive: never = op;
        throw new Error(`Unsupported scoring operation ${String(exhaustive)}`);
      }
    }
  });
  const ordered = [...units.values()].sort(
    (a, b) => stableOrder(a.kind, b.kind) || stableOrder(a.target, b.target),
  );
  const count = ordered.filter((u) => u.kind === "freeText").length;
  return {
    denominator: "semantic_mutation_targets" as const,
    total: ordered.length,
    count,
    share: ordered.length === 0 ? null : count / ordered.length,
    rawOperationCount: operations.length,
    rawTextOperationCount: operations.filter((o) => o.op === "writeDepartmentText").length,
    complete: unresolved.length === 0,
    units: ordered,
    unresolved,
  };
}
