import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type DemoLanguage, DocumentKeySchema } from "@c4visual/api-contract";
import { contentIdOf, documentFacts, isDocumentPath } from "@c4visual/model";
import { z } from "zod";
import type { Database } from "../db/client.ts";
import { documentConfirmations } from "../db/schema.ts";
import { demoWordOf, isDemoWord } from "../documents/demo-word.ts";
import type { TextRecordStore } from "../documents/text-records.ts";
import type { ModelService } from "../model/model-service.ts";
import { type DemoStep, type InOtherLanguage, readDemoLayer } from "./demo-layer.ts";
import { readDemoTranslation } from "./demo-texts.ts";
import type { DemoLog } from "./load-demo.ts";

// The demo company's approvals (#853, ADR-0049 update 2026-12-30): some of its texts are approved by their department, so that somebody who looks at the demo sees
// what an approval looks like. No person gave them: the name says „(Beispielunternehmen)“, no account and no right comes with them. Only a load onto an empty
// repository writes them, never the demo beside real data, whose company has approvals of its own.

const DemoApprovals = z.array(
  z.strictObject({
    document: DocumentKeySchema,
    /** Its text in the demo company, so that nobody has to compile it to know what was approved. */
    file: z.string().min(1),
    /** The name of the department that owns it. */
    department: z.string().min(1),
  }),
);

/** One approval as it is stored. */
export interface DemoApproval {
  readonly document: z.infer<typeof DocumentKeySchema>;
  readonly content: string;
  readonly personName: string;
}

/**
 * The approvals of the layer in `dir`, for the texts its last commit onto `main` has. A layer without `approvals.json` has none.
 *
 * @throws Error for a list that names a file the demo company does not have (a broken install)
 */
export async function readDemoApprovals(
  dir: string,
  other?: InOtherLanguage,
): Promise<readonly DemoApproval[]> {
  const json = await readFile(join(resolve(dir), "approvals.json"), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );
  if (json === undefined) return [];
  const files = mainFiles(await readDemoLayer(dir, other));
  // The list names the department by its German name, as every text of the source.
  const translation = other && (await readDemoTranslation(dir, other.language));
  const nameOf = (department: string) => translation?.texts.get(department)?.text ?? department;
  return DemoApprovals.parse(JSON.parse(json)).map(({ document, file, department }) => {
    const text = files?.get(file);
    if (text === undefined) throw new Error(`The demo company has no file ${file}`);
    return {
      document,
      content: contentIdOf(text),
      personName: demoWordOf(nameOf(department), other?.language),
    };
  });
}

const mainFiles = (steps: readonly DemoStep[]) =>
  steps
    .flatMap((step) => (step.kind === "commit" && step.ref === "main" ? [step.files] : []))
    .at(-1);

export interface DemoApprovalDependencies {
  readonly models: Pick<ModelService, "readCompiled">;
  readonly records: Pick<TextRecordStore, "confirm">;
}

/**
 * Stores them for `commit`, the head of `main` the load has just made, as „Gilt weiterhin“ stores a person's word. There is no entry in the audit log beside that of
 * the load: nobody confirmed anything. The demo company stands whatever happens here.
 */
export async function loadDemoApprovals(
  { models, records }: DemoApprovalDependencies,
  approvals: readonly DemoApproval[],
  commit: string,
  log: DemoLog,
): Promise<void> {
  if (approvals.length === 0) return;
  const { result } = await models.readCompiled(commit);
  const { elements } = result.model;
  for (const { document: key, content, personName } of approvals) {
    const document = Object.hasOwn(elements, key) ? elements[key] : undefined;
    if (document?.kind !== "document" || document.content !== content) {
      log.error({ document: key }, "demo approval not loaded: the demo company has another text");
      continue;
    }
    const facts = documentFacts(result.model, result.stepSequences, document);
    await records.confirm(
      {
        document: key,
        content,
        commit,
        state: "approved",
        personId: null,
        personName,
        at: new Date(),
        facts,
      },
      async () => {},
    );
  }
  log.info({ commit, approvals: approvals.length }, "demo approvals");
}

/** The content ids of all texts the layer in `dir` brings, on any of its refs. */
export async function readDemoTexts(
  dir: string,
  other?: InOtherLanguage,
): Promise<ReadonlySet<string>> {
  const texts = (await readDemoLayer(dir, other)).flatMap((step) =>
    step.kind === "commit" ? [...step.files].filter(([path]) => isDocumentPath(path)) : [],
  );
  return new Set(texts.map(([, text]) => contentIdOf(text)));
}

/**
 * Whether the database holds no confirmation but the demo company's own. They are told by what they carry: no person, the name with „(Beispielunternehmen)“ in the demo's own `language`, for one
 * of its `texts` and on one of its `commits`. Not by the list of this image: another release may approve other texts, and a public demo that did nothing but
 * upgrade has to start. What a person confirmed has their id, or their name once the account is gone.
 */
export async function holdsOnlyDemoApprovals(
  db: Database,
  texts: ReadonlySet<string>,
  commits: ReadonlySet<string>,
  language: DemoLanguage = "de",
): Promise<boolean> {
  const { content, commit, state, personId, personName } = documentConfirmations;
  const rows = await db
    .selectDistinct({ content, commit, state, personId, personName })
    .from(documentConfirmations);
  return rows.every(
    (row) =>
      isDemoWord(row, language) &&
      row.state === "approved" &&
      texts.has(row.content) &&
      commits.has(row.commit),
  );
}
