import type { DiagnosticCode } from "@c4visual/i18n";
import type { Diagnostic, Severity } from "@c4visual/model";
import { CircleQuestionMarkIcon, XIcon } from "lucide-react";
import {
  Fragment,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { diagnosticCodeGuide } from "../../lib/help";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { SEVERITY_TEXT } from "../views/ui/panel";
import { useDiagnosticHelp } from "./diagnostic-help";

/**
 * The name of a finding's code as the button that opens its explanation (#739), above the message in every
 * list of findings. Nothing in Management mode, which shows no codes and no way to fix them, and until the
 * names are loaded.
 */
export function FindingName(props: {
  readonly code: Diagnostic["code"];
  readonly expanded: boolean;
  /** The id of the open explanation. */
  readonly controls: string;
  readonly onToggle: (button: HTMLButtonElement) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const name = useDiagnosticHelp()?.[locale][props.code as DiagnosticCode]?.name;
  if (name === undefined || audience === "management") return null;
  const lastWord = name.lastIndexOf(" ") + 1;
  return (
    <button
      type="button"
      aria-label={`${name} ${t("review.diagnostics.explanation.label")}`}
      aria-expanded={props.expanded}
      aria-controls={props.expanded ? props.controls : undefined}
      onClick={(event) => props.onToggle(event.currentTarget)}
      className="mb-0.5 block min-h-6 cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-accent hover:underline"
    >
      {name.slice(0, lastWord)}
      {/* One piece, so the question mark never stands alone in a line. */}
      <span className="whitespace-nowrap">
        {name.slice(lastWord)}
        <CircleQuestionMarkIcon
          aria-hidden="true"
          className="mb-0.5 ml-1.5 inline-block size-4 align-middle"
          strokeWidth={1.8}
        />
      </span>
    </button>
  );
}

/** Text of an explanation: words of the file language stand in backticks. */
function Text({ children }: { readonly children: string }) {
  return children.split("`").map((part, index) =>
    index % 2 === 1 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text
      <code key={index} className="font-mono text-[0.92em]">
        {part}
      </code>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}

/**
 * What a code means, why it matters and how to fix it, with the link to its entry in the help
 * (`docs/design/README.md`, "Diagnosen"). `footer` stands before that link. Experts see the code, too.
 */
export function Explanation(props: {
  readonly id: string;
  readonly code: DiagnosticCode;
  /** The severity of the finding it was opened from: C4V-SRC-003 has two. Default: the one of the spec. */
  readonly severity?: Severity | undefined;
  readonly onClose: () => void;
  readonly footer?: ReactNode;
  /** How many findings of the code the version has, where that is known. */
  readonly count?: number | undefined;
  /** How many of them the list shows of its department, where it is filtered by one. */
  readonly countHere?: number | undefined;
  /**
   * Set by a click or the search of Ctrl+K: the name takes the focus once and clears it. Never by a render alone, so an
   * explanation that moves with its row, or comes with the address, takes no focus from what somebody is typing into.
   */
  readonly focus?: RefObject<boolean> | undefined;
  /** The level of its heading, below that of the list it stands in. */
  readonly level?: 2 | 3 | 4;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const texts = useDiagnosticHelp();
  const help = texts?.[locale][props.code];
  const { code, focus } = props;
  useEffect(() => {
    if (focus?.current !== true) return;
    focus.current = false;
    heading.current?.focus();
  });
  if (texts === undefined || help === undefined) return null;
  const severity = props.severity ?? texts.severity[code];
  const guide = diagnosticCodeGuide(code, locale);
  const Heading = `h${props.level ?? 2}` as const;
  const Part = `h${(props.level ?? 2) + 1}` as "h3" | "h4" | "h5";
  return (
    <section
      id={props.id}
      // A click on its text keeps the focus here, and with it Esc for the explanation and not for a dialog around it.
      tabIndex={-1}
      aria-labelledby={headingId}
      data-explanation={code}
      className={cn(
        "rounded-xl border border-border bg-surface text-[13.5px] outline-none",
        props.className,
      )}
    >
      <div className="flex items-start justify-between gap-3 border-border border-b px-[18px] pt-4 pb-3.5">
        <div className="min-w-0">
          <p className="m-0 text-xs">
            {audience === "expert" && <span className="font-mono text-text-muted">{code} · </span>}
            <span className={cn("font-semibold", SEVERITY_TEXT[severity])}>
              {t(`diagnostics.severity.${severity}`)}
            </span>
            {props.count !== undefined && (
              <span className="text-text-3">
                {" "}
                ·{" "}
                {props.countHere === undefined || props.countHere === props.count
                  ? t("review.diagnostics.findings", { count: props.count })
                  : t("review.diagnostics.findingsHere", {
                      number: props.countHere,
                      all: props.count,
                    })}
              </span>
            )}
          </p>
          <Heading
            ref={heading}
            id={headingId}
            tabIndex={-1}
            className="mt-0.5 mb-0 font-semibold text-[17px] leading-snug outline-none"
          >
            {help.name}
          </Heading>
          <p className="mt-1 mb-0 text-text-3 text-xs">
            {t(
              severity === "error"
                ? "review.diagnostics.explanation.blocks"
                : "review.diagnostics.explanation.blocksNothing",
            )}
          </p>
        </div>
        <button
          type="button"
          aria-label={t("review.diagnostics.explanation.close")}
          onClick={props.onClose}
          className="-mt-1.5 -mr-2 inline-flex size-9 flex-none cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-text-3 hover:bg-surface-subtle hover:text-text"
        >
          <XIcon aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
        </button>
      </div>
      <div className="flex flex-col gap-3.5 px-[18px] py-3.5 text-text-2">
        <div>
          <Part className="m-0 font-semibold text-[13px] text-text">
            {t("review.diagnostics.explanation.means")}
          </Part>
          <p className="m-0">
            <Text>{help.means}</Text>
          </p>
        </div>
        <div>
          <Part className="m-0 font-semibold text-[13px] text-text">
            {t("review.diagnostics.explanation.matters")}
          </Part>
          <p className="m-0">
            <Text>{help.matters}</Text>
          </p>
        </div>
        <div>
          <Part className="m-0 font-semibold text-[13px] text-text">
            {t("review.diagnostics.explanation.fix")}
          </Part>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-[18px]">
            {help.fix.map((line) => (
              <li key={line}>
                <Text>{line}</Text>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-border border-t px-[18px] py-3">
        {props.footer}
        <a
          href={guide}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-9 items-center font-semibold text-[13px]"
        >
          {t("review.diagnostics.explanation.help")}
        </a>
      </div>
    </section>
  );
}

/**
 * Closes an open explanation with Esc. While the focus is in `region` it comes before everything else, so a
 * dialog around it stays open; with `anywhere` also when nothing else has used the key.
 */
export function useCloseWithEscape(
  open: boolean,
  region: RefObject<HTMLElement | null>,
  close: () => void,
  anywhere = false,
): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const first = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !region.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    const last = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) latest.current();
    };
    window.addEventListener("keydown", first, true);
    if (anywhere) window.addEventListener("keydown", last);
    return () => {
      window.removeEventListener("keydown", first, true);
      window.removeEventListener("keydown", last);
    };
  }, [open, region, anywhere]);
}

/** What an open explanation belongs to: the finding, wherever its row is by now. */
type Explained = { readonly row: number } & Pick<Diagnostic, "code" | "target">;

/** The row of `open` in the list as it is now: its own one, else the first with the same code and element. */
function rowOf(findings: readonly Diagnostic[], open: Explained): number {
  const same = (finding: Diagnostic | undefined) =>
    finding?.code === open.code && finding.target === open.target;
  return same(findings[open.row]) ? open.row : findings.findIndex(same);
}

/**
 * The explanations of a list that opens them below the row itself: the findings of the editor, a comparison,
 * the panel of an edit. At most one is open. It moves with its finding when the list changes, and is closed for
 * good once the finding has gone. `region` goes on the element around the list.
 */
export function useExplanations<T extends HTMLElement>(
  findings: readonly Diagnostic[],
  options: { readonly level?: 3 | 4 } = {},
) {
  const { audience } = useAudience();
  const id = useId();
  const region = useRef<T>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const focus = useRef(false);
  const [open, setOpen] = useState<Explained>();
  const row = open === undefined || audience === "management" ? -1 : rowOf(findings, open);
  if (open !== undefined && row !== open.row) setOpen(row < 0 ? undefined : { ...open, row });
  const close = () => {
    setOpen(undefined);
    opener.current?.focus();
  };
  useCloseWithEscape(row >= 0, region, close);
  return {
    region,
    /** The name button of a row, and its explanation while it is open. */
    of(
      index: number,
      { code, severity, target }: Diagnostic,
    ): { name: ReactNode; explanation: ReactNode } {
      const expanded = index === row;
      return {
        name: (
          <FindingName
            code={code}
            expanded={expanded}
            controls={id}
            onToggle={(button) => {
              opener.current = button;
              if (expanded) {
                close();
                return;
              }
              focus.current = true;
              setOpen({ row: index, code, ...(target === undefined ? {} : { target }) });
            }}
          />
        ),
        explanation: expanded ? (
          <Explanation
            id={id}
            code={code as DiagnosticCode}
            severity={severity}
            onClose={close}
            focus={focus}
            level={options.level ?? 3}
          />
        ) : undefined,
      };
    },
  };
}

/**
 * An explanation as a row of a table that may be wider than its frame: it stays as wide as the frame, which
 * is a size container (`@container`), and does not scroll away sideways.
 */
export function ExplanationRow(props: { readonly columns: number; readonly children: ReactNode }) {
  return (
    <tr className="border-border border-b last:border-b-0">
      <td colSpan={props.columns} className="p-0">
        <div className="sticky left-0 box-border w-[100cqw] whitespace-normal p-2.5">
          {props.children}
        </div>
      </td>
    </tr>
  );
}
