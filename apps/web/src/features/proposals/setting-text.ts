import type { InstructionWarnings, InstructionWarningsChange } from "@c4visual/model";
import type { EditTextOptions } from "../edit/labels";

// A change of `workInstructionWarnings` (ADR-0050) in words, for the settings list (`field-row.tsx`, in the chunk
// of every page) and a proposal's line (`proposal-line.ts`).

/** Who is told about missing work instructions; `null` is "as the company". */
export function instructionWarningsText(
  choice: InstructionWarnings | null,
  t: EditTextOptions["t"],
): string {
  return choice === null
    ? t("proposals.review.changes.workspaceSettings.asTheCompany")
    : t(`admin.workInstructions.choice.${choice}`);
}

/** The department the change is about, `undefined` for the company's. */
export function settingDepartment(
  change: Pick<InstructionWarningsChange, "department" | "name">,
): string | undefined {
  return change.name ?? change.department?.slice("org:".length);
}
