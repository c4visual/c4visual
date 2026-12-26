import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { CommitUploadResponse, UploadPreview, UploadRequest } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import type { FastifyInstance } from "fastify";
import { strToU8, Zip, ZipPassThrough, zipSync } from "fflate";
import type { z } from "zod";
import type { CompileFunction } from "../src/model/model-service.ts";

/** The golden example workspace (with its README, which uploads ignore). */
export const EXAMPLE_DIR = fileURLToPath(
  new URL("../../../examples/muster-fertigung/", import.meta.url),
);

export const WORKSPACE_CONFIG = '{ "dslVersion": "0" }\n';

/**
 * Test timeouts for writes through git. An upload compiles the staged files and commits them
 * with a fixed number of git processes (5 to 7, for any number of files), and every request after
 * it resolves the ref with git again. On CI (19 runs) the slowest test of `test/uploads.test.ts`
 * took 1.7 s and the example upload 2.5 s;
 * on a fully loaded Windows machine (parallel sessions, CPU at 100 %) up to 5.0 s and 7.6 s, so
 * Vitest's default of 5 s does not fit: `UPLOAD_TIMEOUT` stays. Files on it that run proposals
 * reach 10 s on CI (`test/interview-persona-runner.test.ts`) and, in a full server run on that
 * machine, the 15 s themselves (`test/proposal-refresh.test.ts`'s walkthroughs).
 * `EXAMPLE_UPLOAD_TIMEOUT` is for what writes the example many times over: the 500-operation
 * import (up to 25 s on CI), the demo load and seed, and an interview over the example.
 */
export const UPLOAD_TIMEOUT = 15_000;
export const EXAMPLE_UPLOAD_TIMEOUT = 30_000;

/** Every file below `dir` (POSIX paths, sorted) as UTF-8 text. */
export async function readTree(dir: string): Promise<Map<string, string>> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files: Array<[string, string]> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const absolute = join(entry.parentPath, entry.name);
    files.push([relative(dir, absolute).replaceAll(sep, "/"), await readFile(absolute, "utf8")]);
  }
  return new Map(files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** A zip (deflated) of `files`, base64 for `{ kind: "zip", data }`. */
export function zipBase64(files: Iterable<readonly [string, string | Uint8Array]>): string {
  const entries: Record<string, Uint8Array> = {};
  for (const [name, content] of files) {
    entries[name] = typeof content === "string" ? strToU8(content) : content;
  }
  return Buffer.from(zipSync(entries)).toString("base64");
}

/** A zip built entry by entry (stored), so names may repeat or be anything at all. */
export function rawZipBase64(files: ReadonlyArray<readonly [string, string | Uint8Array]>): string {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const [name, content] of files) {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(typeof content === "string" ? strToU8(content) : content, true);
  }
  zip.end();
  return Buffer.concat(chunks).toString("base64");
}

/** `{ kind: "files" }` upload body. */
export function filesBody(files: Record<string, string>): z.input<typeof UploadRequest> {
  return {
    kind: "files",
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
  };
}

export interface Answer<T> {
  readonly status: number;
  readonly body: T;
}

/** `POST /api/v1/refs/:ref/uploads`. */
export async function stage(
  app: FastifyInstance,
  cookie: string,
  ref: string,
  payload: unknown,
): Promise<Answer<UploadPreview & { code?: string; details?: Record<string, unknown> }>> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/refs/${encodeURIComponent(ref)}/uploads`,
    headers: { cookie },
    payload: payload as object,
  });
  return { status: response.statusCode, body: response.json() };
}

/** `POST /api/v1/refs/:ref/uploads/:id/commit`. */
export async function commitStaged(
  app: FastifyInstance,
  cookie: string,
  ref: string,
  id: string,
  payload: object = {},
): Promise<Answer<CommitUploadResponse & { code?: string; details?: Record<string, unknown> }>> {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/refs/${encodeURIComponent(ref)}/uploads/${id}/commit`,
    headers: { cookie },
    payload,
  });
  return { status: response.statusCode, body: response.json() };
}

/** `GET` a JSON route with the session cookie. */
export async function getJson<T = Record<string, unknown>>(
  app: FastifyInstance,
  cookie: string,
  url: string,
  headers: Record<string, string> = {},
): Promise<Answer<T> & { headers: Record<string, unknown> }> {
  const response = await app.inject({ method: "GET", url, headers: { cookie, ...headers } });
  const body = response.statusCode === 304 ? undefined : response.json();
  return { status: response.statusCode, body: body as T, headers: response.headers };
}

/** The engine's `compile`, counting calls. */
export function countingCompile(): CompileFunction & { readonly calls: number } {
  let calls = 0;
  const counted: CompileFunction = async (files, documents) => {
    calls++;
    return compile(files, documents);
  };
  return Object.defineProperty(counted, "calls", { get: () => calls }) as CompileFunction & {
    readonly calls: number;
  };
}
