import { useCommandState } from "cmdk";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CommandGroup, CommandItem, CommandItemHint } from "../ui/command";

/** A page the person may open, as the command palette lists it. */
export interface PalettePage {
  /** Its cmdk value, unique in the palette. */
  readonly value: string;
  readonly title: string;
  readonly hint: string;
  readonly icon: LucideIcon;
  /** Its other names: the entry of the sidebar, the tab, its own heading. */
  readonly names: readonly string[];
  /** What finds it beside its names and its hint. */
  readonly keywords?: readonly string[];
  readonly onSelect: () => void;
}

const folded = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** Whether the search is exactly a name of the page, in whatever case. */
function isNamed(page: PalettePage, search: string): boolean {
  const name = folded(search);
  return name !== "" && [page.title, ...page.names].some((own) => folded(own) === name);
}

function PageItem({ page }: { readonly page: PalettePage }) {
  const Icon = page.icon;
  return (
    <CommandItem
      value={page.value}
      keywords={[page.title, ...page.names, ...(page.keywords ?? []), page.hint]}
      onSelect={page.onSelect}
    >
      <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      <b>{page.title}</b>
      <CommandItemHint>{page.hint}</CommandItemHint>
    </CommandItem>
  );
}

/** The entry of a page in its group; it stands in {@link NamedPagesGroup} while the search is exactly its name. */
export function PageCommandItem({ page }: { readonly page: PalettePage }) {
  const named = useCommandState((state) => isNamed(page, state.search));
  return named ? null : <PageItem page={page} />;
}

/**
 * The palette's very first group „Seite“ (#813): the page whose name is exactly what somebody typed. cmdk keeps the
 * groups in the order of the document, so that page stood below every element, view and action it matched loosely.
 */
export function NamedPagesGroup({ pages }: { readonly pages: readonly PalettePage[] }) {
  const { t } = useTranslation();
  const search = useCommandState((state) => state.search);
  const named = pages.filter((page) => isNamed(page, search));
  if (named.length === 0) return null;
  return (
    <CommandGroup heading={t("shell.palette.page")}>
      {named.map((page) => (
        <PageItem key={page.value} page={page} />
      ))}
    </CommandGroup>
  );
}
