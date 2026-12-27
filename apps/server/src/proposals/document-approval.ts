import { type ExpertsOnlyReason, isWorkspaceFilePath } from "@c4visual/api-contract";
import {
  type CompanyModel,
  diff,
  elementsOfKind,
  isDocumentPath,
  isSafeWorkspacePath,
  type ModelDocument,
  type SourcePosition,
} from "@c4visual/model";
import type { ChangedEntry, GitWorkspace, MergeTreeResult } from "@c4visual/workspace";
import { departmentOf } from "../auth/permissions.ts";
import type { CompiledFiles, ModelService } from "../model/model-service.ts";
import { mergeOf } from "./review.ts";
import type { ProposalRow } from "./store.ts";

// Which department may approve a proposal because it changes nothing but that department's documents
// (ADR-0051). The one place that decides it, for the merge and for what clients are told. It looks at the target's
// head and the merge result only, never at what the proposal says about itself, and whatever it does not
// recognise needs an Expert. Whether a person may act for that department is `authorizeChange`'s question
// (`ChangeRequest.documentsOf`).

/** The answer: the department that may approve, or why only Experts and admins may. */
export type DocumentDecision = (
  | { readonly department: string }
  | { readonly expertsOnly: ExpertsOnlyReason }
) & {
  /** Every file that differs between the target's head and the merge result, sorted. */
  readonly paths: readonly string[];
};

/** What the decision reads of a proposal's row: where it came from. */
export type DecidedProposal = Pick<ProposalRow, "origin" | "sourceHead">;

/**
 * The decision for the proposal head `head` on the target head `targetHead`: merges them without writing a ref and compiles
 * the result only when its paths leave the question open. The compiles are shared with the review.
 */
export async function documentApprovalAt(
  deps: { readonly workspace: GitWorkspace; readonly models: ModelService },
  proposal: DecidedProposal,
  heads: { readonly head: string; readonly targetHead: string },
): Promise<DocumentDecision> {
  if (fromScenario(proposal)) return { expertsOnly: "scenario", paths: [] };
  const merge = await mergeOf(deps.workspace, heads.targetHead, heads.head);
  if (merge === null) return { expertsOnly: "target", paths: [] };
  return documentApprovalOf(deps, proposal, merge);
}

/** The same for a merge at hand; `sides` are its compiles where the caller has them. */
export async function documentApprovalOf(
  deps: { readonly workspace: GitWorkspace; readonly models: ModelService },
  proposal: DecidedProposal,
  merge: MergeTreeResult,
  sides?: { readonly from: CompiledFiles; readonly to: CompiledFiles },
): Promise<DocumentDecision> {
  if (fromScenario(proposal)) return { expertsOnly: "scenario", paths: [] };
  if (merge.status !== "clean") return { expertsOnly: "conflict", paths: [] };
  // Every file git lists, also those outside the workspace layout, with their modes.
  const entries = await deps.workspace.changedTreeEntries(merge.ours, merge.tree);
  const paths = entries.map(({ path }) => path);
  const place = placeOf(entries);
  if ("expertsOnly" in place) return { ...place, paths };
  const [from, to] =
    sides === undefined
      ? await Promise.all([deps.models.readCompiled(merge.ours), deps.models.compileTree(merge)])
      : [sides.from, sides.to];
  const expertsOnly = otherChange(entries, place.department, from, to);
  return expertsOnly === undefined
    ? { department: place.department, paths }
    : { expertsOnly, paths };
}

/** Bringing a scenario to its target is a decision about the plan, also when only documents changed in it. */
export function fromScenario({ origin, sourceHead }: DecidedProposal): boolean {
  return origin === "scenario" || sourceHead !== null;
}

/** The one department whose folder holds every changed file, all of them files a document may change. */
export function placeOf(
  entries: readonly ChangedEntry[],
): { readonly department: string } | { readonly expertsOnly: ExpertsOnlyReason } {
  const [first] = entries;
  if (first === undefined) return { expertsOnly: "nothing" };
  if (entries.some(({ path }) => path.startsWith("catalog/"))) return { expertsOnly: "catalog" };
  const department = departmentOf(first.path);
  if (department === null || !entries.every(isDocumentChange)) return { expertsOnly: "file" };
  return entries.every(({ path }) => departmentOf(path) === department)
    ? { department }
    : { expertsOnly: "departments" };
}

const REGULAR_FILES: ReadonlySet<string> = new Set(["100644", "100755"]);

/**
 * A `.c4v` file changed in place, or the text of a document added, changed or deleted: a regular file on each side it is on,
 * and its mode stays. A name the app would never write needs an Expert; U+FFFD stands for a name that is not UTF-8.
 */
function isDocumentChange({ path, from, to }: ChangedEntry): boolean {
  if (path.includes("\ufffd")) return false;
  if (!isSafeWorkspacePath(path) || !isWorkspaceFilePath(path)) return false;
  if (from !== undefined && !REGULAR_FILES.has(from.mode)) return false;
  if (to !== undefined && !REGULAR_FILES.has(to.mode)) return false;
  const inPlace = from !== undefined && to !== undefined;
  if (inPlace && from.mode !== to.mode) return false;
  return isDocumentPath(path) || (inPlace && path.endsWith(".c4v"));
}

/** Why the change is not one of `department`'s documents alone; `undefined` when it is. */
function otherChange(
  entries: readonly ChangedEntry[],
  department: string,
  from: CompiledFiles,
  to: CompiledFiles,
): ExpertsOnlyReason | undefined {
  const own = (document: ModelDocument) => document.department === `org:${department}`;
  if (!changesOnly(from.result.model, to.result.model, own)) return "content";
  // A block of another department in the same file stays in the text, so a change there counts.
  const before = elementsOfKind(from.result.model, "document");
  const after = elementsOfKind(to.result.model, "document");
  for (const { path } of entries) {
    if (!path.endsWith(".c4v")) continue;
    const old = readable(from, path);
    const now = readable(to, path);
    if (old === undefined || now === undefined) return "content";
    if (
      !sameWithoutBlocks(
        withoutBlocks(old, before.filter(own), path),
        withoutBlocks(now, after.filter(own), path),
      )
    ) {
      return "content";
    }
  }
  const texts = new Map(to.documents.map((file) => [file.path, file]));
  for (const { path, to: added } of entries) {
    if (!isDocumentPath(path)) continue;
    const naming = [...before, ...after].filter(({ file }) => file === path);
    if (naming.length === 0 || !naming.every(own)) return "text";
    const text = texts.get(path);
    // Nobody can approve what cannot be read (C4V-DOC-005).
    if (added !== undefined && (text === undefined || text.unreadable !== undefined)) return "text";
  }
  return undefined;
}

/** Whether the two models differ in documents that `own` accepts on every side they are on, and in nothing else. */
function changesOnly(
  from: CompanyModel,
  to: CompanyModel,
  own: (document: ModelDocument) => boolean,
): boolean {
  const { added, removed, changed, propertyScales, workspaceSettings } = diff(from, to);
  if (propertyScales !== undefined || workspaceSettings !== undefined) return false;
  return [...added, ...removed, ...changed].every(({ key }) =>
    [from, to].every((model) => {
      if (!Object.hasOwn(model.elements, key)) return true;
      const element = model.elements[key];
      return element?.kind === "document" && own(element);
    }),
  );
}

/** A statement given twice or in the wrong order: the syntax tree is whole all the same. */
const WHOLE_TREE = "C4V-SYN-002";

/** The text of a `.c4v` file; `undefined` without the file, or when a syntax error leaves open where its blocks end. */
function readable(side: CompiledFiles, path: string): string | undefined {
  const broken = side.result.diagnostics.some(
    ({ code, source }) =>
      source?.file === path && code.startsWith("C4V-SYN-") && code !== WHOLE_TREE,
  );
  return broken ? undefined : side.files.get(path);
}

/** What is left of a file without its `document` blocks: its lines that say something, and the gaps between them. */
interface Remainder {
  readonly lines: readonly string[];
  /** One before each line and one after the last. */
  readonly gaps: readonly Gap[];
}

interface Gap {
  readonly blank: readonly string[];
  /** The blocks that stood here: each may have taken one blank line with it. */
  readonly blocks: number;
  /** Between the braces of an empty block written on one line (`{}`), which its first document opens: what stands there. */
  readonly inline?: string;
}

/** A line whose last braces are empty, with what follows them: `department lager "Lager" {} // seit Mai`. */
const EMPTY_BLOCK = /^([ \t]*)(.*\{)([ \t]*)(\}[^{}]*)$/;

/** Takes the blocks of `documents` out of `text`, each with its indentation and, when nothing else is on its lines, their break. */
export function withoutBlocks(
  text: string,
  documents: readonly Pick<ModelDocument, "provenance">[],
  path: string,
): Remainder {
  const at = offsets(text);
  const runs: { start: number; end: number; blocks: number }[] = [];
  const spans = documents
    .filter(({ provenance }) => provenance.file === path)
    .map(({ provenance: { range } }) => ({ start: at(range.start), end: at(range.end) }))
    .sort((a, b) => a.start - b.start);
  for (const { start, end } of spans) {
    const last = runs.at(-1);
    // Side by side on one line: one run, or the second would seem to follow something else.
    if (last !== undefined && isSpace(text.slice(last.end, start))) {
      last.end = Math.max(last.end, end);
      last.blocks += 1;
    } else runs.push({ start, end, blocks: 1 });
  }
  let rest = "";
  let from = 0;
  const holes: { offset: number; blocks: number }[] = [];
  for (const { start, end, blocks } of runs) {
    let first = start;
    while (first > from && isSpace(text.charAt(first - 1))) first -= 1;
    let next = end;
    if (first === 0 || text.charAt(first - 1) === "\n") {
      let after = end;
      while (after < text.length && isSpace(text.charAt(after))) after += 1;
      if (text.charAt(after) === "\n") next = after + 1;
    }
    rest += text.slice(from, first);
    holes.push({ offset: rest.length, blocks });
    from = next;
  }
  rest += text.slice(from);
  return remainderOf(rest, holes);
}

function remainderOf(
  text: string,
  holes: readonly { readonly offset: number; readonly blocks: number }[],
): Remainder {
  const lines: string[] = [];
  const gaps: Gap[] = [];
  let blank: string[] = [];
  let next = 0;
  let start = 0;
  const blocksUpTo = (offset: number) => {
    let blocks = 0;
    for (let hole = holes[next]; hole !== undefined && hole.offset <= offset; hole = holes[next]) {
      blocks += hole.blocks;
      next += 1;
    }
    return blocks;
  };
  for (const line of text.split("\n")) {
    if (line.trim() === "") blank.push(line);
    else {
      gaps.push({ blank, blocks: blocksUpTo(start) });
      blank = [];
      const [, indent = "", open, inline = "", close] = EMPTY_BLOCK.exec(line) ?? [];
      if (open === undefined) lines.push(line);
      else {
        // As the first document of the block leaves it: each brace on a line of its own.
        const inside = start + indent.length + open.length;
        blocksUpTo(inside - 1);
        lines.push(`${indent}${open}`, `${indent}${close}`);
        gaps.push({ blank: [], blocks: blocksUpTo(inside + inline.length), inline });
      }
      // One that shared the line otherwise had no blank line of its own.
      blocksUpTo(start + line.length);
    }
    start += line.length + 1;
  }
  gaps.push({ blank, blocks: blocksUpTo(text.length) });
  return { lines, gaps };
}

/** Whether two files are the same apart from their blocks and one blank line for each of them. */
export function sameWithoutBlocks(a: Remainder, b: Remainder): boolean {
  return (
    a.lines.length === b.lines.length &&
    a.lines.every((line, index) => line === b.lines[index]) &&
    a.gaps.every((gap, index) => sameGap(gap, b.gaps[index] as Gap))
  );
}

function sameGap(a: Gap, b: Gap): boolean {
  if (a.blocks + b.blocks === 0) {
    return (
      a.inline === b.inline &&
      a.blank.length === b.blank.length &&
      a.blank.every((line, i) => line === b.blank[i])
    );
  }
  return a.blank.length - a.blocks <= b.blank.length && b.blank.length - b.blocks <= a.blank.length;
}

function isSpace(text: string): boolean {
  return /^[ \t]*$/.test(text);
}

/** Offsets of the positions of a syntax tree: lines end at LF, CR LF or CR, as the parser counts them. */
function offsets(text: string): (position: SourcePosition) => number {
  const starts = [0];
  for (const { index, 0: lineBreak } of text.matchAll(/\r\n|\r|\n/g)) {
    starts.push(index + lineBreak.length);
  }
  return ({ line, character }) => (starts[line] ?? text.length) + character;
}
