import { type ChildProcess, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { KnowledgeTexts } from "@c4visual/api-contract";

type Texts = readonly Pick<KnowledgeTexts["texts"][number], "kind" | "text">[];

/** The program beside this one in the image, and what it reads there. */
const PROGRAM = fileURLToPath(new URL("./model.mjs", import.meta.url));
const READS = [
  PROGRAM,
  fileURLToPath(new URL("./model/", import.meta.url)),
  fileURLToPath(new URL("./node_modules/", import.meta.url)),
];

/** The model takes 0.8 GB while it is loaded, so it goes when nobody has needed it for a while. */
const IDLE_MS = 10 * 60_000;
/** A few passages take a second; the first ones wait for the model to load, on a busy host longer. */
const ANSWER_MS = 120_000;

export interface ModelOptions {
  /** Tests bring a program of their own. */
  readonly program?: string;
  readonly idleMs?: number;
  readonly answerMs?: number;
}

/**
 * The search model (ADR-0053 §11) in a process of its own, started when it is needed. It gets texts and hands back numbers: no file from outside, no
 * credential, no address. Its native part needs `--allow-addons`, which is why it never shares a process with a reader.
 */
export class Model {
  readonly #options: ModelOptions;
  #child: { readonly process: ChildProcess; readonly lines: AsyncIterator<string> } | undefined;
  #idle: ReturnType<typeof setTimeout> | undefined;

  constructor(options: ModelOptions = {}) {
    this.#options = options;
  }

  /**
   * The numbers of each text in base64, in their order.
   *
   * @throws when the process ends or takes too long; the next call starts a new one
   */
  async numbers(texts: Texts, signal: AbortSignal): Promise<string[]> {
    signal.throwIfAborted();
    clearTimeout(this.#idle);
    this.#child ??= this.#start();
    const { process: child, lines } = this.#child;
    const stopped = () => child.kill("SIGKILL");
    const over = AbortSignal.any([
      signal,
      AbortSignal.timeout(this.#options.answerMs ?? ANSWER_MS),
    ]);
    over.addEventListener("abort", stopped, { once: true });
    try {
      for (const { kind, text } of texts) child.stdin?.write(`${lineOf({ kind, text })}\n`);
      const numbers: string[] = [];
      while (numbers.length < texts.length) {
        const { value, done } = await lines.next();
        if (done === true) throw new Error("the search model has ended");
        numbers.push(value);
      }
      this.#idle = setTimeout(() => void this.end(), this.#options.idleMs ?? IDLE_MS);
      this.#idle.unref();
      return numbers;
    } catch (error) {
      await this.end();
      throw error;
    } finally {
      over.removeEventListener("abort", stopped);
    }
  }

  /** Whether its process is there. */
  get isRunning(): boolean {
    return this.#child !== undefined;
  }

  /** Ends the process and waits until its memory is free. */
  async end(): Promise<void> {
    clearTimeout(this.#idle);
    const child = this.#child?.process;
    this.#child = undefined;
    if (child === undefined || child.exitCode !== null || child.signalCode !== null) return;
    const ended = new Promise((resolve) => child.once("close", resolve));
    child.kill("SIGKILL");
    await ended;
  }

  #start() {
    const { program } = this.#options;
    const child = spawn(
      process.execPath,
      [
        "--permission",
        "--allow-addons",
        ...(program === undefined ? READS : [program]).map((path) => `--allow-fs-read=${path}`),
        "--no-experimental-sqlite",
        "--disable-sigusr1",
        "--disallow-code-generation-from-strings",
        "--disable-proto=delete",
        program ?? PROGRAM,
      ],
      // Without this variable its library sends usage data to its maker. Its error output may quote a text, so nobody reads it.
      { env: { ORT_DISABLE_TELEMETRY: "1" }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
    );
    // A process that has gone is told by its output, which ends.
    child.once("error", () => {});
    child.stdin.on("error", () => {});
    preferForKill(child.pid);
    return { process: child, lines: createInterface(child.stdout)[Symbol.asyncIterator]() };
  }
}

/** Reading by lines ends one at these two as well, and `JSON.stringify` leaves them as they are. */
const lineOf = (value: object) =>
  JSON.stringify(value).replace(/[\u2028\u2029]/g, (sign) =>
    sign === "\u2028" ? "\\u2028" : "\\u2029",
  );

/** When the container's memory is used up, the kernel shall end this process and never the program itself. */
function preferForKill(pid: number | undefined): void {
  try {
    writeFileSync(`/proc/${pid}/oom_score_adj`, "900");
  } catch {
    // It has ended already, or this is no Linux.
  }
}
