import type { ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { FastifyInstance } from "fastify";
import { REPEAT_LIMITS, type RequestMemory } from "./routes/request-memory.ts";

/**
 * When each part of a stop is over at the latest, in milliseconds since it began, in their order (#1060). One timetable instead of a limit for each wait: how
 * long the server takes is its last number, however many waits there are. It stays below the 30 seconds that our Compose files and Kubernetes give the server.
 */
export const STOP_UNTIL = {
  /** The saves that run, and the open requests; then their connections are cut. */
  requests: 18_000,
  /** Saves that began meanwhile and whose connection is gone (#1022). */
  lateSaves: 22_000,
  /** The services, one after the other. */
  services: 23_500,
  /** Whatever save still runs then. */
  lastSaves: 26_000,
  /** `afterClose`: the database. */
  database: 27_000,
} as const;

/** The time as a stop sees it; tests have one of their own. */
export interface StopClock {
  now(): number;
  /** Runs `then` after `ms`; what it returns calls that off. */
  after(ms: number, then: () => void): () => void;
}

const CLOCK: StopClock = {
  now: () => performance.now(),
  after: (ms, then) => {
    const timer = setTimeout(then, ms);
    return () => clearTimeout(timer);
  },
};

/** How soon it is looked again whether the server takes no more connections. */
const LOOK_AGAIN_MS = 10;

/**
 * The stop of the server, the only place with hooks for it (`test/stopping.test.ts` holds that). What open requests hang on ends first ({@link first}), then it
 * waits for the saves and the open requests, stops the services in the reverse order of their registration, and closes the database. Every wait has a limit, with
 * a warning when it is reached.
 *
 * Made before any service is registered; {@link complete} comes after them all.
 */
export class Stopping {
  private readonly app: FastifyInstance;
  private readonly saves: RequestMemory;
  private readonly clock: StopClock;
  private began: number | undefined;
  private readonly ends: (() => void)[] = [];
  private callOffLook: () => void = () => {};
  /** By connection, the answers to requests from before the stop that have not gone out whole. */
  private readonly open = new Map<Socket, Set<ServerResponse>>();
  private allAnswered: () => void = () => {};

  constructor(
    app: FastifyInstance,
    saves: RequestMemory,
    options: {
      readonly clock?: StopClock | undefined;
      readonly afterClose?: (() => Promise<void>) | undefined;
    } = {},
  ) {
    this.app = app;
    this.saves = saves;
    this.clock = options.clock ?? CLOCK;
    app.addHook("preClose", async () => {
      this.began = this.clock.now();
      for (const end of this.ends) this.endNow(end);
      // The saves as well: one whose connection was torn has no open request.
      await Promise.all([this.waitForSaves("requests"), this.waitForRequests()]);
      this.endConnections();
    });
    // Answers that wait behind another one on the same connection never close when it breaks (Node), so its end counts for them all.
    app.server.on("connection", (socket: Socket) => {
      socket.once("close", () => this.answered(socket));
    });
    app.server.on("request", ({ socket }, answer) => {
      // What comes later is refused by Fastify at once.
      if (this.began !== undefined) return;
      const answers = this.open.get(socket) ?? new Set();
      this.open.set(socket, answers.add(answer));
      answer.once("close", () => {
        answers.delete(answer);
        if (answers.size === 0) this.answered(socket);
      });
    });
    // Close hooks run in the reverse order of their registration: registered first, this one runs last. The database closes in it, so whatever has begun until
    // here ends before, and nothing begins any more (#1022).
    app.addHook("onClose", async () => {
      await this.waitForSaves("lastSaves", REPEAT_LIMITS.stopMs);
      saves.close();
      const close = options.afterClose;
      if (close !== undefined && !(await this.isOver(close, this.left("database"))))
        app.log.warn("stopping although the database is not closed yet");
    });
  }

  /** Ends at once, before any wait, what an open request may hang on. Nobody waits for it. */
  first(end: () => void): void {
    this.ends.push(end);
  }

  /** Stops a service once no request is open any more, before every service registered earlier. */
  onStop(name: string, stop: () => unknown): void {
    this.app.addHook("onClose", async () => {
      // Half of what is left: those after one that hangs get their time as well.
      if (await this.isOver(stop, this.left("services") / 2)) return;
      this.app.log.warn({ service: name }, "stopping although a service still works");
    });
  }

  /** After every service: its hook runs before theirs. */
  complete(): void {
    // No request is open any more: a save whose request was still on its way in when the server began to stop, and whose connection broke then, ends before
    // anything it needs is closed (#1022).
    this.app.addHook("onClose", async () => {
      this.callOffLook();
      await this.waitForSaves("lateSaves", REPEAT_LIMITS.stopMs);
    });
  }

  /** What fails here, now or later, must keep nothing else from ending. */
  private endNow(end: () => void): void {
    Promise.resolve()
      .then(end)
      .catch((error: unknown) => {
        this.app.log.error({ err: error }, "open work was not ended at the stop");
      });
  }

  /** Nothing is on its way on this connection any more. */
  private answered(socket: Socket): void {
    this.open.delete(socket);
    if (this.open.size === 0) this.allAnswered();
  }

  /**
   * Before the server closes: Node then ends every connection it takes for idle, also one whose whole answer it has but has not sent out yet. An answer over a
   * slow line would arrive cut off.
   */
  private async waitForRequests(): Promise<void> {
    const answered = new Promise<void>((resolve) => {
      if (this.open.size === 0) resolve();
      else this.allAnswered = resolve;
    });
    if (await this.isOver(() => answered, this.left("requests"))) return;
    this.app.log.warn("stopping although requests are still open");
  }

  /**
   * Ends what is still connected once the server takes nothing new. Fastify would wait for it without a limit: also for a connection that never asked for
   * anything, as browsers open some ahead.
   */
  private endConnections(): void {
    const { server } = this.app;
    this.callOffLook = this.clock.after(LOOK_AGAIN_MS, () => {
      if (server.listening) this.endConnections();
      else server.closeAllConnections();
    });
  }

  private async waitForSaves(until: keyof typeof STOP_UNTIL, most = Infinity): Promise<void> {
    await this.isOver(() => this.saves.settled(), Math.min(this.left(until), most));
    const { running } = this.saves;
    if (running > 0) this.app.log.warn({ running }, "stopping although saves still run");
  }

  private left(until: keyof typeof STOP_UNTIL): number {
    const now = this.clock.now();
    return Math.max(0, STOP_UNTIL[until] - (now - (this.began ?? now)));
  }

  /** Whether `work` ends within `ms`; it is always begun. Rejects as it does. */
  private isOver(work: () => unknown, ms: number): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const callOff = this.clock.after(ms, () => resolve(false));
      Promise.resolve()
        .then(work)
        .then(() => resolve(true), reject)
        .finally(callOff);
    });
  }
}
