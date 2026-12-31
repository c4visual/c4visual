// The runner stack of .github/runner/compose.yaml (ADR-0020, scripts/ci-runner.mjs): runners 1..n,
// each paired with its own Docker daemon. A copied pair that still points at another pair's
// daemon, network or volumes would let two jobs share compose project names, ports and images.
// And the build cache each daemon keeps: its garbage collection, the prunes after a job
// and what `pnpm ci-runner status` reports. And who uses the runners (ADR-0020 update
// 2026-12-01): every Linux job of every workflow, only while the repository variable CI_RUNNER is
// `self-hosted` (the private repository); otherwise, as in the public repository, `ubuntu-latest`.

import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { cacheLimit, parseSize, privateRepository, usageLines } from "./ci-runner.mjs";

const compose = readFileSync(new URL("../.github/runner/compose.yaml", import.meta.url), "utf8");
const lines = compose.split("\n");

/** The lines of one service (two-space key) up to the next service or top-level key. */
function service(name) {
  const start = lines.indexOf(`  ${name}:`);
  expect(start, name).toBeGreaterThan(-1);
  const end = lines.findIndex((line, i) => i > start && /^ {0,2}\S/.test(line));
  return lines.slice(start + 1, end).join("\n");
}

/** The keys of a top-level block (`services:`, `networks:`, `volumes:`). */
function keys(block) {
  const start = lines.indexOf(`${block}:`);
  expect(start, block).toBeGreaterThan(-1);
  const end = lines.findIndex((line, i) => i > start && /^\S/.test(line));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .map((line) => /^ {2}([a-z0-9-]+):$/.exec(line)?.[1])
    .filter(Boolean);
}

/** The numbers of the services called `<kind>-<n>`. */
const numbered = (kind) =>
  keys("services")
    .map((name) => new RegExp(`^${kind}-(\\d+)$`).exec(name)?.[1])
    .filter(Boolean)
    .map(Number);

const runners = numbered("runner");

test("runners are numbered 1..n, each with a Docker daemon of its own, and nothing else", () => {
  expect(runners.length).toBeGreaterThan(0);
  expect(runners).toEqual(runners.map((_, i) => i + 1));
  expect(numbered("docker")).toEqual(runners);
  expect(keys("services")).toHaveLength(2 * runners.length);
});

test.each(runners)("runner %i uses its own daemon, network and volumes", (n) => {
  const runner = service(`runner-${n}`);
  expect(runner).toMatch(new RegExp(`^ {4}network_mode: service:docker-${n}$`, "m"));
  expect(runner).toMatch(new RegExp(`^ {4}depends_on: \\[docker-${n}\\]$`, "m"));
  expect(runner).toMatch(
    new RegExp(`^ {6}RUNNER_NAME: \\$\\{RUNNER_NAME_PREFIX:-c4visual\\}-${n}$`, "m"),
  );
  for (const [volume, target] of [
    ["state", "/runner-state"],
    ["work", "/home/runner/_work"],
    ["cache", "/home/runner/.cache"],
  ]) {
    expect(runner).toContain(`      - ${volume}-${n}:${target}\n`);
  }
  const daemon = service(`docker-${n}`);
  expect(daemon).toMatch(new RegExp(`^ {4}networks: \\[net-${n}\\]$`, "m"));
  expect(daemon).toContain(`      - docker-${n}:/var/lib/docker`);
});

test("every pair's networks and volumes are declared, and nothing else", () => {
  expect(keys("networks")).toEqual(runners.map((n) => `net-${n}`));
  expect(keys("volumes")).toEqual(
    runners.flatMap((n) => ["docker", "state", "work", "cache"].map((v) => `${v}-${n}`)),
  );
});

test("the daemon listens on 127.0.0.1 only, which is where the runner image looks for it", () => {
  expect(compose).toContain('command: ["dockerd", "--host=tcp://127.0.0.1:2375"]');
  const dockerfile = readFileSync(new URL("../.github/runner/Dockerfile", import.meta.url), "utf8");
  expect(dockerfile).toContain("DOCKER_HOST=tcp://127.0.0.1:2375");
});

// The build cache. Without a policy of its own, BuildKit sizes its garbage collection from
// the disk the daemon sees, Docker's whole data disk: four daemons kept 107 to 119 GB each.

/** The daemon.json every daemon starts with: the inline content of compose.yaml's config. */
function daemonJson() {
  const content = /^configs:\n {2}daemon:\n {4}content: \|\n((?: {6}.*\n)+)/m.exec(compose)?.[1];
  expect(content, "configs.daemon.content").toBeDefined();
  return JSON.parse(content);
}

test("every daemon starts with a daemon.json that caps its build cache", () => {
  expect(keys("configs")).toEqual(["daemon"]);
  // Part of the anchor every docker-N merges, at the path dockerd reads by default.
  const anchor = compose.slice(compose.indexOf("x-docker: &docker"), compose.indexOf("services:"));
  expect(anchor).toContain(
    "  configs:\n    - source: daemon\n      target: /etc/docker/daemon.json\n",
  );
  for (const n of runners) expect(service(`docker-${n}`)).toContain("    <<: *docker\n");
  // Reserved = max: the cache is cut back to this size, whatever the disk's size and free space.
  expect(daemonJson()).toEqual({
    builder: { gc: { enabled: true, defaultReservedSpace: "15GB", defaultMaxUsedSpace: "15GB" } },
  });
});

test("the daemons, the hook, CI's last steps and `ci-runner prune` keep the same cache size", () => {
  const limit = cacheLimit(compose);
  expect(limit).toEqual({ text: "15GB", bytes: 15 * 2 ** 30 });
  expect(daemonJson().builder.gc.defaultReservedSpace).toBe(limit.text);
  const trim = `docker builder prune --force --reserved-space ${limit.text}`;
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  // After every job, in the runner's own daemon; it still drops the untagged images.
  const hook = read(".github/runner/job-completed.sh");
  expect(hook).toContain(`\n${trim} >/dev/null 2>&1\n`);
  expect(hook).toContain("\ndocker image prune --force >/dev/null 2>&1\n");
  // The jobs docker, e2e and kubernetes (scripts/ci.test.mjs pins the steps).
  expect(read(".github/workflows/ci.yml").split(trim)).toHaveLength(4);
  // By hand: the same two commands in each daemon's container.
  const script = read("scripts/ci-runner.mjs");
  expect(script).toContain('["builder", "prune", "--force", "--reserved-space", limit.text]');
  expect(script).toContain('["image", "prune", "--force"]');
  expect(() => cacheLimit("services:\n")).toThrow(/defaultReservedSpace/);
});

/** A GitHub expression: `text` in dollar sign and double braces. */
const expression = (text) => `$${"{{"} ${text} }}`;

test("every workflow job asks for these runners only while CI_RUNNER is self-hosted", () => {
  const label = /^ {2}RUNNER_LABELS: (\S+)$/m.exec(compose)?.[1];
  expect(label).toBe("c4visual");
  const runner = expression(
    `vars.CI_RUNNER == 'self-hosted' && fromJSON('["self-hosted", "${label}"]') || 'ubuntu-latest'`,
  );
  const dir = new URL("../.github/workflows/", import.meta.url);
  const workflows = readdirSync(dir).sort();
  const texts = workflows.map((file) => [file, readFileSync(new URL(file, dir), "utf8")]);
  const runsOn = texts.flatMap(([file, text]) =>
    [...text.matchAll(/^ {2}([a-z0-9-]+):\n(?: {4}.*\n)*? {4}runs-on: (.+)$/gm)].map(
      ([, job, value]) => [`${file} ${job}`, value],
    ),
  );
  // Every job but ci.yml's Windows check and the start of the arm64 image, which only GitHub's
  // hosted runners can run.
  const expected = {
    "ci.yml verify": runner,
    "ci.yml web": runner,
    "ci.yml verified": runner,
    "ci.yml server": runner,
    "ci.yml server-tests": runner,
    "ci.yml docker": runner,
    "ci.yml e2e": runner,
    "ci.yml kubernetes": runner,
    "ci.yml extension": runner,
    "ci.yml windows": "windows-latest",
    "ci.yml dco": runner,
    "coverage.yml measure": runner,
    "coverage.yml coverage": runner,
    "docs.yml build": runner,
    "docs.yml deploy": runner,
    "images.yml arm64": "ubuntu-24.04-arm",
    "images.yml scan": runner,
    "release.yml build": runner,
    "release.yml publish": runner,
    "release.yml latest": runner,
    "release.yml extension": runner,
  };
  expect(Object.fromEntries(runsOn)).toEqual(expected);
  expect(workflows).toEqual(
    [...new Set(Object.keys(expected).map((key) => key.split(" ")[0]))].sort(),
  );
  // No job reaches the runners another way: every `runs-on:` of the workflows is one of those.
  const total = texts.flatMap(([, text]) => text.match(/^ +runs-on:/gm) ?? []);
  expect(total).toHaveLength(runsOn.length);
});

test("parseSize reads the sizes of `docker system df`", () => {
  expect(parseSize("0B")).toBe(0);
  expect(parseSize("53.25kB")).toBe(53_250);
  expect(parseSize("49.82MB")).toBe(49_820_000);
  expect(parseSize("12.33GB")).toBe(12_330_000_000);
  expect(parseSize("1.2TB")).toBe(1_200_000_000_000);
  expect(parseSize("176.8MB (14%)")).toBeUndefined();
  expect(parseSize("")).toBeUndefined();
});

/** `docker system df --format json` of a daemon whose build cache has this size. */
const df = (cache, entries) =>
  [
    '{"Active":"3","Reclaimable":"176.8MB (14%)","Size":"1.243GB","TotalCount":"7","Type":"Images"}',
    '{"Active":"3","Reclaimable":"0B (0%)","Size":"53.25kB","TotalCount":"3","Type":"Containers"}',
    '{"Active":"2","Reclaimable":"0B (0%)","Size":"49.82MB","TotalCount":"2","Type":"Local Volumes"}',
    `{"Active":"0","Reclaimable":"${cache}","Size":"${cache}","TotalCount":"${entries}","Type":"Build Cache"}`,
  ].join("\n");

test("status prints each daemon's build cache, images and volumes", () => {
  const limit = cacheLimit(compose);
  expect(usageLines(1, df("12.33GB", 171), limit)).toEqual([
    "  docker-1  build cache 12.33GB (171 entries), images 1.243GB, volumes 49.82MB",
  ]);
  // Docker counts the limit in GiB and prints sizes in GB: 15 GiB are 16.1 GB, no warning yet.
  expect(usageLines(2, df("16.1GB", 200), limit)).toHaveLength(1);
  expect(usageLines(2, df("32.2GB", 400), limit)).toHaveLength(1);
});

test("status warns when a build cache is over twice its limit: the daemon does not collect it", () => {
  const lines = usageLines(4, df("117.8GB", 6379), cacheLimit(compose));
  expect(lines).toHaveLength(2);
  expect(lines[0]).toBe(
    "  docker-4  build cache 117.8GB (6379 entries), images 1.243GB, volumes 49.82MB",
  );
  expect(lines[1]).toMatch(/^ {2}! docker-4: the build cache is over twice its limit of 15GB/);
  expect(lines[1]).toContain("pnpm ci-runner prune");
  expect(lines[1]).toContain("pnpm ci-runner up");
  expect(usageLines(4, df("32.3GB", 400), cacheLimit(compose))).toHaveLength(2);
});

test("status says so when a daemon gives no answer", () => {
  for (const output of [undefined, "", 'service "docker-3" is not running']) {
    expect(usageLines(3, output, cacheLimit(compose))).toEqual([
      "  docker-3  no answer (not running?)",
    ]);
  }
});

test("usage: up, status, prune, down, remove", () => {
  const script = readFileSync(new URL("./ci-runner.mjs", import.meta.url), "utf8");
  expect(script).toContain('"usage: pnpm ci-runner up|status|prune|down|remove"');
  for (const command of ["up", "status", "prune", "down", "remove"]) {
    expect(script).toMatch(new RegExp(`^ {2}(async )?${command}\\(\\) \\{$`, "m"));
  }
});

test("the runners serve a private repository only", () => {
  const view = (body) => JSON.stringify(body);
  expect(privateRepository(view({ nameWithOwner: "owner/archive", visibility: "PRIVATE" }))).toBe(
    "owner/archive",
  );
  for (const visibility of ["PUBLIC", "INTERNAL", undefined]) {
    expect(() => privateRepository(view({ nameWithOwner: "owner/repo", visibility }))).toThrow(
      /not private/,
    );
  }
  for (const output of ["", "owner/repo", view({ visibility: "PRIVATE" }), "null"]) {
    expect(() => privateRepository(output)).toThrow(/no repository/);
  }
});

test("every command that registers, stops or lists runners checks the repository first", () => {
  const script = readFileSync(new URL("./ci-runner.mjs", import.meta.url), "utf8");
  expect(script).toContain('gh(["repo", "view", "--json", "nameWithOwner,visibility"])');
  for (const command of ["up", "status", "down", "remove"]) {
    const body = new RegExp(String.raw`^ {2}(?:async )?${command}\(\) \{\n(.*)$`, "m").exec(
      script,
    )?.[1];
    expect(body, command).toMatch(/^ {4}(?:const repository = )?repo\(\);$/);
  }
});

test("the entrypoint drops the container's old registration before it registers again", () => {
  const entrypoint = readFileSync(
    new URL("../.github/runner/entrypoint.sh", import.meta.url),
    "utf8",
  );
  const branches = /^if \[\[ ! -f "\$state\/\.runner" \]\]; then\n(.*?)^else\n(.*?)^fi$/ms.exec(
    entrypoint,
  );
  expect(branches).not.toBeNull();
  const [, unregistered, registered] = branches;
  // config.sh refuses a directory that still holds .runner, and a stop and start keeps it.
  const remove = unregistered.indexOf(`rm -f "$${"{"}files[@]}"\n`);
  const configure = unregistered.indexOf("./config.sh --unattended --replace");
  expect(remove).toBeGreaterThan(-1);
  expect(configure).toBeGreaterThan(remove);
  expect(registered).not.toMatch(/\brm\b/);
});
