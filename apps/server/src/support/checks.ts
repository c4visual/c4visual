import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, readFile, statfs } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { AREAS, type Area } from "@c4visual/api-contract";
import { parseGitVersion } from "@c4visual/workspace";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { readAreasOff } from "../areas/areas.ts";
import { CONFIG_VARIABLES, type Config } from "../config.ts";
import type { Database } from "../db/client.ts";
import { MIGRATIONS_FOLDER } from "../db/migrate.ts";
import { serializeError } from "../logging.ts";
import type { Row, Said, Section } from "./file.ts";
import { Shown, type SupportWord } from "./shown.ts";

// What the support file says of the server, its database and its repository (ADR-0056). The server and the command ask the same; none of it changes anything.

/** So long a part has to answer: one that hangs must not hold up what the others say. The command waits longer, since looking for a host that is gone takes some seconds. */
export const SUPPORT_WAIT_MS = 2_000;
export const SUPPORT_COMMAND_WAIT_MS = 10_000;

const { word } = Shown;
export const row = (label: SupportWord, ...says: Said): Row => ({ label, says });

/** Why something could not be found out. */
const failure = (error: unknown): readonly Shown[] => {
  const { type, code } = serializeError(error instanceof Error ? error : new Error("not an error"));
  return [Shown.code(code) ?? Shown.errorClass(type)];
};

/** Asks the parts, each on its own. One whose last question still runs is not asked once more: a click waits for that one again. */
export class Parts {
  readonly #open = new Map<SupportWord, Promise<readonly Row[]>>();

  /** What `work` says, or that it did not answer or failed. Never throws, whatever becomes of `work`. */
  async rowsOf(
    label: SupportWord,
    work: () => Promise<readonly Row[]>,
    waitMs = SUPPORT_WAIT_MS,
  ): Promise<readonly Row[]> {
    const said = this.#open.get(label) ?? this.#ask(label, work);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<readonly Row[]>((resolve) => {
      timer = setTimeout(() => resolve([row(label, [word("no answer in time")])]), waitMs);
    });
    try {
      return await Promise.race([said, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  #ask(label: SupportWord, work: () => Promise<readonly Row[]>): Promise<readonly Row[]> {
    const said = (async () => work())()
      .catch((error: unknown) => [row(label, [word("failed")], failure(error))])
      .finally(() => this.#open.delete(label));
    this.#open.set(label, said);
    return said;
  }
}

const numbersOf = (version: string) => version.split(".").map(Number);
const SYSTEMS: Partial<Record<string, SupportWord>> = {
  linux: "linux",
  win32: "win32",
  darwin: "darwin",
};
const PROCESSORS: Partial<Record<string, SupportWord>> = { x64: "x64", arm64: "arm64" };

export const programRow = (): Row =>
  row(
    "runs on",
    [word("Node"), Shown.numbers(numbersOf(process.versions.node))],
    [
      word(SYSTEMS[process.platform] ?? "another system"),
      word(PROCESSORS[process.arch] ?? "another processor"),
    ],
  );

/** Of this process: the command has nothing to say about the memory of the server. */
export function memoryRow(): Row {
  // Without a limit of the container this is as much as an address can be.
  const limit = process.constrainedMemory();
  return row(
    "memory",
    [Shown.bytes(process.memoryUsage.rss(), "MB"), word("in use")],
    [word("limit"), limit > 0 && limit < 2 ** 50 ? Shown.bytes(limit, "MB") : word("none")],
  );
}

export const databaseSection = async (
  parts: Parts,
  db: Database | null,
  waitMs = SUPPORT_WAIT_MS,
): Promise<Section> => ({
  title: "DATABASE",
  rows:
    db === null
      ? [row("answers", [word("not known here")])]
      : await parts.rowsOf(
          "answers",
          async () => {
            const started = performance.now();
            const asked = async <T>(query: ReturnType<typeof sql>) =>
              ((await db.execute(query)) as unknown as { rows: T[] }).rows;
            const [server] = await asked<{ version: number }>(
              sql`select current_setting('server_version_num')::int as version`,
            );
            const version = Number(server?.version);
            const [table] = await asked<{ present: boolean }>(
              sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
            );
            const applied =
              table?.present === true
                ? await asked<{ at: string | null }>(
                    sql`select created_at::text as at from drizzle.__drizzle_migrations`,
                  )
                : [];
            // All of them: one that hung behind a quick first one is no quick answer.
            const took = performance.now() - started;
            const known = new Set(
              readMigrationFiles({ migrationsFolder: MIGRATIONS_FOLDER }).map(
                (one) => one.folderMillis,
              ),
            );
            const newer = applied.filter(({ at }) => !known.has(Number(at))).length;
            const missing = known.size - (applied.length - newer);
            return [
              row("answers", [word("yes")], [word("after"), Shown.milliseconds(took)]),
              row("version", [
                word("PostgreSQL"),
                Shown.numbers([Math.trunc(version / 10_000), version % 10_000]),
              ]),
              row(
                "migrations",
                [Shown.count(known.size - missing), word("of"), Shown.count(known.size)],
                ...(missing > 0 ? [[Shown.count(missing), word("still to do")]] : []),
                ...(newer > 0 ? [[Shown.count(newer), word("of a newer version")]] : []),
              ),
            ];
          },
          waitMs,
        ),
});

/** Looks at the folder itself and makes nothing in it, also when there is no repository yet. */
export async function repositorySection(parts: Parts, path: string | null): Promise<Section> {
  const label = "can be read" as const;
  if (path === null) return { title: "REPOSITORY", rows: [row(label, [word("not known here")])] };
  const folders = [path, join(path, "objects"), join(path, "refs")];
  const rows = await Promise.all([
    parts.rowsOf(label, async () => {
      await readFile(join(path, "HEAD"));
      return [row(label, [word("yes")])];
    }),
    parts.rowsOf("can be written", async () => {
      await Promise.all(
        folders.map((folder) => access(folder, constants.R_OK | constants.W_OK | constants.X_OK)),
      );
      return [row("can be written", [word("yes")])];
    }),
    parts.rowsOf("git", async () => {
      const { stdout } = await promisify(execFile)("git", ["version"], {
        timeout: SUPPORT_WAIT_MS,
        windowsHide: true,
      });
      const { major, minor, patch } = parseGitVersion(stdout);
      return [row("git", [Shown.numbers([major, minor, patch])])];
    }),
    parts.rowsOf("free disk space", async () => {
      const { bavail, blocks, bsize } = await statfs(path);
      return [
        row("free disk space", [
          Shown.bytes(bavail * bsize, "GB"),
          word("of"),
          Shown.bytes(blocks * bsize, "GB"),
        ]),
      ];
    }),
  ]);
  return { title: "REPOSITORY", rows: rows.flat() };
}

/** What is set up, by yes and no and by the names of the variables; `refused` names those the server does not start with. */
export function setUpSection(
  env: Readonly<Record<string, string | undefined>>,
  config: Config | null,
  refused: readonly string[] = [],
): Section {
  const names = Object.keys(env)
    .filter((name) => (env[name] ?? "").trim() !== "")
    .sort();
  const listed = (all: readonly string[]) =>
    all.map((name) => Shown.variable(name, CONFIG_VARIABLES)).filter((one) => one !== undefined);
  const set = listed(names);
  const unknown = names.filter(
    (name) => name.startsWith("C4V_") && !CONFIG_VARIABLES.includes(name),
  );
  const yes = (label: SupportWord, is: boolean) => row(label, [Shown.yes(is)]);
  return {
    title: "SET UP",
    rows: [
      ...(config === null
        ? [
            row("settings", [word("refused")]),
            row("refused variables", ...orNone(listed([...new Set(refused)]))),
          ]
        : [
            yes("https address", config.publicUrl.startsWith("https:")),
            yes("company login", config.oidc !== null),
            yes("local admin", config.localAdmin !== null),
            yes("local accounts", config.localAccounts.enabled),
            yes("email", config.mail.smtp !== null && config.mail.from !== null),
            yes("mirror", config.mirror.url !== null && config.mirror.token !== null),
            yes("AI key", config.ai.apiKey !== null),
            yes("knowledge container", config.knowledgeContainer.token !== null),
            yes("git over http", config.gitHttp),
            yes("sign-in for AI clients", config.mcpOAuth),
            yes("public demo", config.publicDemo !== null),
            // What the log leaves out is not below either.
            row(
              "the log has",
              [
                word("warnings"),
                Shown.yes(!["error", "fatal", "silent"].includes(config.logLevel)),
              ],
              [word("errors"), Shown.yes(!["fatal", "silent"].includes(config.logLevel))],
            ),
          ]),
      row("variables set", ...orNone(set)),
      row("unknown C4V_ names", [Shown.count(unknown.length)]),
    ],
  };
}

const orNone = (all: readonly Shown[]): Said =>
  all.length === 0 ? [[word("none")]] : all.map((one) => [one]);

const AREA_WORDS = {
  valueStreams: "value streams",
  kpis: "KPIs",
  capabilities: "capabilities",
  processComments: "comments on processes",
  knowledge: "knowledge",
} as const satisfies Record<Area, SupportWord>;

export const areasSection = async (
  parts: Parts,
  db: Database | null,
  waitMs = SUPPORT_WAIT_MS,
): Promise<Section> => ({
  title: "AREAS",
  rows:
    db === null
      ? [row("on", [word("not known here")])]
      : await parts.rowsOf(
          "on",
          async () => {
            const off = await readAreasOff(db);
            const named = (areas: readonly Area[]) =>
              orNone(areas.map((area) => word(AREA_WORDS[area])));
            return [
              row("on", ...named(AREAS.filter((area) => !off.includes(area)))),
              row("off", ...named(off)),
            ];
          },
          waitMs,
        ),
});
