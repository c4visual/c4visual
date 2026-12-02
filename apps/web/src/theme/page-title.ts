/**
 * The browser tab's title per page: "<page> · C4visual · <name>", with the ref before the
 * product name on a ref other than `main` ("Order-to-Cash · scenario/erp-2027 · C4visual"). The
 * pages' headers name the page (`usePageTitle`, called by `PageHeader` and `StatusPanel`),
 * `BrandingValueProvider` writes `document.title`, and the shell's route announcer reads the same
 * name. Without a page (the app starts, a page loads without its header) the title is the
 * branding's alone.
 */
import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_REF, refDisplayName } from "../lib/refs";

/** What a mounted page header names. */
export interface PageName {
  /** The page as its h1 names it: "Order-to-Cash", "Prüfung". */
  readonly name: string;
  /** The ref as the ref switcher shows it; absent on `main` and on pages without a ref. */
  readonly ref?: string;
}

/** The mounted headers' names, the newest last: the last one is the page. */
const pages: PageName[] = [];
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function current(): PageName | undefined {
  return pages.at(-1);
}

/**
 * Names the page for the browser tab and the route announcement while the caller is mounted.
 * `ref` is the page's ref (`main` and no ref add nothing), named as the switcher does, or by
 * `refName` where the switcher names it otherwise (an opened archive head); an empty or
 * absent `name` names nothing.
 */
export function usePageTitle(name: string | undefined, ref?: string, refName?: string): void {
  const label =
    ref === undefined || ref === DEFAULT_REF ? undefined : (refName ?? refDisplayName(ref));
  useEffect(() => {
    if (name === undefined || name.trim() === "") return;
    const page: PageName = label === undefined ? { name } : { name, ref: label };
    pages.push(page);
    changed();
    return () => {
      pages.splice(pages.indexOf(page), 1);
      changed();
    };
  }, [name, label]);
}

/** The page the mounted header names, if any. */
export function useCurrentPage(): PageName | undefined {
  return useSyncExternalStore(subscribe, current);
}

/** A page as one text: "Order-to-Cash", "Order-to-Cash · scenario/erp-2027". */
export function pageText(page: PageName): string {
  return page.ref === undefined ? page.name : `${page.name} · ${page.ref}`;
}

/** The tab's title: the page before the branding's title (`documentTitle`), which stays its end. */
export function pageTitle(page: PageName | undefined, brandTitle: string): string {
  return page === undefined ? brandTitle : `${pageText(page)} · ${brandTitle}`;
}
