/**
 * The rail beside the Flow panel (#450, #561): „Kommentare (n)“ and „Anleitungen (n)“ as two tabs, so what is read and
 * what is remarked stay next to the diagram. Comments belong to `main`; on another ref the rail holds the instructions
 * alone, under a heading. Collapsed, it is a narrow strip with both numbers and the button that opens it; it starts so,
 * and the diagram fits on first view, until this browser opened it (`c4v.processComments.rail`, the last choice wins).
 * The tab is this browser's last one too (`c4v.processRail.tab`). In a window narrower than 1280px the rail wraps below
 * the Flow panel (`RailRow`). Once opened, both tabs stay mounted, also while the rail is collapsed: a typed comment, a
 * running save, „Bezug“ and the place in a text are all still there.
 */
import {
  FileTextIcon,
  MessageSquareIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { readPreference, writePreference } from "../../preferences/storage";

/**
 * Whether the rail is open, per browser: collapsed unless opened, so the diagram has the Flow panel's whole width on
 * first view (owner, #450). The key is older than the second tab and keeps its name, and so everyone's choice.
 */
const OPEN_PREFERENCE = "processComments.rail";
const TAB_PREFERENCE = "processRail.tab";

const TABS = ["comments", "instructions"] as const;
type RailTab = (typeof TABS)[number];

/**
 * The Flow panel and the rail side by side from a window width of 80rem (1280px: beside the
 * expanded navigation the diagram keeps about 600px next to the 360px rail), the rail below the
 * Flow panel in a narrower window. A media query, not a container query: a query container
 * would contain the presented diagram, which is `position: fixed` over the whole screen.
 * Without a rail the row stays: a commit that brings the first document must not import the
 * diagram again.
 */
export function RailRow(props: { readonly flow: ReactNode; readonly rail: ReactNode | undefined }) {
  return (
    <div
      data-rail-row=""
      className="flex flex-col gap-[inherit] min-[80rem]:flex-row min-[80rem]:items-stretch"
    >
      <div className="flex min-w-0 flex-col min-[80rem]:flex-1">{props.flow}</div>
      {props.rail}
    </div>
  );
}

const RAIL_BUTTON =
  "inline-flex size-8 flex-none cursor-pointer items-center justify-center rounded-lg border border-border-control bg-surface text-text-2 hover:bg-surface-subtle";

export function ProcessRail(props: {
  /** `open`: how many comments are open, `undefined` until they are there. Absent where comments are not shown. */
  readonly comments?: { readonly open: number | undefined; readonly panel: ReactNode };
  /** `panel` hears whether its tab is the shown one. */
  readonly instructions: {
    readonly count: number;
    readonly panel: (visible: boolean) => ReactNode;
  };
  /** Open at this tab, whatever this browser remembers, and without changing what it remembers. */
  readonly openAt?: RailTab;
  /** After the rail opened or collapsed: the page fits the diagram to its new width. */
  readonly onToggle: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { comments, instructions } = props;
  const [open, setOpen] = useState(
    () => props.openAt !== undefined || readPreference(OPEN_PREFERENCE) === "open",
  );
  const [chosenTab, setChosenTab] = useState<RailTab>(
    () =>
      props.openAt ??
      (readPreference(TAB_PREFERENCE) === "instructions" ? "instructions" : "comments"),
  );
  const tab = comments === undefined ? "instructions" : chosenTab;
  const [opened, setOpened] = useState(open);
  // The toggle that replaces the one just pressed takes the focus; on mount nothing does.
  const toggled = useRef(false);
  const toggleButton = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the other button is there once `open` changed
  useLayoutEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    toggleButton.current?.focus();
  }, [open]);
  const toggle = () => {
    toggled.current = true;
    writePreference(OPEN_PREFERENCE, open ? "collapsed" : "open");
    setOpen(!open);
    setOpened(true);
    props.onToggle();
  };
  const both = comments !== undefined;
  const title = t(both ? "explore.rail.title" : "documents.process.title");
  const stripLabel = [
    t(both ? "explore.rail.expand" : "explore.rail.expandInstructions"),
    ...(comments?.open === undefined ? [] : [t("bpmn.comments", { count: comments.open })]),
    t("bpmn.documents", { count: instructions.count }),
  ].join(", ");
  const choose = (next: RailTab) => {
    writePreference(TAB_PREFERENCE, next);
    setChosenTab(next);
  };
  const onTabKey = (event: KeyboardEvent) => {
    const next =
      event.key === "ArrowRight" || event.key === "ArrowLeft"
        ? TABS.find((value) => value !== tab)
        : event.key === "Home"
          ? TABS[0]
          : event.key === "End"
            ? TABS.at(-1)
            : undefined;
    if (next === undefined) return;
    event.preventDefault();
    choose(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };
  const names: Readonly<Record<RailTab, ReactNode>> = {
    comments: (
      <>
        {t("explore.comments.title")}
        {comments?.open !== undefined && (
          <>
            {" "}
            <span aria-hidden="true" data-open-comments={comments.open}>
              ({comments.open})
            </span>
            <span className="sr-only">
              {", "}
              {t("explore.comments.openCount", { count: comments.open })}
            </span>
          </>
        )}
      </>
    ),
    instructions: `${t("documents.process.title")} (${instructions.count})`,
  };
  return (
    <section
      aria-label={title}
      data-process-rail={open ? "open" : "collapsed"}
      className={cn(
        "box-border min-w-0 rounded-xl border border-border bg-surface min-[80rem]:flex-none",
        open
          ? "relative min-[80rem]:min-h-[440px] min-[80rem]:w-[360px]"
          : "p-[7px] min-[80rem]:w-12",
      )}
    >
      {!open && (
        <button
          ref={toggleButton}
          type="button"
          aria-expanded={false}
          aria-label={stripLabel}
          title={stripLabel}
          onClick={toggle}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-text-2 hover:bg-surface-subtle min-[80rem]:flex-col min-[80rem]:px-0"
        >
          <PanelRightOpenIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          <span aria-hidden="true" className="font-semibold text-sm min-[80rem]:hidden">
            {title}
          </span>
          {comments?.open !== undefined && (
            <StripCount icon={MessageSquareIcon} count={comments.open} data="data-open-comments" />
          )}
          <StripCount icon={FileTextIcon} count={instructions.count} data="data-documents" />
        </button>
      )}
      {opened && (
        <div hidden={!open} className="flex flex-col min-[80rem]:absolute min-[80rem]:inset-0">
          <div className="flex items-center gap-2 border-border border-b px-[18px] py-2.5">
            {both ? (
              <div role="tablist" aria-label={title} className="flex min-w-0 flex-1 gap-4">
                {TABS.map((value) => (
                  <button
                    key={value}
                    id={`${id}-${value}`}
                    type="button"
                    role="tab"
                    tabIndex={value === tab ? 0 : -1}
                    aria-selected={value === tab}
                    aria-controls={`${id}-${value}-panel`}
                    onClick={() => choose(value)}
                    onKeyDown={onTabKey}
                    className={cn(
                      // On the header's line, as the tabs of the pages.
                      "-mb-[11px] min-h-10 cursor-pointer whitespace-nowrap border-0 border-b-2 bg-transparent px-0 pb-[11px] text-sm",
                      value === tab
                        ? "border-accent font-semibold text-text"
                        : "border-transparent text-text-2 hover:text-text",
                    )}
                  >
                    {names[value]}
                  </button>
                ))}
              </div>
            ) : (
              <h2 className="min-w-0 flex-1 font-semibold text-base">{names.instructions}</h2>
            )}
            <button
              ref={open ? toggleButton : undefined}
              type="button"
              aria-expanded={true}
              aria-label={t(both ? "explore.rail.collapse" : "explore.rail.collapseInstructions")}
              title={t(both ? "explore.rail.collapse" : "explore.rail.collapseInstructions")}
              onClick={toggle}
              className={RAIL_BUTTON}
            >
              <PanelRightCloseIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            </button>
          </div>
          {TABS.map((value) =>
            value === "comments" && comments === undefined ? null : (
              <div
                key={value}
                id={`${id}-${value}-panel`}
                {...(both ? { role: "tabpanel", "aria-labelledby": `${id}-${value}` } : {})}
                hidden={value !== tab}
                className="flex min-h-0 flex-1 flex-col"
              >
                {both && (
                  <h2 className="sr-only">
                    {t(value === "comments" ? "explore.comments.title" : "documents.process.title")}
                  </h2>
                )}
                {value === "comments" ? comments?.panel : instructions.panel(open && value === tab)}
              </div>
            ),
          )}
        </div>
      )}
    </section>
  );
}

function StripCount(props: {
  readonly icon: typeof FileTextIcon;
  readonly count: number;
  readonly data: `data-${string}`;
}) {
  const Icon = props.icon;
  return (
    <span
      aria-hidden="true"
      {...{ [props.data]: props.count }}
      className={cn(
        "inline-flex items-center gap-1 text-xs",
        props.count > 0 ? "font-semibold text-accent" : "text-text-3",
      )}
    >
      <Icon className="size-3.5" strokeWidth={1.8} />
      {props.count}
    </span>
  );
}
