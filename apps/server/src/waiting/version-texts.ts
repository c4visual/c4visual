import { AsyncLocalStorage } from "node:async_hooks";
import type { UnconfirmedPlace } from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import type { DocumentApprovals, TextState } from "../documents/approvals.ts";
import { sealOf } from "../documents/confirmations.ts";
import type { Compiled } from "../documents/standing.ts";

// How the texts of every open version stand, as far as something about them can wait (#573). Worked out one version after the
// other behind the requests and kept in memory, so the list and the number at „Mein Bereich“ never compile, and one more scenario
// makes no page slower.

/** An open version: `main` or a scenario. */
export interface Version {
  readonly ref: string;
  readonly head: string;
}

/** What is known of the texts of a version. */
export interface VersionStanding {
  readonly texts: readonly WaitingText[];
  /** `false` while it is still being worked out: `texts` may be older ones, or a guess. */
  readonly current: boolean;
  /** It could not be read again and again: nobody waits for it, and what is in it is not known. */
  readonly leftOut: boolean;
}

/** A text that is not simply approved and unchanged. */
export interface WaitingText {
  readonly document: DocumentKey;
  readonly name: string;
  /** The department's id; `undefined` for a document of the catalog. */
  readonly department: string | undefined;
  /** Where „Anleitungen“ lists it. */
  readonly list: UnconfirmedPlace["list"];
  readonly state: "approved" | "taken-over";
  /** The mark „Schritt seit der Freigabe geändert“. */
  readonly changed: boolean;
  /** Taken over in the very commit that changed its step (`StoredFactPart.changed`). */
  readonly revised: boolean;
  /** Somebody said „Gilt weiterhin“ after it was let in. */
  readonly confirmed: boolean;
  /** Whose word counts, since when, and by which commit. */
  readonly person: string | null;
  readonly since: Date | undefined;
  readonly word: string;
  /** What a click on „Gilt weiterhin“ sends; only for a `revised` one. */
  readonly confirm: string | undefined;
}

interface Kept {
  readonly head: string;
  readonly records: string;
  readonly at: number;
  readonly texts: readonly WaitingText[];
  /** The head and the records that were last read ({@link stateOf}), and `texts` with them unless they were left out; `undefined` for a guess. */
  readonly answers: string | undefined;
  /** The state of some of them is a guess: their history is still being looked up (#823). */
  readonly unsure: boolean;
  /** How often in a row the version could not be read: `texts` are older ones then, or none. */
  readonly failures: number;
}

export interface VersionTextsDeps {
  readonly approvals: Pick<DocumentApprovals, "textsAt" | "recordsAt">;
  readonly log: { error(object: object, message: string): void };
  readonly now: () => Date;
}

/** How long a request waits for versions that are being worked out: then it answers with what is known. */
export const TEXTS_WAIT_MS = 700;

/** Looked at again after this time, whatever changed: a record may have been stored in the very moment a version was read. */
const MAX_AGE_MS = 10 * 60_000;

/** A version that could not be read (a busy compile pool, a database that was away) is tried again after this time. */
const FAILED_RETRY_MS = 60_000;

/** The open version with a guess in it is looked at again this much later, also when no record was stored: its sweep may have found nothing. */
const UNSURE_AGAIN_MS = 10_000;

/**
 * One that failed this often in a row is left out until {@link MAX_AGE_MS} is over: it must not keep every list and mail waiting. Its texts
 * stay only when they were read for this very head and these records.
 */
const MAX_FAILURES = 3;

/** Somebody confirmed a text somewhere: the other versions, which may hold the same one, are looked at again this much later. So are those with a guess in them. */
const ELSEWHERE_MS = 30_000;

export class VersionTexts {
  private readonly deps: VersionTextsDeps;
  private readonly kept = new Map<string, Kept>();
  private readonly waiting = new Map<string, Version>();
  private running: Promise<void> | undefined;
  private stopped = false;
  /** Runs work outside the request that asked: its compiles are nobody's (`CompileCallers`). */
  private readonly outside = AsyncLocalStorage.snapshot();

  constructor(deps: VersionTextsDeps) {
    this.deps = deps;
  }

  /**
   * The texts of `versions`, of `open` first. What is missing or old is worked out in the background; the answer waits a moment for it,
   * then has the older texts, or none, with `current` `false`.
   */
  async read(
    versions: readonly Version[],
    open: string | undefined,
    waitMs = TEXTS_WAIT_MS,
  ): Promise<ReadonlyMap<string, VersionStanding>> {
    const known = new Set(versions.map(({ ref }) => ref));
    for (const ref of this.kept.keys()) if (!known.has(ref)) this.kept.delete(ref);
    const missing = versions
      .filter((version) => !this.isCurrent(version, version.ref === open) && !this.rests(version))
      // The one that was looked at longest ago first, so none is passed over for ever.
      .sort(
        (a, b) =>
          Number(b.ref === open) - Number(a.ref === open) ||
          (this.kept.get(a.ref)?.at ?? 0) - (this.kept.get(b.ref)?.at ?? 0),
      );
    if (missing.length > 0) {
      const before = [...this.waiting.values()].filter(({ ref }) => ref !== open);
      this.waiting.clear();
      for (const version of [...missing, ...before]) {
        if (!this.waiting.has(version.ref)) this.waiting.set(version.ref, version);
      }
      this.start();
      await this.settled(missing, waitMs);
    }
    return new Map(
      versions.map((version) => {
        const kept = this.kept.get(version.ref);
        const isCurrent = this.isCurrent(version, version.ref === open);
        return [
          version.ref,
          {
            texts: kept?.texts ?? [],
            // A guess counts as open, though nothing better is known at this moment.
            current: isCurrent && kept?.unsure !== true,
            leftOut:
              isCurrent &&
              kept !== undefined &&
              kept.failures > 0 &&
              kept.answers !== this.stateOf(version.head),
          },
        ];
      }),
    );
  }

  /** Waits until nothing is being worked out. */
  async idle(): Promise<void> {
    while (this.running !== undefined) await this.running;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.waiting.clear();
    await this.idle();
  }

  private isCurrent({ ref, head }: Version, open: boolean): boolean {
    const kept = this.kept.get(ref);
    if (kept === undefined || kept.head !== head) return false;
    const age = this.deps.now().getTime() - kept.at;
    if (kept.failures > 0) {
      if (kept.failures < MAX_FAILURES || age >= MAX_AGE_MS) return false;
      // Left out, or something was stored since the texts were read: then they are no answer any more.
      return kept.texts.length === 0 || kept.answers === this.stateOf(head);
    }
    if (kept.unsure && age >= (open ? UNSURE_AGAIN_MS : ELSEWHERE_MS)) return false;
    if (kept.records === this.deps.approvals.recordsAt(head)) return age < MAX_AGE_MS;
    return !open && age < ELSEWHERE_MS;
  }

  /** What an answer about `head` depends on. */
  private stateOf(head: string, records = this.deps.approvals.recordsAt(head)): string {
    return `${head} ${records}`;
  }

  /** Whether the version failed a moment ago. */
  private rests({ ref, head }: Version): boolean {
    const kept = this.kept.get(ref);
    return (
      kept !== undefined &&
      kept.failures > 0 &&
      kept.head === head &&
      this.deps.now().getTime() - kept.at < FAILED_RETRY_MS
    );
  }

  /** Until `versions` are worked out, at most `waitMs`. */
  private async settled(versions: readonly Version[], waitMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), waitMs);
    });
    const refs = new Set(versions.map(({ ref }) => ref));
    const done = async (): Promise<void> => {
      // Each version is told when it is done, so nobody waits for the versions of others.
      while (this.running !== undefined && [...refs].some((ref) => this.isUnderWay(ref))) {
        await new Promise<void>((resolve) => this.listeners.add(resolve));
      }
    };
    try {
      await Promise.race([done(), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  private readonly listeners = new Set<() => void>();
  private current: string | undefined;

  private isUnderWay(ref: string): boolean {
    return this.current === ref || this.waiting.has(ref);
  }

  private tell(): void {
    const listeners = [...this.listeners];
    this.listeners.clear();
    for (const listener of listeners) listener();
  }

  private start(): void {
    if (this.stopped) return;
    this.running ??= this.outside(() => this.work()).finally(() => {
      this.running = undefined;
      this.tell();
      if (this.waiting.size > 0) this.start();
    });
  }

  private async work(): Promise<void> {
    for (;;) {
      const [next] = this.waiting.values();
      if (next === undefined || this.stopped) return;
      this.waiting.delete(next.ref);
      this.current = next.ref;
      await this.look(next);
      this.current = undefined;
      this.tell();
    }
  }

  private async look({ ref, head }: Version): Promise<void> {
    const { approvals, log, now } = this.deps;
    // Before reading: what is stored meanwhile makes this answer old.
    const records = approvals.recordsAt(head);
    let texts: readonly WaitingText[];
    const before = this.kept.get(ref);
    let failures = 0;
    let unsure = false;
    let answers: string | undefined;
    try {
      const { compiled, texts: all } = await approvals.textsAt(ref, head);
      texts = all.flatMap((text) => waitingText(compiled, text));
      unsure = all.some((text) => text.unsure === true);
      answers = unsure ? undefined : this.stateOf(head, records);
    } catch (error) {
      failures = (before?.head === head ? before.failures : 0) + 1;
      log.error({ err: error, ref, commit: head }, "texts of a version not looked up");
      answers = before?.answers;
      // Older texts help while the list says that it is not complete; after that they would pass for those of this head.
      const isLeftOut = failures >= MAX_FAILURES && answers !== this.stateOf(head, records);
      texts = isLeftOut ? [] : (before?.texts ?? []);
    }
    this.kept.set(ref, { head, records, at: now().getTime(), texts, answers, unsure, failures });
  }
}

function waitingText(
  compiled: Compiled,
  { document, state, standing }: TextState,
): readonly WaitingText[] {
  const changed = (standing?.changes.length ?? 0) > 0;
  if (state === "proposed" || (state === "approved" && !changed)) return [];
  const { approval, counting } = standing ?? {};
  const revised =
    state === "taken-over" &&
    approval?.fromCommit === false &&
    (standing?.lines ?? []).some(
      ({ row }) =>
        row.commit === approval.commit && row.parts.some((part) => part.changed === true),
    );
  return [
    {
      document: document.key as DocumentKey,
      name: document.name,
      department: document.department?.slice("org:".length),
      list:
        document.department === undefined
          ? "systems"
          : document.documentKind === "test_case"
            ? "tests"
            : "instructions",
      state,
      changed,
      revised,
      confirmed: standing?.confirmed === true,
      person: counting?.personName ?? null,
      since: counting?.at,
      word: counting?.commit ?? "",
      confirm:
        revised && standing !== undefined ? sealOf(compiled, document, { standing }) : undefined,
    },
  ];
}
