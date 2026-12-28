import type { KnowledgeContainerState } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeContainer } from "../db/schema.ts";

/** Without a request for so long the container counts as gone: it asks at least every 25 s, or every minute with another version. */
export const KNOWLEDGE_GONE_MS = 90_000;
/** How often the last contact is written down at most. */
const WRITE_MS = 60_000;
/** How often the log repeats that somebody asks with a wrong credential. */
const REFUSED_LOG_MS = 10 * 60_000;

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
  #contact: Contact | null | undefined;
  #written = 0;
  #refusedAt: Date | null = null;
  #refusedLogged = 0;

  constructor(options: ContainerPresenceOptions) {
    this.#options = options;
  }

  /** A request with the right credential. Answers whether the version is the server's. */
  seen(version: string): boolean {
    const { log, now } = this.#options;
    const at = now();
    const same = version === this.#options.version;
    const before = this.#contact;
    const wasGone = before == null || at.getTime() - before.at.getTime() > KNOWLEDGE_GONE_MS;
    if (before?.version !== version || wasGone) {
      if (same) log.info({ version }, "knowledge container connected");
      else
        log.warn(
          { version, serverVersion: this.#options.version },
          "the knowledge container is of another version and gets no job: update both together",
        );
    }
    this.#contact = { version, at };
    if (before?.version !== version || at.getTime() - this.#written >= WRITE_MS) {
      this.#written = at.getTime();
      void this.#write({ version, at });
    }
    return same;
  }

  /** A request without the right credential, or while the server has none. */
  refused(): void {
    const at = this.#options.now();
    this.#refusedAt = at;
    if (at.getTime() - this.#refusedLogged < REFUSED_LOG_MS) return;
    this.#refusedLogged = at.getTime();
    this.#options.log.warn(
      {},
      this.#options.configured
        ? "somebody asked for jobs of the knowledge container with a wrong credential: C4V_KNOWLEDGE_TOKEN must be the same on both sides"
        : "a knowledge container asks for jobs, but C4V_KNOWLEDGE_TOKEN is not set on the server",
    );
  }

  get refusedAt(): Date | null {
    return this.#refusedAt;
  }

  async state(): Promise<{
    readonly state: KnowledgeContainerState;
    readonly contact: Contact | null;
  }> {
    const contact = await this.#last();
    if (!this.#options.configured) return { state: "off", contact };
    if (contact === null) return { state: "waiting", contact };
    if (this.#options.now().getTime() - contact.at.getTime() > KNOWLEDGE_GONE_MS)
      return { state: "unreachable", contact };
    return { state: contact.version === this.#options.version ? "connected" : "version", contact };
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
    await this.#options.db
      .insert(knowledgeContainer)
      .values({ id: ROW, ...values })
      .onConflictDoUpdate({ target: knowledgeContainer.id, set: values })
      .catch((error: unknown) => {
        this.#written = 0;
        this.#options.log.error({ err: error }, "contact of the knowledge container not stored");
      });
  }
}
