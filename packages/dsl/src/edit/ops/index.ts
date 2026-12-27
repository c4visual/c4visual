// The operation planners (ADR-0022), one module per operation. `planOperation` dispatches here.

import type { EditOperationKind, EditOperationOf, OrgKey, ProcessKey } from "@c4visual/model";
import type { LinkedWorkspace } from "../../link.js";
import type { PlanResult } from "../failure.js";
import { planAddCapability, planAddSite, planSupportCapability } from "./add-capability.js";
import { planAddInterface, planAddSystem } from "./add-catalog.js";
import { planAddLocalInterface, planAddLocalSystem } from "./add-local.js";
import { planAddMasterData, planAddMasterDataGroup } from "./add-master-data.js";
import { planAddMeasure, planAddReport } from "./add-measure.js";
import { planAddProcess } from "./add-process.js";
import { planAddTransactionData, planSetOrigin } from "./add-transaction-data.js";
import { planArchiveProcess, planRestoreProcess } from "./archive-process.js";
import {
  planAddDocument,
  planRemoveDocument,
  planRenameDocument,
  planSetDocumentField,
} from "./document.js";
import { planEnsureDepartment } from "./ensure-department.js";
import { planAddField, planAttributesToFields } from "./field.js";
import { planLinkStep } from "./link-step.js";
import { planMapLocal } from "./map-local.js";
import {
  planRenameProcess,
  planSetDepartmentPartOf,
  planSetDepartmentSites,
  planSetProcessCapabilities,
  planSetProcessCategory,
} from "./metadata.js";
import { planPromoteLocal } from "./promote-local.js";
import { planSetGrain, planSetPartOf, planSetSnapshot } from "./record-structure.js";
import { planRemoveDeclaration } from "./remove-declaration.js";
import { planRemoveProcess } from "./remove-process.js";
import { planRemoveStep } from "./remove-step.js";
import { planAddRole, planUpdateRole } from "./role.js";
import {
  planAddColumn,
  planAddSchema,
  planAddTable,
  planSetColumnField,
  planSetSchemaField,
  planSetTableField,
} from "./schema.js";
import { planSetDescription } from "./set-description.js";
import { planSetElementField, planSetProperty } from "./set-element-field.js";
import { planSetLanePerformer } from "./set-lane-performer.js";
import { planSetMaintainedBy } from "./set-maintained-by.js";
import { planSetMeasureField, planSetReportField } from "./set-measure-field.js";
import { planSetProcessBpmn } from "./set-process-bpmn.js";
import { planSetProcessReviewStatus } from "./set-process-review-status.js";
import { planAddUsage, planRemoveUsage } from "./usage.js";
import {
  planAddFollowUp,
  planAddStage,
  planAddValueStream,
  planDeclineHandOff,
  planRemoveFollowUp,
  planSetProcessStage,
} from "./value-stream.js";

/**
 * What a planner may know beyond the `.c4v` files. `dsl` does not read BPMN (ADR-0022), so
 * `engine` passes what a planner needs from the `.bpmn` files. A planner reads the hints only
 * during its call; `engine` computes `stepOrder` on first read and a later read may throw.
 */
export interface PlanHints {
  /** Per process with BPMN: its flow-node ids in step order, where `linkStep` places a new step. */
  readonly stepOrder?: Readonly<Record<ProcessKey, readonly string[]>>;
  /**
   * Per process whose drawing can be read: the ids of its tasks (what the BPMN coverage counts). A drawn task is
   * a step also without a `step` (ADR-0049 §2), so its documents keep it when only the `step` goes. A process
   * with a `bpmn` file and no entry here: nobody knows its tasks.
   */
  readonly drawnTasks?: Readonly<Record<ProcessKey, readonly string[]>>;
  /**
   * Every path of the workspace as the operations before left it, `.bpmn` files and the documents' Markdown
   * files included: a planner deletes a diagram or a text only when it is there. Absent: no file is deleted.
   */
  readonly workspacePaths?: ReadonlySet<string>;
  /** Trusted engine context; never client body fields. Replayed from the original draft base. */
  readonly interview?: {
    readonly department: OrgKey;
    readonly basePaths: ReadonlySet<string>;
    readonly createdPaths: ReadonlySet<string>;
  };
}

/** Plans one operation variant on a linked workspace. */
export type OperationPlanner<K extends EditOperationKind> = (
  linked: Pick<LinkedWorkspace, "files">,
  operation: EditOperationOf<K>,
  hints: PlanHints,
) => PlanResult;

/** The planner of each variant; a variant without one is `unsupported_operation`. */
export const PLANNERS: { readonly [K in EditOperationKind]?: OperationPlanner<K> } = {
  setDescription: planSetDescription,
  setDepartmentPartOf: planSetDepartmentPartOf,
  setDepartmentSites: planSetDepartmentSites,
  setProcessCategory: planSetProcessCategory,
  setProcessCapabilities: planSetProcessCapabilities,
  renameProcess: planRenameProcess,
  mapLocal: planMapLocal,
  promoteLocal: planPromoteLocal,
  linkStep: planLinkStep,
  setLanePerformer: planSetLanePerformer,
  removeStep: planRemoveStep,
  setProcessBpmn: planSetProcessBpmn,
  ensureDepartment: planEnsureDepartment,
  addRole: planAddRole,
  updateRole: planUpdateRole,
  addUsage: planAddUsage,
  removeUsage: planRemoveUsage,
  addLocalSystem: planAddLocalSystem,
  addLocalInterface: planAddLocalInterface,
  removeDeclaration: planRemoveDeclaration,
  addProcess: planAddProcess,
  setMaintainedBy: planSetMaintainedBy,
  addSystem: planAddSystem,
  addInterface: planAddInterface,
  addMasterData: planAddMasterData,
  addMasterDataGroup: planAddMasterDataGroup,
  setElementField: planSetElementField,
  setProperty: planSetProperty,
  addTransactionData: planAddTransactionData,
  setOrigin: planSetOrigin,
  addSite: planAddSite,
  addCapability: planAddCapability,
  supportCapability: planSupportCapability,
  addMeasure: planAddMeasure,
  addReport: planAddReport,
  setMeasureField: planSetMeasureField,
  setReportField: planSetReportField,
  addField: planAddField,
  attributesToFields: planAttributesToFields,
  setGrain: planSetGrain,
  setPartOf: planSetPartOf,
  setSnapshot: planSetSnapshot,
  addSchema: planAddSchema,
  addTable: planAddTable,
  addColumn: planAddColumn,
  setSchemaField: planSetSchemaField,
  setTableField: planSetTableField,
  setColumnField: planSetColumnField,
  addValueStream: planAddValueStream,
  addStage: planAddStage,
  setProcessStage: planSetProcessStage,
  addFollowUp: planAddFollowUp,
  removeFollowUp: planRemoveFollowUp,
  declineHandOff: planDeclineHandOff,
  removeProcess: planRemoveProcess,
  archiveProcess: planArchiveProcess,
  restoreProcess: planRestoreProcess,
  setProcessReviewStatus: planSetProcessReviewStatus,
  addDocument: planAddDocument,
  renameDocument: planRenameDocument,
  setDocumentField: planSetDocumentField,
  removeDocument: planRemoveDocument,
};
