/**
 * Who answers for a process (`business_owner`, #727), below its name on the process page: a role or function, never a person. Who may change the
 * process here (`editPanelAccess` for its department, as „Vorher / Nachher“) states or changes it in a dialog, a KeyUser as a proposal
 * (`setProperty`, ADR-0022). Everybody reads it; that nobody is named is said outside of Management mode only.
 */

import { EDIT_LIMITS } from "@c4visual/api-contract";
import {
  activeProcesses,
  type CompanyModel,
  type EditOperation,
  isArchivedProcess,
  type Process,
  processOwner,
} from "@c4visual/model";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogSection } from "../../components/dialog-parts";
import { useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { fieldClass, LABEL } from "../edit/fields";
import { editPanelAccess } from "../edit/panel-access";
import { NOTHING_SINCE, type Since } from "../edit/since-note";
import type { EditSubmitModes } from "../edit/submit";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { OperationDialog } from "../proposals/operation-dialog";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/names";

export function ProcessOwner(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly process: Process;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const proposal = useProposalAuthor(session, props.currentRef);
  const { compiled, currentRef, process } = props;
  // Fixed when it opens: once it is saved, the dialog stays to say so.
  const [editing, setEditing] = useState<EditSubmitModes>();
  const owner = processOwner(process);
  const modes =
    proposal.interview || isArchivedProcess(compiled.model, process)
      ? undefined
      : editPanelAccess({
          role: session?.role,
          scope: session?.departments ?? [],
          department: process.department,
          ref: currentRef,
          audience,
          ownProposal: proposal.author !== undefined && proposal.author === session?.user.id,
        });
  if (owner === undefined && audience === "management") return null;
  const action = t(
    owner === undefined ? "explore.processOwner.add" : "explore.processOwner.change",
  );
  return (
    <span className="mt-1.5 block text-[14px] text-text-2" data-process-owner="">
      {t("explore.processOwner.label")}{" "}
      <span className={owner === undefined ? "text-text-3" : "font-semibold"}>
        {owner ?? t("explore.processOwner.none")}
      </span>
      {modes !== undefined && (
        <button
          type="button"
          aria-label={`${action}: ${t("explore.processOwner.title")}`}
          onClick={() => setEditing(modes)}
          className="ml-2 min-h-6 cursor-pointer font-semibold text-[13px] text-accent underline-offset-2 hover:underline"
        >
          {action}
        </button>
      )}
      {editing !== undefined && (
        <ProcessOwnerDialog
          compiled={compiled}
          currentRef={currentRef}
          process={process}
          modes={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </span>
  );
}

/** The process as another model has it; as it is known where that has none any more, so the server says so. */
function processIn(model: CompanyModel, process: Process): Process {
  const there = findElement(model, process.key);
  return there?.kind === "process" ? there : process;
}

/** The one change of the dialog; `undefined` while it is what the process says already (`now`: as it is by now). */
export function ownerOperation(process: Process, text: string): EditOperation | undefined {
  const value = text.trim() || null;
  if (value === (processOwner(process) ?? null)) return undefined;
  return { op: "setProperty", element: process.key, key: "business_owner", value };
}

/** Who answers for the other processes, each once: the same role should not get two names. */
export function ownersInUse(model: CompanyModel): string[] {
  return [
    ...new Set(activeProcesses(model).flatMap((process) => processOwner(process) ?? [])),
  ].sort((a, b) => a.localeCompare(b));
}

export function ProcessOwnerDialog(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly process: Process;
  readonly modes: EditSubmitModes;
  readonly onClose: () => void;
  /** Where the focus goes when what opened it is gone. */
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { compiled } = props;
  const [process] = useState(props.process);
  const [text, setText] = useState(() => processOwner(process) ?? "");
  // Typed in, also when it says the same again: that is what the person wants it to say.
  const [isTouched, setTouched] = useState(false);
  const operation = (now: CompanyModel) =>
    isTouched ? ownerOperation(processIn(now, process), text) : undefined;
  const since = (now: CompanyModel): Since => {
    const [before, there] = [processOwner(process), processOwner(processIn(now, process))];
    if (operation(now) === undefined || before === there) return NOTHING_SINCE;
    const said = (owner: string | undefined) => owner ?? t("explore.processOwner.none");
    const what = t("explore.processOwner.field");
    return { ...NOTHING_SINCE, replaced: [{ what, before: said(before), now: said(there) }] };
  };
  const used = useMemo(() => ownersInUse(compiled.model), [compiled.model]);
  return (
    <OperationDialog
      currentRef={props.currentRef}
      compiled={compiled}
      operation={operation}
      since={since}
      unchanged={text.trim() !== "" || processOwner(process) !== undefined}
      title={t("explore.processOwner.title")}
      description={t("explore.processOwner.description", { process: process.name })}
      changesTitle={t("explore.processOwner.changes")}
      modes={props.modes}
      sections={({ busy, changed }) => (
        <DialogSection title={t("explore.processOwner.field")}>
          <label htmlFor={id} className={`${LABEL} sr-only`}>
            {t("explore.processOwner.field")}
          </label>
          <input
            id={id}
            type="text"
            value={text}
            maxLength={EDIT_LIMITS.text}
            disabled={busy}
            list={`${id}-used`}
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              setText(event.currentTarget.value);
              setTouched(true);
              changed();
            }}
            className={fieldClass(undefined, "min-h-10 px-3")}
          />
          <datalist id={`${id}-used`}>
            {used.map((one) => (
              <option key={one} value={one} />
            ))}
          </datalist>
          <p id={`${id}-hint`} className="m-0 text-[13px] text-text-3">
            {t("explore.processOwner.hint")}
          </p>
        </DialogSection>
      )}
      onClose={props.onClose}
      onCloseAutoFocus={props.onCloseAutoFocus}
    />
  );
}
