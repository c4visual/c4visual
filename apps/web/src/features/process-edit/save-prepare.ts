/**
 * What a save of the process editor writes, worked out before anything is sent
 * (web-process-editor-save): the working copy with the `.bpmn` as the save writes it, compiled in
 * a working-copy worker of its own (`createWorkingCopyClient`, stopped afterwards), so the page's
 * working copy stays as the user left it; then the links the drawing orphaned (`orphanedLinks` of
 * live-findings.ts, the save bar's `removedLinks` on the files the save writes) are removed there
 * (`orphanOperations`, `applyOperations` in that worker), and the result is the save's
 * `FileChanges`, its compile and the gate's findings delta against the loaded commit (ADR-0021).
 * Cancelling the dialog keeps every link: undoing a deleted task on the canvas brings its step
 * back. A new diagram that replaces the one the loaded commit's process names at another path
 * ("Mein neues Diagramm") orphans the links to that diagram's tasks: they are removed
 * too.
 */

import type { FileChanges } from "@c4visual/api-contract";
import { type BpmnDocument, parseBpmn } from "@c4visual/bpmn";
import type { CompileResult } from "@c4visual/engine";
import {
  type CompanyModel,
  type Diagnostic,
  type DiagnosticsDelta,
  type DocumentKey,
  type DocumentList,
  diagnosticsDelta,
  type EditFailure,
  elementsOfKind,
  type FileSet,
  introducesErrors,
  type LastLineAnswer,
  type Process,
  type ProcessKey,
} from "@c4visual/model";
import type { AskedDocument } from "../documents/last-documents";
import { findElement } from "../views/names";
import { createWorkingCopyClient, type WorkerFactory } from "../working-copy/client";
import type { RenderSettings, WorkingCopyResponse } from "../working-copy/worker/protocol";
import { type OrphanedLinks, orphanCount, orphanedLinks } from "./live-findings";
import { orphanOperations, processFileChanges } from "./save";

export interface ProcessSaveInput {
  readonly process: ProcessKey;
  readonly bpmnFile: string;
  /** What the person decided for the documents a preparation asked about. */
  readonly answer?: LastLineAnswer | undefined;
  /** The loaded commit's files. */
  readonly loaded: FileSet;
  /** The working copy's files: the loaded ones with every applied link change. */
  readonly working: FileSet;
  /** The loaded commit's documents: the save compiles with them, as the server's gate does. */
  readonly documents?: DocumentList | undefined;
  /** The drawing (`saveXML`) when it changed; `undefined` saves the loaded `.bpmn` unchanged. */
  readonly drawing: string | undefined;
  /**
   * A new diagram's template (web-process-new-diagram): the `.bpmn` the drawing started from,
   * for a process the loaded commit has no `.bpmn` for. The save writes the file new.
   */
  readonly template?: string;
  readonly drawingGenerated?: true;
  /** The loaded commit's compile: the gate's base side. */
  readonly base: { readonly model: CompanyModel; readonly diagnostics: readonly Diagnostic[] };
  readonly render: RenderSettings;
  /** Tests: the worker to use (default: the module worker, or the main thread without `Worker`). */
  readonly factory?: WorkerFactory;
}

/** The save, ready to send. */
export interface PreparedProcessSave {
  readonly kind: "ready";
  /** The files as the save leaves them (the working copy, the `.bpmn`, orphans removed). */
  readonly files: FileSet;
  readonly changes: FileChanges;
  readonly result: CompileResult;
  /** The links removed because the drawing lost their BPMN element. */
  readonly orphans: OrphanedLinks;
  /** The process before they were removed, with its model: what the dialog says they linked. */
  readonly orphaned: { readonly process?: Process; readonly model: CompanyModel };
  /** The process as loaded and as saved, and their parsed `.bpmn` (new: the template). */
  readonly before: { readonly process?: Process; readonly document?: BpmnDocument };
  readonly after: { readonly process?: Process; readonly document?: BpmnDocument };
  /** True when the save rewrites the `.bpmn` (ADR-0025), or writes a new one. */
  readonly drawingChanged: boolean;
  /** True when the save writes a new `.bpmn` (a new diagram, web-process-new-diagram). */
  readonly drawingCreated: boolean;
  readonly drawingGenerated?: true;
  readonly delta: DiagnosticsDelta;
  /** The "no new errors" gate refuses (the server checks again). */
  readonly blocked: boolean;
}

/** The orphans could not be removed: a planner refused (e.g. a file with a syntax error). */
export interface RefusedProcessSave {
  readonly kind: "refused";
  readonly failure: EditFailure;
}

/** Documents lose their last `describes` line with a step the drawing lost: the dialog asks first (#562). */
export interface AskingProcessSave {
  readonly kind: "asks";
  readonly documents: readonly AskedDocument[];
}

export type ProcessSavePreparation = PreparedProcessSave | RefusedProcessSave | AskingProcessSave;

async function documentOf(xml: string | undefined): Promise<BpmnDocument | undefined> {
  if (xml === undefined) return undefined;
  const parsed = await parseBpmn(xml);
  return parsed.ok ? parsed.document : undefined;
}

function processIn(model: CompanyModel, key: ProcessKey): Process | undefined {
  const element = findElement(model, key);
  return element?.kind === "process" ? element : undefined;
}

/** Works out the save (see the module comment). Rejects when the worker fails. */
export async function prepareProcessSave(input: ProcessSaveInput): Promise<ProcessSavePreparation> {
  const { process, bpmnFile, loaded } = input;
  const files = new Map(input.working);
  const loadedXml = loaded.get(bpmnFile);
  // What the drawing started from: the loaded `.bpmn`, else a new diagram's template.
  const startXml = loadedXml ?? input.template;
  const xml = input.drawing ?? startXml;
  if (xml !== undefined) files.set(bpmnFile, xml);

  const client = createWorkingCopyClient(input.factory);
  try {
    const answers: WorkingCopyResponse[] = [];
    let notify: (() => void) | undefined;
    client.subscribe((response) => {
      answers.push(response);
      notify?.();
    });
    const version = client.load(files, input.render, input.documents);
    const compiled = await new Promise<CompileResult>((resolve, reject) => {
      const check = () => {
        for (const answer of answers) {
          if (answer.version !== version) continue;
          if (answer.type === "compiled") resolve(answer.result);
          else if (answer.type === "error") reject(new Error(answer.message));
        }
      };
      notify = check;
      check();
    });
    notify = undefined;

    const beforeProcess = processIn(input.base.model, process);
    // The drawing the loaded links point into: the process's own `.bpmn` as loaded, which a new
    // diagram at another path replaces; else what the drawing started from.
    const linkedFile = beforeProcess?.bpmnFile;
    const linkedXml =
      linkedFile === undefined || linkedFile === bpmnFile ? startXml : loaded.get(linkedFile);
    const [beforeDocument, afterDocument, linkedDocument] = await Promise.all([
      documentOf(startXml),
      documentOf(xml),
      linkedXml === startXml ? undefined : documentOf(linkedXml),
    ]);
    const drawnProcess = processIn(compiled.model, process);
    const orphans = orphanedLinks(
      { process: beforeProcess, document: linkedDocument ?? beforeDocument },
      {
        process: drawnProcess,
        document: afterDocument,
        documents: elementsOfKind(compiled.model, "document"),
      },
    );
    let result = compiled;
    let deleted: readonly string[] = [];
    if (orphanCount(orphans) > 0) {
      const given = input.answer ?? {};
      let answer = await client.apply(orphanOperations(process, orphans, given));
      // One refusal names the documents of one step only: the rest is found by answering for those, so that the
      // dialog asks everything at once. What is worked out then is thrown away.
      const asked: DocumentKey[] = [];
      while (answer.type === "refused" && answer.failure.reason === "documents_unanswered") {
        const more = (answer.failure.params.documents as readonly DocumentKey[]).filter(
          (key) => !asked.includes(key),
        );
        if (more.length === 0) break;
        asked.push(...more);
        const keepDocuments = [...(given.keepDocuments ?? []), ...asked];
        answer = await client.apply(
          orphanOperations(process, orphans, { ...given, keepDocuments }),
        );
      }
      if (asked.length > 0) {
        return {
          kind: "asks",
          documents: asked.map((key) => ({
            key,
            name: findElement(compiled.model, key)?.name ?? key,
          })),
        };
      }
      if (answer.type === "refused") return { kind: "refused", failure: answer.failure };
      if (answer.type !== "applied") {
        throw new Error(answer.type === "error" ? answer.message : "dropped");
      }
      result = answer.result;
      deleted = answer.deleted;
    }
    const saved = client.files();
    const delta = diagnosticsDelta(input.base.diagnostics, result.diagnostics, {});
    const afterProcess = processIn(result.model, process);
    return {
      kind: "ready",
      files: saved,
      changes: processFileChanges(loaded, saved, deleted),
      result,
      orphans,
      orphaned: {
        ...(drawnProcess === undefined ? {} : { process: drawnProcess }),
        model: compiled.model,
      },
      before: {
        ...(beforeProcess === undefined ? {} : { process: beforeProcess }),
        ...(beforeDocument === undefined ? {} : { document: beforeDocument }),
      },
      after: {
        ...(afterProcess === undefined ? {} : { process: afterProcess }),
        ...(afterDocument === undefined ? {} : { document: afterDocument }),
      },
      ...(input.drawingGenerated === true ? { drawingGenerated: true as const } : {}),
      drawingChanged: xml !== loadedXml,
      drawingCreated: loadedXml === undefined && xml !== undefined,
      delta,
      blocked: introducesErrors(delta),
    };
  } finally {
    client.terminate();
  }
}
