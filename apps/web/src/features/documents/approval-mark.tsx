/**
 * Whether a document of the company applies (#825), beside texts that others wrote: „Gilt in Ihrem Unternehmen“, with the department that
 * approved it. The mark is for a text of today's `main` that is approved for its step as it is now: a scenario is not in force yet, a snapshot not any more.
 */
import { type DocumentStatesResponse, refKind } from "@c4visual/api-contract";
import { type CompanyModel, isArchivedProcess, type ModelDocument } from "@c4visual/model";
import { CheckIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCompiled } from "../views/compiled";
import { findElement, nameOf, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";

type State = Pick<
  DocumentStatesResponse["documents"][number],
  "state" | "changed" | "unsure" | "demo"
>;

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
  { state, changed, unsure }: State,
): boolean {
  return (
    refKind(currentRef) === "main" &&
    state === "approved" &&
    !changed &&
    // What the server only guesses is no word of anybody.
    unsure !== true &&
    !isArchived(model, document)
  );
}

export function AppliesChip() {
  const { t } = useTranslation();
  return (
    <Chip tone="ok" className="inline-flex items-center gap-1">
      <CheckIcon aria-hidden="true" className="size-3 shrink-0" />
      {t("documents.approval.applies")}
    </Chip>
  );
}

/**
 * In a list: the mark of a text that applies, and which department has approved it. An approval that came with the demo company says so (`demo`): nobody gave it.
 * Never a person: the document's own page names them. A text is approved only by
 * the word of the department that owns it, for one of the catalog by an Expert's (ADR-0049 §7), so the model tells whose it was. Every other document has no line
 * here: that nobody has approved it yet is for those who can, on its page and in „Zu erledigen“, and would make it look worse than a vendor's page beside it.
 */
export function ApprovalMark(props: {
  readonly currentRef: string;
  readonly document: ModelDocument;
  readonly states: ReadonlyMap<string, State> | undefined;
}) {
  const pt = usePlainT();
  const { currentRef, document } = props;
  const model = useCompiled(currentRef).data?.model;
  const state = props.states?.get(document.key);
  if (state === undefined || model === undefined || !applies(currentRef, model, document, state))
    return null;
  return (
    <span data-approval-mark="" className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5">
      <AppliesChip />
      <span className="min-w-0 break-words text-[13px] text-text-muted">
        {document.department === undefined
          ? pt("documents.approval.byIt")
          : pt(`documents.approval.${state.demo === true ? "byDemo" : "byDepartment"}`, {
              department: nameOf(model, document.department),
            })}
      </span>
    </span>
  );
}
