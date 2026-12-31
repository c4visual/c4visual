/**
 * "Order-to-Cash als Vorlage übernehmen" on the empty process map (#234): Experts and admins add
 * the starter value stream (`starterValueStream` of `packages/model`, its names in the UI
 * language) with one `addValueStream` operation, through the guided forms' write path
 * (`use-edit.ts`: the preview, then "Speichern" as `commitEdits` or "Als Vorlage speichern" as an
 * operation proposal). After a commit the dialog closes and the map shows the new stream; a
 * proposal shows the panel's sent state. The server decides (invariant 8).
 */
import type { UserRole } from "@c4visual/api-contract";
import { type CompanyModel, starterValueStream } from "@c4visual/model";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useAudience } from "../../preferences/audience-provider";
import { blocker, ProblemNote, SentOutcome } from "../edit/edit-panel";
import { editProblemText } from "../edit/errors";
import { type EditTextOptions, NO_NAMES } from "../edit/labels";
import { editPreviewText } from "../edit/preview-text";
import { type EditSubmitKind, type EditSubmitModes, SUBMIT_LABELS } from "../edit/submit";
import {
  type EditSubmitRequest,
  retryFailure,
  shownFailure,
  useEditPreview,
  useEditSubmit,
} from "../edit/use-edit";
import { starterStreamOperation } from "./starter-stream";

/** The button on the empty map and the dialog it opens. */
export function StarterStreamAction(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)} data-starter-stream="">
        {t("explore.processMap.starter.action")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[680px]">
          {open && <StarterStreamForm {...props} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function StarterStreamForm(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const { model, currentRef, modes, role, onClose } = props;
  const stream = useMemo(
    () =>
      starterValueStream({
        name: t("import.template.starter.valueStream.name"),
        stage: {
          anfrage: t("import.template.starter.valueStream.stage.anfrage"),
          angebot: t("import.template.starter.valueStream.stage.angebot"),
          auftrag: t("import.template.starter.valueStream.stage.auftrag"),
          planung: t("import.template.starter.valueStream.stage.planung"),
          fertigung: t("import.template.starter.valueStream.stage.fertigung"),
          versand: t("import.template.starter.valueStream.stage.versand"),
          faktura: t("import.template.starter.valueStream.stage.faktura"),
          zahlung: t("import.template.starter.valueStream.stage.zahlung"),
        },
      }),
    [t],
  );
  const operations = useMemo(() => [starterStreamOperation(stream)], [stream]);
  const context = useMemo(() => ({ role, technical: audience === "expert" }), [role, audience]);
  const submit = useEditSubmit({ ref: currentRef, context });
  const preview = useEditPreview({
    ref: currentRef,
    operations,
    context,
    enabled: submit.submitted === undefined,
  });
  const state = preview.state;
  const [sending, setSending] = useState<EditSubmitKind>();
  const options: EditTextOptions = { t, locale, audience, model };
  const names = state.status === "ready" ? state.preview : NO_NAMES;
  const text =
    state.status === "ready" ? editPreviewText(state.preview, currentRef, options) : undefined;
  const { problem, isOfPreview } = shownFailure(submit.problem, state);
  const submitted = submit.submitted;

  // A commit: the map shows the new stream, the dialog closes.
  useEffect(() => {
    if (submitted !== undefined && submitted.kind !== "proposal") onClose();
  }, [submitted, onClose]);

  const send = (kind: EditSubmitKind) => {
    if (state.status !== "ready") return;
    const request: EditSubmitRequest =
      kind === "propose" || kind === "approve"
        ? {
            kind,
            operations: state.operations,
            preview: state.preview,
            title: "",
            suggested: text?.title ?? "",
          }
        : { kind, operations: state.operations, preview: state.preview };
    setSending(kind);
    submit.submit(request);
  };

  if (submitted !== undefined && submitted.kind === "proposal") {
    return (
      <>
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("explore.processMap.starter.title")}</DialogTitle>
        </div>
        <SentOutcome
          submitted={submitted}
          currentRef={currentRef}
          action={{ label: t("explore.processMap.starter.close"), onClick: onClose }}
          dialog
        />
      </>
    );
  }

  const reason = blocker(state, problem, false);
  const busy = submit.submitting;
  const disabled = state.status !== "ready" || reason !== undefined || busy;
  const primary = SUBMIT_LABELS[modes.primary];
  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("explore.processMap.starter.title")}</DialogTitle>
        <DialogDescription className="mt-1 leading-5">
          {t("explore.processMap.starter.description")}
        </DialogDescription>
      </div>
      <div className="flex flex-col gap-3 px-[18px] py-4">
        <div className="flex flex-col gap-2">
          <span className="font-semibold text-[13px] text-text-3">
            {stream.name} · {t("explore.processMap.starter.stages")}
          </span>
          {/* The stages as the map's stage heads draw them: one row of arrows, in their order. */}
          <ol className="m-0 flex list-none flex-wrap gap-y-1.5 p-0" data-starter-stages="">
            {stream.stages.map((stage, index) => (
              <li
                key={stage.id}
                className="flex h-7 items-center whitespace-nowrap bg-track pr-3 pl-5 font-semibold text-[12px] text-text-2"
                style={{
                  marginLeft: index === 0 ? 0 : -6,
                  clipPath:
                    index === 0
                      ? "polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%)"
                      : "polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)",
                  paddingLeft: index === 0 ? 12 : 20,
                }}
              >
                {stage.name}
              </li>
            ))}
          </ol>
        </div>
        {problem !== undefined && (
          <ProblemNote
            text={editProblemText(problem, options, names)}
            onRetry={
              problem.retry === true
                ? () =>
                    retryFailure({
                      ...{ isOfPreview, retryPreview: preview.retry },
                      ...{ submit, sending, send },
                    })
                : undefined
            }
          />
        )}
      </div>
      <div
        className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3"
        data-preview-state={state.status}
      >
        <Button onClick={onClose} disabled={busy}>
          {t("edit.panel.cancel")}
        </Button>
        {modes.alternative === "propose" && (
          <Button disabled={disabled} onClick={() => send("propose")}>
            {t(
              busy && sending === "propose"
                ? SUBMIT_LABELS.proposeAsExpert.running
                : SUBMIT_LABELS.proposeAsExpert.idle,
            )}
          </Button>
        )}
        <Button variant="primary" disabled={disabled} onClick={() => send(modes.primary)}>
          {t(busy && sending === modes.primary ? primary.running : primary.idle)}
        </Button>
        {reason !== undefined && (
          <span className="basis-full text-right text-text-muted text-xs leading-[18px]">
            {t(reason)}
          </span>
        )}
      </div>
    </>
  );
}
