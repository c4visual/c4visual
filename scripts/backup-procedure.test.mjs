import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";
import { BACKUP_DUMP } from "./docker-smoke.mjs";

// Execute exactly what an operator copies. Docker is a shell function so failure cases
// cannot start a real project. docker-smoke covers the same operations on real volumes.
function commands(file) {
  const guide = readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  return [...guide.matchAll(/^```sh\n([\s\S]*?)^```$/gm)].slice(0, 2).map((match) => match[1]);
}
const [backup, restore] = commands("../docs/operate/backup.md");
/** What the guide says before the restore to a host with the firewall rule of the knowledge container. */
function stepBefore(file) {
  const guide = readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const before = guide.slice(0, guide.indexOf('RESTORE_PROJECT="'));
  const paragraph = before.slice(before.lastIndexOf("(knowledge-container.md#"));
  expect(paragraph).toContain("networks have same bridge name");
  return /`(docker compose [^`]+)`/.exec(paragraph)?.[1];
}
const shell =
  process.platform === "win32"
    ? resolve(
        execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(),
        "../../../usr/bin/sh.exe",
      )
    : "/bin/sh";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "c4visual-backup-procedure-"));
  mkdirSync(join(dir, "backups"));
  const run = (block, fail = "", pair = "") => {
    writeFileSync(join(dir, "calls"), "");
    const result = spawnSync(shell, ["-s"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, FAIL: fail, PAIR_NAME: pair },
      input: `PATH=/usr/bin:$PATH
BACKUP_DIR=$PWD/backups
CALLS=$PWD/calls
PAIR="$BACKUP_DIR/$PAIR_NAME"
git() { test "$1 $2" = "bundle list-heads"; }
docker() {
  echo "$*" >> "$CALLS"
  case "$*" in
    *"bundle create"*) echo bundle; test "$FAIL" != bundle ;;
    *" pg_dump "*) echo dump; test "$FAIL" != dump ;;
    *" pg_restore "*) cat >/dev/null; test "$FAIL" != restore ;;
    *" git init --bare "*)
      cat >/dev/null
      # Docker gives a network name of the firewall rule to one project only.
      if test "$FAIL" = names && ! grep -qx "compose down" "$CALLS"; then
        echo "networks have same bridge name" >&2
        return 1
      fi
      test "$FAIL" != fetch ;;
    "volume ls "*) return 0 ;;
    *"up -d --wait"*|*"stop c4visual"|"compose down") return 0 ;;
    *) return 99 ;;
  esac
}
${block}`,
    });
    if (result.error) throw result.error;
    return {
      status: result.status,
      calls: readFileSync(join(dir, "calls"), "utf8"),
      stderr: result.stderr,
    };
  };
  return { dir, run, pairs: () => readdirSync(join(dir, "backups")) };
}

test("the English and German backup and restore commands are identical", () => {
  expect(commands("../docs/de/operate/backup.md")).toEqual([backup, restore]);
});

test("every guide dumps with the command that the smoke test restores from (#816)", () => {
  for (const [file, commandsOfPage] of [
    ["../docs/operate/backup.md", 2],
    ["../docs/de/operate/backup.md", 2],
    ["../docs/operate/kubernetes.md", 1],
    ["../docs/de/operate/kubernetes.md", 1],
  ]) {
    const page = readFileSync(new URL(file, import.meta.url), "utf8");
    const dumps = [...page.matchAll(/(pg_dump -U .+?) > /g)].map(([, command]) => command);
    expect(dumps, file).toEqual(Array(commandsOfPage).fill(BACKUP_DUMP.join(" ")));
  }
  // The restore asks for no compression, so it reads the dumps of earlier versions of the guide as well.
  expect(restore).toContain(
    "pg_restore --exit-on-error --single-transaction -U c4visual -d c4visual <",
  );
});

// One backup for all: each shell takes most of a second on Windows, and more on a busy runner.
let made;
beforeAll(() => {
  made = mkdtempSync(join(tmpdir(), "c4visual-backup-pair-"));
  const { dir, run } = fixture();
  expect(run(backup).status).toBe(0);
  cpSync(join(dir, "backups"), made, { recursive: true });
  rmSync(dir, { recursive: true, force: true });
});
afterAll(() => rmSync(made, { recursive: true, force: true }));

test.each(["bundle", "dump"])(
  "a same-day backup that fails at the %s leaves an earlier verified pair intact and restarts the source app",
  (fail) => {
    const { dir, run, pairs } = fixture();
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(made, join(dir, "backups"), { recursive: true });
    const [good] = pairs();
    const manifest = join(dir, "backups", good, "SHA256SUMS");
    const before = readFileSync(manifest, "utf8");
    const result = run(backup, fail);
    expect(result.status).not.toBe(0);
    expect(result.calls.trim().split("\n").at(-1)).toBe("compose up -d --wait c4visual");
    expect(pairs()).toHaveLength(2);
    expect(pairs().filter((pair) => existsSync(join(dir, "backups", pair, "SHA256SUMS")))).toEqual([
      good,
    ]);
    expect(readFileSync(manifest, "utf8")).toBe(before);
  },
);

describe("a restore", () => {
  function restored() {
    const { dir, run, pairs } = fixture();
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(made, join(dir, "backups"), { recursive: true });
    const [pair] = pairs();
    return { dir, pair, run: (fail, name = pair, first = "") => run(first + restore, fail, name) };
  }

  test.each(["restore", "fetch"])(
    "whose %s fails leaves the source running and never starts the target app",
    (fail) => {
      const result = restored().run(fail);
      expect(result.status).not.toBe(0);
      expect(result.calls).toContain(" pg_restore --exit-on-error --single-transaction ");
      expect(result.calls).not.toMatch(/down|stop c4visual|up -d --wait c4visual/);
      if (fail === "restore") expect(result.calls).not.toContain("git init");
    },
  );

  test("beside the network names of the firewall rule fails and leaves the source running", () => {
    const result = restored().run("names");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("networks have same bridge name");
    expect(result.calls).not.toMatch(/stop c4visual/);
  });

  test("beside those names works after the step the guide names", () => {
    const step = stepBefore("../docs/operate/backup.md");
    expect(stepBefore("../docs/de/operate/backup.md")).toBe(step);
    const result = restored().run("names", undefined, `${step}\n`);
    expect(result.status, result.stderr).toBe(0);
  });

  test("takes a path that ends with a slash", () => {
    const { pair, run } = restored();
    const result = run("", `${pair}//`);
    expect(result.status, result.stderr).toBe(0);
  });

  test("says what is missing", () => {
    const missing = restored().run("", "2026-01-01.nothing");
    expect([missing.status, missing.calls]).toEqual([1, ""]);
    expect(missing.stderr).toMatch(
      /No complete backup.*2026-01-01\.nothing\/c4visual-repo-2026-01-01\.bundle/,
    );
  });

  test("starts the target app when all went well", () => {
    const good = restored().run("");
    expect(good.status, good.stderr).toBe(0);
    expect(good.calls).toMatch(
      /compose stop c4visual\ncompose -p c4visual-restore-[\d-]+ up -d --wait c4visual/,
    );
  });

  test("touches nothing with a damaged dump", () => {
    const { dir, pair, run } = restored();
    const dump = readdirSync(join(dir, "backups", pair)).find((name) => name.endsWith(".dump"));
    writeFileSync(join(dir, "backups", pair, dump), "damaged");
    const damaged = run("");
    expect(damaged.status).not.toBe(0);
    expect(damaged.calls).toBe("");
  });
});
