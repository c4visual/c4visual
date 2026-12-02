/**
 * "Neues Werkzeug" (web-link-new-local-tool): the dialog behind the System menu's "Neues
 * Werkzeug…". It asks for the tool's name and its Art; the page declares it as a local system of
 * the process's department and links the task to it in one apply (`addLocalSystem`, `linkStep`).
 * The look is the editor's file dialogs (520px, header, fields, footer) and the field error of the
 * EditPanelStates design ("Bitte geben Sie einen Namen ein."); the Art field is the one of "Wir
 * nutzen ein Werkzeug, das fehlt" on the KeyUser design (`LOCAL_TOOL_KINDS`: "Portal eines
 * Partners" is `external`); the note is the LOC-001 note of the ProposalKeyUser design.
 * "Wer nutzt es?" stays the panel form's: the step is the use.
 */
import { EDIT_LIMITS } from "@c4visual/api-contract";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { LOCAL_TOOL_KINDS, type LocalToolKind } from "../edit/forms/local-tool";

export interface NewToolDialogProps {
  readonly open: boolean;
  /** The department the tool is declared in, and the task it is linked to, as the page names them. */
  readonly department: string;
  readonly task: string;
  /** "Anlegen und verknüpfen" with the trimmed, non-empty name and the chosen Art. */
  readonly onCreate: (name: string, kind: LocalToolKind) => void;
  readonly onClose: () => void;
  /** Where the focus goes on closing: the menu item that opened the dialog is gone. */
  readonly onReturnFocus: () => void;
}

const LABEL = "font-medium text-[13px]";

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text aria-[invalid=true]:border-error-line";

export function NewToolDialog(props: NewToolDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className="w-[520px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          props.onReturnFocus();
        }}
      >
        {/* A new body per opening, so the field starts empty each time. */}
        {props.open && <NewToolBody {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function NewToolBody(props: NewToolDialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const [value, setValue] = useState("");
  const [kind, setKind] = useState<LocalToolKind>(LOCAL_TOOL_KINDS[0].id);
  const [submitted, setSubmitted] = useState(false);
  const name = value.trim();
  const missing = submitted && name === "";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (name === "") return;
    props.onCreate(name, kind);
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("processEdit.newTool.title")}</DialogTitle>
        <DialogDescription className="mt-1">
          {t("processEdit.newTool.description", {
            department: props.department,
            task: props.task,
          })}
        </DialogDescription>
      </div>
      <div className="flex flex-col gap-3 px-[18px] py-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={LABEL}>
            {t("processEdit.newTool.name")}
          </label>
          <input
            id={`${id}-name`}
            type="text"
            value={value}
            maxLength={EDIT_LIMITS.name}
            onChange={(event) => setValue(event.currentTarget.value)}
            aria-invalid={missing}
            aria-describedby={`${id}-hint`}
            autoComplete="off"
            className={INPUT}
          />
          <p
            id={`${id}-hint`}
            role={missing ? "alert" : undefined}
            className={cn("text-[13px]", missing ? "text-error-text" : "text-text-3")}
          >
            {t(missing ? "processEdit.newTool.nameMissing" : "processEdit.newTool.nameHint")}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-kind`} className={LABEL}>
            {t("processEdit.newTool.kind")}
          </label>
          <select
            id={`${id}-kind`}
            value={kind}
            onChange={(event) => setKind(event.currentTarget.value as LocalToolKind)}
            className={INPUT}
          >
            {LOCAL_TOOL_KINDS.map((option) => (
              <option key={option.id} value={option.id}>
                {t(`processEdit.newTool.kinds.${option.id}`)}
              </option>
            ))}
          </select>
        </div>
        <p className="text-[13px] text-text-2 leading-[19px]">{t("processEdit.newTool.note")}</p>
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("processEdit.newTool.cancel")}</Button>
        <Button type="submit" variant="primary">
          {t("processEdit.newTool.create")}
        </Button>
      </div>
    </form>
  );
}
