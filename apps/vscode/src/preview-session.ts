/**
 * What the preview shows and when it asks again, without `vscode`, so the tests run
 * it on fake language servers. As the web editor's live preview (apps/web/CLAUDE.md, "Live preview
 * and diagnostics panel"):
 *
 * - **Following.** After a cursor move the preview asks the language server of the file's checkout
 *   for the declaration there (`c4v/declarationAt`); only the newest answer counts. A declaration
 *   becomes the followed one; outside every declaration (or in a file of no checkout) the last one
 *   stays.
 * - **Pinned** ("Anheften"): the shown declaration stays wherever the cursor goes; pressed again,
 *   the preview follows the cursor's last declaration. A view whose server stopped (the language
 *   servers restart) stays on screen without it: "Anheften" then pins nothing until the cursor's
 *   new server shows a view, never the stopped one.
 * - **Every compile** (`c4v/modelChanged` of the followed or pinned declaration's server) asks for
 *   its view again (`c4v/view`), so the view follows the edits. While the newest compile lacks
 *   the declaration (`null`: being typed, renamed, not parsing) the last view stays.
 * - **Collapsed groups** (the click-through's item 8: local state, no URL): a group's
 *   chevron (`toggleGroup`) collapses or expands that group of the shown landscape. The groups are
 *   kept per declaration for as long as the preview is open, and every view of that declaration is
 *   asked for with them (`c4v/view`'s `collapsed`), also after a compile and when the cursor comes
 *   back to it. Without any the landscape is drawn expanded, as the web editor's preview draws it.
 */
import type { PreviewState } from "./preview-messages";
import { type PreviewGraph, toggledGroups } from "./protocol";

/** A position in a document, as LSP counts it (0-based). */
export interface CursorPosition {
  /** The document's URI as VS Code writes it (`vscode.Uri.toString()`). */
  readonly uri: string;
  readonly line: number;
  readonly character: number;
}

/** The language server of one checkout, as the preview uses it. */
export interface PreviewSource {
  /** The key of the declaration at `position` (`c4v/declarationAt`), or `undefined`. */
  declarationAt(position: CursorPosition): Promise<string | undefined>;
  /**
   * The view of a declaration (`c4v/view`), a landscape with the groups `collapsed` names drawn
   * collapsed (none: every group expanded).
   */
  view(key: string, collapsed?: readonly string[]): Promise<PreviewGraph | null>;
}

interface Chosen {
  readonly source: PreviewSource;
  readonly key: string;
}

export class PreviewSession {
  private followed: Chosen | undefined;
  private pinned: Chosen | undefined;
  /** `source` is `undefined` once that server stopped (`forget`): the view stays on screen. */
  private shown:
    | {
        readonly source: PreviewSource | undefined;
        readonly key: string;
        readonly view: PreviewGraph;
      }
    | undefined;
  /** The collapsed groups of each declaration's landscape (`toggleGroup`) by key; none: open. */
  private readonly collapsed = new WeakMap<PreviewSource, Map<string, readonly string[]>>();
  private cursorFile: string | undefined;
  private cursorAsked = 0;
  /** The server asked last for the declaration at the cursor; `undefined` once it stopped (`forget`). */
  private cursorSource: PreviewSource | undefined;
  private viewAsked = 0;

  /** `publish` gets every state the preview should show. */
  constructor(private readonly publish: (state: PreviewState) => void) {}

  /** What the preview shows now. */
  get state(): PreviewState {
    return {
      ...(this.shown === undefined ? {} : { view: this.shown.view }),
      pinned: this.pinned !== undefined,
      ...(this.cursorFile === undefined ? {} : { cursorFile: this.cursorFile }),
    };
  }

  /**
   * The cursor is at `position` of the file named `file`, in the checkout of `source` (none: a
   * file outside every checkout). Resolves once the preview has what follows from it.
   */
  async cursorMoved(
    source: PreviewSource | undefined,
    position: CursorPosition,
    file: string,
  ): Promise<void> {
    const asked = ++this.cursorAsked;
    this.cursorSource = source;
    const fileChanged = file !== this.cursorFile;
    this.cursorFile = file;
    let key: string | undefined;
    try {
      key = await source?.declarationAt(position);
    } catch {
      key = undefined;
    }
    if (asked !== this.cursorAsked) return;
    // One that stopped meanwhile must not come back with its answer.
    if (source !== undefined && key !== undefined && source === this.cursorSource) {
      const changed = this.followed?.source !== source || this.followed.key !== key;
      this.followed = { source, key };
      if (this.pinned === undefined && changed) {
        await this.refresh();
        return;
      }
    }
    if (fileChanged && this.pinned !== undefined) this.publish(this.state);
  }

  /** "Anheften" pressed: pins the shown declaration, or follows the cursor again. */
  async togglePin(): Promise<void> {
    if (this.pinned !== undefined) {
      this.pinned = undefined;
      this.publish(this.state);
      if (
        this.followed !== undefined &&
        (this.followed.source !== this.shown?.source || this.followed.key !== this.shown.key)
      ) {
        await this.refresh();
      }
      return;
    }
    if (this.shown === undefined) return;
    const { source, key } = this.shown;
    // The shown view's server stopped: nothing to pin until the new server shows a view.
    if (source === undefined) return;
    this.pinned = { source, key };
    this.publish(this.state);
  }

  /**
   * A group's chevron was pressed on the view of declaration `key`: that group is collapsed or
   * expanded and the view asked for again. Only on the shown view, for a group it can collapse.
   */
  async toggleGroup(key: string, group: string): Promise<void> {
    const shown = this.shown;
    if (shown?.source === undefined || shown.key !== key) return;
    const saved = this.collapsed.get(shown.source) ?? new Map<string, readonly string[]>();
    const groups = toggledGroups(shown.view.graph, saved.get(key) ?? [], group);
    if (groups === undefined) return;
    if (groups.length === 0) saved.delete(key);
    else saved.set(key, groups);
    this.collapsed.set(shown.source, saved);
    if (this.current?.source === shown.source && this.current.key === key) await this.refresh();
  }

  /** `source` compiled again: the shown declaration's view is asked for again. */
  async modelChanged(source: PreviewSource): Promise<void> {
    if (this.current?.source === source) await this.refresh();
  }

  /**
   * `source` stopped (the language servers restart): its declarations are forgotten. Its view
   * stays on screen, no longer tied to it, so "Anheften" cannot pin the stopped server.
   */
  forget(source: PreviewSource): void {
    this.collapsed.delete(source);
    if (this.cursorSource === source) this.cursorSource = undefined;
    if (this.followed?.source === source) this.followed = undefined;
    if (this.shown?.source === source) this.shown = { ...this.shown, source: undefined };
    if (this.pinned?.source === source) {
      this.pinned = undefined;
      this.publish(this.state);
    }
  }

  private get current(): Chosen | undefined {
    return this.pinned ?? this.followed;
  }

  /**
   * Asks for the current declaration's view; only the newest answer counts, and only while its
   * declaration is still the current one: a pin or a stopped server (`forget`) meanwhile drops it.
   */
  private async refresh(): Promise<void> {
    const current = this.current;
    if (current === undefined) return;
    const asked = ++this.viewAsked;
    let view: PreviewGraph | null;
    try {
      view = await current.source.view(
        current.key,
        this.collapsed.get(current.source)?.get(current.key),
      );
    } catch {
      view = null;
    }
    if (asked !== this.viewAsked || view === null) return;
    const now = this.current;
    if (now?.source !== current.source || now.key !== current.key) return;
    this.shown = { ...current, view };
    this.publish(this.state);
  }
}
