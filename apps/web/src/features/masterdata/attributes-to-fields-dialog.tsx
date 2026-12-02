/**
 * „Attribute in Felder umwandeln“: an Expert turns the informal
 * `attributes` list of an attribute group (or of an object without groups) into fields, one
 * `attributesToFields` operation (ADR-0022 update 2026-11-28). It previews the
 * operation through features/edit, as the review dialogs do (`review-submit.tsx`): the gate, what
 * the change does, the files and the findings; „Umwandeln“ commits the previewed plan
 * (`commitEdits` with its `planHash`), on `main` and scenarios „Als Vorschlag senden“ sends it as
 * a new proposal instead. Disabled while the change would add an error. The server decides
 * (invariant 8).
 */
import type { CompanyModel, DataKey } from "@c4visual/model";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { type EditProblem, editProblemText } from "../edit/errors";
import type { EditTextOptions } from "../edit/labels";
import { editPreviewText, MAX_PANEL_SUMMARIES, shownSummaries } from "../edit/preview-text";
import { editSubmitModes } from "../edit/submit";
import { type EditContext, useEditPreview, useEditSubmit } from "../edit/use-edit";
import { Findings, Gate } from "../proposals/promote-local-dialog";
import {
  ReviewFooter,
  ReviewProposalSection,
  ReviewSent,
  type ReviewSubmitKind,
  reviewBlockers,
  reviewProposalTitle,
  Section,
} from "../proposals/review-submit";
import { nameOf } from "../views/text";

export function AttributesToFieldsDialog(props: {
  readonly currentRef: string;
  readonly model: CompanyModel;
  /** The attribute group, or the object without groups (its implicit group). */
  readonly group: DataKey;
  readonly attributes: readonly string[];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const session = useSession().data;
  const { currentRef, model, group } = props;
  const element = model.elements[group];
  const name =
    element?.kind === "attributeGroup"
      ? `${element.name} (${nameOf(model, element.parent)})`
      : nameOf(model, group);
  const operations = useMemo(() => [{ op: "attributesToFields" as const, data: group }], [group]);
  const context: EditContext = useMemo(
    () => ({ role: session?.role ?? null, technical: true }),
    [session?.role],
  );
  const { state, retry } = useEditPreview({ ref: currentRef, operations, context });
  const submit = useEditSubmit({ ref: currentRef, context });
  const [title, setTitle] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState<ReviewSubmitKind>("commit");
  const preview = state.status === "ready" ? state.preview : undefined;
  const textOptions: EditTextOptions = { t, locale, audience: "expert", model };
  const text =
    preview === undefined ? undefined : editPreviewText(preview, currentRef, textOptions);
  const summaries =
    text === undefined ? undefined : shownSummaries(text, MAX_PANEL_SUMMARIES, textOptions);
  const problem: EditProblem | undefined =
    submit.problem ?? (state.status === "failed" ? state.problem : undefined);
  const proposes = editSubmitModes(session?.role, currentRef)?.alternative === "propose";
  const suggestedTitle = reviewProposalTitle(preview, currentRef, textOptions);
  const shownTitle = title ?? suggestedTitle;
  const blockers = reviewBlockers(state, shownTitle);
  const close = () => {
    if (!submit.submitting) props.onClose();
  };
  const send = (kind: ReviewSubmitKind) => {
    if (state.status !== "ready") return;
    setSending(kind);
    const { operations: checked, preview: planned } = state;
    submit.submit(
      kind === "commit"
        ? { kind, operations: checked, preview: planned }
        : {
            kind,
            operations: checked,
            preview: planned,
            title: shownTitle,
            suggested: suggestedTitle,
          },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[calc(100vh-108px)] w-[640px] flex-col">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("explore.masterData.fields.convert")}</DialogTitle>
          <DialogDescription className="mt-1 text-text-2">
            {t("explore.masterData.convert.description", { name })}
          </DialogDescription>
        </div>
        {submit.submitted !== undefined ? (
          <ReviewSent
            submitted={submit.submitted}
            currentRef={currentRef}
            onClose={props.onClose}
          />
        ) : (
          <>
            <div
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4"
              data-preview-state={state.status}
            >
              <Gate
                currentRef={currentRef}
                pending={state.status === "pending"}
                preview={preview}
                chip={text?.chips[0]}
              />
              <Section title={t("explore.masterData.convert.attributes")}>
                <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-[13px]">
                  {props.attributes.map((attribute) => (
                    <li key={attribute} lang={content}>
                      {attribute}
                    </li>
                  ))}
                </ul>
                <p className="m-0 text-text-muted text-xs leading-[18px]">
                  {t("explore.masterData.convert.note")}
                </p>
              </Section>
              {summaries !== undefined && summaries.shown.length > 0 && (
                <Section title={t("explore.masterData.convert.changes")}>
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
                    {summaries.shown.map((summary) => (
                      <li key={summary}>{summary}</li>
                    ))}
                  </ul>
                </Section>
              )}
              {text?.nothing !== undefined && (
                <p className="m-0 text-[13px] text-text-3">{text.nothing}</p>
              )}
              {preview !== undefined && <Findings preview={preview} model={model} />}
              {proposes && preview !== undefined && (
                <ReviewProposalSection
                  title={shownTitle}
                  onTitle={(next) => {
                    submit.reset();
                    setTitle(next);
                  }}
                  disabled={submit.submitting}
                />
              )}
              {problem !== undefined && (
                <p
                  role="alert"
                  className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
                >
                  {editProblemText(problem, textOptions, preview)}
                  {problem.retry === true && (
                    <>
                      {" "}
                      <button
                        type="button"
                        onClick={retry}
                        className="cursor-pointer font-semibold text-accent hover:text-accent-hover"
                      >
                        {t("proposals.local.promote.retry")}
                      </button>
                    </>
                  )}
                </p>
              )}
            </div>
            <ReviewFooter
              blockers={blockers}
              proposes={proposes}
              submitting={submit.submitting ? sending : undefined}
              commitLabel={{
                idle: t("explore.masterData.convert.submit"),
                running: t("explore.masterData.convert.submitting"),
              }}
              onCancel={close}
              onSubmit={send}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
