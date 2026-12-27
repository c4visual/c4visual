/**
 * The text of a document as in a simple word processor (#568): a toolbar over the text, which looks as the reader will
 * see it. ProseMirror holds the text; React draws the toolbar and the dialogs. What it hands on is the document, which
 * `treeOf` turns into the tree the app writes as Markdown.
 */
import type { DocumentPicture } from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import {
  BoldIcon,
  CaptionsIcon,
  ChevronDownIcon,
  CodeIcon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  ListOrderedIcon,
  type LucideIcon,
  QuoteIcon,
  RedoIcon,
  TableIcon,
  UndoIcon,
} from "lucide-react";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { redo, undo } from "prosemirror-history";
import type { Node } from "prosemirror-model";
import { type Command, EditorState, TextSelection } from "prosemirror-state";
import { isInTable } from "prosemirror-tables";
import { EditorView } from "prosemirror-view";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/utils";
import { TEXT_LOOK } from "../documents/document-look";
import {
  describePicture,
  editorPlugins,
  hasMark,
  insertPicture,
  insertTable,
  isBlank,
  isIn,
  lineLevel,
  linkAt,
  listKind,
  type PictureValue,
  removeLink,
  selectedPicture,
  setLine,
  setLink,
  TABLE_COMMANDS,
  toggleCodeBlock,
  toggleEmphasis,
  toggleList,
  toggleQuote,
  toggleStrong,
} from "./commands";
import "./document-editor.css";
import { LinkDialog } from "./link-dialog";
import { listItemView, pictureView } from "./node-views";
import { PictureDialog } from "./picture-dialog";
import { schema } from "./schema";

/** What the page asks of the editor from outside. */
export interface EditorHandle {
  readonly run: (command: Command) => void;
  readonly replace: (doc: Node) => void;
}

interface Props {
  /** The document it starts with; another one needs another `key`. */
  readonly doc: Node;
  readonly pictures: ReadonlyMap<string, DocumentPicture>;
  readonly disabled: boolean;
  readonly label: string;
  /** The language of the text, for the browser's spelling check. */
  readonly language: string;
  readonly handle: { current: EditorHandle | undefined };
  /** Shown over an empty text. */
  readonly empty: ReactNode;
  readonly onChange: (doc: Node) => void;
}

const PICTURE_TYPES = "image/png,image/jpeg,image/webp";

export function VisualEditor(props: Props) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  const [state, setState] = useState<EditorState>();
  const [files, setFiles] = useState<readonly File[]>([]);
  const [described, setDescribed] = useState<PictureValue>();
  const [linking, setLinking] = useState(false);
  const latest = useRef(props);
  latest.current = props;
  const picker = useRef<HTMLInputElement>(null);

  const addFiles = useCallback((list: Iterable<File>) => {
    const added = [...list];
    if (added.length > 0) setFiles((before) => [...before, ...added]);
  }, []);
  const describe = useCallback(() => {
    if (view.current !== undefined) setDescribed(selectedPicture(view.current.state));
  }, []);

  // One view for the life of the component; what it needs of later renders it reads from `latest`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useLayoutEffect(() => {
    if (host.current === null) return;
    const texts = {
      missing: t("documents.picture.missing"),
      removed: t("documents.picture.removed"),
      noDescription: t("documents.picture.noDescription"),
      done: t("documents.text.done"),
    };
    const editor = new EditorView(host.current, {
      state: EditorState.create({
        doc: latest.current.doc,
        plugins: [
          ...editorPlugins(),
          gapCursor(),
          dropCursor({ class: "bg-accent", color: false }),
        ],
      }),
      editable: () => !latest.current.disabled,
      attributes: {
        "data-writer": "",
        "data-document-text": "",
        class: TEXT_LOOK,
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": latest.current.label,
        "aria-describedby": HELP_ID,
        lang: latest.current.language,
        spellcheck: "true",
      },
      nodeViews: {
        list_item: listItemView(texts),
        picture: pictureView(texts, latest.current.pictures, describe),
      },
      dispatchTransaction(transaction) {
        const next = editor.state.apply(transaction);
        editor.updateState(next);
        setState(next);
        if (transaction.docChanged) latest.current.onChange(next.doc);
      },
      handlePaste(_, event) {
        const data = event.clipboardData;
        const pasted = [...(data?.files ?? [])];
        if (pasted.length === 0) return false;
        // Word and Excel put a picture of the copied text beside it: then the text is meant.
        const html = data?.getData("text/html") ?? "";
        const words = new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
        if (words.trim() !== "" || (data?.getData("text/plain") ?? "").trim() !== "") return false;
        addFiles(pasted);
        return true;
      },
      handleDrop(target, event, _, moved) {
        const dropped = [...(event.dataTransfer?.files ?? [])];
        // A picture of the text that is moved inside it is no new file.
        if (moved || dropped.length === 0) return false;
        event.preventDefault();
        const at = target.posAtCoords({ left: event.clientX, top: event.clientY });
        if (at !== null) {
          const { tr } = target.state;
          target.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at.pos))));
        }
        addFiles(dropped);
        return true;
      },
    });
    view.current = editor;
    setState(editor.state);
    latest.current.handle.current = {
      run: (command) => {
        command(editor.state, editor.dispatch, editor);
        editor.focus();
      },
      replace: (doc) => {
        const { tr } = editor.state;
        tr.replaceWith(0, tr.doc.content.size, doc.content);
        // Under the first heading, where there is something to write.
        let start = 1;
        tr.doc.descendants((node, pos) => {
          if (start === 1 && node.isTextblock && node.content.size === 0) start = pos + 1;
          return start === 1;
        });
        editor.dispatch(tr.setSelection(TextSelection.create(tr.doc, start)));
        editor.focus();
      },
    };
    return () => {
      latest.current.handle.current = undefined;
      view.current = undefined;
      editor.destroy();
    };
  }, []);
  // The view asks `editable` again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: for each change of `disabled`
  useEffect(() => view.current?.setProps({}), [props.disabled]);

  const run = (command: Command) => latest.current.handle.current?.run(command);
  const picture = files[0] ?? described;
  return (
    <>
      {state !== undefined && (
        <Toolbar
          state={state}
          disabled={props.disabled}
          run={run}
          onLink={() => setLinking(true)}
          onPicture={() => picker.current?.click()}
          onDescribe={describe}
        />
      )}
      <input
        ref={picker}
        type="file"
        multiple
        accept={PICTURE_TYPES}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        data-picture-files=""
        onChange={(event) => {
          addFiles(event.currentTarget.files ?? []);
          // The same file again is a new choice.
          event.currentTarget.value = "";
        }}
      />
      <p id={HELP_ID} className="sr-only">
        {t("documents.write.editorHelp")}
      </p>
      <div className="relative px-6 py-5 max-sm:px-4">
        {state !== undefined && isBlank(state.doc) && props.empty}
        <div ref={host} />
      </div>
      {picture !== undefined && (
        <PictureDialog
          key={picture instanceof File ? `file ${files.length}` : picture.hash}
          picture={picture}
          more={files.length > 0 ? files.length - 1 : 0}
          onDone={(value) => {
            run(picture instanceof File ? insertPicture(value) : describePicture(value.alt));
            if (picture instanceof File) setFiles((before) => before.slice(1));
            else setDescribed(undefined);
          }}
          onClose={() => {
            if (picture instanceof File) setFiles((before) => before.slice(1));
            else setDescribed(undefined);
          }}
        />
      )}
      {linking && state !== undefined && (
        <LinkDialog
          href={linkAt(state)?.href}
          asksLabel={state.selection.empty && linkAt(state) === undefined}
          onDone={(href, label) => {
            setLinking(false);
            run(setLink(href, label));
          }}
          onRemove={() => {
            setLinking(false);
            run(removeLink);
          }}
          onClose={() => setLinking(false)}
        />
      )}
    </>
  );
}

/** One editor stands on a page. */
const HELP_ID = "document-writer-help";

// -------------------------------------------------------------------------------------- toolbar

const TOOL =
  "inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-transparent bg-transparent px-2 text-[13px] text-text-2 hover:bg-surface-subtle hover:text-text disabled:pointer-events-none disabled:opacity-40 aria-pressed:border-accent-line aria-pressed:bg-accent-tint aria-pressed:text-accent data-active:border-accent-line data-active:bg-accent-tint data-active:text-accent";

type ToolKey = Extract<ResourceKey<"ui">, `documents.write.tools.${string}`>;

function Toolbar(props: {
  readonly state: EditorState;
  readonly disabled: boolean;
  readonly run: (command: Command) => void;
  readonly onLink: () => void;
  readonly onPicture: () => void;
  readonly onDescribe: () => void;
}) {
  const { t } = useTranslation();
  const { state, disabled, run } = props;
  const bar = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(0);
  const controls = () => [
    ...(bar.current?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), select:not(:disabled)",
    ) ?? []),
  ];
  // One stop for Tab, the arrows move inside (the toolbar pattern of ARIA).
  useLayoutEffect(() => {
    const all = controls();
    const stop = Math.min(focused, all.length - 1);
    all.forEach((control, index) => {
      control.tabIndex = index === stop ? 0 : -1;
    });
  });
  const onKeyDown = (event: KeyboardEvent) => {
    const all = controls();
    const at = all.indexOf(event.target as HTMLElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined || at === -1) return;
    event.preventDefault();
    const next = (to + all.length) % all.length;
    setFocused(next);
    all[next]?.focus();
  };
  const can = (command: Command) => !disabled && command(state);
  const tool = (
    name: ToolKey,
    Icon: LucideIcon,
    command: Command | (() => void),
    { pressed, enabled }: { readonly pressed?: boolean; readonly enabled?: boolean } = {},
  ) => (
    <button
      type="button"
      className={TOOL}
      title={t(name)}
      aria-label={t(name)}
      aria-pressed={pressed}
      disabled={!(enabled ?? can(command as Command))}
      // The selection in the text stays what the button works on.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => (enabled === undefined ? run(command as Command) : (command as () => void)())}
    >
      <Icon aria-hidden="true" className="size-4" strokeWidth={1.9} />
    </button>
  );
  const list = listKind(state);
  const level = lineLevel(state);
  const line = <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />;
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={t("documents.write.tools.label")}
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        const at = controls().indexOf(event.target as HTMLElement);
        if (at !== -1) setFocused(at);
      }}
      className="sticky top-0 z-10 flex flex-wrap items-center gap-0.5 rounded-t-xl border-border border-b bg-surface px-3 py-1.5"
    >
      <select
        aria-label={t("documents.write.tools.line")}
        value={level}
        disabled={disabled || !(setLine(0)(state) || setLine(2)(state))}
        onChange={(event) => run(setLine(Number(event.currentTarget.value)))}
        className="mr-1 min-h-9 cursor-pointer rounded-md border border-border-input bg-surface px-2 text-[13px] text-text disabled:opacity-50"
      >
        <option value={0}>{t("documents.write.tools.text")}</option>
        {[1, 2, 3, ...(level > 3 ? [level] : [])].map((value) => (
          <option key={value} value={value}>
            {t("documents.write.tools.heading", { level: value })}
          </option>
        ))}
      </select>
      {tool("documents.write.tools.bold", BoldIcon, toggleStrong, {
        pressed: hasMark(state, "strong"),
      })}
      {tool("documents.write.tools.italic", ItalicIcon, toggleEmphasis, {
        pressed: hasMark(state, "emphasis"),
      })}
      {tool("documents.write.tools.link", LinkIcon, props.onLink, {
        pressed: linkAt(state) !== undefined,
        enabled: !disabled && state.selection.$from.parent.type !== schema.nodes.code_block,
      })}
      {line}
      {tool("documents.write.tools.ordered", ListOrderedIcon, toggleList("ordered"), {
        pressed: list === "ordered",
      })}
      {tool("documents.write.tools.bullets", ListIcon, toggleList("bullet"), {
        pressed: list === "bullet",
      })}
      {tool("documents.write.tools.tasks", ListChecksIcon, toggleList("task"), {
        pressed: list === "task",
      })}
      {line}
      {tool("documents.write.tools.picture", ImageIcon, props.onPicture, {
        enabled: !disabled && state.selection.$from.parent.type !== schema.nodes.code_block,
      })}
      {tool("documents.write.tools.describe", CaptionsIcon, props.onDescribe, {
        enabled: !disabled && selectedPicture(state) !== undefined,
      })}
      {isInTable(state) ? (
        <TableTool state={state} disabled={disabled} run={run} />
      ) : (
        tool("documents.write.tools.table", TableIcon, insertTable(["", ""], 2))
      )}
      {tool("documents.write.tools.quote", QuoteIcon, toggleQuote, {
        pressed: isIn(state, schema.nodes.quote),
      })}
      {tool("documents.write.tools.code", CodeIcon, toggleCodeBlock, {
        pressed: isIn(state, schema.nodes.code_block),
      })}
      {line}
      {tool("documents.write.tools.undo", UndoIcon, undo)}
      {tool("documents.write.tools.redo", RedoIcon, redo)}
    </div>
  );
}

/** In a table its button opens what can be done with the rows and columns; elsewhere it puts a table in. */
function TableTool(props: {
  readonly state: EditorState;
  readonly disabled: boolean;
  readonly run: (command: Command) => void;
}) {
  const { t } = useTranslation();
  const chosen = useRef(false);
  const label = t("documents.write.tools.tableMenu");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          // As wide as the button it takes the place of, so that nothing beside it moves.
          className={cn(TOOL, "gap-0.5 px-0.5")}
          title={label}
          aria-label={label}
          disabled={props.disabled}
          data-active=""
        >
          <TableIcon aria-hidden="true" className="size-4" strokeWidth={1.9} />
          <ChevronDownIcon aria-hidden="true" className="size-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => {
          // After a choice the text has the focus again.
          if (chosen.current) event.preventDefault();
          chosen.current = false;
        }}
      >
        {(Object.keys(TABLE_COMMANDS) as (keyof typeof TABLE_COMMANDS)[]).map((name) => (
          <DropdownMenuItem
            key={name}
            disabled={!TABLE_COMMANDS[name](props.state)}
            onSelect={() => {
              chosen.current = true;
              props.run(TABLE_COMMANDS[name]);
            }}
          >
            {t(`documents.write.tools.${name}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
