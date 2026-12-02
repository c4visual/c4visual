/**
 * Only one form is open at a time (docs/design/README.md "Editing in Mein Bereich", Who and where):
 * a page's guided forms (Mein Bereich's panel "Änderung vorschlagen" and its section edit modes,
 * the journey's step-link form) report themselves to the page (`useOpenForm`), and every way to
 * open one goes through `OneForm.claim`. A form without input closes silently; one with input
 * asks "Änderungen verwerfen?" first (`DiscardDialog`, the process editor's leave dialog:
 * "Verwerfen", "Weiter bearbeiten" primary). The panel always shows a form, so it takes part once
 * it has input: its first input claims the page as well (`useOpenForm`), so a user never types
 * into two forms at once. A form whose fields can hold input that is no operation yet (the panel,
 * "Wer nutzt was") counts every changed field as input (`InputWatch`); the others ("Pflege
 * ändern", the step-link form) have input while they have an operation, as each of their picks
 * is a whole change. While a form's submit runs (`busy`) nothing else opens: the write happens
 * on the server either way, and closing the form would hide what it wrote.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { LeaveDialog } from "../../components/leave-dialog";

/** An open form, as the page knows it. */
export interface OpenFormEntry {
  /** Its name in "Ihre Eingaben in „…“ gehen verloren." (a segment's or a section's label). */
  readonly label: string;
  /** It has input: closing it asks first. */
  readonly hasInput: boolean;
  /** Closes it as its "Abbrechen" does, without moving the focus (another form opens). */
  readonly close: () => void;
  /** Puts the focus into it ("Weiter bearbeiten" after another form's first input). */
  readonly focus?: () => void;
  /**
   * Its submit is running: it can be neither closed nor discarded until the answer is there (the
   * write happens either way), so another form does not open meanwhile.
   */
  readonly busy?: boolean;
}

/** The page's "only one form is open". */
export interface OneForm {
  /** `entry` while the form `id` is open, else `undefined` (`useOpenForm`). */
  readonly report: (id: string, entry: OpenFormEntry | undefined) => void;
  /**
   * Opens the form `id` by running `open`: at once when no other open form has input (the others
   * close silently), else after "Verwerfen" (the other one closes first); "Weiter bearbeiten"
   * keeps everything as it was and the focus returns to where it was. Nothing happens while
   * another form's submit runs (`OpenFormEntry.busy`).
   */
  readonly claim: (id: string, open: () => void) => void;
  /**
   * The form `id` got its first input (`useOpenForm`): its first input opens it, as `claim` does.
   * Other open forms without input close silently; another one with input asks. "Verwerfen" closes
   * the others; "Weiter bearbeiten" closes `id` (its new input goes) and puts the focus back into
   * the other one. While another form's submit runs, it stays open beside it.
   */
  readonly claimInput: (id: string) => void;
}

/** Without a page that coordinates: every form opens at once. */
const ALONE: OneForm = {
  report: () => undefined,
  claim: (_id, open) => open(),
  claimInput: () => undefined,
};

const OneFormContext = createContext<OneForm>(ALONE);

/** The forms of the page, for the forms (`useOpenForm`) and the page's own entries. */
export function OneFormProvider(props: { readonly value: OneForm; readonly children: ReactNode }) {
  return <OneFormContext.Provider value={props.value}>{props.children}</OneFormContext.Provider>;
}

export function useOneForm(): OneForm {
  return useContext(OneFormContext);
}

/** "Änderungen verwerfen?" while it asks. */
interface Asking {
  /** The label of the form whose input would go. */
  readonly label: string;
  readonly discard: () => void;
  readonly keep: () => void;
  /** After "Weiter bearbeiten": the focus goes here instead of back to where it was. */
  readonly keepFocus?: (() => void) | undefined;
  /** Asked by an input, not by a button: "Weiter bearbeiten" has the focus, not "Verwerfen". */
  readonly byInput: boolean;
}

/**
 * The page's side: the `OneForm` its forms report to (put it in a `OneFormProvider`) and the
 * dialog to render once.
 */
export function useOneFormHost(): { readonly oneForm: OneForm; readonly dialog: ReactNode } {
  const entries = useRef(new Map<string, OpenFormEntry>());
  const [asking, setAsking] = useState<Asking | undefined>(undefined);
  // Where "Weiter bearbeiten" puts the focus instead of back to where it was: the kept form.
  const closeFocus = useRef<(() => void) | undefined>(undefined);
  // "Verwerfen" acts once the dialog is gone, so the form that opens can take the focus.
  const [after, setAfter] = useState<{ readonly run: () => void } | undefined>(undefined);
  useEffect(() => {
    if (after === undefined) return;
    setAfter(undefined);
    after.run();
  }, [after]);

  const others = useCallback(
    (id: string) => [...entries.current].filter(([key]) => key !== id).map(([, entry]) => entry),
    [],
  );
  const report = useCallback((id: string, entry: OpenFormEntry | undefined) => {
    if (entry === undefined) entries.current.delete(id);
    else entries.current.set(id, entry);
  }, []);
  // A form whose submit runs is neither closed nor asked about: its answer must show.
  const sending = useCallback(
    (id: string) => others(id).some((entry) => entry.busy === true),
    [others],
  );
  const claim = useCallback(
    (id: string, open: () => void) => {
      if (sending(id)) return;
      const busy = others(id).find((entry) => entry.hasInput);
      const switchTo = () => {
        for (const entry of others(id)) entry.close();
        open();
      };
      if (busy === undefined) switchTo();
      else
        setAsking({
          label: busy.label,
          discard: switchTo,
          keep: () => undefined,
          byInput: false,
        });
    },
    [others, sending],
  );
  const claimInput = useCallback(
    (id: string) => {
      if (sending(id)) return;
      const busy = others(id).find((entry) => entry.hasInput);
      const closeOthers = () => {
        for (const entry of others(id)) entry.close();
      };
      if (busy === undefined) {
        closeOthers();
        return;
      }
      setAsking({
        label: busy.label,
        discard: closeOthers,
        keep: () => entries.current.get(id)?.close(),
        keepFocus: busy.focus,
        byInput: true,
      });
    },
    [others, sending],
  );
  const oneForm = useMemo(() => ({ report, claim, claimInput }), [report, claim, claimInput]);

  const dialog = (
    <DiscardDialog
      open={asking !== undefined}
      form={asking?.label ?? ""}
      keepFirst={asking?.byInput === true}
      onDiscard={() => {
        closeFocus.current = undefined;
        if (asking !== undefined) setAfter({ run: asking.discard });
        setAsking(undefined);
      }}
      onKeep={() => {
        closeFocus.current = asking?.keepFocus;
        asking?.keep();
        setAsking(undefined);
      }}
      closeFocus={() => {
        const focus = closeFocus.current;
        closeFocus.current = undefined;
        return focus;
      }}
    />
  );
  return { oneForm, dialog };
}

/**
 * Reports the form `id` to the page while it is open (`entry`), and claims the page when its
 * input starts (`OneForm.claimInput`). Without an `id` the form does not take part.
 */
export function useOpenForm(id: string | undefined, entry: OpenFormEntry | undefined): void {
  const { report, claimInput } = useOneForm();
  const hadInput = useRef(false);
  const hasInput = entry?.hasInput === true;
  useLayoutEffect(() => {
    if (id !== undefined) report(id, entry);
  });
  useLayoutEffect(() => {
    if (id !== undefined && hasInput && !hadInput.current) claimInput(id);
    hadInput.current = hasInput;
  }, [hasInput, id, claimInput]);
  useLayoutEffect(
    () => () => {
      if (id !== undefined) report(id, undefined);
    },
    [id, report],
  );
}

/**
 * A form's dirty check: every field's change event bubbles to this `display:
 * contents` wrapper, so any field the user changed since the form opened is input, also one that
 * plans nothing yet or was set back. Values set from outside (a finding's) fire none. A picker's
 * search field (`data-slot="picker-search"`; React events bubble out of its menu's portal) only
 * filters a menu: it is no input.
 */
export function InputWatch(props: {
  /** A field changed. */
  readonly onChanged: () => void;
  readonly children: ReactNode;
}) {
  const { onChanged } = props;
  return (
    <div
      className="contents"
      onChange={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("[data-slot='picker-search']") !== null) {
          return;
        }
        onChanged();
      }}
    >
      {props.children}
    </div>
  );
}

/**
 * "Änderungen verwerfen?" before another form opens over one with input: the process editor's
 * leave dialog (`LeaveDialog` of `components/leave-dialog.tsx`, "Verwerfen", "Weiter bearbeiten"
 * primary).
 */
export function DiscardDialog(props: {
  readonly open: boolean;
  /** The label of the form whose input would go. */
  readonly form: string;
  readonly onDiscard: () => void;
  readonly onKeep: () => void;
  /** The focus starts on "Weiter bearbeiten" (the dialog interrupts typing). */
  readonly keepFirst?: boolean;
  /** Once closed: where the focus goes instead of back to where it was, if anywhere. */
  readonly closeFocus?: () => (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <LeaveDialog
      open={props.open}
      title={t("edit.panel.discard.title")}
      description={t("edit.panel.discard.description", { form: props.form })}
      leaveLabel={t("edit.panel.discard.discard")}
      keepLabel={t("edit.panel.discard.keep")}
      onLeave={props.onDiscard}
      onKeep={props.onKeep}
      keepFirst={props.keepFirst}
      closeFocus={props.closeFocus}
    />
  );
}
