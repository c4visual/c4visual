// The support file on the command line, for a server that does not start (ADR-0056). It prints what the page in the administration shows, as far as it can be found out
// without the running server. With `--log` it also reads a container's log from stdin; every line of that is foreign.
//
//   docker compose logs --no-log-prefix --no-color c4visual | docker compose run --rm --no-deps -T c4visual node support.mjs --log

import { type Config, ConfigError, loadConfig } from "../config.ts";
import { connectDatabase } from "../db/client.ts";
import {
  areasSection,
  databaseSection,
  Parts,
  programRow,
  repositorySection,
  row,
  SUPPORT_COMMAND_WAIT_MS,
  setUpSection,
} from "../support/checks.ts";
import { type Section, supportText } from "../support/file.ts";
import { linesOf, SupportLog } from "../support/log.ts";
import { Shown } from "../support/shown.ts";
import { buildInfo } from "../version.ts";

function readConfig(): { readonly config: Config | null; readonly refused: readonly string[] } {
  try {
    return { config: loadConfig(process.env), refused: [] };
  } catch (error) {
    // `C4V_PUBLIC_URL: must be …`: only the name is looked at, and shown only when it is one of ours.
    const issues = error instanceof ConfigError ? error.issues : [];
    return { config: null, refused: issues.map((issue) => issue.split(":")[0] ?? "") };
  }
}

function serverSection(): Section {
  let build: Pick<ReturnType<typeof buildInfo>, "version" | "commit"> | undefined;
  try {
    build = buildInfo();
  } catch {
    // The stamps of the image contradict each other: the refused variables say so.
  }
  return {
    title: "SERVER",
    rows: [
      row(
        "version",
        [Shown.build(build?.version)],
        [Shown.word("commit"), Shown.commitId(build?.commit)],
      ),
      programRow(),
    ],
  };
}

async function readLog(): Promise<SupportLog> {
  const log = new SupportLog();
  for await (const line of linesOf(process.stdin.setEncoding("utf8"))) log.add(line);
  return log;
}

const log = process.argv.includes("--log") ? await readLog() : null;
const { config, refused } = readConfig();
// Without settings nobody knows which database; the folder of the repository is not looked for either.
const database = config === null ? null : connectDatabase(config.databaseUrl);
database?.onError(() => {});
const db = database?.db ?? null;
const parts = new Parts();
const sections = await Promise.all([
  serverSection(),
  databaseSection(parts, db, SUPPORT_COMMAND_WAIT_MS),
  repositorySection(parts, config?.repoPath ?? null),
  setUpSection(process.env, config, refused),
  areasSection(parts, db, SUPPORT_COMMAND_WAIT_MS),
]);
// A full disk or a pipe that is gone: whoever runs it must not take half a file for the whole.
const failed = () => {
  process.stderr.write("The support file could not be written.\n");
  process.exit(1);
};
process.stdout.on("error", failed);
process.stdout.write(supportText(new Date(), sections, log), (error) => {
  if (error) failed();
  else process.exit(0);
});
