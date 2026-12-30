import type {
  KnowledgeFile,
  KnowledgeFilesResponse,
  PlaceKnowledgeFileRequest,
} from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";
import { isMissing, isUsable } from "./file-state";

// Sends the files of an upload one after the other (#661). It lives beside the pages and not in one, so that somebody can read on in the app meanwhile. Nobody
// but this page has the files: whoever closes it finds them named as not sent, and chooses them again.

/** What the queue asks of the server. */
export interface FileQueueApi {
  list(source: string): Promise<KnowledgeFilesResponse>;
  place(source: string, file: string, body: PlaceKnowledgeFileRequest): Promise<string>;
  /** `true`: the file did not arrive whole. */
  isLost(place: string, file: Blob): Promise<boolean>;
}

/** Why the next file waits, though it is here. `offline`: the server does not say how far it is; it is asked again. */
export type FileWait = "busy" | "no-container" | "offline";
/** Why a file was not even sent. */
export type FileProblem = "too-large" | "proxy" | "other" | "lost";
/** What the page has for a name: `other`: another file than the server knows; `again`: the same one, for another reading; `compared`: which of the two is being found out. */
export type Pending = "other" | "again" | "compared";

export interface QueueState {
  /** Names of the files this page has. */
  readonly here: ReadonlySet<string>;
  /** The one on its way. */
  readonly sending: string | null;
  /** Those somebody asked for once more or in place of another one, until they were sent: what the server says of them is about the one before. */
  readonly pending: ReadonlyMap<string, Pending>;
  /** Read already, chosen again after this page had lost them, and as large as before: nobody but the person knows whether it is another one. */
  readonly unsure: ReadonlySet<string>;
  readonly wait: FileWait | null;
  readonly problems: ReadonlyMap<string, FileProblem>;
  /** The server did not answer for long: nothing goes on before a person says so ({@link FileQueue.goOn}). */
  readonly stuck: boolean;
  /** The prepared state the files were chosen for: they never go into another one. */
  readonly prepared: string | undefined;
  /** Files that were not sent any more, because the state was used or refused in another place. */
  readonly unsent: readonly string[];
}

const TRIES = 3;
export const QUEUE_PAUSE = { reading: 1500, busy: 5000, "no-container": 10_000 } as const;
/** Before the list of files is asked for again when it did not come; after the last one the queue is stuck. */
export const LIST_PAUSES: readonly number[] = [2000, 5000, 15_000, 30_000];

/** What somebody asks for. `leftOut`: what they saw when they did: only then a file that was left out is wanted after all. */
export interface Asked {
  readonly leftOut: boolean;
  /** Without it as before. */
  readonly pictures?: boolean;
  /** The person confirms now that this file may be copied. */
  readonly copyConfirmed?: true;
}

/** One file, and all that holds for this one alone: another one of its name begins anew. */
interface Entry {
  file: Blob;
  tries: number;
  /** It may be copied although the PDF says otherwise: said by the person for this file, never taken from the server, which knows only its name (#944). */
  copyConfirmed: boolean;
  /** Whether its pictures come along, once somebody has decided it here. */
  pictures?: boolean | undefined;
  /** It came as a whole, so what the server says is about this one. */
  arrived: boolean;
  /** What became of it after it had arrived is still to come: `needed-again` is about this one then, and else about what another window sent. */
  awaited?: boolean;
  /** Somebody asked for it once more after it had arrived. */
  isReread?: boolean;
  /** It is to be sent whatever the server has at its name. */
  wish?: Pick<Asked, "leftOut"> | undefined;
  /** Chosen after it, under the same name and as large. */
  newer?: Blob | undefined;
  /** The server has read one of this name and size, and this page does not know whether it is this one. */
  unsure?: boolean | undefined;
}

const entryOf = (file: Blob, more: Partial<Entry> = {}): Entry => ({
  ...{ file, tries: 0, copyConfirmed: false, arrived: false },
  ...more,
});

/** What was asked for or tried so far holds no more. */
const FORGOTTEN = { tries: 0, wish: undefined, awaited: false } as const;

/** Whether the server lacks this one; not one that it may well have. */
const isUnsent = ({ arrived, unsure, newer, wish }: Entry): boolean =>
  newer !== undefined || wish !== undefined || !(arrived || unsure);

export const NO_QUEUE: QueueState = {
  here: new Set(),
  sending: null,
  pending: new Map(),
  unsure: new Set(),
  wait: null,
  problems: new Map(),
  stuck: false,
  prepared: undefined,
  unsent: [],
};

export class FileQueue {
  private readonly source: string;
  private readonly api: FileQueueApi;
  private readonly pause: (ms: number) => Promise<void>;
  /** Something is new: the state here or that of the server. */
  private readonly onChange: () => void;
  private readonly entries = new Map<string, Entry>();
  private running = false;
  private stopped = false;
  /** Goes up with everything somebody does. An answer that was on its way meanwhile knows nothing of it. */
  private changes = 0;
  state: QueueState = NO_QUEUE;

  constructor(
    source: string,
    api: FileQueueApi,
    onChange: () => void,
    pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {
    this.source = source;
    this.api = api;
    this.onChange = onChange;
    this.pause = pause;
  }

  /**
   * Files somebody chose for the prepared state that was on the screen. One of the same name takes the place of the one before, and those for another state go:
   * there is one at a time.
   */
  add(files: Iterable<{ readonly name: string } & Blob>, prepared: string): void {
    this.changes++;
    if (this.state.prepared !== prepared) {
      this.entries.clear();
      this.set({ ...NO_QUEUE, prepared });
    }
    const problems = new Map(this.state.problems);
    for (const file of files) {
      const before = this.entries.get(file.name);
      if (before === undefined) this.entries.set(file.name, entryOf(file));
      else if (before.file.size === file.size) {
        // Perhaps the very same one, as for whoever takes the whole folder once more. The day of a file says nothing about that (#947).
        before.newer = file;
        before.tries = 0;
      } else this.entries.set(file.name, entryOf(file, { wish: { leftOut: false } }));
      problems.delete(file.name);
    }
    this.set({ here: new Set(this.entries.keys()), problems, unsent: [] });
    void this.run();
  }

  /** Sends a file once more, for example after the confirmation that it may be copied. */
  again(name: string, asked: Asked): void {
    const entry = this.entries.get(name);
    if (entry === undefined) return;
    this.changes++;
    entry.wish = { leftOut: asked.leftOut };
    entry.isReread ||= entry.arrived;
    entry.pictures = asked.pictures ?? entry.pictures;
    if (asked.copyConfirmed) entry.copyConfirmed = true;
    entry.tries = 0;
    const problems = new Map(this.state.problems);
    problems.delete(name);
    this.set({ problems });
    void this.run();
  }

  /** A file that is left out is not sent again by a click from before, and what went wrong with it says nothing any more. */
  leaveOut(name: string): void {
    this.changes++;
    this.renew(name);
    const problems = new Map(this.state.problems);
    problems.delete(name);
    this.set({ problems });
  }

  /** The file that was read stays after all. What was to come in its place is forgotten; when it was the same one, only that it should be read again. */
  takeBack(name: string): void {
    const entry = this.entries.get(name);
    if (entry === undefined) return;
    this.changes++;
    // Also of one that is still being compared, the last word is that nothing more comes.
    if (entry.arrived) this.entries.set(name, { ...entry, ...FORGOTTEN, newer: undefined });
    else this.entries.delete(name);
    const problems = new Map(this.state.problems);
    problems.delete(name);
    this.set({ here: new Set(this.entries.keys()), problems });
  }

  /** Goes on after the server did not answer for long. */
  goOn(): void {
    void this.run();
  }

  /** Nothing more is sent: the state was used or refused. */
  stop(): void {
    this.stopped = true;
    this.changes++;
    this.letGo();
  }

  /** The files are nobody's any more. For which state they were stays known, so that the page can say why it asks for them again. */
  private letGo(unsent: readonly string[] = []): void {
    this.entries.clear();
    this.set({ ...NO_QUEUE, prepared: this.state.prepared, unsent });
  }

  private set(next: Partial<QueueState>): void {
    const pending = new Map<string, Pending>();
    for (const [name, { newer, wish, isReread }] of this.entries)
      if (newer !== undefined) pending.set(name, "compared");
      else if (wish !== undefined) pending.set(name, isReread ? "again" : "other");
    const unsure = new Set(
      [...this.entries].flatMap(([name, one]) => (one.unsure && !pending.has(name) ? [name] : [])),
    );
    this.state = { ...this.state, ...next, pending, unsure };
    this.onChange();
  }

  private async run(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    if (this.state.stuck) this.set({ stuck: false });
    try {
      while (!this.stopped) {
        await this.compare();
        const { changes } = this;
        const list = await this.list();
        if (list === undefined || this.stopped) return;
        // Somebody left a file out or chose others meanwhile, which this answer may not know yet.
        if (this.changes !== changes) continue;
        const { prepared } = this.state;
        const { open } = list;
        // Used or refused elsewhere, perhaps while nobody answered: files of the same name in another state are not these.
        if (open === null || open.state !== prepared)
          return this.letGo(
            [...this.entries].filter(([, one]) => isUnsent(one)).map(([name]) => name),
          );
        if (open.files.some(({ status }) => status === "reading")) {
          await this.pause(QUEUE_PAUSE.reading);
          continue;
        }
        for (const file of open.files) this.heed(file);
        const next = open.files.find((file) => this.isNext(file));
        if (next === undefined) return;
        await this.send(next);
      }
    } finally {
      this.running = false;
      if (this.state.wait !== null) this.set({ wait: null });
    }
  }

  /** How far the files are. Asked for a few times when no answer comes; then the queue is stuck, and that is said. */
  private async list(): Promise<KnowledgeFilesResponse | undefined> {
    for (let failed = 0; !this.stopped; failed++) {
      try {
        const list = await this.api.list(this.source);
        if (this.state.wait === "offline") this.set({ wait: null });
        return list;
      } catch (error) {
        const pause = mayPass(error) ? LIST_PAUSES[failed] : undefined;
        if (this.stopped) return undefined;
        if (pause === undefined) {
          this.set({ wait: null, stuck: true });
          return undefined;
        }
        this.set({ wait: "offline" });
        await this.pause(pause);
      }
    }
    return undefined;
  }

  private isNext(file: KnowledgeFile): boolean {
    const entry = this.entries.get(file.name);
    if (entry === undefined || this.state.problems.has(file.name)) return false;
    return entry.wish !== undefined || (isMissing(file) && !isUsable(file));
  }

  /** Finds out for each file that was chosen once more whether it is another one. The last one wins; the same one is not sent twice and keeps what was said about it. */
  private async compare(): Promise<void> {
    for (;;) {
      const [name, entry] = [...this.entries].find(([, one]) => one.newer !== undefined) ?? [];
      if (name === undefined || entry?.newer === undefined || this.stopped) return;
      const { file, newer } = entry;
      const isSame = await hasSameContent(file, newer);
      // Left out, or chosen yet again meanwhile: then it is about that one.
      if (!this.isStill(name, entry) || entry.newer !== newer) continue;
      if (isSame) Object.assign(entry, { file: newer, newer: undefined });
      else this.entries.set(name, entryOf(newer, { wish: { leftOut: false } }));
      this.changes++;
      this.set({});
    }
  }

  private async send(row: KnowledgeFile): Promise<void> {
    const { id, name } = row;
    const entry = this.entries.get(name) as Entry;
    if (entry.tries === TRIES) return this.fail(name, entry, "lost");
    const { wish } = entry;
    const choiceNow = () => ({
      ...{ pictures: entry.pictures ?? row.pictures, copyConfirmed: entry.copyConfirmed },
    });
    const choice = choiceNow();
    const leftOut = wish?.leftOut ?? false;
    let place: string;
    try {
      place = await this.api.place(this.source, id, {
        ...{ ...choice, bytes: entry.file.size, leftOut },
      });
    } catch (error) {
      if (!this.isStill(name, entry)) return;
      if (isOutdated(error) && ++entry.tries < TRIES) return;
      const wait = waitOf(error);
      if (wait === undefined) return this.fail(name, entry, problemOf(error));
      this.set({ wait });
      return this.pause(QUEUE_PAUSE[wait]);
    }
    // Nobody waits for the file any more: the server lets go of a place that is not used.
    if (!this.isStill(name, entry)) return;
    entry.tries++;
    this.set({ sending: name, wait: null });
    try {
      if (!(await this.api.isLost(place, entry.file))) {
        entry.arrived = true;
        entry.awaited = true;
        entry.unsure = false;
        // Asked for in another way meanwhile, it goes once more; in the same way it is what has just gone.
        if (entry.wish === wish || isSameChoice(choiceNow(), choice)) entry.wish = undefined;
      }
    } catch (error) {
      // The place is gone, too, once the file was left out in another window or the state decided on.
      if (!isOutdated(error) && !isGone(error)) this.fail(name, entry, problemOf(error));
    }
    this.set({ sending: null });
  }

  /**
   * What the server says, also about another window. What was asked for before a file was left out does not bring it back; and once it is not left out any more, who
   * wanted it after all has got that, and has not said so about the next time.
   */
  private heed(file: KnowledgeFile): void {
    const { name, status, reason, bytes } = file;
    const entry = this.entries.get(name);
    if (entry === undefined) return;
    if (reason === "needed-again" && (entry.awaited || !entry.arrived)) {
      entry.arrived = false;
      // The one before is there again, and this one still wants its place.
      if (isUsable(file)) entry.wish ??= { leftOut: false };
      this.set({});
    }
    entry.awaited = false;
    const { wish, arrived } = entry;
    const isLeftOut = status === "left-out";
    if (wish !== undefined) {
      if (!isLeftOut && wish.leftOut) entry.wish = { leftOut: false };
      if (isLeftOut && !wish.leftOut) {
        this.renew(name);
        this.set({});
      }
    } else if (!arrived && !isLeftOut && !isMissing(file)) {
      // Chosen after this page had lost what it knew. Of another size it is another file; else only the person can tell.
      if (entry.file.size !== bytes) entry.wish = { leftOut: false };
      else entry.unsure = isUsable(file);
      this.set({});
    }
  }

  /** Another entry for the file from here on: what was asked for or begun with the one before does not go on ({@link isStill}). */
  private renew(name: string): void {
    const entry = this.entries.get(name);
    if (entry !== undefined) this.entries.set(name, { ...entry, ...FORGOTTEN });
  }

  /** Whether what was begun with `entry` still holds: not once the file was left out, another one was chosen, or the queue has stopped. */
  private isStill(name: string, entry: Entry): boolean {
    return this.entries.get(name) === entry;
  }

  private fail(name: string, entry: Entry, problem: FileProblem): void {
    if (!this.isStill(name, entry)) return;
    this.set({ problems: new Map(this.state.problems).set(name, problem) });
  }
}

const PART = 4 * 1024 * 1024;

/** Compares two files of one size part by part, up to the first difference. One that cannot be read any more, since it was changed on the disk, is another one. */
async function hasSameContent(one: Blob, other: Blob): Promise<boolean> {
  if (one === other) return true;
  try {
    for (let at = 0; at < one.size; at += PART) {
      const [a, b] = await Promise.all(
        [one, other].map(
          async (file) => new Uint8Array(await file.slice(at, at + PART).arrayBuffer()),
        ),
      );
      if (a === undefined || b === undefined || !a.every((byte, index) => byte === b[index]))
        return false;
    }
    return true;
  } catch {
    return false;
  }
}

type Choice = Pick<PlaceKnowledgeFileRequest, "pictures" | "copyConfirmed">;

const isSameChoice = (one: Choice, other: Choice): boolean =>
  one.pictures === other.pictures && one.copyConfirmed === other.copyConfirmed;

/** The page knew something older than the server, such as a file somebody left out in another window: the list says what holds. */
const isOutdated = (error: unknown): boolean =>
  error instanceof ApiRequestError && error.code === "conflict";

const isGone = (error: unknown): boolean =>
  error instanceof ApiRequestError && error.code === "not_found";

/** Whether it may be better in a moment: no answer, or the server is in trouble. What it refuses (the session has ended, the source is gone) stays so. */
const mayPass = (error: unknown): boolean =>
  !(error instanceof ApiRequestError) ||
  error.status < 400 ||
  error.status >= 500 ||
  error.status === 429;

function waitOf(error: unknown): Exclude<FileWait, "offline"> | undefined {
  if (!(error instanceof ApiRequestError)) return undefined;
  if (error.code === "knowledge_busy") return "busy";
  return error.code === "knowledge_no_container" ? "no-container" : undefined;
}

function problemOf(error: unknown): FileProblem {
  if (!(error instanceof ApiRequestError) || error.code !== "payload_too_large") return "other";
  // The server names its limit; whatever stands before it does not.
  return error.details === undefined || error.details === null ? "proxy" : "too-large";
}
