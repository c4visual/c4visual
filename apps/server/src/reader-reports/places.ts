import type { ReaderReport } from "@c4visual/api-contract";
import type { CompanyModel, ElementKey, Process } from "@c4visual/model";
import { WorkspaceError } from "@c4visual/workspace";
import type { RefHistory } from "../documents/history.ts";
import type { ModelService } from "../model/model-service.ts";
import { elementAt } from "./owner.ts";

// Where a report stands today (ADR-0052 §5). Its row keeps the key and the commit that was read; the renames the app
// recorded since then tell which element that is in the version the report belongs to now.

/** What a report names, as it was read. */
export interface ReadPlace {
  readonly element: string;
  readonly step: string | null;
  readonly commit: string;
}

export interface PlaceToday {
  readonly element: ElementKey;
  readonly gone: ReaderReport["gone"];
  readonly name: string;
  readonly stepName: string | null;
}

export interface PlaceDependencies {
  readonly models: Pick<ModelService, "compiledCommit" | "readFile" | "diagramNodes" | "mergeBase">;
  readonly history: (head: string) => Promise<RefHistory>;
}

/** Places kept in memory; an answer for the same commits never changes. */
const KEPT = 2000;

export class Places {
  private readonly deps: PlaceDependencies;
  private readonly kept = new Map<string, Promise<PlaceToday>>();
  private readonly nodes = new Map<string, Promise<ReadonlyMap<string, string | undefined>>>();

  constructor(deps: PlaceDependencies) {
    this.deps = deps;
  }

  /** The place in the version `head`. Never fails for a commit that cannot be read any more: then the key itself counts. */
  at(head: string, read: ReadPlace): Promise<PlaceToday> {
    const id = `${head} ${read.commit} ${read.element} ${read.step ?? ""}`;
    return keep(this.kept, id, () => this.find(head, read));
  }

  /** The step of a process at `commit`: declared, or a flow node of its drawing; `undefined` when it has none of that id. */
  async stepOf(
    commit: string,
    process: Process,
    step: string,
  ): Promise<{ readonly name: string | null } | undefined> {
    const declared = process.steps.find(({ id }) => id === step);
    if (declared?.name !== undefined) return { name: declared.name };
    const drawn = await this.drawnNodes(commit, process);
    if (declared === undefined && !drawn.has(step)) return undefined;
    return { name: drawn.get(step) ?? null };
  }

  private drawnNodes(commit: string, process: Process) {
    const { bpmnFile } = process;
    if (bpmnFile === undefined) return new Map<string, string | undefined>();
    return keep(this.nodes, `${commit} ${bpmnFile}`, async () => {
      const xml = await this.deps.models.readFile(commit, bpmnFile);
      const nodes = xml === null ? null : await this.deps.models.diagramNodes(xml);
      return new Map((nodes ?? []).map(({ id, name }) => [id, name]));
    });
  }

  private async find(head: string, read: ReadPlace): Promise<PlaceToday> {
    const { model } = await this.deps.models.compiledCommit(head);
    for (const key of await this.namesAt(head, read)) {
      const element = elementAt(model, key);
      if (element === undefined) continue;
      if (read.step === null) return { element: element.key, gone: null, ...named(element.name) };
      const step =
        element.kind === "process" ? await this.stepOf(head, element, read.step) : undefined;
      if (step !== undefined) {
        return { element: element.key, gone: null, ...named(element.name, step.name) };
      }
      const before = await this.asRead(read);
      return { element: element.key, gone: "step", ...named(element.name, before.stepName) };
    }
    return { element: read.element as ElementKey, gone: "element", ...(await this.asRead(read)) };
  }

  /** What the element may be called at `head`, the likeliest first. */
  private async namesAt(head: string, read: ReadPlace): Promise<Iterable<string>> {
    if (read.commit === head) return [read.element];
    try {
      const history = await this.deps.history(head);
      if (history.reaches(head, read.commit)) {
        return await history.settle(() => history.laterKeys(read.element, read.commit));
      }
      return await this.namesAcross(head, history, read);
    } catch (error) {
      if (error instanceof WorkspaceError) return [read.element];
      throw error;
    }
  }

  /**
   * The same on a branch that does not hold the commit, such as `main` for a report of a scenario that was given up: back
   * to where the two left each other, and forward from there.
   */
  private async namesAcross(
    head: string,
    there: RefHistory,
    read: ReadPlace,
  ): Promise<Iterable<string>> {
    const base = await this.deps.models.mergeBase(head, read.commit);
    if (base === null) return [];
    const here = await this.deps.history(read.commit);
    const [then, now] = await Promise.all([this.modelAt(base), this.modelAt(read.commit)]);
    const earlier = (await here.settle(() => here.earlierKeys(read.element, base))).filter(
      ({ name, instead }) =>
        elementAt(then, name) !== undefined &&
        // A name whose element has another one on this side belongs to that one.
        !instead.some((other) => elementAt(now, other) !== undefined),
    );
    const [first] = earlier;
    // New on the branch: its key means something on the other side only when that is new there, too.
    if (first === undefined)
      return elementAt(then, read.element) === undefined ? [read.element] : [];
    return there.settle(() => there.laterKeys(first.name, base));
  }

  private async modelAt(commit: string): Promise<CompanyModel> {
    return (await this.deps.models.compiledCommit(commit)).model;
  }

  /** The names in the version that was read; the key where that cannot be read any more. */
  private async asRead(read: ReadPlace): Promise<{ name: string; stepName: string | null }> {
    try {
      const element = elementAt(await this.modelAt(read.commit), read.element);
      if (element === undefined) return named(read.element);
      const step =
        read.step === null || element.kind !== "process"
          ? undefined
          : await this.stepOf(read.commit, element, read.step);
      return named(element.name, step?.name);
    } catch (error) {
      if (error instanceof WorkspaceError) return named(read.element);
      throw error;
    }
  }
}

const named = (name: string, stepName: string | null = null) => ({ name, stepName });

/** The kept answer of `id`, else a new one; a failure is not kept, and the oldest goes first. */
function keep<T>(kept: Map<string, Promise<T>>, id: string, make: () => Promise<T>): Promise<T> {
  const known = kept.get(id);
  if (known !== undefined) return known;
  const made = make();
  kept.set(id, made);
  made.catch(() => kept.delete(id));
  const [oldest] = kept.keys();
  if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest);
  return made;
}
