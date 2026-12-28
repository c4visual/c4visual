import { refKind } from "@c4visual/api-contract";
import {
  compareStrings,
  type Diagnostic,
  type ElementKey,
  isElementKey,
  type RenamedKeys,
} from "@c4visual/model";
import { and, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.ts";
import { knowledgeRemovedPages, knowledgeSources } from "../db/schema.ts";
import type { ModelService, ScenarioRename } from "../model/model-service.ts";
import { copyRemoved } from "./removed.ts";
import { rootOf } from "./rows.ts";

// What knowledge sources hang on (ADR-0053 §8): the key of a system or module, in whichever open version has it. A source follows a rename made in the
// app, and one whose element no open version has any more waits for an Expert. Snapshots, proposals and archived scenarios do not
// count: a snapshot stays for ever.

export interface HomelessSource {
  readonly id: string;
  readonly name: string;
  readonly element: string;
  readonly kind: (typeof knowledgeSources.$inferSelect)["kind"];
}

export interface KnowledgePlaces {
  /** The sources whose system or module neither `main` nor a scenario has, by name. */
  readonly homeless: readonly HomelessSource[];
  /** The open versions that have the system or module of a source, `main` first; empty when one of them cannot be read. */
  readonly versions: ReadonlyMap<string, readonly string[]>;
}

const NOWHERE: KnowledgePlaces = { homeless: [], versions: new Map() };

export interface KnowledgeAnchorsDeps {
  readonly db: Database;
  readonly models: Pick<ModelService, "listBranchHeads" | "compiledAside">;
}

/** An error that leaves declarations out: a version of the language nobody knows, or a file that is not to be parsed to its end. */
const isUnread = ({ code, severity }: Diagnostic) =>
  severity === "error" && (code === "C4V-FILE-005" || code.startsWith("C4V-SYN-"));

export class KnowledgeAnchors {
  private readonly deps: KnowledgeAnchorsDeps;
  /** The systems and modules of each head that was looked at; a commit never changes. */
  private readonly known = new Map<string, Promise<ReadonlySet<string> | undefined>>();

  constructor(deps: KnowledgeAnchorsDeps) {
    this.deps = deps;
  }

  /** After a rename on `main`: the sources, who answers for them, and the pages taken out for good. */
  async followOnMain({ renamedKeys }: { readonly renamedKeys: RenamedKeys }): Promise<void> {
    await this.rename(renamedKeys);
  }

  /**
   * After a rename in a scenario: only what no other open version has under the old key. The others still show the source there, and the merge of the
   * scenario brings the rename to `main`.
   */
  async followInScenario({ ref, renamedKeys }: ScenarioRename): Promise<void> {
    const { db } = this.deps;
    const from = Object.keys(renamedKeys).filter((key) => isElementKey(key, "element"));
    if (from.length === 0) return;
    const used = await db
      .selectDistinct({ element: knowledgeSources.element })
      .from(knowledgeSources)
      .where(inArray(knowledgeSources.element, from));
    if (used.length === 0) return;
    const others = await this.places((name) => name !== ref);
    if (others === undefined) return;
    const isFree = (key: string) => !others.some(({ keys }) => keys.has(key));
    const free = used.filter(({ element }) => isFree(element));
    // The system's own key goes along with that of a module, for the pages taken out below it.
    const mine = new Set(free.flatMap(({ element }) => [element, rootOf(element)]));
    await this.rename(
      Object.fromEntries(
        Object.entries(renamedKeys).filter(([key]) => mine.has(key) && isFree(key)),
      ) as RenamedKeys,
    );
  }

  /** Where the systems and modules of the sources are. */
  async look(): Promise<KnowledgePlaces> {
    const { id, name, element, kind } = knowledgeSources;
    const sources = await this.deps.db
      .select({ id, name, element, kind })
      .from(knowledgeSources)
      .where(isNull(knowledgeSources.deletedAt));
    // An install without a source looks at no model.
    if (sources.length === 0) return NOWHERE;
    const places = await this.places(() => true);
    if (places === undefined || places.length === 0) return NOWHERE;
    const versions = new Map(
      sources.map((source) => [
        source.element,
        places.filter(({ keys }) => keys.has(source.element)).map(({ ref }) => ref),
      ]),
    );
    const homeless = sources
      .filter((source) => versions.get(source.element)?.length === 0)
      .sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id));
    return { homeless, versions };
  }

  /** Those of `known` that are still there and hang where they did: a look takes its time, and somebody may have settled one meanwhile. */
  async still(known: readonly HomelessSource[]): Promise<readonly HomelessSource[]> {
    if (known.length === 0) return known;
    const { id, name, element, kind, deletedAt } = knowledgeSources;
    const now = await this.deps.db
      .select({ id, name, element, kind })
      .from(knowledgeSources)
      .where(
        and(
          isNull(deletedAt),
          inArray(
            id,
            known.map((source) => source.id),
          ),
        ),
      );
    return known.flatMap(
      (source) => now.find((row) => row.id === source.id && row.element === source.element) ?? [],
    );
  }

  /**
   * The systems and modules of each open version, `undefined` when one of them is broken: a file nobody can read may have declared the system, and then nobody
   * is told that it is gone. A version that could not be compiled this time fails the look.
   */
  private async places(
    counts: (ref: string) => boolean,
  ): Promise<readonly { readonly ref: string; readonly keys: ReadonlySet<string> }[] | undefined> {
    const heads = (await this.deps.models.listBranchHeads())
      .filter(({ ref }) => {
        const kind = refKind(ref);
        return kind === "main" || kind === "scenario";
      })
      .sort(
        (a, b) =>
          Number(b.ref === "main") - Number(a.ref === "main") || compareStrings(a.ref, b.ref),
      );
    const current = new Set(heads.map(({ head }) => head));
    for (const head of this.known.keys()) if (!current.has(head)) this.known.delete(head);
    const found: { ref: string; keys: ReadonlySet<string> }[] = [];
    // One after the other: a model takes memory.
    for (const { ref, head } of heads) {
      if (!counts(ref)) continue;
      const elements = await this.elementsAt(head);
      if (elements === undefined) return undefined;
      found.push({ ref, keys: elements });
    }
    return found;
  }

  private elementsAt(head: string): Promise<ReadonlySet<string> | undefined> {
    let looking = this.known.get(head);
    if (looking === undefined) {
      looking = this.deps.models.compiledAside(head).then(({ model, diagnostics }) =>
        diagnostics.some(isUnread)
          ? undefined
          : new Set(
              Object.values(model.elements)
                .filter(({ kind }) => kind === "system" || kind === "module")
                .map(({ key }) => key as string),
            ),
      );
      this.known.set(head, looking);
      looking.catch(() => this.known.delete(head));
    }
    return looking;
  }

  private async rename(renamedKeys: RenamedKeys): Promise<void> {
    const pairs = Object.entries(renamedKeys);
    if (pairs.length === 0) return;
    const from = pairs.map(([key]) => key);
    const cases = sql.join(
      pairs.map(([before, after]) => sql`when ${before} then ${after}`),
      sql` `,
    );
    // One statement for each column, so that a swap (`a` → `b`, `b` → `a`) moves nothing twice.
    const renamed = (column: PgColumn): SQL => sql`case ${column} ${cases} else ${column} end`;
    await this.deps.db.transaction(async (tx) => {
      await tx
        .update(knowledgeSources)
        .set({ element: renamed(knowledgeSources.element) })
        .where(
          and(
            inArray(knowledgeSources.element, from),
            // A system has one dictionary. Where another one is already, this one stays behind and waits for the Experts.
            sql`not (${knowledgeSources.kind} = 'dictionary' and exists (select 1 from knowledge_sources o
              where o.kind = 'dictionary' and o.deleted_at is null and o.element = ${renamed(knowledgeSources.element)}
              and o.element <> all(${sql.param(from)}::text[])))`,
          ),
        );
      await tx
        .update(knowledgeSources)
        .set({ responsible: renamed(knowledgeSources.responsible) })
        .where(inArray(knowledgeSources.responsible, from));
      // A module that went to another system, or left one that others still have: what was taken out goes along with it.
      const roots = new Set(
        pairs
          .map(([before, after]) => [rootOf(before), rootOf(after)] as const)
          .filter(
            ([before, after]) => before !== after && renamedKeys[before as ElementKey] !== after,
          )
          .map((pair) => pair.join(" ")),
      );
      for (const pair of [...roots].sort()) {
        const [before, after] = pair.split(" ") as [string, string];
        await copyRemoved(tx, before, after);
      }
      await tx
        .update(knowledgeRemovedPages)
        .set({ root: renamed(knowledgeRemovedPages.root) })
        .where(inArray(knowledgeRemovedPages.root, from));
    });
  }
}
