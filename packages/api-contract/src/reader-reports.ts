import { type ElementKey, isElementKey } from "@c4visual/model";
import { z } from "zod";
import { CommitId, ElementKeySchema, OrgKeySchema, RefName, refKind } from "./primitives";
import { ProcessStepId } from "./process-comments";
import { ProposalNumber } from "./proposals";

// Reports of readers (ADR-0052, #572): something is wrong or missing at an element or a step. App data without an
// author: no answer names who reported, and none gives a time, only the day. Not to be confused with the model's
// `report` elements (BI reports) and the AI reports of value streams.

/** Something is wrong, something is missing. Append only. */
export const READER_REPORT_KINDS = ["wrong", "missing"] as const;

export const ReaderReportKind = z.enum(READER_REPORT_KINDS);

export type ReaderReportKind = z.infer<typeof ReaderReportKind>;

/** Offen, erledigt, verworfen. Append only. */
export const READER_REPORT_STATES = ["open", "done", "dismissed"] as const;

export const ReaderReportState = z.enum(READER_REPORT_STATES);

export type ReaderReportState = z.infer<typeof ReaderReportState>;

/**
 * `text`: characters of a report. `perHour`: what one person sends in an hour, over all their sessions (`rate_limited`).
 * `openPerPlace`, `openPerVersion`: open reports at one element or step of a version, and in all of it (`conflict`). `keptDays`: how
 * long a closed one is kept.
 */
export const READER_REPORT_LIMITS = {
  text: 2000,
  perHour: 30,
  openPerPlace: 30,
  openPerVersion: 500,
  keptDays: 90,
} as const;

/** A random id: it says nothing about the order of the reports. */
export const ReaderReportId = z.uuid();

export type ReaderReportId = z.infer<typeof ReaderReportId>;

/** A day without a time, `2027-03-03` (UTC). */
export const ReaderReportDay = z.iso.date();

/** The versions that take reports: `main`, scenarios and open proposals, where a mistake can be corrected. */
export const ReportableRef = RefName.refine((value) => {
  const kind = refKind(value);
  return kind === "main" || kind === "scenario" || kind === "proposal";
}, "Reports are about main, a scenario or a proposal");

export type ReportableRef = z.infer<typeof ReportableRef>;

/** Whether readers can report something in this version ({@link ReportableRef}); a commit id is none. */
export function takesReports(ref: string): boolean {
  return ReportableRef.safeParse(ref).success;
}

export const ReaderReportsParams = z.strictObject({ ref: ReportableRef });

export type ReaderReportsParams = z.infer<typeof ReaderReportsParams>;

/** Plain text, not only whitespace, no NUL; never rendered as HTML, never logged. */
export const ReaderReportText = z
  .string()
  .min(1)
  .max(READER_REPORT_LIMITS.text)
  .regex(/^[^\0]*$/, "No NUL character")
  .refine((text) => text.trim() !== "", "A report needs text");

/**
 * Body of `createReaderReport`: everything that is sent and stored. `commit` is the version the page showed. A
 * `step` only with the key of a process.
 */
export const CreateReaderReportRequest = z
  .strictObject({
    kind: ReaderReportKind,
    text: ReaderReportText,
    element: ElementKeySchema,
    step: ProcessStepId.optional(),
    commit: CommitId,
  })
  .refine(({ element, step }) => step === undefined || isElementKey(element, "process"), {
    message: "Only a process has steps",
    path: ["step"],
  });

export type CreateReaderReportRequest = z.infer<typeof CreateReaderReportRequest>;

/** How many reports are open at a place, and the day of the latest: what every reader sees. */
export const OpenReaderReports = z.object({
  element: ElementKeySchema,
  step: ProcessStepId.optional(),
  count: z.int().min(1),
  latest: ReaderReportDay,
});

export type OpenReaderReports = z.infer<typeof OpenReaderReports>;

/** `http`, `https` and `mailto` only: an admin's link is opened by everyone. */
export const HelpLink = z
  .url({ protocol: /^(?:https?|mailto)$/, error: "Expected an http, https or mailto address" })
  .max(500);

/** „Wo gibt es Hilfe?“: a text, a link or both; `null` for what is not set. */
export const ReaderReportHelp = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .regex(/^[^\0]*$/, "No NUL character")
    .nullable(),
  link: HelpLink.nullable(),
});

export type ReaderReportHelp = z.infer<typeof ReaderReportHelp>;

/** `seen`: both as the admin saw them. Text and link are one statement: whoever changes one of them says the other, too (#1047). */
export const SetReaderReportHelpRequest = ReaderReportHelp.extend({
  seen: ReaderReportHelp.optional(),
});

export type SetReaderReportHelpRequest = z.infer<typeof SetReaderReportHelpRequest>;

/**
 * Answer of `openReaderReports`: the open ones of every place of the version at once. A request for one place would
 * write into the log who looked at it. `accepts` is `false` in a public demo.
 */
export const OpenReaderReportsResponse = z.object({
  accepts: z.boolean(),
  help: ReaderReportHelp,
  open: z.array(OpenReaderReports),
});

export type OpenReaderReportsResponse = z.infer<typeof OpenReaderReportsResponse>;

/** The proposal or commit made from a report. `merged`: it is in, so the report can be closed. */
export const ReaderReportAnswer = z.object({
  proposal: ProposalNumber.optional(),
  commit: CommitId.optional(),
  merged: z.boolean(),
});

export type ReaderReportAnswer = z.infer<typeof ReaderReportAnswer>;

/**
 * One report as those see it who may read it. `element` and `ref` are where it stands today; `read` is what was
 * read. `gone`: the element, or only its step, is in this version no more; `element` is then the key it had.
 */
export const ReaderReport = z.object({
  id: ReaderReportId,
  kind: ReaderReportKind,
  state: ReaderReportState,
  text: z.string().max(READER_REPORT_LIMITS.text),
  ref: ReportableRef,
  element: ElementKeySchema,
  step: ProcessStepId.optional(),
  gone: z.enum(["element", "step"]).nullable(),
  /** The name it has today, or had in the version that was read. */
  name: z.string(),
  /** The same for its step; `null` without a step or a name. */
  stepName: z.string().nullable(),
  read: z.object({ ref: ReportableRef, commit: CommitId }),
  day: ReaderReportDay,
  /** The department that answers for it; `null` for the Experts, also when that department has no KeyUser. */
  department: OrgKeySchema.nullable(),
  answer: ReaderReportAnswer.nullable(),
});

export type ReaderReport = z.infer<typeof ReaderReport>;

export const ReaderReportsQuery = z.strictObject({ ref: ReportableRef.optional() });

export type ReaderReportsQuery = z.infer<typeof ReaderReportsQuery>;

/** The newest day first; within a day the order says nothing. */
export const ReaderReportsResponse = z.object({ reports: z.array(ReaderReport) });

export type ReaderReportsResponse = z.infer<typeof ReaderReportsResponse>;

export const ReaderReportParams = z.strictObject({ id: ReaderReportId });

export type ReaderReportParams = z.infer<typeof ReaderReportParams>;

export const SetReaderReportStateRequest = z.strictObject({ state: ReaderReportState });

export type SetReaderReportStateRequest = z.infer<typeof SetReaderReportStateRequest>;

/** `null` passes the report to the Experts. */
export const PassReaderReportRequest = z.strictObject({ department: OrgKeySchema.nullable() });

export type PassReaderReportRequest = z.infer<typeof PassReaderReportRequest>;

/** What was made from the report: a change proposal, or a commit of an Expert. */
export const AnswerReaderReportRequest = z.union([
  z.strictObject({ proposal: ProposalNumber }),
  z.strictObject({ commit: CommitId }),
]);

export type AnswerReaderReportRequest = z.infer<typeof AnswerReaderReportRequest>;

/** The address of a place, to compare two of them. */
export function reportPlace(at: {
  readonly element: ElementKey;
  readonly step?: string | undefined;
}): string {
  return `${at.element} ${at.step ?? ""}`;
}
