/**
 * Whether the journey header offers its entry into the process editor ("BPMN bearbeiten",
 * "Diagramm anlegen", "Diagramm erzeugen"; the ProcessEntry design), pure. Without a `.bpmn` the
 * entry writes a new diagram, so its path (`newDiagramPath`) counts as one of the edit's files.
 * The open proposal's author and interview flag come from `useProposalAuthor`, as on the process
 * editor page. A presentation rule: the server decides (invariant 8).
 */
import type { CompanyModel, Process } from "@c4visual/model";
import { type ProcessEditAccess, processEditAccess } from "../process-edit/access";
import { diagramEntry, newDiagramPath } from "../process-edit/new-diagram";
import type { ProposalAuthor } from "../process-edit/proposal-author";

export interface JourneyEditAccessInput {
  readonly session: Parameters<typeof processEditAccess>[0];
  readonly ref: string;
  readonly process: Process;
  readonly model: CompanyModel;
  /** `useProposalAuthor` at `ref`: the open proposal's author and whether it is an interview's. */
  readonly proposal: Pick<ProposalAuthor, "author" | "interview">;
}

/** What `processEditAccess` allows for the journey header's entry (see the module comment). */
export function journeyEditAccess(input: JourneyEditAccessInput): ProcessEditAccess {
  const entry = diagramEntry(input.process);
  return processEditAccess(
    input.session,
    input.ref,
    entry === "create" || entry === "generator"
      ? { ...input.process, bpmnFile: newDiagramPath(input.process, input.model) }
      : input.process,
    input.proposal.author,
    input.proposal.interview,
  );
}
