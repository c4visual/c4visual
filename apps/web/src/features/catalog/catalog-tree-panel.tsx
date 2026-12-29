/**
 * The Expert design's "Katalog" aside: KATALOG groups and ABTEILUNGEN, each a disclosure button,
 * their elements linking to `/r/$ref/e/$key`. On "Architektur" it is the page's tree; beside an
 * element page (Expert mode) it marks the current element as the design marks ERP: `accent-tint`
 * row, its parts counted below it ("Module 4 · Container 2"). On a part's page (module, container,
 * component, attribute group) the owning system or object is marked weakly: `accent` text at
 * normal weight, no tint, `aria-current="location"`. The overview beside it reveals an entry: it
 * opens and its disclosure button takes the focus.
 */
import type { CompanyModel, ModelElement } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { type ReactNode, type Ref, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { areaOfKind, useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { Label } from "../views/ui/panel";
import {
  type CatalogGroupId,
  catalogEntryOf,
  catalogTree,
  partCounts,
  partOwnerOf,
} from "./catalog-tree";

/** The i18n key of each catalog group's name. */
export const GROUP_LABELS = {
  organisation: "explore.catalog.groups.organisation",
  systems: "explore.catalog.groups.systems",
  actors: "explore.catalog.groups.actors",
  masterData: "explore.catalog.groups.masterData",
  transactionData: "explore.catalog.groups.transactionData",
  interfaces: "explore.catalog.groups.interfaces",
  capabilities: "explore.catalog.groups.capabilities",
  shopfloor: "explore.catalog.groups.shopfloor",
} as const satisfies Record<CatalogGroupId, string>;

/**
 * A row's text after its name: the count of "Stammdaten 5", the "· 1 lokal" of "Einkauf 3 · 1
 * lokal". The space before it is a text node of the row, outside the span: jsdom's name
 * computation trims a span's own leading space ("Stammdaten5"), browsers keep both.
 */
export function RowMeta(props: { readonly className: string; readonly children: ReactNode }) {
  return (
    <>
      {" "}
      <span className={cn("font-normal", props.className)}>{props.children}</span>
    </>
  );
}

export function CatalogTreePanel(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  /** The element whose page shows the tree: marked, and its entry opens. */
  readonly currentKey?: string;
  /**
   * An entry to show (a catalog group id or a department key), from the overview: each new object
   * opens it and focuses its button, also when it is the same entry again.
   */
  readonly reveal?: { readonly entry: string };
}) {
  const { t, i18n } = useTranslation();
  const { model, currentKey } = props;
  const areas = useAreas(props.currentRef);
  const tree = useMemo(
    () => catalogTree(model, i18n.language, (kind) => areas.isOn(areaOfKind(kind))),
    [model, i18n.language, areas],
  );
  const entry = currentKey === undefined ? undefined : catalogEntryOf(tree, model, currentKey);
  // The design opens the current element's entry; without one, "Systeme".
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([entry ?? "systems"]));
  // Moving to another element (the page stays mounted) opens its entry too.
  const [openedEntry, setOpenedEntry] = useState(entry);
  if (entry !== openedEntry) {
    setOpenedEntry(entry);
    if (entry !== undefined && !open.has(entry)) setOpen(new Set(open).add(entry));
  }
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const { reveal } = props;
  useEffect(() => {
    if (reveal === undefined) return;
    setOpen((current) =>
      current.has(reveal.entry) ? current : new Set(current).add(reveal.entry),
    );
    buttons.current.get(reveal.entry)?.focus();
  }, [reveal]);
  const buttonRef = (id: string) => (button: HTMLButtonElement | null) => {
    if (button === null) buttons.current.delete(id);
    else buttons.current.set(id, button);
  };
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const ownerKey = currentKey === undefined ? undefined : partOwnerOf(model, currentKey);
  const list = { model, currentRef: props.currentRef, currentKey, ownerKey };
  return (
    <aside
      aria-label={t("explore.catalog.label")}
      className="min-w-0 max-w-[260px] flex-[1_1_220px] rounded-xl border border-border bg-surface p-3 text-[13px] leading-5"
    >
      <Label className="block px-1.5 pt-1 pb-2 leading-5">{t("explore.catalog.catalog")}</Label>
      {tree.groups.map((group) => (
        <TreeGroup
          key={group.id}
          {...list}
          label={t(GROUP_LABELS[group.id])}
          meta={<RowMeta className="text-text-muted">{group.elements.length}</RowMeta>}
          elements={group.elements}
          open={open.has(group.id)}
          onToggle={() => toggle(group.id)}
          buttonRef={buttonRef(group.id)}
        />
      ))}
      <Label className="block px-1.5 pt-3 pb-2 leading-5">{t("explore.catalog.departments")}</Label>
      {tree.departments.map((department) => (
        <TreeGroup
          key={department.department.key}
          {...list}
          label={department.department.name}
          meta={
            department.local > 0 && (
              <RowMeta className="text-warning-text">
                {"· "}
                {t("explore.catalog.local", { count: department.local })}
              </RowMeta>
            )
          }
          elements={[department.department, ...department.elements]}
          open={open.has(department.department.key)}
          onToggle={() => toggle(department.department.key)}
          buttonRef={buttonRef(department.department.key)}
        />
      ))}
    </aside>
  );
}

function TreeGroup(props: {
  readonly label: string;
  readonly meta: ReactNode;
  readonly elements: readonly ModelElement[];
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly buttonRef: Ref<HTMLButtonElement>;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly currentKey: string | undefined;
  /** On a part's page, the system or object it belongs to: marked weakly. */
  readonly ownerKey: string | undefined;
}) {
  const listId = useId();
  return (
    <div>
      <button
        ref={props.buttonRef}
        type="button"
        aria-expanded={props.open}
        aria-controls={props.open ? listId : undefined}
        onClick={props.onToggle}
        className={cn(
          "flex w-full cursor-pointer items-baseline rounded-lg px-1.5 py-[3px] text-left hover:bg-surface-subtle",
          props.open ? "font-semibold text-text" : "text-text-2",
        )}
      >
        <span aria-hidden="true" className="mr-1">
          {props.open ? "▾" : "▸"}
        </span>
        <span className="min-w-0">
          {props.label}
          {props.meta}
        </span>
      </button>
      {props.open && (
        <ul id={listId} className="m-0 list-none p-0">
          {props.elements.map((element) => {
            const current = element.key === props.currentKey;
            const owner = element.key === props.ownerKey;
            return (
              <li key={element.key}>
                <Link
                  to="/r/$ref/e/$key"
                  params={{ ref: props.currentRef, key: element.key }}
                  aria-current={current ? "page" : owner ? "location" : undefined}
                  className={cn(
                    "block rounded-lg py-[3px] pr-1.5 pl-[22px] no-underline",
                    current
                      ? "bg-accent-tint font-semibold text-accent hover:text-accent"
                      : owner
                        ? "text-accent hover:bg-surface-subtle hover:text-accent"
                        : "text-text-2 hover:bg-surface-subtle hover:text-text",
                  )}
                >
                  {element.name}
                </Link>
                {current && <PartsLine model={props.model} elementKey={element.key} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The current element's parts by kind, below its row: "Module 4 · Container 2". */
function PartsLine(props: { readonly model: CompanyModel; readonly elementKey: string }) {
  const { t } = useTranslation();
  const parts = partCounts(props.model, props.elementKey);
  if (parts.length === 0) return null;
  return (
    <p className="m-0 py-[3px] pr-1.5 pl-9 text-text-3">
      {parts
        .map((part) => t(`explore.catalog.parts.${part.kind}`, { count: part.count }))
        .join(" · ")}
    </p>
  );
}
