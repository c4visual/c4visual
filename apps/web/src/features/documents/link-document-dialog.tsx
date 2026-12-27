/**
 * „Vorhandenes Dokument verknüpfen“ (#562): an instruction that stays in another system gets its place at a process or a
 * step, with its name, its kind and its address. Opened from the warning C4V-DOC-006 in Mein Bereich, from the rail
 * beside a process and from the page „Anleitungen“. A Key-User proposes it, an Expert saves it (`OperationDialog`).
 */
import { DEPARTMENT_DOCUMENT_KINDS, type OrgKey, type ProcessKey } from "@c4visual/model";
import { LinkIcon } from "lucide-react";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogSection } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import { editPanelAccess } from "../edit/panel-access";
import type { EditSubmitModes } from "../edit/submit";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { OperationDialog } from "../proposals/operation-dialog";
import type { Compiled } from "../views/compiled";
import { enumLabel, findElement, usePlainT } from "../views/text";
import {
  documentAddress,
  type LinkDocumentValue,
  type LinkedKind,
  linkDocumentOperation,
  processChoices,
  stepChoices,
} from "./link-document";

/** How the user may change a department's documents at this ref; `undefined`: not at all, or not in this mode. */
export function useDepartmentAccess(
  currentRef: string,
): (department: OrgKey) => EditSubmitModes | undefined {
  const { audience } = useAudience();
  const session = useSession().data;
  const proposal = useProposalAuthor(session, currentRef);
  const { author, interview } = proposal;
  return useCallback(
    (department) =>
      interview
        ? undefined
        : editPanelAccess({
            role: session?.role,
            scope: session?.departments ?? [],
            department,
            ref: currentRef,
            audience,
            ownProposal: author !== undefined && author === session?.user.id,
          }),
    [interview, author, session, currentRef, audience],
  );
}

interface LinkDocumentProps {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process?: ProcessKey | undefined;
  readonly step?: string | undefined;
}

/** The processes the form may offer here, and how the user may change each department's. */
function useOffer({ currentRef, compiled }: LinkDocumentProps) {
  const { locale } = useLocale();
  const access = useDepartmentAccess(currentRef);
  const choices = useMemo(
    () => processChoices(compiled.model, (department) => access(department) !== undefined, locale),
    [compiled.model, access, locale],
  );
  return { access, choices };
}

/**
 * The button that opens the form, with `process` (and `step`) filled in. Nothing where the user may not change any
 * process it could offer.
 */
export function LinkDocumentButton(
  props: LinkDocumentProps & {
    /** A text button inside a card, instead of a button of its own. */
    readonly inline?: boolean;
    readonly className?: string;
    /**
     * Opens the form elsewhere (`LinkDocumentForm`): for a button that its own save takes away, whose dialog has to
     * stay to say that it is saved.
     */
    readonly onOpen?: (button: HTMLButtonElement) => void;
  },
) {
  const { t } = useTranslation();
  const { process } = props;
  const { choices } = useOffer(props);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const offered =
    process === undefined
      ? choices.length > 0
      : choices.some(({ processes }) => processes.some(({ key }) => key === process));
  // An open dialog stays, whatever the save it made changed.
  if (!offered && !open) return null;
  const label = t("documents.link.action");
  const press = () => {
    if (props.onOpen === undefined) setOpen(true);
    else if (button.current !== null) props.onOpen(button.current);
  };
  return (
    <>
      {props.inline === true ? (
        <button
          ref={button}
          type="button"
          onClick={press}
          className={cn(
            "cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-[13px] text-accent hover:text-accent-hover",
            props.className,
          )}
        >
          {label}
        </button>
      ) : (
        <Button ref={button} className={props.className} onClick={press}>
          <LinkIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          {label}
        </Button>
      )}
      {open && (
        <LinkDocumentForm {...props} onClose={() => setOpen(false)} focus={() => button.current} />
      )}
    </>
  );
}

/** The form's dialog. `focus`: where the focus goes when it closes. */
export function LinkDocumentForm(
  props: LinkDocumentProps & {
    readonly onClose: () => void;
    readonly focus: () => HTMLElement | null;
  },
) {
  const { access, choices } = useOffer(props);
  return (
    <LinkDocumentDialog
      {...props}
      choices={choices}
      access={access}
      onCloseAutoFocus={(event) => {
        const target = props.focus();
        if (target === null) return;
        event.preventDefault();
        target.focus();
      }}
    />
  );
}

function LinkDocumentDialog(
  props: LinkDocumentProps & {
    readonly choices: ReturnType<typeof processChoices>;
    readonly access: (department: OrgKey) => EditSubmitModes | undefined;
    readonly onClose: () => void;
    readonly onCloseAutoFocus: (event: Event) => void;
  },
) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const id = useId();
  const { model, stepSequences } = props.compiled;
  // What could be chosen when the dialog opened: a save must not take the choice away.
  const [choices] = useState(props.choices);
  const [value, setValue] = useState<LinkDocumentValue>({
    name: "",
    kind: "work_instruction",
    process: props.process ?? "",
    step: props.step ?? "",
    url: "",
  });
  // The address is judged once it was left, not while it is typed.
  const [left, setLeft] = useState(false);
  const chosen = value.process === "" ? undefined : findElement(model, value.process);
  const process = chosen?.kind === "process" ? chosen : undefined;
  const steps = process === undefined ? [] : stepChoices(process, stepSequences);
  const department = process?.department ?? choices[0]?.department;
  const [modes] = useState(() => (department === undefined ? undefined : props.access(department)));
  const wrongAddress =
    left && value.url.trim() !== "" && documentAddress(value.url) === undefined
      ? t("documents.link.urlInvalid")
      : undefined;
  if (modes === undefined) return null;
  return (
    <OperationDialog
      currentRef={props.currentRef}
      compiled={props.compiled}
      operation={linkDocumentOperation(model, value)}
      title={t("documents.link.action")}
      description={t("documents.link.help")}
      changesTitle={t("explore.removeProcess.changes")}
      modes={modes}
      sections={({ busy, changed }) => {
        const set = (next: Partial<LinkDocumentValue>) => {
          changed();
          setValue((before) => ({ ...before, ...next }));
        };
        return (
          <DialogSection title={t("documents.link.document")}>
            <label htmlFor={`${id}-name`} className={LABEL}>
              {t("documents.link.name")}
            </label>
            <input
              id={`${id}-name`}
              type="text"
              maxLength={200}
              value={value.name}
              disabled={busy}
              onChange={(event) => set({ name: event.currentTarget.value })}
              className={fieldClass(undefined, "min-h-10 px-2.5")}
            />
            <label htmlFor={`${id}-url`} className={LABEL}>
              {t("documents.link.url")}
            </label>
            <input
              id={`${id}-url`}
              type="url"
              maxLength={2000}
              placeholder="https://"
              value={value.url}
              disabled={busy}
              aria-invalid={wrongAddress !== undefined}
              aria-describedby={wrongAddress === undefined ? undefined : `${id}-url-error`}
              onBlur={() => setLeft(true)}
              onChange={(event) => set({ url: event.currentTarget.value })}
              className={fieldClass(wrongAddress, "min-h-10 px-2.5")}
            />
            <FieldError id={`${id}-url-error`} text={wrongAddress} />
            <label htmlFor={`${id}-kind`} className={LABEL}>
              {t("documents.link.kind")}
            </label>
            <select
              id={`${id}-kind`}
              value={value.kind}
              disabled={busy}
              onChange={(event) => set({ kind: event.currentTarget.value as LinkedKind })}
              className={fieldClass(undefined, "min-h-10 px-2")}
            >
              {DEPARTMENT_DOCUMENT_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {enumLabel(pt, "documentKind", kind)}
                </option>
              ))}
            </select>
            <label htmlFor={`${id}-process`} className={LABEL}>
              {t("documents.link.process")}
            </label>
            <select
              id={`${id}-process`}
              value={value.process}
              disabled={busy}
              onChange={(event) =>
                set({
                  process: event.currentTarget.value as LinkDocumentValue["process"],
                  step: "",
                })
              }
              className={fieldClass(undefined, "min-h-10 px-2")}
            >
              <option value="">{t("documents.link.choose")}</option>
              {choices.map((choice) => (
                <optgroup key={choice.department} label={choice.name}>
                  {choice.processes.map(({ key, name }) => (
                    <option key={key} value={key} lang={content}>
                      {name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <label htmlFor={`${id}-step`} className={LABEL}>
              {t("documents.link.step")}
            </label>
            <select
              id={`${id}-step`}
              value={value.step}
              disabled={busy || steps.length === 0}
              onChange={(event) => set({ step: event.currentTarget.value })}
              className={fieldClass(undefined, "min-h-10 px-2")}
            >
              <option value="">{t("documents.link.wholeProcess")}</option>
              {steps.map((step) => (
                <option key={step.id} value={step.id} lang={content}>
                  {step.name}
                </option>
              ))}
            </select>
          </DialogSection>
        );
      }}
      onClose={props.onClose}
      onCloseAutoFocus={props.onCloseAutoFocus}
    />
  );
}
