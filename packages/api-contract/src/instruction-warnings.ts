import { INSTRUCTION_WARNINGS } from "@c4visual/model";
import { z } from "zod";
import { CommitId, OrgKeySchema } from "./primitives";

// Which departments are told about missing work instructions (C4V-DOC-006, ADR-0050): the setting
// `workInstructionWarnings` in `c4visual.json`, changed on Administration · Arbeitsanweisungen.

export const InstructionWarningsSchema = z.enum(INSTRUCTION_WARNINGS);

/** At most this many departments in one save. */
export const INSTRUCTION_WARNINGS_MAX_DEPARTMENTS = 500;

/**
 * Body of `setInstructionWarnings`: only the choices that change, saved as one commit. A department's
 * `null` is "as the company". At least one change, and each department once.
 */
export const SetInstructionWarningsRequest = z
  .strictObject({
    company: InstructionWarningsSchema.optional(),
    departments: z
      .array(
        z.strictObject({
          department: OrgKeySchema,
          choice: InstructionWarningsSchema.nullable(),
        }),
      )
      .max(INSTRUCTION_WARNINGS_MAX_DEPARTMENTS)
      .default([]),
  })
  .refine(({ company, departments }) => company !== undefined || departments.length > 0, {
    message: "Name at least one change",
  })
  .refine(
    ({ departments }) =>
      new Set(departments.map(({ department }) => department)).size === departments.length,
    { message: "Name each department once", path: ["departments"] },
  );

export type SetInstructionWarningsRequest = z.input<typeof SetInstructionWarningsRequest>;

/** The commit on `main` that changed the setting, `null` when it said so already, and its parent. */
export const SetInstructionWarningsResponse = z.object({
  commit: CommitId.nullable(),
  parent: CommitId,
});

export type SetInstructionWarningsResponse = z.infer<typeof SetInstructionWarningsResponse>;

/** `details` of `setInstructionWarnings`' `conflict`: `c4visual.json` cannot be read, so nothing is written. */
export const SettingsUnreadableDetails = z.object({ reason: z.literal("settings_unreadable") });

export type SettingsUnreadableDetails = z.infer<typeof SettingsUnreadableDetails>;
