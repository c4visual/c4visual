import { KNOWLEDGE_TIMES, type KnowledgeContainerState } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeContainer } from "../db/schema.ts";
import { Seldom } from "./seldom.ts";

/** Without a request for so long the container counts as gone: it asks at least every 25 s, also with another version. */
export const KNOWLEDGE_GONE_MS = 90_000;
/** Without one for so long, two of its waits, it is not said to be here: not „connected“ without a condition, and no search by meaning. A restart is shorter. */
export const KNOWLEDGE_QUIET_MS = 2 * KNOWLEDGE_TIMES.wait;
/** How often the last contact is written down and a change of version is logged, at most. */
const WRITE_MS = 60_000;
/** How long a request without the right credential is worth mentioning; without another one it is over then. */
const REFUSED_MS = 10 * 60_000;

/** The row of the one container. */
const ROW = 1;

interface Contact {
  readonly version: string;
  readonly at: Date;
}

export interface ContainerPresenceOptions {
  readonly db: Database;
  /** The server's own version. */
  readonly version: string;
  /** Whether the server has a credential for a container. */
  readonly configured: boolean;
  readonly now: () => Date;
  readonly log: {
    info(object: object, message: string): void;
    warn(object: object, message: string): void;
    error(object: object, message: string): void;
  };
}

/** Whether the knowledge container is there: its last contact, in memory and, now and then, in the database. */
export class ContainerPresence {
  readonly #options: ContainerPresenceOptions;
  readonly #log: Seldom;
  readonly #writes: Seldom;
  #contact: Contact | null | undefined;
  #writing = false;
  #refusedAt: Date | null = null;
  /** Requests without the right credential since the last quiet time. */
  #refusals = 0;

  constructor(options: ContainerPresenceOptions) {
    this.#options = options;
    const now = () => options.now().getTime();
    this.#log = new Seldom(WRITE_MS, now);
    this.#writes = new Seldom(WRITE_MS, now);
  }

  /** A request with the right credential. Answers whether the version is the server's. */
  seen(version: string): boolean {
    const { log, now } = this.#options;
    const at = now();
    const same = version === this.#options.version;
    const before = this.#contact;
    const wasGone = before == null || at.getTime() - before.at.getTime() > KNOWLEDGE_GONE_MS;
    if ((before?.version !== version || wasGone) && this.#log.may(same ? "same" : "other")) {
      if (same) log.info({ version }, "knowledge container connected");
      else
        log.warn(
          { version, serverVersion: this.#options.version },
          "the knowledge container is of another version and gets no job until both are updated",
        );
    }
    this.#contact = { version, at };
    if (!this.#writing && this.#writes.may()) void this.#write({ version, at });
    return same;
  }

  /** A request without the right credential, or while the server has none. Anybody can cause one, and many. */
  refused(): void {
    const { configured, log, now } = this.#options;
    this.#refusedAt = now();
    this.#refusals += 1;
    if (this.#refusals > 1) return;
    if (configured)
      log.warn(
        {},
        "somebody asks for jobs of the knowledge container with a wrong credential: if it is yours, C4V_KNOWLEDGE_TOKEN must be the same on both sides",
      );
    // Without a container nobody looks when it ends, so this is said once.
    else
      log.info(
        {},
        "somebody asked for jobs of a knowledge container: if you run one, C4V_KNOWLEDGE_TOKEN is not set on the server",
      );
  }

  /** Called every few seconds: a flood of wrong requests is one line when it begins and one with its number when it is over. */
  watch(): void {
    const { log, now } = this.#options;
    if (this.#refusals === 0 || this.#refusedAt === null) return;
    if (now().getTime() - this.#refusedAt.getTime() <= REFUSED_MS) return;
    log.info({ requests: this.#refusals }, "no more requests with a wrong credential");
    this.#refusals = 0;
  }

  /**
   * One of the two has been updated and the other one not yet: the container is there, of another version. What it held
   * is not lost for that, and it is no failure.
   */
  get isUpdating(): boolean {
    const contact = this.#contact;
    if (contact == null || contact.version === this.#options.version) return false;
    return this.#options.now().getTime() - contact.at.getTime() <= KNOWLEDGE_GONE_MS;
  }

  /** Whether it has asked just now, in the server's version. What {@link state} calls `connected` and not `quiet`. */
  get isHere(): boolean {
    const { configured, now, version } = this.#options;
    const contact = this.#contact;
    if (!configured || contact == null || contact.version !== version) return false;
    return now().getTime() - contact.at.getTime() <= KNOWLEDGE_QUIET_MS;
  }

  /** The last such request, while it is recent and nobody has asked with the right credential since. */
  get refusedAt(): Date | null {
    const at = this.#refusedAt;
    if (at === null || this.#options.now().getTime() - at.getTime() > REFUSED_MS) return null;
    return this.#contact != null && this.#contact.at >= at ? null : at;
  }

  async state(): Promise<{
    readonly state: KnowledgeContainerState;
    /** Connected, but not heard of for {@link KNOWLEDGE_QUIET_MS}: it may restart, or have gone. Its work is still kept for it. */
    readonly quiet: boolean;
    readonly contact: Contact | null;
  }> {
    const contact = await this.#last();
    if (!this.#options.configured) return { state: "off", quiet: false, contact };
    if (contact === null) return { state: "waiting", quiet: false, contact };
    if (this.#options.now().getTime() - contact.at.getTime() > KNOWLEDGE_GONE_MS)
      return { state: "unreachable", quiet: false, contact };
    if (contact.version !== this.#options.version)
      return { state: "version", quiet: false, contact };
    return { state: "connected", quiet: !this.isHere, contact };
  }

  async #last(): Promise<Contact | null> {
    if (this.#contact !== undefined) return this.#contact;
    const [row] = await this.#options.db
      .select()
      .from(knowledgeContainer)
      .where(eq(knowledgeContainer.id, ROW));
    // A request may have come while this was read.
    this.#contact ??= row === undefined ? null : { version: row.version, at: row.lastContactAt };
    return this.#contact;
  }

  async #write({ version, at }: Contact): Promise<void> {
    const values = { version, lastContactAt: at };
    this.#writing = true;
    try {
      await this.#options.db
        .insert(knowledgeContainer)
        .values({ id: ROW, ...values })
        .onConflictDoUpdate({ target: knowledgeContainer.id, set: values });
    } catch (error) {
      this.#options.log.error({ err: error }, "contact of the knowledge container not stored");
    } finally {
      this.#writing = false;
    }
  }
}
