/**
 * Whether a document of the company applies (#825), beside texts that others wrote: „Gilt in Ihrem Unternehmen“ with the department that approved it, or that it was only
 * taken over. The mark is for a text of today's `main` that is approved for its step as it is now: a scenario is not in force yet, a snapshot not any more.
 */
import { type DocumentStatesResponse, refKind } from "@c4visual/api-contract";
import { type CompanyModel, isArchivedProcess, type ModelDocument } from "@c4visual/model";
import { CheckIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { useCompiled } from "../views/compiled";
import { findElement, nameOf, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";

type State = Pick<DocumentStatesResponse["documents"][number], "state" | "changed">;

/** Whether every process it describes is archived: nobody works by it any more. */
const isArchived = (model: CompanyModel, { describes }: ModelDocument) =>
  describes.length > 0 &&
  describes.every(({ target }) => {
    const element = findElement(model, target);
    return element !== undefined && isArchivedProcess(model, element);
  });

export function applies(
  currentRef: string,
  model: CompanyModel,
  document: ModelDocument,
  { state, changed }: State,
): boolean {
  return (
    refKind(currentRef) === "main" &&
    state === "approved" &&
    !changed &&
    !isArchived(model, document)
  );
}

export function AppliesChip({ className }: { readonly className?: string }) {
  const { t } = useTranslation();
  return (
    <Chip tone="ok" className={cn("inline-flex items-center gap-1", className)}>
      <CheckIcon aria-hidden="true" className="size-3 shrink-0" />
      {t("documents.approval.applies")}
    </Chip>
  );
}

/**
 * In a list: the mark where the text applies, and which department has approved it. Never a person: the document's own page names them (#825). A text is approved
 * only by the word of the department that owns it, for one of the catalog by an Expert's (ADR-0049 §7), so the model tells whose it was. Nothing until the state
 * is known.
 */
export function ApprovalMark(props: {
  readonly currentRef: string;
  readonly document: ModelDocument;
  readonly states: ReadonlyMap<string, State> | undefined;
  readonly className?: string;
}) {
  const pt = usePlainT();
  const { currentRef, document } = props;
  const model = useCompiled(currentRef).data?.model;
  const state = props.states?.get(document.key);
  if (state === undefined || model === undefined) return null;
  const says = state.state === "approved" ? "approved" : "takenOver";
  return (
    <span
      data-approval-mark={state.state}
      className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5", props.className)}
    >
      {applies(currentRef, model, document, state) && <AppliesChip />}
      <span className="min-w-0 break-words text-[13px] text-text-muted">
        {state.state === "proposed"
          ? pt("documents.approval.proposed")
          : document.department === undefined
            ? pt(`documents.approval.by.${says}It`)
            : pt(`documents.approval.by.${says}`, {
                department: nameOf(model, document.department),
              })}
      </span>
    </span>
  );
}
