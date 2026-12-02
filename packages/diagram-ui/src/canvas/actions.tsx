/**
 * The buttons on a canvas item: the open button of a
 * card or group with a deeper view, and the chevron that collapses or expands a group. They are
 * real buttons, so one click (or Enter) acts; a click on them neither selects the item nor counts
 * as part of a double click (`ACTION_SELECTOR`, `ViewCanvas`).
 *
 * Outside the item: an item is a `role="button"` (`to-flow.ts`), whose children are
 * presentational for assistive technology (WAI-ARIA, "Children Presentational"), and axe's
 * `nested-interactive` rule flags a button inside one. So the buttons are drawn in the canvas's
 * action layer (`ActionLayer`, in React Flow's viewport, above the nodes), each in a slot of its
 * item; the item keeps an empty, hidden anchor in the button's place and size, and the button is
 * placed over it (`useLayerPlace`), so the look and the layout stay as they were.
 *
 * Icons: lucide's `arrow-up-right`, `chevron-down` and `chevron-right` paths (ISC), inline like
 * the kind icons, so the package takes no icon dependency.
 */
import { ViewportPortal } from "@xyflow/react";
import {
  type CSSProperties,
  createContext,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useTranslate } from "./use-translate";
import { cx } from "./vocabulary";

/** What the buttons do; `ViewCanvas` provides it. */
export interface CanvasActions {
  /** Opens the item's deeper view (`onOpen`, with the semantic zoom). */
  readonly open: (id: string) => void;
  /** Collapses or expands the group (`onToggleGroup`). */
  readonly toggle: (id: string) => void;
}

export const CanvasActionsContext = createContext<CanvasActions | undefined>(undefined);

/** Marks an item's own buttons: the canvas does not take their clicks and keys for the item's. */
export const ACTION_ATTRIBUTE = "data-canvas-action";
export const ACTION_SELECTOR = `[${ACTION_ATTRIBUTE}]`;

/**
 * The slot of the open buttons that are Tab stops (on the canvas's Tab stop or the selection):
 * first in the layer, so Tab goes from the item to its open button, then to the chevrons.
 */
export const STOP_SLOT = "";

/** The action layer's slots by item id, which the items' buttons are drawn into. */
export interface ActionSlots {
  readonly get: (id: string) => HTMLElement | undefined;
  readonly subscribe: (listener: () => void) => () => void;
  /** The slot element's ref callback, the same function for an id every time. */
  readonly ref: (id: string) => (element: HTMLElement | null) => void;
}

export const ActionSlotsContext = createContext<ActionSlots | undefined>(undefined);

/** A store of slots; `ViewCanvas` keeps one for its lifetime. */
export function createActionSlots(): ActionSlots {
  const slots = new Map<string, HTMLElement>();
  const refs = new Map<string, (element: HTMLElement | null) => void>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    get: (id) => slots.get(id),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ref(id) {
      let ref = refs.get(id);
      if (ref === undefined) {
        ref = (element) => {
          if (element === null) {
            if (!slots.has(id)) return;
            slots.delete(id);
          } else {
            if (slots.get(id) === element) return;
            slots.set(id, element);
          }
          notify();
        };
        refs.set(id, ref);
      }
      return ref;
    },
  };
}

/**
 * The action layer: one empty slot per item with buttons (`ids`, in the graph's order) after the
 * slot of the open buttons that are Tab stops (`STOP_SLOT`), in React Flow's viewport, so the
 * buttons pan and zoom with the items and paint above them. The slots are keyed by id: a new
 * graph adds and removes slots and leaves the others in place, so a focused chevron keeps its
 * focus when its group toggles.
 */
export function ActionLayer({ ids }: { readonly ids: readonly string[] }): ReactNode {
  const slots = useContext(ActionSlotsContext);
  if (slots === undefined || ids.length === 0) return null;
  return (
    <ViewportPortal>
      <div className="c4v-actions" data-canvas-actions="">
        {[STOP_SLOT, ...ids].map((id) => (
          <div key={`slot:${id}`} ref={slots.ref(id)} data-actions-for={id} />
        ))}
      </div>
    </ViewportPortal>
  );
}

/** Where a button sits in the layer: its anchor's place, in diagram units. */
interface Place {
  readonly left: number;
  readonly top: number;
}

/** The anchor's place relative to the viewport (the layer's origin), without the zoom. */
function placeOf(anchor: HTMLElement, slot: HTMLElement): Place {
  const origin = slot.closest<HTMLElement>(".react-flow__viewport-portal") ?? slot;
  const from = origin.getBoundingClientRect();
  const at = anchor.getBoundingClientRect();
  const scale = origin.offsetWidth > 0 && from.width > 0 ? from.width / origin.offsetWidth : 1;
  return { left: (at.left - from.left) / scale, top: (at.top - from.top) / scale };
}

function noSubscription(): () => void {
  return () => {};
}

/**
 * An item's button drawn in a layer slot (`slotId`), over the item's anchor: measured after every
 * render of the item and when the anchor's row or the item changes size (a web font that loads
 * widens a lane's label, and the open button after it moves).
 */
function useLayerPlace(slotId: string): {
  readonly anchor: RefObject<HTMLSpanElement | null>;
  readonly slot: HTMLElement | undefined;
  readonly place: Place | undefined;
} {
  const slots = useContext(ActionSlotsContext);
  const slot = useSyncExternalStore(
    slots?.subscribe ?? noSubscription,
    () => slots?.get(slotId),
    () => undefined,
  );
  const anchor = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<Place | undefined>(undefined);
  const measure = useRef(() => {});
  measure.current = () => {
    const element = anchor.current;
    if (element === null || slot === undefined) return;
    const next = placeOf(element, slot);
    setPlace((current) =>
      current !== undefined && current.left === next.left && current.top === next.top
        ? current
        : next,
    );
  };
  useLayoutEffect(() => measure.current());
  useEffect(() => {
    const element = anchor.current;
    if (element === null || slot === undefined || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure.current());
    if (element.parentElement !== null) observer.observe(element.parentElement);
    const item = element.closest(".react-flow__node");
    if (item !== null) observer.observe(item);
    return () => observer.disconnect();
  }, [slot]);
  return { anchor, slot, place };
}

/**
 * Whether the item of the anchor is hovered or has the keyboard focus: its open button shows then,
 * as it did inside the item (`.react-flow__node:hover`, `:focus-visible`).
 */
function useItemAttention(anchor: RefObject<HTMLElement | null>): boolean {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const item = anchor.current?.closest<HTMLElement>(".react-flow__node");
    if (item === null || item === undefined) return;
    const enter = () => setHovered(true);
    const leave = () => setHovered(false);
    const focus = () => setFocused(item.matches(":focus-visible"));
    const blur = () => setFocused(false);
    item.addEventListener("mouseenter", enter);
    item.addEventListener("mouseleave", leave);
    item.addEventListener("focus", focus);
    item.addEventListener("blur", blur);
    return () => {
      item.removeEventListener("mouseenter", enter);
      item.removeEventListener("mouseleave", leave);
      item.removeEventListener("focus", focus);
      item.removeEventListener("blur", blur);
    };
  }, [anchor]);
  return hovered || focused;
}

/** A double click on a button stays with it: it does not open the item it sits on. */
const stop = {
  onDoubleClick: (event: MouseEvent) => event.stopPropagation(),
};

function Icon({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="size-4 shrink-0"
    >
      {children}
    </svg>
  );
}

/** The anchor: an empty box in the button's place and size, hidden from everyone. */
function Anchor({
  anchor,
  kind,
  className,
  style,
}: {
  readonly anchor: RefObject<HTMLSpanElement | null>;
  readonly kind: "open" | "toggle";
  readonly className: string;
  readonly style?: CSSProperties | undefined;
}): ReactNode {
  return (
    <span
      ref={anchor}
      className={cx("pointer-events-none invisible block", className)}
      style={style}
      aria-hidden="true"
      data-action-anchor={kind}
    />
  );
}

/**
 * The open button: 24px, lucide `arrow-up-right`, at the right end of the item's title row (its
 * anchor's place). It shows on hover and keyboard focus of the item, on a selected item, always on
 * coarse pointers and, with `always`, on every collapsed group card (`view-canvas.css`,
 * `.c4v-open`). It is a Tab stop only on the canvas's own Tab stop or the selection (`active`),
 * then in the layer's first slot, so the diagram stays one stop with the buttons after it.
 */
export function OpenButton({
  id,
  name,
  active,
  selected,
  always,
  className,
  style,
}: {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  readonly selected: boolean;
  readonly always?: boolean;
  /** The anchor's place in the item (positioning classes); the button is drawn over it. */
  readonly className?: string;
  readonly style?: CSSProperties;
}): ReactNode {
  const t = useTranslate();
  const actions = useContext(CanvasActionsContext);
  const { anchor, slot, place } = useLayerPlace(active ? STOP_SLOT : id);
  const attention = useItemAttention(anchor);
  if (actions === undefined) return null;
  const label = t("canvas.open", { name });
  return (
    <>
      <Anchor
        anchor={anchor}
        kind="open"
        className={cx("size-6 shrink-0", className)}
        style={style}
      />
      {slot !== undefined &&
        place !== undefined &&
        createPortal(
          <button
            type="button"
            className="c4v-open nodrag nopan nokey absolute flex size-6 cursor-pointer items-center justify-center rounded-md border border-border-control bg-surface text-text-2 hover:bg-surface-subtle hover:text-text"
            style={{ left: place.left, top: place.top }}
            tabIndex={active ? 0 : -1}
            aria-label={label}
            title={label}
            data-open={id}
            data-always={always ? "" : undefined}
            data-shown={selected || attention ? "" : undefined}
            {...{ [ACTION_ATTRIBUTE]: "open" }}
            {...stop}
            onClick={(event) => {
              event.stopPropagation();
              actions.open(id);
            }}
          >
            <Icon>
              <path d="M7 7h10v10" />
              <path d="M7 17 17 7" />
            </Icon>
          </button>,
          slot,
        )}
    </>
  );
}

/**
 * A group's chevron: a 16px lucide chevron (`v` expanded, `>` collapsed) with a 28px hit area
 * (`.c4v-chevron::before`), left of the label in the lane's 16px inset (its anchor's place), so
 * the label row and the layout's room for it stay as they are. `aria-expanded` says the state;
 * the name says what a press does. A card that collapses (the lineage diagram's untraced KPIs)
 * places the anchor in its kind icon's place (`className`).
 */
export function ChevronButton({
  id,
  name,
  collapsed,
  className = "absolute top-2.5 left-0 size-4",
}: {
  readonly id: string;
  readonly name: string;
  readonly collapsed: boolean;
  /** The anchor's place in the item (positioning classes); the button is drawn over it. */
  readonly className?: string;
}): ReactNode {
  const t = useTranslate();
  const actions = useContext(CanvasActionsContext);
  const { anchor, slot, place } = useLayerPlace(id);
  if (actions === undefined) return null;
  const label = t(collapsed ? "canvas.group.expand" : "canvas.group.collapse", { name });
  return (
    <>
      <Anchor anchor={anchor} kind="toggle" className={className} />
      {slot !== undefined &&
        place !== undefined &&
        createPortal(
          <button
            type="button"
            className="c4v-chevron nodrag nopan nokey absolute flex size-4 cursor-pointer items-center justify-center rounded text-text-muted hover:text-text"
            style={{ left: place.left, top: place.top }}
            aria-expanded={!collapsed}
            aria-label={label}
            title={label}
            data-toggle={id}
            {...{ [ACTION_ATTRIBUTE]: "toggle" }}
            {...stop}
            onClick={(event) => {
              event.stopPropagation();
              actions.toggle(id);
            }}
          >
            <Icon>{collapsed ? <path d="m9 18 6-6-6-6" /> : <path d="m6 9 6 6 6-6" />}</Icon>
          </button>,
          slot,
        )}
    </>
  );
}
