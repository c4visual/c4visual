/**
 * The declaration at the editor's cursor (editor-live-preview): asks the language server
 * (`c4v/declarationAt`) shortly after the cursor moved, the shown file changed or its text
 * changed, and reports the answer. Imports neither Monaco nor the DOM, like `lsp-client.ts`, so
 * tests drive it against the real language server.
 *
 * - **Shortly after:** a burst of cursor moves (arrow keys, typing) is one request, and a request
 *   after an edit goes out after the edit's `didChange` (the language features send it on the same
 *   content event).
 * - **The newest only:** an answer to an older request, for a replaced client or after `dispose`
 *   is dropped, as is a failed request (what the preview shows stays).
 * - Files other than `.c4v` are no language server documents: the answer there is `null` at once.
 * - **Declarations only:** an answer that is no declaration (a cancelled request's error object
 *   right after "Neue Datei", an object without `key`) counts as `null`, so the
 *   breadcrumb and the preview never get a key that is not one.
 */
import type { Position } from "vscode-languageserver-protocol";
import { type DeclarationAt, isDeclarationAt } from "../../working-copy/worker/protocol";
import type { LanguageClient } from "./lsp-client";

/** Where the cursor is: the model's URI, its workspace path, the 0-based LSP position. */
export interface CursorPlace {
  readonly uri: string;
  readonly path: string;
  readonly position: Position;
  /** A `.c4v` file (a document of the language server). */
  readonly c4v: boolean;
}

/** What the tracker reports. */
export interface CursorDeclaration {
  /** The workspace path of the file the cursor is in. */
  readonly path: string;
  /** The keyed declaration around the cursor; `null` outside of one and in other files. */
  readonly declaration: DeclarationAt | null;
}

export interface DeclarationTracker {
  /** Uses `client` from now on and asks again (`undefined`: no language server). */
  connect(client: LanguageClient | undefined): void;
  /** The cursor is at `place` now. */
  move(place: CursorPlace): void;
  /** The text changed: asks again for the last place. */
  refresh(): void;
  dispose(): void;
}

/** How long the tracker waits after a move or an edit before it asks (ms). */
export const DECLARATION_DELAY_MS = 50;

export function createDeclarationTracker(
  report: (found: CursorDeclaration) => void,
  options: { readonly delayMs?: number } = {},
): DeclarationTracker {
  const delay = options.delayMs ?? DECLARATION_DELAY_MS;
  let client: LanguageClient | undefined;
  let place: CursorPlace | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  let disposed = false;

  async function ask(): Promise<void> {
    timer = undefined;
    const at = place;
    const target = client;
    if (at === undefined || disposed) return;
    const id = ++asked;
    if (!at.c4v) {
      report({ path: at.path, declaration: null });
      return;
    }
    if (target === undefined) return;
    let answer: unknown;
    try {
      answer = await target.declarationAt(at.uri, at.position);
    } catch {
      return;
    }
    const declaration: DeclarationAt | null = isDeclarationAt(answer) ? answer : null;
    if (id !== asked || target !== client || disposed) return;
    report({ path: at.path, declaration });
  }

  function schedule(): void {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void ask(), delay);
  }

  return {
    connect(next) {
      if (next === client) return;
      client = next;
      // An answer of the old client is dropped; the new one is asked.
      asked++;
      if (next !== undefined && place !== undefined) schedule();
    },
    move(next) {
      place = next;
      schedule();
    },
    refresh() {
      if (place !== undefined) schedule();
    },
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
