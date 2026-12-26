/**
 * The „Bausteine | Elemente“ panel between the file list and the editor (docs/product/views.md
 * "The DSL editor: colouring, full
 * screen, Bausteine"). Open it is 288px wide (`EDITOR_BLOCKS_OPEN_LAYOUT`), collapsed a 48px rail
 * with two icon buttons (`BlocksRail`). The two tabs are the diagnostics panel's segmented control.
 *
 * - **Bausteine:** „Am Cursor: …“ names the place, a filter, then the seven groups in their fixed
 *   order (`blockGroups`): the command palette's rows (icon, the name in bold, one muted line), the
 *   templates that fit the cursor, and one muted line where a group's declarations belong. The row
 *   under the pointer or the keyboard shows a hover card with the template in the editor's token
 *   colours, its tab stops on `accent-tint`, the first outlined; a click or Enter inserts it at the
 *   cursor with Monaco's snippet session (`onInsertTemplate`).
 * - **Elemente:** „Am Cursor: …“ names the reference position, a search, a count line, then the
 *   results by kind, what fits first („Felder · passen hier“), each the name and the id or path in
 *   Plex Mono; the row under the pointer or the keyboard says „einfügen“, a click or Enter inserts
 *   the path (`onInsertElement`).
 */
import {
  type DeclarationPlace,
  type DeclarationTemplate,
  PLACEHOLDER_ROLES,
  type PlaceholderRole,
  type TemplateGroup,
  type TemplateLinePart,
  type TemplateTokenRole,
  templateLine,
} from "@c4visual/dsl/templates";
import { Command as CommandPrimitive } from "cmdk";
import {
  ArrowLeftRightIcon,
  BlocksIcon,
  DatabaseIcon,
  GaugeIcon,
  type LucideIcon,
  PanelLeftCloseIcon,
  SearchIcon,
  ServerIcon,
  TableIcon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Trans, useTranslation } from "react-i18next";
import { CommandItem } from "../../components/ui/command";
import { cn } from "../../lib/utils";
import type { PaletteElement } from "../element/palette-elements";
import { usePlainT } from "../views/text";
import { Segmented } from "../views/ui/panel";
import {
  blockGroups,
  ELEMENT_LIMIT,
  elementResults,
  elsewhereKey,
  type ReferenceReach,
} from "./blocks";

/** The tab the panel shows. */
export type BlocksTab = "blocks" | "elements";

/** A reference position at the cursor (`DeclarationAt.reference` of `c4v/declarationAt`). */
export interface CursorReference extends ReferenceReach {
  readonly keyword: string;
  readonly accepts: readonly string[];
}

/** The icon of each group: the command palette's and the navigation's for the same things. */
const GROUP_ICONS: Readonly<Record<TemplateGroup, LucideIcon>> = {
  systems: ServerIcon,
  interfaces: ArrowLeftRightIcon,
  processes: WorkflowIcon,
  masterData: DatabaseIcon,
  measures: GaugeIcon,
  sources: TableIcon,
  organization: UsersIcon,
};

/** The statements whose reference is a field path (spec 1.1): „ein Feldpfad nach by“. */
const PATH_KEYWORDS: ReadonlySet<string> = new Set(["by", "maps", "time", "unit", "where"]);

/** The input of the filter and the search (the Schnittstellen table's search input). */
const INPUT_CLASS =
  "min-h-10 w-full rounded-lg border border-border-input bg-surface px-3 text-sm text-text outline-none placeholder:text-text-muted focus-visible:border-accent-line";

/** The group heading: the palette's one label style. */
const HEADING_CLASS =
  "px-2.5 pt-3 pb-1 font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";

/** The muted line under the place, the count line and a group's note. */
const MUTED_CLASS = "text-text-muted text-xs leading-[18px]";

/**
 * How long the hover card stays once the pointer left the list or the card: time to cross the
 * gap between them (ms).
 */
const CARD_LEAVE_MS = 300;

export function BlocksPanel(props: {
  readonly className?: string;
  readonly tab: BlocksTab;
  readonly onTab: (tab: BlocksTab) => void;
  readonly onCollapse: () => void;
  /** The place of the cursor in the shown file; `undefined` without an open file. */
  readonly place: DeclarationPlace | undefined;
  readonly reference: CursorReference | undefined;
  readonly elements: readonly PaletteElement[];
  /** Whether a click inserts: a `.c4v` file is shown in a writable editor. */
  readonly canInsert: boolean;
  readonly onInsertTemplate: (template: DeclarationTemplate) => void;
  readonly onInsertElement: (element: PaletteElement) => void;
  /**
   * The tab's input takes the focus (a click on the rail's buttons); `onFocusTaken` ends the
   * request, so a later mount (after full screen, a tab switch, a ref switch) leaves the focus.
   */
  readonly focusRequest?: boolean;
  readonly onFocusTaken?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t("editor.blocks.label")}
      data-editor-blocks
      className={cn(
        "box-border flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface text-[13px] leading-5",
        props.className,
      )}
    >
      <div className="flex items-center gap-2 border-border border-b px-3 py-2">
        <Segmented
          label={t("editor.blocks.tabs.legend")}
          options={[
            { value: "blocks", label: t("editor.blocks.tabs.blocks") },
            { value: "elements", label: t("editor.blocks.tabs.elements") },
          ]}
          value={props.tab}
          onChange={props.onTab}
        />
        <span className="flex-1" />
        <button
          type="button"
          aria-label={t("editor.blocks.collapse")}
          title={t("editor.blocks.collapse")}
          aria-expanded="true"
          onClick={props.onCollapse}
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-border-control bg-surface text-text-2 hover:bg-surface-subtle"
        >
          <PanelLeftCloseIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        </button>
      </div>
      {props.tab === "blocks" ? (
        <BlocksTabContent
          place={props.place}
          canInsert={props.canInsert}
          onInsert={props.onInsertTemplate}
          focusRequest={props.focusRequest}
          onFocusTaken={props.onFocusTaken}
        />
      ) : (
        <ElementsTabContent
          reference={props.reference}
          elements={props.elements}
          canInsert={props.canInsert}
          onInsert={props.onInsertElement}
          focusRequest={props.focusRequest}
          onFocusTaken={props.onFocusTaken}
        />
      )}
    </aside>
  );
}

/** The collapsed panel: a 48px rail with „Bausteine öffnen“ and „Elemente suchen“. */
export function BlocksRail(props: {
  readonly className?: string;
  readonly onOpen: (tab: BlocksTab) => void;
}) {
  const { t } = useTranslation();
  const button = (tab: BlocksTab, label: string, Icon: LucideIcon) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-expanded="false"
      onClick={() => props.onOpen(tab)}
      className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-border-control bg-surface text-text-2 hover:bg-surface-subtle"
    >
      <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
    </button>
  );
  return (
    <nav
      aria-label={t("editor.blocks.label")}
      data-editor-blocks-rail
      className={cn(
        "box-border flex min-w-0 items-center gap-2 rounded-xl border border-border bg-surface p-[7px] @min-[812px]:flex-col",
        props.className,
      )}
    >
      {button("blocks", t("editor.blocks.openBlocks"), BlocksIcon)}
      {button("elements", t("editor.blocks.openElements"), SearchIcon)}
    </nav>
  );
}

/**
 * The input of a tab takes the focus while `request` is set, once: `onTaken` ends the request (the
 * page holds it), so a remount of the panel or of a tab never takes the focus again.
 */
function useFocusRequest(
  input: RefObject<HTMLInputElement | null>,
  request: boolean | undefined,
  onTaken: (() => void) | undefined,
) {
  useLayoutEffect(() => {
    if (request !== true) return;
    input.current?.focus();
    onTaken?.();
  }, [input, request, onTaken]);
}

/** „Am Cursor: …“ of the Bausteine: the file's top level, the block, or no C4V file. */
function PlaceLine(props: { readonly place: DeclarationPlace | undefined }) {
  const { place } = props;
  let text: ReactNode;
  if (place === undefined) {
    text = <Trans i18nKey="editor.blocks.at.noFile" />;
  } else if (place.file === "none") {
    text = <Trans i18nKey="editor.blocks.at.none" />;
  } else if (place.block === undefined) {
    text = (
      <Trans
        i18nKey={
          place.place === "catalog"
            ? "editor.blocks.at.catalog"
            : place.place === "departmentFile"
              ? "editor.blocks.at.departmentFile"
              : "editor.blocks.at.otherFile"
        }
      />
    );
  } else if (place.block.keyword === "" || place.block.keyword === "properties") {
    text = <Trans i18nKey="editor.blocks.at.blockOther" />;
  } else {
    text = (
      <Trans
        i18nKey="editor.blocks.at.block"
        values={{ block: [place.block.keyword, place.block.name ?? ""].join(" ").trim() }}
        components={{ code: <span className="font-mono" /> }}
      />
    );
  }
  return <p className={cn("px-4 pt-2.5", MUTED_CLASS)}>{text}</p>;
}

function BlocksTabContent(props: {
  readonly place: DeclarationPlace | undefined;
  readonly canInsert: boolean;
  readonly onInsert: (template: DeclarationTemplate) => void;
  readonly focusRequest: boolean | undefined;
  readonly onFocusTaken: (() => void) | undefined;
}) {
  const t = usePlainT();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useFocusRequest(input, props.focusRequest, props.onFocusTaken);
  // The hover card shows while the input has the focus or the pointer is on the list or the card
  // (a moment longer, to cross the gap between them), until Esc dismisses it; another row, the
  // focus or the pointer coming back shows it again (WCAG 1.4.13).
  const cardId = useId();
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  const pointerEnter = () => {
    clearTimeout(leaveTimer.current);
    setHovered(true);
  };
  const pointerLeave = () => {
    clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setHovered(false), CARD_LEAVE_MS);
  };
  const label = (template: DeclarationTemplate) =>
    `${t(`editor.blocks.templates.${template.id}.name`)}\n${t(`editor.blocks.templates.${template.id}.line`)}`;
  const groups = blockGroups(props.place?.place, filter, label);
  const templates = groups.flatMap((group) => group.templates);
  const current = templates.find((template) => template.id === selected);
  const showCard = (focused || hovered) && !dismissed && current !== undefined;
  useEffect(() => {
    if (!showCard) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDismissed(true);
    };
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [showCard]);
  return (
    <CommandPrimitive
      label={t("editor.blocks.filter")}
      shouldFilter={false}
      value={selected}
      onValueChange={(value) => {
        if (value !== selected) setDismissed(false);
        setSelected(value);
      }}
      onFocus={() => {
        setFocused(true);
        setDismissed(false);
      }}
      onBlur={() => setFocused(false)}
      className="flex min-h-0 flex-1 flex-col"
    >
      <PlaceLine place={props.place} />
      <div className="px-3 pt-2">
        <CommandPrimitive.Input
          ref={input}
          value={filter}
          onValueChange={setFilter}
          placeholder={t("editor.blocks.filter")}
          aria-label={t("editor.blocks.filter")}
          aria-describedby={showCard ? cardId : undefined}
          onKeyDown={(event) => {
            // Esc dismisses the card and the focus stays in the filter.
            if (event.key !== "Escape" || !showCard) return;
            event.preventDefault();
            setDismissed(true);
          }}
          className={INPUT_CLASS}
        />
      </div>
      <CommandPrimitive.List
        ref={list}
        onPointerEnter={() => {
          pointerEnter();
          setDismissed(false);
        }}
        onPointerLeave={pointerLeave}
        className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2"
      >
        {groups.length === 0 && (
          <p className={cn("px-2.5 py-3", MUTED_CLASS)}>
            {t("editor.blocks.noMatch", { search: filter.trim() })}
          </p>
        )}
        {groups.map((group) => {
          const Icon = GROUP_ICONS[group.group];
          return (
            <CommandPrimitive.Group key={group.group} data-block-group={group.group}>
              <div className={HEADING_CLASS} aria-hidden="true" data-group-heading>
                {t(`editor.blocks.groups.${group.group}.title`)}
              </div>
              {group.templates.map((template) => (
                <CommandItem
                  key={template.id}
                  value={template.id}
                  disabled={!props.canInsert}
                  onSelect={() => props.onInsert(template)}
                  className="min-h-12 py-[5px]"
                >
                  <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <b className="truncate">{t(`editor.blocks.templates.${template.id}.name`)}</b>
                    <span className="truncate text-text-3 text-xs leading-[18px]">
                      {t(`editor.blocks.templates.${template.id}.line`)}
                    </span>
                  </span>
                </CommandItem>
              ))}
              {group.elsewhere && (
                <p className={cn("px-2.5 pb-1", MUTED_CLASS)}>
                  {t(elsewhereKey(group.group, props.place?.place))}
                </p>
              )}
            </CommandPrimitive.Group>
          );
        })}
      </CommandPrimitive.List>
      {showCard && (
        <TemplateCard
          id={cardId}
          template={current}
          list={list}
          onPointerEnter={pointerEnter}
          onPointerLeave={pointerLeave}
        />
      )}
    </CommandPrimitive>
  );
}

/** The colour class of a token role of a template's fixed text (E-1's colours). */
const TOKEN_CLASS: Readonly<Record<TemplateTokenRole, string>> = {
  declarationKeyword: "text-code-keyword",
  attributeKeyword: "text-text-3",
  fixedValue: "text-code-string",
  string: "text-code-string",
  operator: "text-text-3",
  plain: "",
};

/** The colour class of a placeholder by its role. */
const PLACEHOLDER_CLASS: Readonly<Record<PlaceholderRole, string>> = {
  id: "font-semibold text-text",
  text: "text-code-string",
  value: "text-code-string",
  architecture: "text-palette-teal-border",
  data: "text-palette-pink-border",
  physical: "text-palette-indigo-border",
};

/**
 * The hover card of the selected row: name, keyword, „fügt an der Cursorposition ein“,
 * the template in the token colours with its tab stops, and how Tab and the completion fill it.
 * Beside the panel at the row's height, inside the window; the filter's description (`id`) while
 * it shows, and hoverable.
 */
function TemplateCard(props: {
  readonly id: string;
  readonly template: DeclarationTemplate;
  readonly list: RefObject<HTMLDivElement | null>;
  readonly onPointerEnter: () => void;
  readonly onPointerLeave: () => void;
}) {
  const t = usePlainT();
  const card = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const { template } = props;
  useLayoutEffect(() => {
    // Another template is another row: measure again.
    void template;
    const row = props.list.current?.querySelector<HTMLElement>('[data-selected="true"]');
    const panel = props.list.current?.closest<HTMLElement>("[data-editor-blocks]");
    if (row === null || row === undefined || panel === null || panel === undefined) return;
    const rowBox = row.getBoundingClientRect();
    const height = card.current?.offsetHeight ?? 0;
    const top = Math.max(8, Math.min(rowBox.top - 10, window.innerHeight - height - 8));
    setPosition({ left: panel.getBoundingClientRect().right + 2, top });
  }, [props.list, template]);
  const words = (key: keyof typeof PLACEHOLDER_ROLES) => t(`editor.blocks.placeholders.${key}`);
  const stops = new Map<number, string>();
  const part = (piece: TemplateLinePart, index: number) => {
    if ("role" in piece) {
      return (
        <span key={index} className={TOKEN_CLASS[piece.role]}>
          {piece.text}
        </span>
      );
    }
    let text = "";
    let role: PlaceholderRole = "value";
    if (piece.mirror === true) {
      text = stops.get(piece.stop) ?? "";
      role = "id";
    } else if (piece.value !== undefined) {
      text = piece.value;
    } else if (piece.key !== undefined) {
      text = words(piece.key);
      role = PLACEHOLDER_ROLES[piece.key];
    }
    stops.set(piece.stop, text);
    return (
      <span
        key={index}
        data-tab-stop={piece.stop}
        className={cn(
          "rounded-sm bg-accent-tint",
          PLACEHOLDER_CLASS[role],
          piece.stop === 1 && "outline outline-1 outline-accent-line",
        )}
      >
        {text}
      </span>
    );
  };
  return (
    <div
      ref={card}
      id={props.id}
      role="tooltip"
      data-template-card={template.id}
      onPointerEnter={props.onPointerEnter}
      onPointerLeave={props.onPointerLeave}
      className="rounded-xl border border-border-control bg-surface text-[13px] leading-5 shadow-[0_8px_24px_var(--c4v-shadow)]"
      style={{
        position: "fixed",
        width: 440,
        zIndex: 50,
        left: position?.left ?? -9999,
        top: position?.top ?? 0,
        visibility: position === undefined ? "hidden" : "visible",
      }}
    >
      <div className="border-border border-b px-4 py-2.5">
        <b>{t(`editor.blocks.templates.${template.id}.name`)}</b>{" "}
        <span className="font-mono text-text-muted text-xs">{template.keyword}</span>
        <span className="text-text-3"> · {t("editor.blocks.card.inserts")}</span>
      </div>
      <div className="m-3 rounded-lg border border-border bg-surface px-3 py-2.5 font-mono text-[12px] leading-[19px]">
        {template.lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a template's lines never move.
          <div key={`${template.id}-${index}`} className="whitespace-pre">
            {line === "" ? " " : templateLine(line.replaceAll("\t", "  ")).map(part)}
          </div>
        ))}
      </div>
      <p className="px-4 pb-3 text-text-3 text-xs leading-[18px]">{t("editor.blocks.card.help")}</p>
    </div>
  );
}

/** „Am Cursor: …“ of the Elemente: a field path or a reference after its keyword, or none. */
function ReferenceLine(props: { readonly reference: CursorReference | undefined }) {
  const { reference } = props;
  return (
    <p className={cn("px-4 pt-2.5", MUTED_CLASS)}>
      {reference === undefined ? (
        <Trans i18nKey="editor.blocks.elements.at.none" />
      ) : (
        <Trans
          i18nKey={
            PATH_KEYWORDS.has(reference.keyword)
              ? "editor.blocks.elements.at.path"
              : "editor.blocks.elements.at.reference"
          }
          values={{ keyword: reference.keyword }}
          components={{ code: <span className="font-mono" /> }}
        />
      )}
    </p>
  );
}

function ElementsTabContent(props: {
  readonly reference: CursorReference | undefined;
  readonly elements: readonly PaletteElement[];
  readonly canInsert: boolean;
  readonly onInsert: (element: PaletteElement) => void;
  readonly focusRequest: boolean | undefined;
  readonly onFocusTaken: (() => void) | undefined;
}) {
  const t = usePlainT();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useFocusRequest(input, props.focusRequest, props.onFocusTaken);
  const { reference } = props;
  const results = useMemo(
    () =>
      elementResults(props.elements, search, reference?.accepts ?? [], ELEMENT_LIMIT, reference),
    [props.elements, search, reference],
  );
  const fits = results.groups.some((group) => group.fits);
  return (
    <CommandPrimitive
      label={t("editor.blocks.elements.search")}
      shouldFilter={false}
      value={selected}
      onValueChange={setSelected}
      className="flex min-h-0 flex-1 flex-col"
    >
      <ReferenceLine reference={props.reference} />
      <div className="px-3 pt-2">
        <CommandPrimitive.Input
          ref={input}
          value={search}
          onValueChange={setSearch}
          placeholder={t("editor.blocks.elements.placeholder")}
          aria-label={t("editor.blocks.elements.search")}
          className={INPUT_CLASS}
        />
      </div>
      <p className={cn("px-4 pt-2", MUTED_CLASS)} aria-live="polite">
        {search.trim() === "" && results.count === 0
          ? t("editor.blocks.elements.prompt")
          : results.count === 0
            ? t("editor.blocks.elements.empty")
            : t(fits ? "editor.blocks.elements.countFits" : "editor.blocks.elements.count", {
                count: results.count,
              })}
      </p>
      <CommandPrimitive.List className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {results.groups.map((group) => {
          const kind = t(`editor.blocks.elements.kinds.${group.kind}`);
          return (
            <CommandPrimitive.Group key={group.kind} data-element-group={group.kind}>
              <div className={HEADING_CLASS} aria-hidden="true" data-group-heading>
                {group.fits ? t("editor.blocks.elements.fits", { kind }) : kind}
              </div>
              {group.elements.map((element) => (
                <CommandItem
                  key={element.key}
                  value={element.key}
                  disabled={!props.canInsert}
                  onSelect={() => props.onInsert(element)}
                  aria-label={t("editor.blocks.elements.insertLabel", { path: element.path })}
                  className="group min-h-11 gap-2 py-[5px]"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <b className="truncate">{element.name}</b>
                    <span className="truncate font-mono text-text-3 text-xs leading-[18px]">
                      {element.path}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="hidden text-text-3 text-xs group-data-[selected=true]:inline"
                  >
                    {t("editor.blocks.elements.insert")}
                  </span>
                </CommandItem>
              ))}
            </CommandPrimitive.Group>
          );
        })}
      </CommandPrimitive.List>
    </CommandPrimitive>
  );
}
