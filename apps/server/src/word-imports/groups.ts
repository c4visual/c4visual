import type { WordImportRow } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DocumentKey,
  describedTarget,
  documentFolder,
  elementsOfKind,
  type InterviewOperation,
  isDocumentPath,
  type ModelDocument,
  type ModelElement,
  type OrgKey,
  type ProcessKey,
  type SourceLocation,
  systemOf,
} from "@c4visual/model";
import type { CompiledFiles } from "../model/model-service.ts";

// Which files of a Word import share a proposal (ADR-0023 update 2026-12-27): one per process, department and system, and
// one for two of those whose proposals could not both be merged, because they write to the same place.

/** The files of one proposal. `about`: the process, the department or the system; none: the systems as a whole. */
export interface Group {
  readonly about: ProcessKey | OrgKey | `element:${string}` | undefined;
  readonly rows: WordImportRow[];
}

/** The target as the proposals are planned on it. */
export interface GroupingBase {
  readonly compiled: Pick<CompiledFiles, "files" | "result">;
  /**
   * The `.c4v` files that the repository stores in another way than the app writes them (Windows line endings, a byte
   * order mark; only a push brings them): every proposal that touches one writes all of it anew.
   */
  readonly rewritten: ReadonlySet<string>;
}

/**
 * A place of a file that a proposal writes to, in half lines, so that a place between two lines has a number too. Git
 * merges two changes only when a line that neither of them changes lies between.
 */
interface Region {
  readonly file: string;
  readonly from: number;
  readonly to: number;
}

/** The files by the proposal they belong to, in the order of their first file. */
export function groupsOf(rows: readonly WordImportRow[], base: GroupingBase): Group[] {
  return joinedWhereTheyTouch(groupsByPlace(rows, base.compiled.result.model), base);
}

function groupsByPlace(rows: readonly WordImportRow[], model: CompanyModel): Group[] {
  const groups = new Map<Group["about"], Group>();
  for (const row of rows) {
    const about = aboutOf(row, model);
    const group = groups.get(about);
    if (group === undefined) groups.set(about, { about, rows: [row] });
    else group.rows.push(row);
  }
  return [...groups.values()];
}

/** An open proposal of the import. */
export interface OpenProposal {
  readonly operations: readonly InterviewOperation[];
  /** It has everything the target has. */
  readonly isCurrent: boolean;
}

/**
 * The group in parts, when its files belong into several open proposals: a corrected text goes to the proposal that has
 * the first one, a new document to the one that writes to its place, and what belongs to none stays with the first part.
 */
export function partsOf(group: Group, open: readonly OpenProposal[], base: GroupingBase): Group[] {
  const parts = new Map<number, WordImportRow[]>();
  const others: WordImportRow[] = [];
  for (const row of group.rows) {
    const [alone] = groupsByPlace([row], base.compiled.result.model);
    const holder = alone && neededBy(alone, open, base);
    if (holder === undefined) others.push(row);
    else parts.set(holder, [...(parts.get(holder) ?? []), row]);
  }
  const [first, ...rest] = [...parts.values()];
  if (first === undefined || rest.length === 0) return [group];
  return [[...first, ...others], ...rest].map((rows) => ({ about: group.about, rows }));
}

/**
 * Which of the open proposals the group joins: the one it must join, or one about the same process, department or
 * system. That one only while it is up to date: else the files would be compared with older texts, for no need.
 */
export function joinedBy(
  group: Group,
  open: readonly OpenProposal[],
  base: GroupingBase,
): number | undefined {
  const needed = neededBy(group, open, base);
  if (needed !== undefined) return needed;
  const { model } = base.compiled.result;
  const abouts = aboutsOf(groupsByPlace(group.rows, model), model);
  return indexOf(
    open,
    (one) =>
      one.isCurrent &&
      aboutsOf(groupsOfProposal(one, model), model).some((x) => abouts.includes(x)),
  );
}

/** One that replaces a text of its documents, or writes to its place: the two could not both be merged. */
function neededBy(
  group: Group,
  open: readonly OpenProposal[],
  base: GroupingBase,
): number | undefined {
  const { model } = base.compiled.result;
  // By process and system, also for a group that was joined of several.
  const regions = groupsByPlace(group.rows, model).flatMap((one) => regionsOf(one, base));
  return (
    indexOf(open, (one) => group.rows.some((row) => replacesTextOf(row, one.operations))) ??
    indexOf(open, (one) =>
      groupsOfProposal(one, model).some((theirs) =>
        regionsOf(theirs, base).some((region) => regions.some(touches(region))),
      ),
    )
  );
}

function indexOf<T>(items: readonly T[], is: (item: T) => boolean): number | undefined {
  const index = items.findIndex(is);
  return index === -1 ? undefined : index;
}

const groupsOfProposal = ({ operations }: OpenProposal, model: CompanyModel): Group[] =>
  groupsByPlace(operations.flatMap(rowOf), model);

/** Whether the operations give the row's document its text. */
export const replacesTextOf = (
  row: WordImportRow,
  operations: OpenProposal["operations"],
): boolean =>
  "replace" in row &&
  operations.some(
    (one) =>
      one.op === "setDocumentField" && one.document === row.replace && one.file !== undefined,
  );

/** What the groups are about, without a document that is gone meanwhile: nobody knows what that one was about. */
function aboutsOf(groups: readonly Group[], model: CompanyModel): Group["about"][] {
  const isKnown = (row: WordImportRow) =>
    !("replace" in row) || documentOf(model, row.replace) !== undefined;
  return groups.filter(({ rows }) => rows.some(isKnown)).map(({ about }) => about);
}

/** A stored operation of an import as the row it came from. */
function rowOf(operation: InterviewOperation): WordImportRow[] {
  if (operation.op === "setDocumentField") return [{ file: "", replace: operation.document }];
  if (operation.op !== "addDocument") return [];
  const { name, kind, department, describes = [] } = operation;
  const target = describes[0]?.target;
  return [
    {
      file: "",
      name,
      kind,
      ...(department === undefined ? {} : { department }),
      ...(target?.startsWith("process:") ? { process: target as ProcessKey } : {}),
      ...(target?.startsWith("element:") ? { system: target as `element:${string}` } : {}),
    },
  ];
}

/** Joins proposals that write to the same place or directly beside each other. */
function joinedWhereTheyTouch(groups: Group[], base: GroupingBase): Group[] {
  const { model } = base.compiled.result;
  let joined = groups.map((group) => ({ group, regions: regionsOf(group, base) }));
  for (let index = 0; index < joined.length; index++) {
    const here = joined[index];
    if (here === undefined) break;
    const other = joined.findIndex(
      ({ regions }, at) =>
        at > index && regions.some((region) => here.regions.some(touches(region))),
    );
    const there = joined[other];
    if (there === undefined) continue;
    const both = {
      group: {
        about: commonOf(here.group, there.group, model),
        rows: [...here.group.rows, ...there.group.rows],
      },
      regions: [...here.regions, ...there.regions],
    };
    joined = joined
      .map((entry, at) => (at === index ? both : entry))
      .filter((_, at) => at !== other);
    // The joined one may touch one that was passed already.
    index = -1;
  }
  return joined.map(({ group }) => group);
}

const touches = (a: Region) => (b: Region) => a.file === b.file && a.from <= b.to && b.from <= a.to;

/** The department of both, or the systems as a whole. */
function commonOf(a: Group, b: Group, model: CompanyModel): Group["about"] {
  const departmentOf = ({ about }: Group) => {
    const element = about === undefined ? undefined : model.elements[about];
    if (element?.kind === "process") return element.department;
    return element?.kind === "department" ? element.key : undefined;
  };
  const department = departmentOf(a);
  return department !== undefined && department === departmentOf(b) ? department : undefined;
}

function regionsOf({ about, rows }: Group, base: GroupingBase): Region[] {
  const { files, result } = base.compiled;
  const { model } = result;
  const regions = rows.flatMap((row) => {
    if (!("replace" in row)) return [];
    const document = documentOf(model, row.replace);
    if (document === undefined) return [];
    // Its declaration changes only when the text gets another file; else all of the text does.
    const text = ownText(model, document);
    return [text === undefined ? insideOf(document.provenance, files) : wholeOf(text)];
  });
  if (rows.some((row) => !("replace" in row))) {
    const anchor = about === undefined ? undefined : model.elements[about];
    if (about === undefined || anchor?.kind === "department") {
      regions.push(...firstPlaceOf(anchor, model, files));
    } else if (anchor !== undefined && "provenance" in anchor) {
      regions.push(placeBehind(anchor.provenance, files));
    }
    // One that is gone meanwhile has no place: its proposal is refused, and no other one with it.
  }
  return regions.map((region) => (base.rewritten.has(region.file) ? wholeOf(region.file) : region));
}

const wholeOf = (file: string): Region => ({
  file,
  from: Number.NEGATIVE_INFINITY,
  to: Number.POSITIVE_INFINITY,
});

const linesOf = (files: CompiledFiles["files"], file: string) =>
  (files.get(file) ?? "").split("\n");

/** The lines of a declaration that one of its statements may stand on: not the first and the last of an ordinary block. */
function insideOf({ file, range }: SourceLocation, files: CompiledFiles["files"]): Region {
  const lines = linesOf(files, file);
  const { start, end } = range;
  const opens = end.line - start.line > 1 && lines[start.line]?.trimEnd().endsWith("{") === true;
  const closes = end.line - start.line > 1 && lines[end.line]?.trim() === "}";
  return {
    file,
    from: 2 * (start.line + (opens ? 1 : 0)) - 1,
    to: 2 * (end.line - (closes ? 1 : 0)) + 1,
  };
}

/** Behind a process or a system. */
function placeBehind({ file, range }: SourceLocation, files: CompiledFiles["files"]): Region {
  const lines = linesOf(files, file);
  const { line, character } = range.end;
  // What follows on the same line moves down, and the last line of a file without a line break gets one.
  const rest = (lines[line] ?? "").slice(character).trim();
  const changesLine = (rest !== "" && !rest.startsWith("//")) || line === lines.length - 1;
  // A new block ends as its surroundings do, with a blank line: git may see it below the blank lines that follow.
  let blank = 0;
  while (line + blank + 1 < lines.length && lines[line + blank + 1]?.trim() === "") blank += 1;
  return { file, from: 2 * line + (changesLine ? -1 : 1), to: 2 * (line + blank) + 1 };
}

/**
 * Before the first declaration, where a document without a target goes: in the block that declares the department, or in a
 * catalog file.
 */
function firstPlaceOf(
  department: ModelElement | undefined,
  model: CompanyModel,
  files: CompiledFiles["files"],
): Region[] {
  const block =
    department !== undefined && "provenance" in department ? department.provenance : undefined;
  const first = new Map<string, SourceLocation>();
  for (const element of Object.values(model.elements)) {
    if (element === undefined || element === department || !("provenance" in element)) continue;
    const { file, range, department: owner } = element.provenance;
    if (owner !== department?.key) continue;
    if (block !== undefined) {
      const isInside =
        file === block.file &&
        range.start.line >= block.range.start.line &&
        range.end.line <= block.range.end.line;
      if (!isInside) continue;
    }
    const known = first.get(file)?.range.start;
    if (
      known === undefined ||
      range.start.line < known.line ||
      (range.start.line === known.line && range.start.character < known.character)
    ) {
      first.set(file, { file, range });
    }
  }
  return [...first.values()].map(({ file, range: { start } }) => {
    // What stands before it on the same line stays there, and the line is split.
    const before = (linesOf(files, file)[start.line] ?? "").slice(0, start.character).trim();
    return { file, from: 2 * start.line - 1, to: 2 * start.line + (before === "" ? -1 : 1) };
  });
}

/** What the file's proposal is about. A document goes behind its system as a whole, also when it is about a module. */
function aboutOf(row: WordImportRow, model: CompanyModel): Group["about"] {
  if (!("replace" in row)) {
    return row.system === undefined ? (row.process ?? row.department) : systemOf(model, row.system);
  }
  const document = documentOf(model, row.replace);
  for (const target of document?.describes ?? []) {
    const element = document && describedTarget(model, document, target);
    if (element?.kind === "process") return element.key;
    if (element?.kind === "system" || element?.kind === "module") {
      return systemOf(model, element.key);
    }
  }
  return document?.department;
}

export function documentOf(model: CompanyModel, key: DocumentKey): ModelDocument | undefined {
  const element = model.elements[key];
  return element?.kind === "document" ? element : undefined;
}

/** The document's text file, when it is its own: in its folder and named by no other document. */
export function ownText(model: CompanyModel, document: ModelDocument): string | undefined {
  const { file } = document;
  if (file === undefined || !file.startsWith(documentFolder(document)) || !isDocumentPath(file)) {
    return undefined;
  }
  const shared = elementsOfKind(model, "document").some(
    (other) => other.key !== document.key && other.file === file,
  );
  return shared ? undefined : file;
}
