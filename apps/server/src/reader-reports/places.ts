import type { ReaderReport } from "@c4visual/api-contract";
import type { CompanyModel, ElementKey, Process } from "@c4visual/model";
import { WorkspaceError } from "@c4visual/workspace";
import { isUnreadable } from "../documents/document-walk.ts";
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

export interface Standing {
  readonly element: ElementKey;
  readonly gone: ReaderReport["gone"];
}

export interface PlaceToday extends Standing {
  readonly name: string;
  readonly stepName: string | null;
}

export interface PlaceDependencies {
  readonly models: Pick<
    ModelService,
    "compiledAside" | "readFile" | "diagramNodes" | "mergeBase" | "holdsCommit"
  >;
  readonly history: (head: string) => Promise<RefHistory>;
}

/** Places kept in memory, until {@link Places.forget}. */
const KEPT = 5000;

/** Models held: the version a report belongs to, the one that was read, and the one both left from. */
const MODELS = 3;

export class Places {
  private readonly deps: PlaceDependencies;
  private readonly standing = new Map<string, Promise<Standing>>();
  private readonly read = new Map<string, Promise<Names>>();
  private readonly models = new Map<string, Promise<CompanyModel>>();
  private readonly nodes = new Map<string, Promise<ReadonlyMap<string, string | undefined>>>();

  constructor(deps: PlaceDependencies) {
    this.deps = deps;
  }

  /**
   * A ref moved, and the app has recorded its commit with the renames in it: whoever asked between the two got an answer without
   * them. For every version, since a report may have been read in the commit that is recorded now.
   */
  forget(): void {
    this.standing.clear();
  }

  /** Where it stands in the version `head`. Never fails for a commit that cannot be read any more: then the key itself counts. */
  standingAt(head: string, read: ReadPlace): Promise<Standing> {
    const id = `${head} ${read.commit} ${read.element} ${read.step ?? ""}`;
    return keep(this.standing, id, () => this.find(head, read));
  }

  /**
   * The same with the names of today, or of the version that was read for what is gone. Kept beside {@link standingAt}'s answers: the list
   * of what waits asks for every open report of every version, each minute.
   */
  at(head: string, read: ReadPlace): Promise<PlaceToday> {
    const id = `names ${head} ${read.commit} ${read.element} ${read.step ?? ""}`;
    return keep(this.standing as Map<string, Promise<PlaceToday>>, id, () =>
      this.placeAt(head, read),
    );
  }

  private async placeAt(head: string, read: ReadPlace): Promise<PlaceToday> {
    const standing = await this.standingAt(head, read);
    const now = await this.modelAt(head);
    const element = standing.gone === "element" ? undefined : elementAt(now, standing.element);
    if (standing.gone === null && element !== undefined) {
      const step =
        read.step === null || element.kind !== "process"
          ? undefined
          : await this.stepOf(head, element, read.step);
      return { ...standing, name: element.name, stepName: step?.name ?? null };
    }
    const id = `${read.commit} ${read.element} ${read.step ?? ""}`;
    const before = await keep(this.read, id, () => this.asRead(read));
    return { ...standing, ...before, ...(element === undefined ? {} : { name: element.name }) };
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

  private async find(head: string, read: ReadPlace): Promise<Standing> {
    const model = await this.modelAt(head);
    for (const key of await this.namesAt(head, read)) {
      const element = elementAt(model, key);
      if (element === undefined) continue;
      const there =
        read.step === null ||
        (element.kind === "process" && (await this.stepOf(head, element, read.step)) !== undefined);
      return { element: element.key, gone: there ? null : "step" };
    }
    return { element: read.element as ElementKey, gone: "element" };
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
      if (await this.isGone(error, read)) return [read.element];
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

  /**
   * The model of a version, which must not push out those of the open pages. The last few are held here, since the reports of one version
   * are looked up one after the other.
   */
  private async modelAt(commit: string): Promise<CompanyModel> {
    let reading = this.models.get(commit);
    if (reading === undefined) {
      reading = this.deps.models.compiledAside(commit).then(({ model }) => model);
      this.models.set(commit, reading);
      reading.catch(() => this.models.delete(commit));
      const [oldest] = this.models.keys();
      if (this.models.size > MODELS && oldest !== undefined) this.models.delete(oldest);
    }
    return reading;
  }

  /**
   * Whether the version that was read is gone or can never be read. A git that is busy or fails for now says nothing about where a report
   * stands; but it fails the same way for a commit it has cleaned up since the server saw it (after a force push), so that is asked.
   */
  private async isGone(error: unknown, { commit }: ReadPlace): Promise<boolean> {
    if (!(error instanceof WorkspaceError)) return false;
    if (error.code === "not-found" || isUnreadable(error)) return true;
    return error.code === "git-failed" && !(await this.deps.models.holdsCommit(commit));
  }

  /** The names in the version that was read; the key where that cannot be read any more. */
  private async asRead(read: ReadPlace): Promise<Names> {
    try {
      const element = elementAt(await this.modelAt(read.commit), read.element);
      if (element === undefined) return named(read.element);
      const step =
        read.step === null || element.kind !== "process"
          ? undefined
          : await this.stepOf(read.commit, element, read.step);
      return named(element.name, step?.name);
    } catch (error) {
      if (await this.isGone(error, read)) return named(read.element);
      throw error;
    }
  }
}

type Names = Pick<PlaceToday, "name" | "stepName">;
const named = (name: string, stepName: string | null = null): Names => ({ name, stepName });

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
