import { createHash } from "node:crypto";
import type {
  InvalidChangesDetails,
  SaveWordImportRequest,
  SaveWordImportResponse,
  WordImportFileText,
  WordImportRow,
} from "@c4visual/api-contract";
import { getResources, type Locale } from "@c4visual/i18n";
import {
  type AddDocument,
  type CompanyModel,
  contentIdOf,
  type DocumentKey,
  type DocumentKind,
  describedTarget,
  documentFolder,
  type EditOperation,
  elementsOfKind,
  isDocumentPath,
  isPortablePathSegment,
  isPortableWorkspacePath,
  isSafeWorkspacePath,
  type ModelDocument,
  type ModelElement,
  type OrgKey,
  type ProcessKey,
  type Provenance,
  suggestId,
  systemOf,
} from "@c4visual/model";
import { type Signature, toStoredText } from "@c4visual/workspace";
import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Database } from "../db/client.ts";
import { proposalEvents, proposals } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { workspacePaths } from "../model/documents.ts";
import type { CompiledFiles } from "../model/model-service.ts";
import { documentKey, type OpenDocument, openDocuments } from "../proposals/proposed-documents.ts";
import {
  authorizePlan,
  type EditActing,
  type EditDependencies,
  proposeOperations,
} from "../write/edits.ts";
import { runSteps } from "../write/steps.ts";
import type { WordImportSave, WordImportService } from "./service.ts";

// The files of a Word import become change proposals (ADR-0049, ADR-0023 update 2026-12-27): one per process, one
// per department for its documents without a process, one per system, so that they merge in any order.
// Each is an operation proposal like a form's, with the texts as its extra changes and the import as its origin.

export interface ProposeWordImportDependencies extends EditDependencies {
  readonly db: Database;
  readonly imports: WordImportService;
  /** `defaultLocale` of the workspace: the language of the folders new texts lie in. */
  readonly workspaceLocale: () => Promise<Locale | undefined>;
  readonly log: Pick<FastifyBaseLogger, "error">;
  /** How long one request starts new proposals (`STEPS_BUDGET_MS`). */
  readonly budgetMs?: number | undefined;
}

export interface ProposeWordImportInput extends EditActing, SaveWordImportRequest {
  readonly id: string;
  /** The commit author: the person who brings the files in. */
  readonly author: Signature;
}

/** The files of one proposal. `about`: the process, the department or the system; none: the systems as a whole. */
interface Group {
  readonly about: ProcessKey | OrgKey | `element:${string}` | undefined;
  readonly rows: WordImportRow[];
}

/** @throws ApiProblem `word_import_not_found`, `conflict`, `ref_not_found`, `invalid_changes` (`base-not-on-target`) */
export async function proposeWordImport(
  deps: ProposeWordImportDependencies,
  input: ProposeWordImportInput,
): Promise<SaveWordImportResponse> {
  return deps.imports.save(input.principal, input.id, async (save) => {
    const known = new Set(save.files.map(({ id }) => id));
    if (input.files.some(({ file }) => !known.has(file))) {
      throw new ApiProblem("word_import_not_found", "A file is not in this import");
    }
    const { target, base } = input;
    const head = await deps.proposals.targetHeadFor(target, base);
    const compiled = await deps.models.readCompiled(head);
    const earlier = await earlierProposals(deps.db, input, known);
    const proposed = new Set(earlier.flatMap(({ files }) => files));
    if (proposed.size > 0) await save.done([...proposed]);
    const unchanged: string[] = [];
    const steps = await runSteps(
      groupsOf(
        input.files.filter(({ file }) => !proposed.has(file)),
        compiled,
      ),
      (group) =>
        deps.imports.choosing.run(target, () =>
          proposeGroup(deps, input, save, group, (file) => unchanged.push(file)),
        ),
      { log: deps.log, budgetMs: deps.budgetMs },
    );
    const filesOf = ({ rows }: Group) => rows.map(({ file }) => file);
    return {
      proposals: [
        ...earlier,
        ...steps.done.flatMap(({ result }) => (result === undefined ? [] : [result])),
      ],
      unchanged,
      refused: steps.refused.map(({ item, error }) => ({ files: filesOf(item), error })),
      waiting: steps.waiting.flatMap(filesOf),
    };
  });
}

/** One proposal of its files, or `undefined` when every one of them is unchanged. */
async function proposeGroup(
  deps: ProposeWordImportDependencies,
  input: ProposeWordImportInput,
  save: WordImportSave,
  group: Group,
  isUnchanged: (file: string) => void,
): Promise<SaveWordImportResponse["proposals"][number] | undefined> {
  const { principal, transport, target, locale } = input;
  // Read anew for each group: proposals are merged while an import is saved.
  const head = await deps.proposals.targetHeadFor(target, input.base);
  const compiled = await deps.models.readCompiled(head);
  const { model } = compiled.result;
  const names = new FreeNames(
    compiled,
    await openDocuments(deps.db, target),
    (await deps.workspaceLocale()) ?? "de",
  );
  // First of all, before a name is chosen or a picture enters the store.
  const folders = [...new Set(group.rows.map((row) => folderOf(row, model)))];
  const paths = folders.map((folder) => `${folder}x.md`).sort();
  authorizePlan(principal, { action: "propose", target }, { paths }, transport, []);
  for (const path of paths) requireWritable(path);
  const planned = group.rows.map((row) => ({ row, ...documentOf(row, model, names) }));

  const texts = new Map(
    (await save.take(group.rows.map(({ file }) => file))).map((file) => [file.id, file]),
  );
  const changed = planned.filter(({ row, content }) => {
    const { markdown } = texts.get(row.file) as WordImportFileText;
    return content === undefined || contentIdOf(toStoredText(markdown)) !== content;
  });
  const same = planned.filter((item) => !changed.includes(item)).map(({ row }) => row.file);
  if (changed.length > 0) {
    const files = changed.map(({ row }) => row.file);
    const proposal = await proposeOperations(deps, {
      principal,
      transport,
      author: input.author,
      target,
      base: head,
      title: titleOf(group.about, model, locale),
      // Each goes directly behind its process or system, so the last one goes first.
      operations: changed.map(({ operation }) => operation).reverse(),
      extraChanges: {
        upsert: changed.map(({ row, path }) => ({
          path,
          content: (texts.get(row.file) as WordImportFileText).markdown,
        })),
        delete: [],
      },
      origin: "import",
      originRef: input.id,
      request: requestOf(input.id, files),
    });
    await save.done([...files, ...same]);
    for (const file of same) isUnchanged(file);
    return { number: proposal.number, title: proposal.title, files };
  }
  await save.done(same);
  for (const file of same) isUnchanged(file);
  return undefined;
}

/** What the request of a proposal says of its files, and how it is read again. */
const REQUEST_PREFIX = "word-import ";

/** Names the files in the request of their proposal, which is stored with it before anything else. */
function requestOf(wordImport: string, files: readonly string[]): { id: string; hash: string } {
  const hash = `${REQUEST_PREFIX}${[...files].sort().join(" ")}`;
  const digest = createHash("sha256").update(`${wordImport} ${hash}`).digest("hex");
  return { id: uuidOf(digest), hash };
}

/**
 * The proposals this import has made already whose files are still in it: the server stopped between the two. They are
 * not proposed again, whatever other files the person sends with them now.
 */
async function earlierProposals(
  db: Database,
  { id, principal }: Pick<ProposeWordImportInput, "id" | "principal">,
  known: ReadonlySet<string>,
): Promise<SaveWordImportResponse["proposals"]> {
  const rows = await db
    .selectDistinct({
      number: proposals.number,
      title: proposals.title,
      request: proposals.requestHash,
    })
    .from(proposals)
    .innerJoin(
      proposalEvents,
      and(eq(proposalEvents.number, proposals.number), eq(proposalEvents.type, "created")),
    )
    .where(
      and(
        eq(proposals.createdBy, principal.userId),
        eq(proposals.origin, "import"),
        eq(proposals.originRef, id),
      ),
    )
    .orderBy(proposals.number);
  return rows.flatMap(({ number, title, request }) => {
    const files = (request ?? "")
      .slice(REQUEST_PREFIX.length)
      .split(" ")
      .filter((file) => known.has(file));
    return files.length === 0 ? [] : [{ number, title, files }];
  });
}

/** The files by the proposal they belong to, in the order of their first file. */
function groupsOf(rows: readonly WordImportRow[], compiled: CompiledFiles): Group[] {
  const { model } = compiled.result;
  const groups = new Map<Group["about"], Group>();
  for (const row of rows) {
    const about = aboutOf(row, model);
    const group = groups.get(about);
    if (group === undefined) groups.set(about, { about, rows: [row] });
    else group.rows.push(row);
  }
  return joinedWhereTheyTouch([...groups.values()], compiled);
}

/**
 * Places of a file two proposals write to: git merges two changes only when a line that neither of them changes lies
 * between. In half lines, so that a place between two lines has a number too.
 */
interface Region {
  readonly file: string;
  readonly from: number;
  readonly to: number;
}

/** Joins proposals that write to the same place or directly beside each other, which could not both be merged. */
function joinedWhereTheyTouch(groups: Group[], compiled: CompiledFiles): Group[] {
  const { model } = compiled.result;
  let joined = groups.map((group) => ({ group, regions: regionsOf(group, compiled) }));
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

function regionsOf({ about, rows }: Group, { files, result }: CompiledFiles): Region[] {
  const { model } = result;
  const lines = ({ file, range }: Provenance): Region => ({
    file,
    from: 2 * range.start.line - 1,
    to: 2 * range.end.line + 1,
  });
  const regions = rows.flatMap((row) => {
    if (!("replace" in row)) return [];
    const document = existing(model, row.replace);
    // Its declaration changes only when the text gets another file.
    return document === undefined || ownText(model, document) !== undefined
      ? []
      : [lines(document.provenance)];
  });
  const anchor = about === undefined ? undefined : model.elements[about];
  const isNew = rows.some((row) => !("replace" in row));
  if (isNew && anchor !== undefined && anchor.kind !== "department") {
    const { file, to } = lines(anchor.provenance);
    const text = files.get(file) ?? "";
    // Behind the last line of a file without a line break at its end, that line changes as well.
    const isLast =
      !text.endsWith("\n") && anchor.provenance.range.end.line === text.split("\n").length - 1;
    regions.push({ file, from: isLast ? to - 2 : to, to });
  }
  if (isNew && (anchor === undefined || anchor.kind === "department")) {
    regions.push(...firstPlaceOf(anchor, model));
  }
  return regions;
}

/** Before the first declaration of the department or of a catalog file: where a document without a target goes. */
function firstPlaceOf(department: ModelElement | undefined, model: CompanyModel): Region[] {
  const starts = new Map<string, number>();
  for (const element of Object.values(model.elements)) {
    if (element === undefined || element === department || !("provenance" in element)) continue;
    const { file, range, department: owner } = element.provenance;
    if (owner !== department?.key) continue;
    starts.set(file, Math.min(starts.get(file) ?? Number.POSITIVE_INFINITY, range.start.line));
  }
  return [...starts].map(([file, line]) => ({ file, from: 2 * line - 1, to: 2 * line - 1 }));
}

/**
 * What the file's proposal is about. Two proposals that write to the same place would conflict, and a document goes
 * behind its process or behind its system as a whole, also when it is about a module.
 */
function aboutOf(row: WordImportRow, model: CompanyModel): Group["about"] {
  if (!("replace" in row)) {
    return row.system === undefined ? (row.process ?? row.department) : systemOf(model, row.system);
  }
  const document = existing(model, row.replace);
  for (const target of document?.describes ?? []) {
    const element = document && describedTarget(model, document, target);
    if (element?.kind === "process") return element.key;
    if (element?.kind === "system" || element?.kind === "module")
      return systemOf(model, element.key);
  }
  return document?.department;
}

function existing(model: CompanyModel, key: DocumentKey): ModelDocument | undefined {
  const element = model.elements[key];
  return element?.kind === "document" ? element : undefined;
}

/** The folder the file's document belongs into. */
function folderOf(row: WordImportRow, model: CompanyModel): string {
  if (!("replace" in row)) {
    const { department } = row;
    if (department !== undefined && model.elements[department]?.kind !== "department") {
      throw new ApiProblem("element_not_found", `No department ${department}`, {
        element: department,
      });
    }
    return documentFolder(department === undefined ? {} : { department });
  }
  return documentFolder(requireDocument(row.replace, model));
}

function requireDocument(key: DocumentKey, model: CompanyModel): ModelDocument {
  const document = existing(model, key);
  if (document !== undefined) return document;
  throw new ApiProblem("element_not_found", `No document ${key}`, { element: key });
}

/** A department may have an id that Windows takes for a device (`con`): then no file can be written there at all. */
function requireWritable(path: string): void {
  if (isPortableWorkspacePath(path) && isSafeWorkspacePath(path)) return;
  const details: InvalidChangesDetails = { reason: "unsafe-path", path };
  throw new ApiProblem("invalid_changes", `No file can be written at ${path}`, details);
}

/** The operation a file becomes and where its text goes; `content`: the text that is there now. */
function documentOf(
  row: WordImportRow,
  model: CompanyModel,
  names: FreeNames,
): { operation: EditOperation; path: string; content?: string | undefined } {
  if ("replace" in row) {
    const document = requireDocument(row.replace, model);
    const own = ownText(model, document);
    const path =
      own ??
      names.choose(document.name, {
        department: document.department,
        kind: document.documentKind ?? "work_instruction",
        key: document.key,
      }).path;
    return {
      // It changes nothing where the text keeps its place: it says which document the new text belongs to.
      operation: { op: "setDocumentField", document: document.key, file: path },
      path,
      content: own === undefined ? undefined : document.content,
    };
  }
  const { department, name, kind, process, step, system } = row;
  const { id, path } = names.choose(name, { department, kind });
  const describes: AddDocument["describes"] =
    process !== undefined
      ? [{ target: process, ...(step === undefined ? {} : { step }) }]
      : system !== undefined
        ? [{ target: system }]
        : undefined;
  return {
    operation: {
      op: "addDocument",
      ...(department === undefined ? {} : { department }),
      name,
      id,
      kind,
      file: path,
      ...(describes === undefined ? {} : { describes }),
    },
    path,
  };
}

/** The document's text file, when it is its own: in its folder and named by no other document. */
function ownText(model: CompanyModel, document: ModelDocument): string | undefined {
  const { file } = document;
  if (file === undefined || !file.startsWith(documentFolder(document)) || !isDocumentPath(file)) {
    return undefined;
  }
  const shared = elementsOfKind(model, "document").some(
    (other) => other.key !== document.key && other.file === file,
  );
  return shared ? undefined : file;
}

/** The folder of a kind of document below its department's folder or `catalog/`, as the example workspace has it. */
const FOLDERS: Readonly<Record<Locale, Readonly<Record<DocumentKind, string>>>> = {
  de: { work_instruction: "anleitungen", test_case: "testfaelle", system_guide: "anleitungen" },
  en: { work_instruction: "instructions", test_case: "test-cases", system_guide: "guides" },
};

/**
 * Ids and file names that neither the target nor an open proposal for it has. An id and its file get the same number,
 * so that one is found by the other.
 */
class FreeNames {
  private readonly keys: Set<string>;
  private readonly paths: readonly string[];
  private readonly files: Set<string>;
  private readonly locale: Locale;

  constructor(compiled: CompiledFiles, open: readonly OpenDocument[], locale: Locale) {
    this.paths = workspacePaths(compiled);
    this.locale = locale;
    this.keys = new Set([
      ...elementsOfKind(compiled.result.model, "document").map(({ key }) => key),
      ...open.map(({ document }) => document),
    ]);
    this.files = new Set(
      [
        ...this.paths,
        // Also a text a document names and the workspace lacks: it would become the text of both.
        ...elementsOfKind(compiled.result.model, "document").flatMap(({ file }) => file ?? []),
        ...open.flatMap(({ file }) => file ?? []),
      ].map((path) => path.toLowerCase()),
    );
  }

  choose(
    name: string,
    document: {
      readonly department?: OrgKey | undefined;
      readonly kind: DocumentKind;
      /** Of a document that is already there and gets a file. */
      readonly key?: DocumentKey;
    },
  ): { id: string; path: string } {
    const { department, kind } = document;
    const isTaken = (key: DocumentKey) => key !== document.key && this.keys.has(key);
    const folder = this.spelled(
      `${documentFolder(department === undefined ? {} : { department })}${FOLDERS[this.locale][kind]}/`,
    );
    const fileOf = (id: string) => `${id.toLowerCase().replaceAll("_", "-")}.md`;
    const id = suggestId(
      name,
      (candidate) =>
        isTaken(documentKey(department, candidate)) ||
        this.files.has(`${folder}${fileOf(candidate)}`.toLowerCase()) ||
        // Only the name: a folder that cannot be written to would refuse every one (`requireWritable`).
        !isPortablePathSegment(fileOf(candidate)),
      "document",
    );
    const path = `${folder}${fileOf(id)}`;
    this.keys.add(documentKey(department, id));
    this.files.add(path.toLowerCase());
    return { id, path };
  }

  /** The folder as the workspace writes it already: Windows has no second one in other letter case. */
  private spelled(folder: string): string {
    const lower = folder.toLowerCase();
    const known = this.paths.find((path) => path.toLowerCase().startsWith(lower));
    return known === undefined ? folder : known.slice(0, folder.length);
  }
}

/** Characters of a title (`ProposalTitle`). */
const TITLE_LENGTH = 120;

function titleOf(about: Group["about"], model: CompanyModel, locale: Locale): string {
  const texts = getResources(locale, "ui").wordImport.proposal;
  if (about === undefined) return texts.systems;
  const element = model.elements[about];
  const template = about.startsWith("process:")
    ? texts.process
    : about.startsWith("org:")
      ? texts.department
      : texts.system;
  const name = [...(element?.name ?? about).replaceAll(/\s+/g, " ")];
  const room = TITLE_LENGTH - template.replace("{{name}}", "").length;
  const fitting = name.join("").length <= room ? name.join("") : cut(name, room);
  return template.replace("{{name}}", () => fitting);
}

/** The first characters with "…", none of them cut in half. */
function cut(characters: readonly string[], length: number): string {
  let text = "";
  for (const character of characters) {
    if (text.length + character.length > length - 1) break;
    text += character;
  }
  return `${text.trimEnd()}…`;
}

/** A UUID (version 8, RFC 9562) of the first bits of a digest. */
function uuidOf(digest: string): string {
  const hex = `${digest.slice(0, 12)}8${digest.slice(13, 16)}8${digest.slice(17, 32)}`;
  return [8, 4, 4, 4, 12]
    .reduce<{ parts: string[]; at: number }>(
      ({ parts, at }, length) => ({
        parts: [...parts, hex.slice(at, at + length)],
        at: at + length,
      }),
      { parts: [], at: 0 },
    )
    .parts.join("-");
}
