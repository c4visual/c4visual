// The drafts an editor keeps in the browser (`src/lib/drafts.ts`): written half a second after a change, so a spec that
// closes or reloads the page waits for the write itself.
import { expect, type Page } from "@playwright/test";

/** Waits until a draft with `text` is stored in the browser. */
export async function draftKept(page: Page, text: string): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        (wanted) =>
          new Promise<boolean>((resolve, reject) => {
            const open = indexedDB.open("c4v.editor");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const drafts = db.transaction("drafts").objectStore("drafts").getAll();
              drafts.onsuccess = () => {
                db.close();
                resolve(JSON.stringify(drafts.result).includes(wanted));
              };
              drafts.onerror = () => {
                db.close();
                reject(drafts.error);
              };
            };
          }),
        text,
      ),
    )
    .toBe(true);
}
