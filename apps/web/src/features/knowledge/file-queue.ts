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

/** Why the next file waits, though it is here. */
export type FileWait = "busy" | "no-container";
/** Why a file was not even sent. */
export type FileProblem = "too-large" | "proxy" | "other" | "lost";

export interface QueueState {
  /** Names of the files this page has. */
  readonly here: ReadonlySet<string>;
  /** The one on its way. */
  readonly sending: string | null;
  readonly wait: FileWait | null;
  readonly problems: ReadonlyMap<string, FileProblem>;
}

const TRIES = 3;
export const QUEUE_PAUSE = { reading: 1500, busy: 5000, "no-container": 10_000 } as const;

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

  /** Files somebody chose. One of the same name takes the place of the one before. */
  add(files: Iterable<{ readonly name: string } & Blob>): void {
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

  /** Nothing more is sent: the state was used or refused. */
  stop(): void {
    this.stopped = true;
    this.entries.clear();
    this.set({ ...NO_QUEUE });
  }

  private set(next: Partial<QueueState>): void {
    this.state = { ...this.state, ...next };
    this.onChange();
  }

  private async run(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      while (!this.stopped) {
        const { open } = await this.api.list(this.source);
        if (open === null) return this.stop();
        if (open.files.some(({ status }) => status === "reading")) {
          await this.pause(QUEUE_PAUSE.reading);
          continue;
        }
        const next = open.files.find((file) => this.isNext(file));
        if (next === undefined) return;
        await this.send(next);
      }
    } catch {
      // The list did not load: what is here stays, and the next choice goes on.
      if (this.state.sending !== null || this.state.wait !== null)
        this.set({ sending: null, wait: null });
    } finally {
      this.running = false;
    }
  }

  private isNext({ name, status, reason }: KnowledgeFile): boolean {
    const entry = this.entries.get(name);
    if (entry === undefined || this.state.problems.has(name)) return false;
    if (entry.again !== undefined) return true;
    return status === "waiting" || (status === "failed" && reason === "needed-again");
  }

  private async send({ id, name, pictures, copyConfirmed }: KnowledgeFile): Promise<void> {
    const entry = this.entries.get(name) as Entry;
    if (entry.tries === TRIES) return this.fail(name, "lost");
    const choice = entry.again ?? { pictures, copyConfirmed };
    let place: string;
    try {
      place = await this.api.place(this.source, id, { ...choice, bytes: entry.file.size });
    } catch (error) {
      const wait = waitOf(error);
      if (wait === undefined) return this.fail(name, problemOf(error));
      this.set({ wait });
      return this.pause(QUEUE_PAUSE[wait]);
    }
    entry.tries++;
    this.set({ sending: name, wait: null });
    try {
      if (!(await this.api.isLost(place, entry.file))) entry.again = undefined;
    } catch (error) {
      this.fail(name, problemOf(error));
    }
    this.set({ sending: null });
  }

  private fail(name: string, problem: FileProblem): void {
    this.set({ problems: new Map(this.state.problems).set(name, problem) });
  }
}

function waitOf(error: unknown): FileWait | undefined {
  if (!(error instanceof ApiRequestError)) return undefined;
  if (error.code === "knowledge_busy") return "busy";
  return error.code === "knowledge_no_container" ? "no-container" : undefined;
}

function problemOf(error: unknown): FileProblem {
  if (!(error instanceof ApiRequestError) || error.code !== "payload_too_large") return "other";
  // The server names its limit; whatever stands before it does not.
  return error.details === undefined || error.details === null ? "proxy" : "too-large";
}
