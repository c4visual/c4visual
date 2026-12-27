import type { FastifyInstance } from "fastify";

/**
 * Logs refusals and failures of anonymous routes (ADR-0052 §3), whose own request lines are switched off: by route and status only, without the
 * address, the user id, a request id or what the request was about. A success leaves no line.
 */
export function registerAnonymousRoutes(app: FastifyInstance): void {
  app.addHook("onResponse", (request, reply, done) => {
    const { config, url } = request.routeOptions;
    if (config.anonymous === true && reply.statusCode >= 400) {
      app.log.info({ route: `${request.method} ${url}`, statusCode: reply.statusCode }, "refused");
    }
    done();
  });
}
