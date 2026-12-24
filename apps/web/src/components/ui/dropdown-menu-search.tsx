/**
 * The dropdown menu's search field, part of the dropdown menu: a menu with
 * more than `PICKER_SEARCH_THRESHOLD` entries gets a search row at its top, built like the
 * command palette's input (search icon, borderless input, a line below); smaller menus stay the
 * approved Radix menu with type-ahead. Used by the step-linking
 * pickers (System, data, interfaces, the role menus) and "Gruppe hinzufügen".
 *
 * It stays the Radix dropdown menu (its popup, focus and keys): the field filters its items, which
 * keep their look and keyboard. Only its roles differ, since a menu may hold no text field: the
 * popup is a dialog named as the field, the field a combobox, the items the options of the listbox
 * under it (`DropdownMenuListbox`).
 *
 * The field has focus when the menu opens; typing filters (no type-ahead), ↓ moves to the first
 * item, ↑ on the first item back to the field, Enter picks the first entry, Esc closes. While the
 * field has focus, that first entry is marked like the item with focus, and is the combobox's
 * active option. Typing
 * while an item has focus (the pointer moved it there) goes on in the field, and the pointer
 * leaving the items gives the field its focus back.
 *
 * An item marked `data-picker-extra` (an action after the entries, such as a "new …" item) is
 * no entry: the caller shows it whatever the query, ↓ and ↑ reach it like the others, but Enter
 * never picks it, so a query without matches picks nothing. "Keine Treffer" goes above it.
 */
import { SearchIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type DropdownMenuContent,
  DropdownMenuListbox,
  type DropdownMenuTrigger,
} from "./dropdown-menu";

/** A menu gets the search field when it has more entries than this. */
export const PICKER_SEARCH_THRESHOLD = 15;

/** Whether a menu of `entries` entries gets the search field. */
export function pickerSearchShown(entries: number): boolean {
  return entries > PICKER_SEARCH_THRESHOLD;
}

/** Lower case without diacritics: "Stückliste" → "stuckliste". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

/**
 * Whether an entry whose texts are `texts` (its label, in Expert mode also its DSL path)
 * matches `query`: every word of the query occurs in them, ignoring case and diacritics. An
 * empty query matches everything.
 */
export function matchesPickerQuery(texts: readonly string[], query: string): boolean {
  const haystack = fold(texts.join(" "));
  return fold(query)
    .split(/\s+/)
    .filter((word) => word !== "")
    .every((word) => haystack.includes(word));
}

/** Whether the non-empty `query` is the beginning of `text`, ignoring case and diacritics. */
export function startsWithPickerQuery(text: string, query: string): boolean {
  const start = fold(query).trim();
  return start !== "" && fold(text).startsWith(start);
}

/**
 * Where a "none" entry that clears the field ("Kein System", "No process") stands among the
 * entries, whose labels are `labels`: first without a query. While searching, Enter picks the first
 * entry, and a query for something else must not clear the field: it shows only for a query its
 * label begins with (not "ein", not "pro"), and after the matches. A query that reaches its second
 * word means it ("no pro"): then it is first, unless an entry begins with the query too.
 */
export function clearingEntryPlace(
  label: string,
  query: string,
  labels: readonly string[],
): "first" | "last" | "hidden" {
  const typed = query.trim();
  if (typed === "") return "first";
  if (!startsWithPickerQuery(label, typed)) return "hidden";
  const meant = /\s/.test(typed) && !labels.some((other) => startsWithPickerQuery(other, typed));
  return meant ? "first" : "last";
}

const ITEMS = '[role="option"]';
/** The entries among the items: what Enter picks (see `data-picker-extra` above). */
const ENTRIES = '[role="option"]:not([data-picker-extra])';

type ContentProps = Pick<
  ComponentProps<typeof DropdownMenuContent>,
  | "ref"
  | "role"
  | "aria-label"
  | "aria-labelledby"
  | "aria-orientation"
  | "onFocus"
  | "onKeyDownCapture"
>;

export interface PickerSearch {
  /** What the field holds, without the spaces around it; empty without the search field. */
  readonly query: string;
  /** Whether the entry with `texts` is shown: always without the search field. */
  readonly matches: (texts: readonly string[]) => boolean;
  /** For the menu's root: the query empties when the menu closes. */
  readonly onOpenChange: (open: boolean) => void;
  /** Whether the menu has the search field. */
  readonly shown: boolean;
  /** For the menu's trigger: what it opens (empty without the search field). */
  readonly triggerProps: Pick<ComponentProps<typeof DropdownMenuTrigger>, "aria-haspopup">;
  /** For the menu's content (empty without the search field). */
  readonly contentProps: ContentProps;
  /**
   * Classes for the menu's content: with the search field, the content no longer scrolls
   * itself, its item area under the field does.
   */
  readonly contentClassName: string | undefined;
  /**
   * The content's children: the items, with the search field above their own scroll area. An
   * item marked `data-picker-extra` is not filtered and not picked by Enter.
   */
  readonly list: (items: ReactNode) => ReactNode;
}

/**
 * The search of one picker menu. `shown`: whether it has the field (`pickerSearchShown`);
 * `label` is the field's accessible name, `placeholder` its placeholder.
 */
export function usePickerSearch(props: {
  readonly shown: boolean;
  readonly label: string;
  readonly placeholder: string;
}): PickerSearch {
  const { shown } = props;
  const [query, setQuery] = useState("");
  const content = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const firstItem = () => content.current?.querySelector<HTMLElement>(ITEMS) ?? null;

  const onOpenChange = (open: boolean) => {
    if (!open) setQuery("");
  };
  if (!shown) {
    return {
      query: "",
      matches: () => true,
      onOpenChange,
      shown,
      triggerProps: {},
      contentProps: {},
      contentClassName: undefined,
      list: (items) => items,
    };
  }

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.target === input.current) {
      // Typing filters; the menu's type-ahead stays out of it.
      if (printable) event.stopPropagation();
      return;
    }
    if (printable && event.key !== " ") {
      // An item has focus (the pointer put it there): the typing goes on in the field.
      event.stopPropagation();
      input.current?.focus();
      return;
    }
    if (event.key === "ArrowUp" && event.target === firstItem()) {
      event.preventDefault();
      event.stopPropagation();
      input.current?.focus();
    }
  };

  return {
    query: query.trim(),
    matches: (texts) => matchesPickerQuery(texts, query),
    onOpenChange,
    shown,
    triggerProps: { "aria-haspopup": "dialog" },
    contentProps: {
      ref: content,
      role: "dialog",
      "aria-label": props.label,
      "aria-labelledby": undefined,
      "aria-orientation": undefined,
      // The menu focuses its content when it opens and when the pointer leaves an item: the
      // field takes the focus instead. Preventing the default keeps the menu from moving it on
      // to the first item (its entry focus, after a keyboard open).
      onFocus: (event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        input.current?.focus();
      },
      onKeyDownCapture,
    },
    // The field stays at the top; only the items under it scroll.
    contentClassName: "flex flex-col overflow-hidden p-0",
    list: (items) => (
      <SearchedList
        input={input}
        label={props.label}
        placeholder={props.placeholder}
        query={query}
        onQuery={setQuery}
      >
        {items}
      </SearchedList>
    ),
  };
}

/** The search field and under it the items, in a scroll area of their own. */
function SearchedList(props: {
  readonly input: RefObject<HTMLInputElement | null>;
  readonly label: string;
  readonly placeholder: string;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly children: ReactNode;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [first, setFirst] = useState<string>();
  // The items are the caller's: which one is first is read from what they rendered.
  useLayoutEffect(() => setFirst(list.current?.querySelector(ENTRIES)?.id));
  const enter = focused ? first : undefined;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      list.current?.querySelector<HTMLElement>(ITEMS)?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      // A Radix item selects (and closes the menu) on click.
      list.current?.querySelector<HTMLElement>(ENTRIES)?.click();
    }
  };

  return (
    <>
      {/* As the command palette's input (CommandInput), in the menu's sizes. */}
      <div
        data-slot="picker-search"
        className="flex shrink-0 items-center gap-2.5 border-border border-b px-3.5 py-1.5"
      >
        <SearchIcon aria-hidden="true" className="size-4 text-text-muted" strokeWidth={1.8} />
        <input
          ref={props.input}
          type="text"
          role="combobox"
          aria-label={props.label}
          aria-autocomplete="list"
          aria-expanded={true}
          aria-controls={id}
          aria-activedescendant={enter}
          placeholder={props.placeholder}
          autoComplete="off"
          spellCheck={false}
          value={props.query}
          onChange={(event) => {
            // The entry Enter picks is the first: a scrolled list shows it again.
            if (list.current !== null) list.current.scrollTop = 0;
            props.onQuery(event.currentTarget.value);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="min-h-8 min-w-0 flex-1 border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-muted"
        />
      </div>
      <div
        ref={list}
        id={id}
        role="listbox"
        aria-label={props.label}
        className="min-h-0 flex-1 overflow-y-auto p-1"
      >
        <DropdownMenuListbox value={{ enter }}>{props.children}</DropdownMenuListbox>
      </div>
    </>
  );
}
