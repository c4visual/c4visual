import { AsyncLocalStorage } from "node:async_hooks";
import type { FastifyInstance, FastifyRequest } from "fastify";

/**
 * Who a compile runs for: the signed-in user of the request whose code asks the compile
 * pool for it. The pool reads {@link current} when it admits a task and lets one caller hold only
 * some of its workers (`CompilePoolOptions.caller`, `maxRunningPerCaller`), so one user's slow
 * compiles (hostile uploads, each up to the execution deadline) never keep every worker from the
 * others. Every route counts: REST, MCP and git over HTTP all compile for their caller.
 *
 * The request travels in an `AsyncLocalStorage`, as the load monitor's does, so no service
 * between the route and the pool passes a user along. The user is read late: the access-control
 * hook sets `request.auth` after this hook ran. Work outside a request (startup, schedules) and
 * routes of role `public` have no caller and are never held back. The public demo's visitors
 * (ADR-0037) share one user id, so together they are one caller.
 */
export class CompileCallers {
  private readonly storage = new AsyncLocalStorage<FastifyRequest>();

  /** The user id of the request this code runs in, if it runs in one and its caller signed in. */
  readonly current = (): string | undefined => this.storage.getStore()?.auth?.userId;

  /** The hooks of every route; register before the routes. */
  register(app: FastifyInstance): void {
    app.addHook("onRequest", (request, _reply, done) => {
      this.storage.run(request, done);
    });
    // A request body is parsed in the socket's context: the handler runs in the request's again.
    app.addHook("preValidation", (request, _reply, done) => {
      this.storage.run(request, done);
    });
  }
}
