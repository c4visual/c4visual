import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fastifyStatic } from "@fastify/static";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { addRoute, ROUTES } from "../routes/descriptors.ts";
import { helpFileFor, loadHelpFiles } from "./help.ts";
import { helpContentSecurityPolicy } from "./security-headers.ts";

/** Vite's hashed build output (`build.assetsDir`): a changed file gets a new name. */
const ASSETS_PREFIX = "/assets/";
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
/** The app shell and the files next to it keep their names: revalidate them on every load. */
const REVALIDATE = "no-cache";

/**
 * Path prefixes the app shell never answers: the API, the MCP endpoint and git keep their JSON 404,
 * a missing asset must not come back as HTML (and be cached for a year), and `/.well-known/`
 * lookups (e.g. OAuth discovery by MCP clients) must not mistake the shell for metadata.
 */
const NOT_THE_APP = ["/api", "/mcp", "/git", "/assets", "/.well-known", "/help"] as const;

/** What a public demo adds to the app shell's `<head>` (`C4V_PUBLIC_DEMO_NOINDEX`, ADR-0037). */
export const NOINDEX_META = '<meta name="robots" content="noindex" />';

/**
 * `shell` (the build's `index.html`) with {@link NOINDEX_META} as the first element of its
 * `<head>`. A shell without a `<head>` tag is no build of the app.
 *
 * @throws Error for a shell without `<head>`
 */
export function withNoindex(shell: string): string {
  const head = /<head(?:\s[^>]*)?>/i.exec(shell);
  if (head === null) throw new Error("The web app's index.html has no <head>");
  const end = head.index + head[0].length;
  return `${shell.slice(0, end)}\n    ${NOINDEX_META}${shell.slice(end)}`;
}

/** The web app, as {@link registerSpa} found it. */
export interface Spa {
  /** The absolute path of the build output. */
  readonly root: string;
  /**
   * Answers a request no route matched if it belongs to the app: a top-level file of the build
   * (`/favicon.svg`), or else `index.html` for any other GET or HEAD outside {@link NOT_THE_APP},
   * so client-side routes (deep links like `/r/scenario%2Ferp-2027/process/o2c`) survive a reload.
   * Returns `undefined` for everything else (the caller sends its 404).
   */
  notFound(request: FastifyRequest, reply: FastifyReply): FastifyReply | undefined;
}

/** The path of a request URL without its query; the raw, still percent-encoded form. */
function pathOf(url: string): string {
  const query = url.indexOf("?");
  return query === -1 ? url : url.slice(0, query);
}

function isAppPath(path: string): boolean {
  return !NOT_THE_APP.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

async function listBuild(root: string): Promise<Set<string> | null> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    if (!entries.some((entry) => entry.isFile() && entry.name === "index.html")) return null;
    return new Set(
      entries
        .filter((entry) => entry.isFile() && entry.name !== "index.html")
        .map((entry) => entry.name),
    );
  } catch {
    return null;
  }
}

/**
 * Serves the built web app (`apps/web/dist`) from `webDir` (overview §2): `/assets/*` with
 * immutable one-year caching, the other top-level files and `index.html` revalidated (`no-cache`).
 * Everything is public: the app shell holds no model data and shows the login itself; the data
 * stays behind the API's role checks.
 *
 * If `webDir` has no `index.html`, logs a warning and returns `null`: the server then serves the
 * API and the MCP endpoint only (development, where Vite serves the app).
 *
 * With `options.noindex` (a public demo, ADR-0037) the app shell is read once and answered with
 * {@link NOINDEX_META} in its `<head>`, from memory; every other file is served as it is.
 */
export async function registerSpa(
  app: FastifyInstance,
  webDir: string,
  options: { readonly noindex?: boolean } = {},
): Promise<Spa | null> {
  const root = resolve(webDir);
  const files = await listBuild(root);
  if (files === null) {
    app.log.warn({ webDir: root }, "web app not built (no index.html): serving the API only");
    return null;
  }

  const help = await loadHelpFiles(root);
  const helpPolicy = helpContentSecurityPolicy(help.scriptHashes);

  // `serve: false`: no routes of its own (access control needs a role on every route), only
  // `reply.sendFile`, which rejects `..` and non-canonical paths and answers ETag and ranges.
  await app.register(fastifyStatic, { root, serve: false, dotfiles: "deny", index: false });

  addRoute(app, ROUTES.webAssets, async (request, reply) => {
    const { "*": file = "" } = request.params as { "*"?: string };
    // A missing file ends in the not-found handler, which never answers /assets/ with the app.
    return reply.sendFile(`${ASSETS_PREFIX}${file}`, { maxAge: ONE_YEAR_MS, immutable: true });
  });

  const revalidated = (reply: FastifyReply, file: string) =>
    reply.header("cache-control", REVALIDATE).sendFile(file, { cacheControl: false });
  const noindexShell =
    options.noindex === true
      ? withNoindex(await readFile(resolve(root, "index.html"), "utf8"))
      : null;

  return {
    root,
    notFound(request, reply) {
      if (request.method !== "GET" && request.method !== "HEAD") return undefined;
      const path = pathOf(request.url);
      // The help (the documentation site): compare the raw path with the exact build manifest,
      // never decode it. Unknown, private and traversal names stay JSON 404s, never index.html.
      if (path === "/help") return help.files.size > 0 ? reply.redirect("/help/") : undefined;
      if (path.startsWith("/help/")) {
        const file = helpFileFor(path, help.files);
        if (file === undefined) return undefined;
        // VitePress's hashed assets keep their names like the app's; pages are revalidated.
        if (file.startsWith("assets/"))
          return reply.sendFile(`/help/${file}`, { maxAge: ONE_YEAR_MS, immutable: true });
        if (file.endsWith(".html")) reply.header("content-security-policy", helpPolicy);
        return revalidated(reply, `/help/${file}`);
      }
      if (!isAppPath(path)) return undefined;
      const name = path.slice(1);
      if (files.has(name)) return revalidated(reply, `/${name}`);
      if (noindexShell !== null) {
        return reply
          .header("cache-control", REVALIDATE)
          .type("text/html; charset=utf-8")
          .send(noindexShell);
      }
      return revalidated(reply, "/index.html");
    },
  };
}
