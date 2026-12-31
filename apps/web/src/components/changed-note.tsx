/** What somebody else has changed since a person saw it: the amber box, its lines from what to what, and the pause after it (#943, #1015, #1047). */
import { HistoryIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Trans } from "react-i18next";
import { DialogAnswer } from "./dialog-parts";

export interface Change {
  readonly what: string;
  readonly before: string;
  readonly now: string;
}

/** One line for each, since „Nein“ and „Ja“ stand in the same place and are read over; `children` says how it goes on. */
export function Changes(props: { readonly all: readonly Change[]; readonly children: ReactNode }) {
  return (
    <div data-knowledge-answers-changed="">
      {props.all.map((change) => (
        <p key={change.what} className="m-0 break-words">
          <Trans
            i18nKey="knowledge.state.answerChanged"
            values={change}
            components={{ b: <strong /> }}
            // What somebody typed may have a „<“ in it.
            tOptions={{ interpolation: { escapeValue: true } }}
            shouldUnescape
          />
        </p>
      ))}
      <p className="m-0">{props.children}</p>
    </div>
  );
}

const FIELDS = "input:not([type=radio], [type=checkbox]), textarea, select, [contenteditable=true]";

/** Long enough for the second half of a double click, short enough for whoever has read the note. */
const PAUSE_MS = 1000;

/** `true` for a moment after `since` came: a second click that was meant for the first one must not confirm what stands there now. */
export function usePause(since: unknown): boolean {
  const [over, setOver] = useState<unknown>();
  useEffect(() => {
    if (!since) {
      setOver(undefined);
      return;
    }
    const timer = setTimeout(() => setOver(() => since), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [since]);
  return Boolean(since) && over !== since;
}

/**
 * The box of what somebody else has changed, in the look of a document whose step has changed: something has just happened, unlike what the grey notes of the same window say. `title`: what did not happen.
 * `isInPage`: in a form on a page, which has its own margins, and not above the buttons of a dialog.
 * `refusal`: with each one it gets the focus, since the button that was pressed does something else from now on. Without one it leaves the focus where it is. It takes it out of a field as well,
 * where Enter has saved: a second Enter would replace what nobody has read. `leavesFields`: for a form where Enter saves nothing and the note can come while somebody types on.
 * Never make that the rule for all: it was once, and in the title of a proposal the second Enter replaced a colleague's (`test/changed-note.test.tsx`).
 */
export function ChangedNote(props: {
  readonly title: string;
  readonly refusal: unknown;
  readonly isInPage?: boolean;
  readonly leavesFields?: boolean;
  readonly children: ReactNode;
}) {
  const { refusal, leavesFields = false } = props;
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const isInField = leavesFields && document.activeElement?.matches(FIELDS) === true;
    if (refusal && !isInField) note.current?.focus();
  }, [refusal, leavesFields]);
  const Around = props.isInPage === true ? Fragment : DialogAnswer;
  return (
    <Around>
      <div ref={note} tabIndex={-1} className="outline-none">
        <div
          role="alert"
          className="flex flex-col gap-1.5 rounded-md border border-warning-card-border bg-warning-card px-3.5 py-3 text-[13px] leading-[19px]"
        >
          <p className="m-0 flex items-start gap-1.5 font-semibold text-sm text-warning-text">
            <HistoryIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {props.title}
          </p>
          {props.children}
        </div>
      </div>
    </Around>
  );
}
