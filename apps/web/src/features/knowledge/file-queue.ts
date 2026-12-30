import type {
  KnowledgeFile,
  KnowledgeFilesResponse,
  PlaceKnowledgeFileRequest,
} from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";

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

export interface QueueState {
  /** Names of the files this page has. */
  readonly here: ReadonlySet<string>;
  /** The one on its way. */
  readonly sending: string | null;
  /** Those somebody asked for once more or in place of another one, until they were sent: what the server says of them is about the one before. */
  readonly pending: ReadonlySet<string>;
  readonly wait: FileWait | null;
  readonly problems: ReadonlyMap<string, FileProblem>;
  /** The server did not answer for long: nothing goes on before a person says so ({@link FileQueue.goOn}). */
  readonly stuck: boolean;
  /** The prepared state the files were chosen for: they never go into another one. */
  readonly prepared: string | undefined;
}

const TRIES = 3;
export const QUEUE_PAUSE = { reading: 1500, busy: 5000, "no-container": 10_000 } as const;
/** Before the list of files is asked for again when it did not come; after the last one the queue is stuck. */
export const LIST_PAUSES: readonly number[] = [2000, 5000, 15_000, 30_000];

type Choice = Pick<PlaceKnowledgeFileRequest, "pictures" | "copyConfirmed">;
/** `leftOut`: what the person saw when they asked for the file: only then it is wanted after all. */
type Asked = Choice & { readonly leftOut: boolean };

interface Entry {
  readonly file: Blob;
  tries: number;
  /** A person asked for it once more, with these choices. */
  again?: Asked | undefined;
  /** It takes the place of another file of its name, so it is sent although that one may be read. */
  instead?: boolean | undefined;
  /** What the server says at the name is about another file until this one was sent, so a confirmation there is not about this one. Leaving out changes nothing in that. */
  isOther?: boolean | undefined;
}

export const NO_QUEUE: QueueState = {
  here: new Set(),
  sending: null,
  pending: new Set(),
  wait: null,
  problems: new Map(),
  stuck: false,
  prepared: undefined,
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
      if (before !== undefined && isSameFile(before.file, file)) before.tries = 0;
      else {
        const isOther = before !== undefined;
        this.entries.set(file.name, { ...{ file, tries: 0 }, ...{ instead: isOther, isOther } });
      }
      problems.delete(file.name);
    }
    this.set({ here: new Set(this.entries.keys()), problems });
    void this.run();
  }

  /** Sends a file once more, for example after the confirmation that it may be copied. */
  again(name: string, asked: Asked): void {
    const entry = this.entries.get(name);
    if (entry === undefined) return;
    this.changes++;
    entry.again = asked;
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
  private letGo(): void {
    this.entries.clear();
    this.set({ ...NO_QUEUE, prepared: this.state.prepared });
  }

  private set(next: Partial<QueueState>): void {
    const pending = [...this.entries].filter(([, { again, instead }]) => again || instead);
    this.state = { ...this.state, ...next, pending: new Set(pending.map(([name]) => name)) };
    this.onChange();
  }

  private async run(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    if (this.state.stuck) this.set({ stuck: false });
    try {
      while (!this.stopped) {
        const { changes } = this;
        const list = await this.list();
        if (list === undefined || this.stopped) return;
        // Somebody left a file out or chose others meanwhile, which this answer may not know yet.
        if (this.changes !== changes) continue;
        const { prepared } = this.state;
        const { open } = list;
        // Used or refused elsewhere, perhaps while nobody answered: files of the same name in another state are not these.
        if (open === null || open.state !== prepared) return this.letGo();
        if (open.files.some(({ status }) => status === "reading")) {
          await this.pause(QUEUE_PAUSE.reading);
          continue;
        }
        for (const { name, status } of open.files) this.heed(name, status === "left-out");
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

  private isNext({ name, status, reason }: KnowledgeFile): boolean {
    const entry = this.entries.get(name);
    if (entry === undefined || this.state.problems.has(name)) return false;
    if (entry.again !== undefined || entry.instead) return true;
    return status === "waiting" || (status === "failed" && reason === "needed-again");
  }

  private async send(row: KnowledgeFile): Promise<void> {
    const { id, name, pictures } = row;
    const entry = this.entries.get(name) as Entry;
    if (entry.tries === TRIES) return this.fail(name, entry, "lost");
    const { again } = entry;
    // Whether a file may be copied was confirmed for that one alone, and not for another one of its name.
    const copyConfirmed = (again ?? row).copyConfirmed && !entry.isOther;
    const choice = { pictures: again?.pictures ?? pictures, copyConfirmed };
    const leftOut = again?.leftOut ?? false;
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
        entry.instead = false;
        entry.isOther = false;
        // Asked for in another way meanwhile, it goes once more; in the same way it is what has just gone.
        if (entry.again === again || isSameChoice(entry.again, choice)) entry.again = undefined;
      }
    } catch (error) {
      // The place is gone, too, once the file was left out in another window or the state decided on.
      if (!isOutdated(error) && !isGone(error)) this.fail(name, entry, problemOf(error));
    }
    this.set({ sending: null });
  }

  /**
   * What the server says about leaving out, also in another window. What was asked for before a file was left out does not bring it back; and once it is not
   * left out any more, who wanted it after all has got that, and has not said so about the next time.
   */
  private heed(name: string, isLeftOut: boolean): void {
    const entry = this.entries.get(name);
    if (entry === undefined || !(entry.again || entry.instead)) return;
    if (!isLeftOut) {
      if (entry.again?.leftOut) entry.again = { ...entry.again, leftOut: false };
    } else if (!entry.again?.leftOut) {
      this.renew(name);
      this.set({});
    }
  }

  /** Another entry for the file from here on: what was asked for or begun with the one before does not go on ({@link isStill}). */
  private renew(name: string): void {
    const entry = this.entries.get(name);
    if (entry !== undefined)
      this.entries.set(name, { file: entry.file, tries: 0, isOther: entry.isOther });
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

/** The very same one chosen once more, as whoever takes the whole folder does. */
const isSameFile = (one: Blob, other: Blob): boolean =>
  one.size === other.size &&
  "lastModified" in one &&
  "lastModified" in other &&
  one.lastModified === other.lastModified;

const isSameChoice = (one: Choice | undefined, other: Choice): boolean =>
  one?.pictures === other.pictures && one.copyConfirmed === other.copyConfirmed;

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
