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

interface Entry {
  readonly file: Blob;
  tries: number;
  /** A person asked for it once more, with these choices. */
  again?: Choice | undefined;
}

export const NO_QUEUE: QueueState = {
  here: new Set(),
  sending: null,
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
    if (this.state.prepared !== prepared) {
      this.entries.clear();
      this.set({ ...NO_QUEUE, prepared });
    }
    const problems = new Map(this.state.problems);
    for (const file of files) {
      this.entries.set(file.name, { file, tries: 0 });
      problems.delete(file.name);
    }
    this.set({ here: new Set(this.entries.keys()), problems });
    void this.run();
  }

  /** Sends a file once more, for example after the confirmation that it may be copied. */
  again(name: string, choice: Choice): void {
    const entry = this.entries.get(name);
    if (entry === undefined) return;
    entry.again = choice;
    entry.tries = 0;
    const problems = new Map(this.state.problems);
    problems.delete(name);
    this.set({ problems });
    void this.run();
  }

  /** A file that is left out is not sent again by a click from before, and what went wrong with it says nothing any more. */
  leaveOut(name: string): void {
    const entry = this.entries.get(name);
    if (entry !== undefined) entry.again = undefined;
    const problems = new Map(this.state.problems);
    if (problems.delete(name)) this.set({ problems });
  }

  /** Goes on after the server did not answer for long. */
  goOn(): void {
    void this.run();
  }

  /** Nothing more is sent: the state was used or refused. */
  stop(): void {
    this.stopped = true;
    this.letGo();
  }

  /** The files are nobody's any more. For which state they were stays known, so that the page can say why it asks for them again. */
  private letGo(): void {
    this.entries.clear();
    this.set({ ...NO_QUEUE, prepared: this.state.prepared });
  }

  private set(next: Partial<QueueState>): void {
    this.state = { ...this.state, ...next };
    this.onChange();
  }

  private async run(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    if (this.state.stuck) this.set({ stuck: false });
    try {
      while (!this.stopped) {
        const { prepared } = this.state;
        const list = await this.list();
        if (list === undefined || this.stopped) return;
        // Files for another state were chosen meanwhile, which this answer may not know yet.
        if (this.state.prepared !== prepared) continue;
        const { open } = list;
        // Used or refused elsewhere, perhaps while nobody answered: files of the same name in another state are not these.
        if (open === null || open.state !== prepared) return this.letGo();
        if (open.files.some(({ status }) => status === "reading")) {
          await this.pause(QUEUE_PAUSE.reading);
          continue;
        }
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
    if (entry.again !== undefined) return true;
    return status === "waiting" || (status === "failed" && reason === "needed-again");
  }

  private async send({ id, name, pictures, copyConfirmed }: KnowledgeFile): Promise<void> {
    const entry = this.entries.get(name) as Entry;
    if (entry.tries === TRIES) return this.fail(name, entry, "lost");
    const choice = entry.again ?? { pictures, copyConfirmed };
    let place: string;
    try {
      place = await this.api.place(this.source, id, { ...choice, bytes: entry.file.size });
    } catch (error) {
      const wait = waitOf(error);
      if (wait === undefined) return this.fail(name, entry, problemOf(error));
      this.set({ wait });
      return this.pause(QUEUE_PAUSE[wait]);
    }
    entry.tries++;
    this.set({ sending: name, wait: null });
    try {
      if (!(await this.api.isLost(place, entry.file))) entry.again = undefined;
    } catch (error) {
      this.fail(name, entry, problemOf(error));
    }
    this.set({ sending: null });
  }

  private fail(name: string, entry: Entry, problem: FileProblem): void {
    // Another file has its place by now.
    if (this.entries.get(name) !== entry) return;
    this.set({ problems: new Map(this.state.problems).set(name, problem) });
  }
}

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
