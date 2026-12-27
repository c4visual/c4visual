import { randomUUID } from "node:crypto";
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
  proposeOperations,
} from "../write/edits.ts";
import { runSteps } from "../write/steps.ts";
import {
  documentOf,
  type Group,
  type GroupingBase,
  groupsOf,
  ownText,
  writesBeside,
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
    const earlier = await earlierProposals(deps.db, input, known);
    const proposed = new Set(earlier.flatMap(({ files }) => files));
    if (proposed.size > 0) await save.done([...proposed]);
    const unchanged: string[] = [];
    const steps = await runSteps(
      groupsOf(
        input.files.filter(({ file }) => !proposed.has(file)),
        base,
      ),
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
  const planned = group.rows.map((row) => ({ row, ...plannedDocument(row, model, names) }));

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
    const change = {
      principal,
      transport,
      author: input.author,
      // Each goes directly behind its process or system, so the last one goes first.
      operations: changed.map(({ operation }) => operation).reverse(),
      extraChanges: {
        upsert: changed.map(({ row, path }) => ({
          path,
          content: (texts.get(row.file) as WordImportFileText).markdown,
        })),
        delete: [],
      },
    };
    const title = titleOf(group.about, model, locale);
    // Files that were corrected and sent later join the proposal that is there already for their place.
    const sibling = await siblingOf(deps.db, input, group, { compiled, rewritten });
    const proposal =
      sibling === undefined
        ? await proposeOperations(deps, {
            ...change,
            target,
            base: head,
            title,
            origin: "import",
            originRef: input.id,
            request: requestOf(files),
          })
        : await appendOperations(deps, { ...change, ...sibling, message: title });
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
function requestOf(files: readonly string[]): { id: string; hash: string } {
  return { id: randomUUID(), hash: `${REQUEST_PREFIX}${[...files].sort().join(" ")}` };
}

/** The open proposal of the same import that writes to the group's place, at its head. */
async function siblingOf(
  db: Database,
  { id, target, principal }: Pick<ProposeWordImportInput, "id" | "target" | "principal">,
  group: Group,
  base: GroupingBase,
): Promise<{ readonly number: number; readonly expectedHead: string } | undefined> {
  const rows = await db
    .select({
      number: proposals.number,
      expectedHead: proposals.headCommit,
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
  const found = rows.find(({ operations }) => writesBeside(group, operations, base));
  return found === undefined
    ? undefined
    : { number: found.number, expectedHead: found.expectedHead };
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
 * The proposals for this target this import has made already whose files are still in it: the server stopped between the
 * two. They are not proposed again, whatever other files the person sends with them now.
 */
async function earlierProposals(
  db: Database,
  { id, target, principal }: Pick<ProposeWordImportInput, "id" | "target" | "principal">,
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
        inArray(proposals.status, ["open", "merged"]),
        eq(proposals.targetRef, target),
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
