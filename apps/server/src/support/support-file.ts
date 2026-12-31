import type {
  AiAvailability,
  AiProviderFailure,
  CompilePoolStats,
  KnowledgeContainerState,
  KnowledgeJobStatus,
  MailState,
  MirrorState,
} from "@c4visual/api-contract";
import type { AiProviderStatus } from "../ai/provider-status.ts";
import { describeAiSettings } from "../ai/settings.ts";
import type { Config } from "../config.ts";
import type { Database } from "../db/client.ts";
import type { ContainerPresence } from "../knowledge-jobs/presence.ts";
import type { KnowledgeJobs } from "../knowledge-jobs/service.ts";
import type { MailService } from "../mail/mail-service.ts";
import type { MirrorService } from "../mirror/mirror-service.ts";
import type { Meaning } from "../search/meaning.ts";
import { buildInfo } from "../version.ts";
import {
  areasSection,
  databaseSection,
  memoryRow,
  Parts,
  programRow,
  repositorySection,
  row,
  setUpSection,
} from "./checks.ts";
import { type Row, type Section, supportFileName, supportText } from "./file.ts";
import type { SupportLog } from "./log.ts";
import { Shown, type SupportWord } from "./shown.ts";

export interface SupportFileDeps {
  readonly db: Database;
  readonly config: Config;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly log: SupportLog;
  readonly now: () => Date;
  readonly compilePool: () => CompilePoolStats | undefined;
  readonly presence: Pick<ContainerPresence, "state">;
  readonly jobs: Pick<KnowledgeJobs, "list">;
  readonly meaning: Pick<Meaning, "state">;
  readonly mail: Pick<MailService, "status">;
  readonly mirror: Pick<MirrorService, "status">;
  readonly aiStatus: Pick<AiProviderStatus, "lastFailure">;
}

const { word } = Shown;

const CONTAINER = {
  off: "not set up",
  waiting: "not in touch yet",
  connected: "connected",
  unreachable: "not reachable",
  version: "different versions",
} as const satisfies Record<KnowledgeContainerState, SupportWord>;

const MEANING = {
  on: "on",
  off: "off",
  "no-container": "no container",
  memory: "too little memory",
  busy: "paused for a file",
  broken: "model does not work",
} as const satisfies Record<Meaning["state"], SupportWord>;

const JOB = {
  waiting: "waiting",
  running: "running",
  done: "done",
  failed: "failed",
} as const satisfies Record<KnowledgeJobStatus["status"], SupportWord>;

const MAIL = {
  off: "not set up",
  idle: "nothing yet",
  ok: "ok",
  failing: "failing",
} as const satisfies Record<MailState, SupportWord>;

const MIRROR = {
  off: "not set up",
  running: "running",
  ok: "ok",
  failing: "failing",
} as const satisfies Record<MirrorState, SupportWord>;

const AI = {
  disabled: "off",
  missing_key: "no key",
  available: "available",
} as const satisfies Record<AiAvailability, SupportWord>;

const AI_FAILURE = {
  key_refused: "key refused",
  model_unavailable: "model unavailable",
  request_rejected: "request rejected",
  rate_limited: "rate limited",
  provider_unavailable: "provider unavailable",
  timeout: "timeout",
  network: "network",
} as const satisfies Record<AiProviderFailure, SupportWord>;

const at = (
  label: "since" | "last success" | "last failure" | "last",
  time: Date | string | null,
) => (time === null ? [] : [word(label), Shown.time(new Date(time))]);

/** Puts the support file together (ADR-0056): what `Shown` lets through and nothing else. */
export class SupportFile {
  readonly #deps: SupportFileDeps;
  readonly #started: Date;
  readonly #asked = new Parts();
  #running: Promise<{ readonly name: string; readonly text: string }> | undefined;

  constructor(deps: SupportFileDeps) {
    this.#deps = deps;
    this.#started = deps.now();
  }

  /** Two admins at once get the same one: its checks run once. */
  make(): Promise<{ readonly name: string; readonly text: string }> {
    this.#running ??= this.#make().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  async #make() {
    const { db, config, env, log, now } = this.#deps;
    const made = now();
    const found = await Promise.all([
      databaseSection(this.#asked, db),
      repositorySection(this.#asked, config.repoPath),
      areasSection(this.#asked, db),
      this.#parts(),
    ]);
    const [database, repository, areas, parts] = found;
    const sections: Section[] = [
      { title: "SERVER", rows: this.#server() },
      ...[database, repository, setUpSection(env, config), areas, parts],
    ];
    return { name: supportFileName(made), text: supportText(made, sections, log, this.#started) };
  }

  #server(): readonly Row[] {
    const { version, commit } = buildInfo();
    const pool = this.#deps.compilePool();
    return [
      row("version", [Shown.build(version)], [word("commit"), Shown.commitId(commit)]),
      row("started", [Shown.time(this.#started)]),
      programRow(),
      memoryRow(),
      ...(pool === undefined
        ? []
        : [
            row(
              "compile workers",
              [Shown.count(pool.capacity)],
              [word("busy"), Shown.count(pool.running.interactive + pool.running.interview)],
              [word("waiting"), Shown.count(pool.queued.interactive + pool.queued.interview)],
              [word("crashed"), Shown.count(pool.crashes)],
            ),
          ]),
    ];
  }

  async #parts(): Promise<Section> {
    const { db, config, presence, jobs, meaning, mail, mirror, aiStatus } = this.#deps;
    const rows = await Promise.all([
      this.#asked.rowsOf("knowledge container", async () => {
        const { state, quiet, awaited, contact } = await presence.state();
        const is = awaited
          ? "waiting for the container"
          : quiet
            ? "no contact right now"
            : CONTAINER[state];
        return [
          row(
            "knowledge container",
            [word(is)],
            contact === null ? [] : [word("version"), Shown.build(contact.version)],
            at("last", contact?.at ?? null),
          ),
          row("search by meaning", [word(MEANING[meaning.state])]),
        ];
      }),
      this.#asked.rowsOf("reading jobs", async () => {
        const { jobs: open, selfTest } = await jobs.list();
        const running = open.filter(({ status }) => status === "running").length;
        return [
          row(
            "reading jobs",
            [word("running"), Shown.count(running)],
            [word("waiting"), Shown.count(open.length - running)],
          ),
          row(
            "last self-test",
            [word(selfTest === null ? "none" : JOB[selfTest.status])],
            selfTest?.reason == null ? [] : [word(selfTest.reason)],
          ),
        ];
      }),
      this.#asked.rowsOf("email", async () => {
        const { state, queued, lastError, lastSuccessAt } = await mail.status();
        return [
          row(
            "email",
            [word(MAIL[state])],
            at("since", lastError?.since ?? null),
            [word("waiting"), Shown.count(queued)],
            at("last success", lastSuccessAt),
          ),
        ];
      }),
      this.#asked.rowsOf("mirror", async () => {
        const { state, lastError, lastSuccessAt } = mirror.status();
        return [
          row(
            "mirror",
            // It tries again and again: that it does so right now is no news, that it has failed since is.
            // An empty repository: nothing has reached the other server yet, so it is not known whether it can.
            [
              word(
                lastError !== null
                  ? "failing"
                  : state === "ok" && lastSuccessAt === null
                    ? "nothing to push yet"
                    : MIRROR[state],
              ),
            ],
            at("since", lastError?.since ?? null),
            at("last success", lastSuccessAt),
          ),
        ];
      }),
      this.#asked.rowsOf("AI assistant", async () => {
        const { availability } = await describeAiSettings(
          db,
          config.ai.apiKey !== null,
          config.ai.defaultModel,
        );
        const failed = aiStatus.lastFailure();
        return [
          row(
            "AI assistant",
            [word(AI[availability])],
            failed === null
              ? []
              : [...at("last failure", failed.at), word(AI_FAILURE[failed.reason])],
          ),
        ];
      }),
    ]);
    return { title: "PARTS", rows: rows.flat() };
  }
}
