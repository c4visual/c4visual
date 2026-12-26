import type { InterfaceKey, LandscapeKey, OrgKey, ProcessKey } from "../keys";
import type { ElementBase } from "./common";
import type { DocumentKind } from "./values";

/**
 * One `describes` line (spec §13, spec 1.6): what a document belongs to. The target is kept as
 * written, so it may name an element `describes` does not accept at that place (a process of another
 * department, a `local` system): such a line relates nothing (`describedTarget`).
 */
export interface DocumentTarget {
  /** A process (department), or a system, a module or an interface (catalog). */
  readonly target: ProcessKey | LandscapeKey | InterfaceKey;
  /** The step of the process, by its id (`describes <process> step "<id>"`). */
  readonly step?: string;
}

/**
 * `document` (spec §13, spec 1.6, ADR-0049): a work instruction or a test case of a department, or a
 * guide to a system in the catalog. Key `document:<department>.<id>` or `document:<id>`; never
 * `local`. Its text is a Markdown file or stays in another system (`url`).
 */
export interface ModelDocument extends ElementBase<"document", "document"> {
  /** The declaring department, the owner of the document. Absent in the catalog (IT owns it). */
  readonly department?: OrgKey;
  /**
   * The `kind` statement (`kind` is the element kind here, as an asset's `assetKind`). Absent when it
   * is missing (C4V-SYN-001) or does not fit the place (C4V-VAL-001).
   */
  readonly documentKind?: DocumentKind;
  /** The Markdown `file`, relative to the workspace root; as written when it leads outside. */
  readonly file?: string;
  /**
   * The content id of `file` (`contentIdOf`), so a changed text is a changed document. Absent when
   * there is no such file below the document's own folder or it cannot be read. The compile sets it
   * from the list of the workspace's Markdown files (`withDocumentContents`).
   */
  readonly content?: string;
  /** What it describes, in written order, each target once. */
  readonly describes: readonly DocumentTarget[];
}
