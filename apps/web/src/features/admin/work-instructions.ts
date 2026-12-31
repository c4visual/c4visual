import { ROUTES, type SetInstructionWarningsRequest } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type InstructionWarnings,
  instructionWarningsOf,
  type OrgKey,
  ownInstructionWarnings,
} from "@c4visual/model";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError, callApi, orUnknown, refQueryKey, refsQuery } from "../../lib/api";
import { DEFAULT_REF } from "../../lib/refs";
import { type Compiled, compiledQuery } from "../views/compiled";
import { AUDIT_QUERY_KEY } from "./queries";

// Administration · Arbeitsanweisungen (ADR-0050): the choices as a draft over `main`'s model until
// „Speichern“, which sends the changed ones as one commit.

/** The warning about a missing work instruction. */
export const NO_INSTRUCTION = "C4V-DOC-006";
/** `c4visual.json` cannot be read: the model is empty and says nothing about departments. */
const SETTINGS_UNREADABLE = "C4V-FILE-005";

/** A department's own choice, `null` for "as the company". */
export type DepartmentWarnings = InstructionWarnings | null;

/** What was chosen and is not saved yet. An entry may say what `main` says meanwhile: no change. */
export interface WarningsDraft {
  readonly company?: InstructionWarnings;
  readonly departments: ReadonlyMap<OrgKey, DepartmentWarnings>;
}

export const NO_DRAFT: WarningsDraft = { departments: new Map() };

export function settingsUnreadable({ diagnostics }: Pick<Compiled, "diagnostics">): boolean {
  return diagnostics.some(({ code }) => code === SETTINGS_UNREADABLE);
}

export function draftCompany(model: CompanyModel, draft: WarningsDraft): InstructionWarnings {
  return draft.company ?? instructionWarningsOf(model);
}

export function draftDepartment(
  model: CompanyModel,
  draft: WarningsDraft,
  department: OrgKey,
): DepartmentWarnings {
  const chosen = draft.departments.get(department);
  return chosen === undefined ? (ownInstructionWarnings(model, department) ?? null) : chosen;
}

export interface WarningsChanges {
  readonly body: SetInstructionWarningsRequest;
  readonly count: number;
}

/** The choices that differ from `main`, for the departments it still has. */
export function changedWarnings(
  model: CompanyModel,
  departments: readonly OrgKey[],
  draft: WarningsDraft,
): WarningsChanges {
  const company = draftCompany(model, draft);
  const companyChanged = company !== instructionWarningsOf(model);
  const changed = departments.flatMap((department) => {
    const choice = draftDepartment(model, draft, department);
    return choice === (ownInstructionWarnings(model, department) ?? null)
      ? []
      : [{ department, choice }];
  });
  return {
    body: { ...(companyChanged ? { company } : {}), departments: changed },
    count: changed.length + (companyChanged ? 1 : 0),
  };
}

/** The draft without what was saved; a choice made again meanwhile stays. */
export function withoutSaved(
  draft: WarningsDraft,
  saved: SetInstructionWarningsRequest,
): WarningsDraft {
  const departments = new Map(draft.departments);
  for (const { department, choice } of saved.departments ?? [])
    if (departments.get(department) === choice) departments.delete(department);
  return {
    ...(draft.company === undefined || draft.company === saved.company
      ? {}
      : { company: draft.company }),
    departments,
  };
}

/** How many warnings about missing work instructions each department has. */
export function warningsPerDepartment({
  model,
  diagnostics,
}: Pick<Compiled, "model" | "diagnostics">): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { code, target } of diagnostics) {
    if (code !== NO_INSTRUCTION || target === undefined) continue;
    const process = Object.hasOwn(model.elements, target)
      ? model.elements[target as keyof typeof model.elements]
      : undefined;
    if (process?.kind !== "process") continue;
    counts.set(process.department, (counts.get(process.department) ?? 0) + 1);
  }
  return counts;
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof ApiRequestError && error.code === code;
}

/** `main` does not exist yet. */
export function isMissingMain(error: unknown): boolean {
  return hasCode(error, "ref_not_found");
}

/** The text about a save that failed. */
export function saveProblemKey(error: unknown) {
  if (hasCode(error, "ref_changed")) return "admin.workInstructions.changedMeanwhile" as const;
  if (hasCode(error, "element_not_found")) return "admin.workInstructions.departmentGone" as const;
  if (hasCode(error, "conflict")) return "admin.workInstructions.unusable" as const;
  if (isMissingMain(error)) return "admin.workInstructions.noMain" as const;
  return orUnknown(error, "admin.errors.failed");
}

/** Reads `main` again and everything that follows its commits; `false` when it could not be read. */
async function reloadMain(client: QueryClient): Promise<boolean> {
  void client.invalidateQueries({ queryKey: refsQuery.queryKey });
  void client.invalidateQueries({ queryKey: ["valueStreamReports"] });
  void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
  await client.invalidateQueries({ queryKey: refQueryKey(DEFAULT_REF) });
  return client.getQueryState(compiledQuery(DEFAULT_REF).queryKey)?.status === "success";
}

/**
 * One commit on `main`; pending until the numbers of warnings are those of that commit. Answers whether
 * they could be read.
 */
export function useSaveInstructionWarnings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: SetInstructionWarningsRequest): Promise<boolean> => {
      try {
        await callApi(ROUTES.setInstructionWarnings, { body });
        return await reloadMain(client);
      } catch (error) {
        const reload = reloadMain(client);
        // Its text says that the list is up to date.
        if (hasCode(error, "element_not_found")) await reload;
        throw error;
      }
    },
  });
}
