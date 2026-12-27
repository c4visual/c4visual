import { randomUUID } from "node:crypto";
import type {
  InvalidChangesDetails,
  ProposalBehindDetails,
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
  documentFolder,
  type EditOperation,
  elementsOfKind,
  isPortablePathSegment,
  isPortableWorkspacePath,
  isSafeWorkspacePath,
  type ModelDocument,
  type OrgKey,
  suggestId,
} from "@c4visual/model";
import { type GitWorkspace, type Signature, toStoredText } from "@c4visual/workspace";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Database } from "../db/client.ts";
import { proposalEvents, proposalOperations, proposals } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { workspacePaths } from "../model/documents.ts";
import type { CompiledFiles } from "../model/model-service.ts";
import { documentKey, type OpenDocument, openDocuments } from "../proposals/proposed-documents.ts";
import {
  appendOperations,
  authorizePlan,
  type EditActing,
  type EditDependencies,
  planEdits,
  proposeOperations,
} from "../write/edits.ts";
import { requireGate } from "../write/gate.ts";
import { runSteps } from "../write/steps.ts";
import {
  documentOf,
  type Group,
  groupsOf,
  joinedBy,
  type OpenProposal,
  ownText,
  partsOf,
  replacesTextOf,
} from "./groups.ts";
import type { WordImportSave, WordImportService } from "./service.ts";

// The files of a Word import become change proposals (ADR-0049, ADR-0023 update 2026-12-27): one per process, one
// per department for its documents without a process, one per system, so that they merge in any order.
// Each is an operation proposal like a form's, with the texts as its extra changes and the import as its origin.

export interface ProposeWordImportDependencies extends EditDependencies {
  readonly db: Database;
  readonly imports: WordImportService;
  readonly workspace: () => Promise<Pick<GitWorkspace, "listFiles">>;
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
    const { target } = input;
    const head = await deps.proposals.targetHeadFor(target, input.base);
    const compiled = await deps.models.readCompiled(head);
    const base = { compiled, rewritten: await rewrittenFiles(deps, head, compiled) };
    const earlier = await earlierProposals(deps, input, known);
    const proposed = new Set(earlier.flatMap(({ files }) => files));
    if (proposed.size > 0) await save.done([...proposed]);
    const unchanged: string[] = [];
    const open = await siblings(deps.db, input, head);
    const groups = groupsOf(
      input.files.filter(({ file }) => !proposed.has(file)),
      base,
    ).flatMap((group) => partsOf(group, open, base));
    const steps = await runSteps(
      groups,
      (group) =>
        deps.imports.choosing.run(target, () =>
          proposeGroup(deps, input, save, group, base.rewritten, (file) => unchanged.push(file)),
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
  rewritten: ReadonlySet<string>,
  isUnchanged: (file: string) => void,
): Promise<SaveWordImportResponse["proposals"][number] | undefined> {
  const { principal, transport, target, locale } = input;
  // Read anew for each group: proposals are merged while an import is saved.
  const head = await deps.proposals.targetHeadFor(target, input.base);
  const compiled = await deps.models.readCompiled(head);
  const { model } = compiled.result;
  // First of all, before a name is chosen or a picture enters the store.
  const folders = [...new Set(group.rows.map((row) => folderOf(row, model)))];
  const paths = folders.map((folder) => `${folder}x.md`).sort();
  authorizePlan(principal, { action: "propose", target }, { paths }, transport, []);
  for (const path of paths) requireWritable(path);
  const folderLocale = (await deps.workspaceLocale()) ?? "de";
  const title = titleOf(group.about, model, locale);

  /** What the files change on the target, or on the open proposal, as the documents are there. */
  const prepare = async (there: CompiledFiles) => {
    const names = new FreeNames(
      [compiled, there],
      await openDocuments(deps.db, target),
      folderLocale,
    );
    const planned = group.rows.map((row) => ({
      row,
      ...plannedDocument(row, there.result.model, names),
    }));
    const texts = new Map(
      (await save.take(group.rows.map(({ file }) => file))).map((file) => [file.id, file]),
    );
    const changed = planned.filter(({ row, content }) => {
      const { markdown } = texts.get(row.file) as WordImportFileText;
      return content === undefined || contentIdOf(toStoredText(markdown)) !== content;
    });
    return {
      files: changed.map(({ row }) => row.file),
      same: planned.filter((item) => !changed.includes(item)).map(({ row }) => row.file),
      // Each goes directly behind its process or system, so the last one goes first.
      operations: changed.map(({ operation }) => operation).reverse(),
      extraChanges: {
        upsert: changed.map(({ row, path }) => ({
          path,
          content: toStoredText((texts.get(row.file) as WordImportFileText).markdown),
        })),
        delete: [],
      },
    };
  };
  const write = async (sibling?: Sibling) => {
    const { files, same, operations, extraChanges } = await prepare(
      sibling === undefined ? compiled : await deps.models.readCompiled(sibling.expectedHead),
    );
    if (files.length === 0) return { same, files };
    const request = requestOf(files);
    const change = { principal, transport, author: input.author, operations, extraChanges };
    const proposal =
      sibling === undefined
        ? await proposeOperations(deps, {
            ...change,
            target,
            base: head,
            title,
            origin: "import",
            originRef: input.id,
            request,
          })
        : await appendOperations(deps, {
            ...change,
            number: sibling.number,
            expectedHead: sibling.expectedHead,
            message: title,
            request: request.hash,
          });
    return { same, files, proposal };
  };
  /** Refuses files that the target would not take either: then it does not help to bring a proposal up to date with it. */
  const requireFitsTarget = async () => {
    const { operations, extraChanges } = await prepare(compiled);
    requireGate((await planEdits(deps.models, head, operations, extraChanges)).gate);
  };

  // Files that were corrected and sent later join the proposal that is there already for their place.
  const open = await siblings(deps.db, input, head);
  const joined = joinedBy(group, open, { compiled, rewritten });
  let sibling = joined === undefined ? undefined : open[joined];
  if (sibling !== undefined && !sibling.isCurrent) {
    const there = await deps.models.readCompiled(sibling.expectedHead);
    if (replacesNewerText(group, sibling, model, there.result.model)) {
      await requireFitsTarget();
      sibling = await broughtUpToDate(deps, input, sibling, head);
    }
  }
  const { same, files, proposal } = await write(sibling).catch(async (error: unknown) => {
    if (sibling === undefined || sibling.isCurrent || !mayBeNewer(error)) throw error;
    await requireFitsTarget().catch(() => {
      throw error;
    });
    return write(await broughtUpToDate(deps, input, sibling, head));
  });
  await save.done([...files, ...same]);
  for (const file of same) isUnchanged(file);
  return proposal && { number: proposal.number, title: proposal.title, files };
}

/**
 * Whether a file replaces a text that the target has gained or changed since the proposal was up to date. Not one that the
 * proposal replaces itself: there the two have met already, and a person decides at the merge.
 */
function replacesNewerText(
  { rows }: Group,
  { operations }: Sibling,
  target: CompanyModel,
  proposal: CompanyModel,
): boolean {
  return rows.some((row) => {
    if (!("replace" in row) || replacesTextOf(row, operations)) return false;
    const now = documentOf(target, row.replace);
    const then = documentOf(proposal, row.replace);
    return now?.file !== then?.file || now?.content !== then?.content;
  });
}

/** An open proposal of the import that a group joins. */
interface Sibling extends OpenProposal {
  readonly number: number;
  readonly expectedHead: string;
}

/** Whether a proposal may refuse a file only because it lacks what the target has gained since. */
function mayBeNewer(error: unknown): boolean {
  return (
    error instanceof ApiProblem &&
    ["invalid_edit", "element_not_found", "compile_errors"].includes(error.code)
  );
}

/**
 * The proposal with everything the target has gained since, as its „Aktualisieren“ does it.
 *
 * @throws ApiProblem as `ProposalService.refresh`; where a person has to do it, with `ProposalBehindDetails`
 */
async function broughtUpToDate(
  deps: ProposeWordImportDependencies,
  { principal, transport, author }: ProposeWordImportInput,
  sibling: Sibling,
  targetHead: string,
): Promise<Sibling> {
  const { number, expectedHead } = sibling;
  try {
    const { commit } = await deps.proposals.refresh({
      principal,
      transport,
      author,
      number,
      expectedHead,
      expectedTargetHead: targetHead,
    });
    return { ...sibling, expectedHead: commit, isCurrent: true };
  } catch (error) {
    const needsPerson =
      error instanceof ApiProblem &&
      (error.code === "merge_conflict" || error.code === "compile_errors");
    if (!needsPerson) throw error;
    const details: ProposalBehindDetails = { ...(error.details as object), proposal: number };
    throw new ApiProblem(error.code, `#${number} must be brought up to date first`, details);
  }
}

/** What the request of a proposal says of its files, and how it is read again. */
const REQUEST_PREFIX = "word-import ";

/** Names the files in the request of their proposal, or of their commit to it, which is stored with that. */
function requestOf(files: readonly string[]): { id: string; hash: string } {
  return { id: randomUUID(), hash: `${REQUEST_PREFIX}${[...files].sort().join(" ")}` };
}

/** The open proposals of the same import, at their heads, in the order they were made; `targetHead`: where the target is. */
async function siblings(
  db: Database,
  { id, target, principal }: Pick<ProposeWordImportInput, "id" | "target" | "principal">,
  targetHead: string,
): Promise<Sibling[]> {
  const rows = await db
    .select({
      number: proposals.number,
      expectedHead: proposals.headCommit,
      base: proposals.baseCommit,
      operations: proposalOperations.operations,
    })
    .from(proposals)
    .innerJoin(proposalOperations, eq(proposalOperations.number, proposals.number))
    .where(
      and(
        eq(proposals.status, "open"),
        eq(proposals.targetRef, target),
        eq(proposals.createdBy, principal.userId),
        eq(proposals.origin, "import"),
        eq(proposals.originRef, id),
      ),
    )
    .orderBy(proposals.number, proposalOperations.id);
  const found = new Map<number, Sibling>();
  for (const { number, expectedHead, base, operations } of rows) {
    const before = found.get(number)?.operations ?? [];
    found.set(number, {
      number,
      expectedHead,
      isCurrent: base === targetHead,
      operations: [...before, ...operations],
    });
  }
  return [...found.values()];
}

/** The files whose stored bytes are not the text the app reads and would write (`GroupingBase.rewritten`). */
async function rewrittenFiles(
  { workspace }: Pick<ProposeWordImportDependencies, "workspace">,
  head: string,
  { files }: CompiledFiles,
): Promise<ReadonlySet<string>> {
  const stored = await (await workspace()).listFiles(head);
  return new Set(
    stored
      .filter(({ path, size }) => {
        const text = path.endsWith(".c4v") ? files.get(path) : undefined;
        return text !== undefined && Buffer.byteLength(text) !== size;
      })
      .map(({ path }) => path),
  );
}

/**
 * The proposals for this target that hold files of this import which are still in it: the server stopped between the two.
 * They are not proposed again, whatever other files the person sends with them now.
 */
async function earlierProposals(
  deps: Pick<ProposeWordImportDependencies, "db" | "proposals">,
  input: Pick<ProposeWordImportInput, "id" | "target" | "principal">,
  known: ReadonlySet<string>,
): Promise<SaveWordImportResponse["proposals"]> {
  return (await proposalsOfImport(deps, input)).flatMap(({ files, ...proposal }) => {
    const still = files.filter((file) => known.has(file));
    return still.length === 0 ? [] : [{ ...proposal, files: still }];
  });
}

/**
 * The person's open and merged proposals of an import, for one target or all, with the files each holds: from the
 * proposals' own records, so also when nothing is left of the import.
 */
export async function proposalsOfImport(
  { db, proposals: service }: Pick<ProposeWordImportDependencies, "db" | "proposals">,
  {
    id,
    target,
    principal,
  }: Pick<ProposeWordImportInput, "id" | "principal"> & { readonly target?: string },
): Promise<SaveWordImportResponse["proposals"]> {
  // First of all the writes whose branch moved and whose records are missing get those.
  await service.refLabels();
  const rows = await db
    .select({
      number: proposals.number,
      title: proposals.title,
      type: proposalEvents.type,
      created: proposals.requestHash,
      data: proposalEvents.data,
    })
    .from(proposals)
    .innerJoin(
      proposalEvents,
      and(
        eq(proposalEvents.number, proposals.number),
        inArray(proposalEvents.type, ["created", "committed"]),
      ),
    )
    .where(
      and(
        inArray(proposals.status, ["open", "merged"]),
        target === undefined ? undefined : eq(proposals.targetRef, target),
        eq(proposals.createdBy, principal.userId),
        eq(proposals.origin, "import"),
        eq(proposals.originRef, id),
      ),
    )
    .orderBy(proposals.number, proposalEvents.id);
  const found = new Map<number, SaveWordImportResponse["proposals"][number]>();
  for (const { number, title, type, created, data } of rows) {
    const request = type === "created" ? created : data.request;
    if (typeof request !== "string" || !request.startsWith(REQUEST_PREFIX)) continue;
    const files = request.slice(REQUEST_PREFIX.length).split(" ");
    found.set(number, { number, title, files: [...(found.get(number)?.files ?? []), ...files] });
  }
  return [...found.values()];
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
  const document = documentOf(model, key);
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
function plannedDocument(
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

/** The folder of a kind of document below its department's folder or `catalog/`, as the example workspace has it. */
const FOLDERS: Readonly<Record<Locale, Readonly<Record<DocumentKind, string>>>> = {
  de: { work_instruction: "anleitungen", test_case: "testfaelle", system_guide: "anleitungen" },
  en: { work_instruction: "instructions", test_case: "test-cases", system_guide: "guides" },
};

/**
 * Ids and file names that are free on the target, in the proposal the files join and in every open proposal for the
 * target. An id and its file get the same number, so that one is found by the other.
 */
class FreeNames {
  private readonly keys: Set<string>;
  private readonly paths: readonly string[];
  private readonly files: Set<string>;
  private readonly locale: Locale;

  constructor(on: readonly CompiledFiles[], open: readonly OpenDocument[], locale: Locale) {
    const documents = on.flatMap(({ result }) => elementsOfKind(result.model, "document"));
    this.paths = on.flatMap(workspacePaths);
    this.locale = locale;
    this.keys = new Set([
      ...documents.map(({ key }) => key),
      ...open.map(({ document }) => document),
    ]);
    this.files = new Set(
      [
        ...this.paths,
        // Also a text a document names and the workspace lacks: it would become the text of both.
        ...documents.flatMap(({ file }) => file ?? []),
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
