// Keeps the deployment files consistent with the server's configuration (apps/server/src/config.ts):
// every server variable is either passed through by compose.yaml or set by the image (Dockerfile),
// and every variable compose.yaml reads is documented in the root .env.example (every server
// variable also in apps/server/.env.example). The image ships the git hooks (ADR-0024). PostgreSQL
// is healthy only once it answers over TCP. The comment on the writable paths names /tmp,
// where a commit writes its files and a restore its repository bundle. The restore
// reads the dated files the backup writes and restores into a separate project.
// The admin guide is split into pages below docs/operate/ (backup and restore in backup.md);
// each check reads the page that holds its text. The install guide states platforms and sizing,
// and its Caddy, nginx and IIS examples are complete, `/git` and the server's body limits included; step 7 names the demo
// and how to start over. The Traefik example and the header check after the
// setup match the server's security headers. The running deployment is checked by
// scripts/docker-smoke.mjs (CI job `docker`).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

/** Configuration, the server-only Anthropic loader and build identity read deployment variables. */
const config = read("apps/server/src/config.ts");
const buildIdentity = read("packages/api-contract/src/build-info.ts");
const serverVariables = [
  ...new Set([...buildIdentity.matchAll(/\benv\.(C4V_[A-Z0-9_]+)\b/g)].map(([, name]) => name)),
  ...[...config.matchAll(/^ {4}(C4V_[A-Z0-9_]+|DATABASE_URL):/gm)].map(([, name]) => name),
  ...new Set(
    [...config.matchAll(/\benv\.(ANTHROPIC_API_KEY(?:_FILE)?)\b/g)].map(([, name]) => name),
  ),
];

const compose = read("compose.yaml");
const dockerfile = read("Dockerfile");
const envExample = read(".env.example");

/** `environment:` entries of the c4visual service (keys indented by six spaces). */
const composeEnvironment = (() => {
  const start = compose.search(/^ {2}c4visual:$/m);
  const end = compose.search(/^ {2}postgres:$/m);
  const service = compose.slice(start, end);
  const environment = service.slice(service.indexOf("    environment:"));
  // Up to the service's next key (`ports:`).
  const block = environment.slice(0, environment.search(/\n {4}\S/));
  return [...block.matchAll(/^ {6}([A-Z][A-Z0-9_]*): (.*)$/gm)].map(([, name, value]) => ({
    name,
    value,
  }));
})();

/** Every runtime `ENV` instruction, including its backslash-continued lines. */
const imageVariables = (() => {
  const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
  const lines = runtime.split("\n");
  const instructions = [];
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].startsWith("ENV ")) continue;
    const instruction = [lines[index]];
    while (lines[index].endsWith("\\")) instruction.push(lines[++index]);
    instructions.push(instruction.join("\n"));
  }
  return [...instructions.join("\n").matchAll(/\b(C4V_[A-Z0-9_]+)=/g)].map(([, name]) => name);
})();

/** The build from a checkout, layered over compose.yaml (which pulls the released image). */
const composeBuild = read("compose.build.yaml");
/** The same for the optional knowledge container (ADR-0053). */
const composeBuildKnowledge = read("compose.build.knowledge.yaml");

/**
 * Every `${NAME}`, `${NAME:-…}` or `${NAME:?…}` interpolated in compose.yaml or its build file
 * (the build's C4V_VERSION).
 */
const interpolated = [
  ...new Set(
    [...`${compose}${composeBuild}${composeBuildKnowledge}`.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map(
      ([, name]) => name,
    ),
  ),
];

/** Variables the root .env.example assigns (`NAME=` at the start of a line). */
const documented = [...envExample.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map(([, name]) => name);

const sorted = (names) => [...names].sort();

test("the patterns find the variables", () => {
  expect(serverVariables.length).toBeGreaterThanOrEqual(20);
  expect(serverVariables).toContain("C4V_SESSION_SECRET");
  expect(serverVariables).toContain("ANTHROPIC_API_KEY");
  expect(serverVariables).toContain("ANTHROPIC_API_KEY_FILE");
  expect(imageVariables).toEqual([
    "C4V_VERSION",
    "C4V_COMMIT",
    "C4V_HOST",
    "C4V_PORT",
    "C4V_REPO_PATH",
    "C4V_WEB_DIR",
    "C4V_DEMO_DIR",
  ]);
  expect(composeEnvironment.map(({ name }) => name)).toContain("DATABASE_URL");
});

test("every image build stamps the commit it builds; .env never holds it", () => {
  // A commit in .env would still name the previous checkout after an upgrade.
  for (const file of [
    "compose.yaml",
    "compose.build.yaml",
    "compose.build.knowledge.yaml",
    "compose.quickstart.yaml",
  ]) {
    expect(read(file), file).not.toContain("${C4V_COMMIT");
  }
  expect(envExample).not.toMatch(/^C4V_COMMIT=/m);
  expect(dockerfile).toContain("ARG C4V_COMMIT\n");
  const stamp = "--build-arg C4V_COMMIT=$(git rev-parse HEAD)";
  const build = "docker compose -f compose.yaml -f compose.build.yaml build";
  const guide = read("docs/operate/install.md") + read("docs/operate/upgrade.md");
  const builds = [...guide.matchAll(/^ *(docker compose (?:-f \S+ )*build\b.*)$/gm)].map(
    ([, line]) => line,
  );
  // The build from source, its upgrade and the monthly rebuild without the layer cache: always
  // with compose.build.yaml over compose.yaml, which pulls the released image.
  expect(builds).toHaveLength(3);
  for (const line of builds) {
    expect(line).toContain(stamp);
    expect(line.startsWith(build), line).toBe(true);
  }
  expect(compose).toContain(`#   ${build} ${stamp}\n`);
  expect(composeBuild).toContain(`#     ${build} ${stamp}\n`);
  expect(envExample).toContain(`# \`${build} ${stamp}\``);
  // The quick start's build from a checkout passes it on the command line as well.
  expect(read("docs/getting-started/quick-start.md")).toContain(
    `docker compose -f compose.quickstart.yaml -f compose.build.yaml build ${stamp}\n`,
  );
});

/**
 * Server variables only the quick start sets (compose.quickstart.yaml's c4visual service), never
 * compose.yaml, its .env or the image: the list of the demo's logins (ADR-0038).
 */
const QUICK_START_ONLY = ["C4V_QUICKSTART_LOGINS"];

test("every server variable comes from compose.yaml or the image, nothing else", () => {
  const passed = composeEnvironment.map(({ name }) => name);
  expect(passed.filter((name) => imageVariables.includes(name))).toEqual([]);
  expect(sorted([...passed, ...imageVariables, ...QUICK_START_ONLY])).toEqual(
    sorted(serverVariables),
  );
});

test("a quick start only variable is set by the quick start alone", () => {
  const quickStart = read("compose.quickstart.yaml");
  for (const name of QUICK_START_ONLY) {
    expect(serverVariables).toContain(name);
    expect(quickStart).toMatch(new RegExp(`^ {6}${name}: \\S`, "m"));
    for (const text of [compose, envExample, dockerfile]) expect(text).not.toContain(name);
  }
});

test("compose.yaml passes each variable from .env under its own name", () => {
  for (const { name, value } of composeEnvironment) {
    if (name === "DATABASE_URL") {
      expect(value).toMatch(
        /^postgres:\/\/c4visual:\$\{POSTGRES_PASSWORD:\?[^}]+\}@postgres:5432\/c4visual$/,
      );
    } else {
      expect(value, name).toMatch(new RegExp(`^\\$\\{${name}:[-?]`));
    }
  }
});

test("the root .env.example documents exactly the variables compose.yaml reads", () => {
  // Compose reads COMPOSE_PROFILES itself: it switches the knowledge container on.
  expect(sorted(documented)).toEqual(sorted([...interpolated, "COMPOSE_PROFILES"]));
  // Required values stay empty in the example, so compose refuses to start until they are set.
  for (const name of ["POSTGRES_PASSWORD", "C4V_SESSION_SECRET", "C4V_PUBLIC_URL"]) {
    expect(compose).toContain(`\${${name}:?`);
    expect(envExample).toMatch(new RegExp(`^${name}=$`, "m"));
  }
});

test("apps/server/.env.example names every server variable (set or commented out)", () => {
  const serverExample = read("apps/server/.env.example");
  const named = [...serverExample.matchAll(/^(?:# ?)?([A-Z][A-Z0-9_]*)=/gm)].map(
    ([, name]) => name,
  );
  expect(serverVariables.filter((name) => !named.includes(name))).toEqual([]);
  expect(serverExample).toMatch(/^C4V_GIT_MAX_PUSH_MB=100$/m);
  expect(envExample).toMatch(/^C4V_GIT_MAX_PUSH_MB=$/m);
});

test("the image has public CAs for the push mirror's https, and the guide warns before it", () => {
  // The slim Node image has no CA list; git's push to GitHub, GitLab or Azure DevOps verifies
  // TLS against it (ADR-0031).
  const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
  expect(runtime).toContain("apt-get install -y --no-install-recommends ca-certificates git \\\n");
  for (const name of [
    "C4V_MIRROR_URL",
    "C4V_MIRROR_TOKEN",
    "C4V_MIRROR_TOKEN_FILE",
    "C4V_MIRROR_USERNAME",
    "C4V_MIRROR_CA_FILE",
  ]) {
    expect(serverVariables).toContain(name);
  }
  const guide = read("docs/operate/git-and-mirror.md").replace(/\n +/g, " ");
  expect(guide).toContain("**The mirror is not a PostgreSQL backup.**");
  expect(guide).toContain("**The external repository exposes the map.**");
});

test("a company CA reaches the build's download step only, as an optional build secret", () => {
  // Behind a TLS-inspecting proxy `pnpm fetch` needs the company CA; a secret is mounted for that
  // one step and kept by no layer, cache or stage, and a build without it runs as before.
  const build = dockerfile.slice(0, dockerfile.indexOf("AS runtime"));
  const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
  const fetch = build.slice(build.lastIndexOf("RUN ", build.indexOf("pnpm fetch")));
  expect(fetch).toContain("--mount=type=secret,id=company_ca,required=false \\\n");
  expect(fetch).toContain(
    "if [ -s /run/secrets/company_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/company_ca; fi \\\n && pnpm fetch",
  );
  expect(dockerfile.match(/company_ca/g)).toHaveLength(4);
  for (const name of ["company_ca", "NODE_EXTRA_CA_CERTS"]) {
    expect(runtime, name).not.toContain(name);
    // No ENV, ARG or COPY carries the CA into a layer.
    for (const line of dockerfile.split("\n").filter((l) => /^(ENV|ARG|COPY) /.test(l)))
      expect(line, name).not.toContain(name);
  }
  const guide = read("docs/operate/install.md");
  const section = guideSection(guide, "## Behind a TLS-inspecting proxy");
  expect(section).toContain("--secret id=company_ca,src=");
  expect(section).toMatch(/^ {4}build:\n {6}secrets:\n {8}- company_ca\b/m);
  expect(section).toMatch(/^secrets:\n {2}company_ca:\n {4}file: /m);
  // The server: the same file, read-only, for Node's connections; git's mirror has its own.
  expect(section).toMatch(/^ {6}NODE_EXTRA_CA_CERTS: (\S+)/m);
  const [, caPath] = /^ {6}NODE_EXTRA_CA_CERTS: (\S+)/m.exec(section);
  expect(section).toContain(`target: ${caPath}\n        read_only: true\n`);
  expect(section).toContain(`C4V_MIRROR_CA_FILE=${caPath}`);
  expect(read("docs/operate/security.md")).toContain("(install.md#behind-a-tls-inspecting-proxy)");
});

test("the image ships the git hooks: the script beside server.mjs, the wrappers with mode 755", () => {
  const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
  // apps/server/dist holds git-hook.mjs (vite.config.ts) and lands in /app beside server.mjs.
  expect(runtime).toContain("COPY --from=build /src/apps/server/dist/ ./\n");
  // Mode 755 also when the build context comes from Windows, where git's file modes are lost.
  expect(runtime).toContain(
    "COPY --from=build --chmod=755 /src/apps/server/git-hooks/ ./git-hooks/\n",
  );
  expect(read("apps/server/src/git/receive.ts")).toContain('export const HOOKS_DIR = "git-hooks";');
  // The build stage refuses wrappers with CR line endings.
  const build = dockerfile.slice(0, dockerfile.indexOf("AS runtime"));
  expect(build).toContain(String.raw`grep -l "$(printf '\r')" apps/server/git-hooks/*`);
});

test("the image carries the demo company: the example and the demo layer side by side", () => {
  const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
  expect(runtime).toContain("COPY --from=build /src/examples/demo-company/ ./demo/demo-company/\n");
  expect(runtime).toContain(
    "COPY --from=build /src/examples/demo-company-layer/ ./demo/demo-company-layer/\n",
  );
  expect(runtime).toContain("C4V_DEMO_DIR=/app/demo/demo-company-layer\n");
  // The manifest names the demo company relative to the layer, so the copies keep the repository's
  // layout.
  const manifest = JSON.parse(read("examples/demo-company-layer/demo.json"));
  expect(manifest.example).toBe("../demo-company");
});

test("the server has the time to let its saves end when it is stopped (#1022)", () => {
  const seconds = (text, pattern) => Number(pattern.exec(text)?.[1]);
  for (const name of ["compose.yaml", "compose.quickstart.yaml"]) {
    const [, server] = read(name).split(/^ {2}c4visual:$/m);
    const own = server.slice(0, server.search(/^ {2}postgres:$/m));
    expect(seconds(own, /^ {4}stop_grace_period: (\d+)s$/m), name).toBe(30);
  }
  // As on Kubernetes, and longer than the server itself takes, whatever hangs (#1060).
  const kubernetes = read("deploy/kubernetes/base/c4visual.yaml");
  expect(seconds(kubernetes, /terminationGracePeriodSeconds: (\d+)/)).toBe(30);
  const last = read("apps/server/src/stopping.ts").match(/^ {2}database: (\d+)_000,$/m)?.[1];
  expect(Number(last)).toBeLessThanOrEqual(27);
  const memory = read("apps/server/src/routes/request-memory.ts");
  const waits = seconds(memory, /stopMs: (\d+)000,/);
  expect(waits * 2).toBeLessThan(30);
  // Docker's own time, for a Compose file that names none.
  expect(waits).toBeLessThan(10);
});

test("postgres is healthy only once it answers over TCP, in compose.yaml and compose.dev.yaml", () => {
  // initdb's temporary server on a fresh volume answers on the Unix socket only.
  const check = '      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U c4visual -d c4visual"]\n';
  expect(compose).toContain(check);
  expect(read("compose.dev.yaml")).toContain(check);
  expect(compose).toMatch(/depends_on:\n {6}postgres:\n {8}condition: service_healthy\n/);
  // The deployment guide quotes it where it explains the first start, the backup page in the restore.
  expect(read("docs/operate/install.md")).toContain("`pg_isready -h 127.0.0.1`");
  expect(read("docs/operate/backup.md")).toContain("restore up -d --wait postgres\n");
});

test("compose.yaml names the writable paths: /tmp holds a commit's files, so it fits an upload", () => {
  // A commit writes its files to os.tmpdir() while git hashes them (packages/workspace,
  // writeBlobs), so /tmp is writable beside the repository volume.
  expect(read("packages/workspace/src/git/git-workspace.ts")).toContain(
    'mkdtemp(join(tmpdir(), "c4visual-blobs-"))',
  );
  expect(compose).toMatch(/\n {4}read_only: true\n {4}tmpfs:\n {6}- \/tmp\n/);
  expect(compose).toMatch(/^ {6}- repo:\/data\/repo$/m);
  expect(compose).not.toContain("writes only to /data/repo");
  const comment = compose
    .slice(compose.indexOf("    volumes:"), compose.indexOf("    read_only: true"))
    .split("\n")
    .filter((line) => line.startsWith("    # "))
    .map((line) => line.slice(6))
    .join(" ");
  expect(comment).toContain("Writable: the repository (/data/repo) and the /tmp tmpfs");
  expect(comment).toContain("/tmp holds one commit's files while git writes them");
  expect(comment).toContain("at least C4V_UPLOAD_MAX_MB");
  // The admin guide says the same where it lists the hardening.
  const guide = read("docs/operate/running.md").replace(/\n +/g, " ");
  expect(guide).toContain("`/tmp` holds one commit's files while git writes them");
  expect(guide).toContain("must be at least `C4V_UPLOAD_MAX_MB`");
});

test("a size limit on the /tmp tmpfs also fits a restore's repository bundle", () => {
  // The restore runs on the c4visual service, so it shares the /tmp tmpfs and its limit, and it
  // writes the whole bundle there before git fetches it. The command stays the one CI runs
  // (scripts/docker-smoke.mjs); the advice says the limit must fit the bundle.
  const restore =
    'cat > /tmp/repo.bundle && git init --bare -q -b main /data/repo && git -C /data/repo fetch -q /tmp/repo.bundle "+refs/*:refs/*"';
  const guideText = read("docs/operate/backup.md");
  expect(guideText).toContain(`'${restore}'`);
  expect(read("scripts/docker-smoke.mjs")).toContain(`'${restore}'`);
  const comment = compose
    .slice(compose.indexOf("    volumes:"), compose.indexOf("    read_only: true"))
    .split("\n")
    .filter((line) => line.startsWith("    # "))
    .map((line) => line.slice(6))
    .join(" ");
  expect(comment).toContain(
    "A restore writes the whole repository bundle to /tmp (docs/operate/backup.md), so the limit must also fit c4visual-repo-<date>.bundle, or lift it for the restore.",
  );
  // The hardening (running.md) and the restore (backup.md) point at each other.
  const running = read("docs/operate/running.md").replace(/\n */g, " ");
  expect(running).toContain(
    "A restore writes the whole repository bundle to `/tmp` (`cat > /tmp/repo.bundle` in [Restore](backup.md#restore)), so the limit must also fit the bundle `BUNDLE` names (`c4visual-repo-<date>.bundle`), or lift it in `compose.yaml` for the restore.",
  );
  expect(guideText.replace(/\n */g, " ")).toContain(
    "The bundle passes through the service's `/tmp` tmpfs, so a size limit on it must fit the whole bundle ([Operations](running.md#operations), hardening).",
  );
});

test("matching backups quiesce the app and use a read-only named-volume helper", () => {
  const guide = read("docs/operate/backup.md");
  const backup = [...guide.matchAll(/```sh\n([\s\S]*?)```/g)]
    .map(([, body]) => body)
    .find((body) => body.includes("bundle create - --all"));
  expect(backup.indexOf("docker compose stop c4visual")).toBeLessThan(
    backup.indexOf("bundle create - --all"),
  );
  expect(backup).toContain(
    'docker compose -f compose.yaml -f "$BACKUP_DIR/compose.backup.yaml" run --rm --no-deps -T c4visual git',
  );
  expect(backup.indexOf("pg_dump")).toBeLessThan(
    backup.indexOf("mv SHA256SUMS.partial SHA256SUMS"),
  );
  expect(guide).toContain("source: repo\n        target: /data/repo\n        read_only: true");
  expect(guide).toContain("separate commands do not form one atomic cross-store snapshot");
  const smoke = read("scripts/docker-smoke.mjs").slice(
    read("scripts/docker-smoke.mjs").indexOf("async function backupAndRestore("),
  );
  expect(smoke.indexOf('await compose(["stop", "c4visual"])')).toBeLessThan(
    smoke.indexOf("backupBundleArgs(override)"),
  );
  expect(smoke.indexOf("backupBundleArgs(override)")).toBeLessThan(smoke.indexOf("BACKUP_DUMP"));
});

/** A section of the guide: `## Name` or `### Name` up to the next heading of that level or above. */
function guideSection(guide, heading) {
  const level = heading.match(/^#+/)[0].length;
  const start = guide.indexOf(`\n${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  const rest = guide.slice(start + heading.length + 2);
  const next = rest.search(new RegExp(`^#{1,${level}} `, "m"));
  return next === -1 ? rest : rest.slice(0, next);
}

/** The fenced blocks of `language` in `text`, their indentation removed. */
const fenced = (text, language) =>
  [...text.matchAll(new RegExp(`^( *)\`\`\`${language}\\n([\\s\\S]*?)^\\1\`\`\`$`, "gm"))].map(
    ([, indent, body]) =>
      body
        .split("\n")
        .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
        .join("\n"),
  );

/** A server default from config.ts, e.g. `C4V_UPLOAD_MAX_MB` → 20. */
function serverDefault(name) {
  const start = config.indexOf(`    ${name}: z`);
  expect(start, name).toBeGreaterThan(-1);
  const match = config.slice(start).match(/\.default\(([\d_]+)\)/);
  return Number(match[1].replaceAll("_", ""));
}

const MIB = 1024 * 1024;
/** The request bodies a proxy must let through, in MiB (routes/uploads.ts: 2 × max + 1 MiB). */
const uploadBodyMiB = 2 * serverDefault("C4V_UPLOAD_MAX_MB") + 1;
const pushMiB = serverDefault("C4V_GIT_MAX_PUSH_MB");

test("the install guide states the platforms and the sizing", () => {
  const guide = read("docs/operate/install.md");
  const requirements = guideSection(guide, "## Requirements");
  const platforms = guideSection(requirements, "### Platforms");
  for (const row of ["Host", "Windows Server", "Instances", "Reverse proxy", "Browsers"])
    expect(platforms).toMatch(new RegExp(`^\\| ${row}[^|]* \\| `, "m"));
  expect(platforms).toContain("x86-64");
  const sizing = guideSection(requirements, "### Sizing");
  expect(sizing).toContain("| | Minimum | Recommended |");
  for (const row of ["CPU", "RAM", "Disk"])
    expect(sizing).toMatch(
      new RegExp(`^\\| ${row} \\| \\d+ (vCPU|GB) \\| \\d+ (vCPU|GB) \\|$`, "m"),
    );
  // The worker rule the sizing explains is the one running.md documents for C4V_COMPILE_WORKERS.
  expect(sizing.replace(/\n */g, " ")).toContain(
    "one compile worker per CPU of the container minus one, at most 4 (`C4V_COMPILE_WORKERS`",
  );
  expect(read("docs/operate/running.md").replace(/\n */g, " ")).toContain(
    "by default one per CPU of the container minus one (a `cpus:` limit counts), at most 4",
  );
  // The install's step 6 points at the examples.
  expect(guideSection(guide, "## Install")).toContain("[Reverse proxy](reverse-proxy.md)");
});

test("the Caddy, nginx and IIS examples are complete, /git and the body limits included", () => {
  const proxy = read("docs/operate/reverse-proxy.md");
  const examples = [];

  const caddy = fenced(guideSection(proxy, "## Caddy"), "caddy");
  expect(caddy).toHaveLength(1);
  expect(caddy[0]).toMatch(/^c4visual\.example\.com \{\n[\s\S]*\n\}\n$/);
  expect(caddy[0]).toContain("\treverse_proxy 127.0.0.1:3000\n");
  // Caddy streams /git by default; an `encode` would compress it.
  expect(caddy[0]).not.toMatch(/^\s*encode\b/m);
  examples.push(caddy[0]);

  const nginx = fenced(guideSection(proxy, "## nginx"), "nginx");
  expect(nginx).toHaveLength(1);
  const conf = nginx[0];
  expect(conf.split("{").length).toBe(conf.split("}").length);
  expect(conf).toContain("return 301 https://$host$request_uri;");
  const tls = conf.slice(conf.indexOf("  listen 443 ssl;"));
  for (const directive of [
    "server_name c4visual.example.com;",
    "ssl_certificate     ",
    "ssl_certificate_key ",
  ])
    expect(tls).toContain(directive);
  const location = (path) => {
    const start = tls.indexOf(`  location ${path} {\n`);
    expect(start, path).toBeGreaterThan(-1);
    return tls.slice(start, tls.indexOf("\n  }\n", start) + "\n  }\n".length);
  };
  for (const path of ["/", "/git/"]) {
    expect(location(path)).toContain("    proxy_pass http://127.0.0.1:3000;\n");
    expect(location(path)).toContain("    proxy_http_version 1.1;\n");
  }
  const git = location("/git/");
  for (const directive of [
    "proxy_buffering off;",
    "proxy_request_buffering off;",
    "proxy_read_timeout 300s;",
    "gzip off;",
  ])
    expect(git).toContain(`    ${directive}`);
  const bodyLimit = (block) => Number(block.match(/client_max_body_size (\d+)m;/)[1]);
  expect(bodyLimit(tls.slice(0, tls.indexOf("  location ")))).toBeGreaterThanOrEqual(uploadBodyMiB);
  expect(bodyLimit(git)).toBeGreaterThanOrEqual(pushMiB);
  examples.push(conf);

  const iis = guideSection(proxy, "## IIS");
  const appcmd = fenced(iis, "bat");
  expect(appcmd).toHaveLength(1);
  for (const part of [
    '-section:system.webServer/proxy /enabled:"True"',
    '/responseBufferLimit:"0"',
    '/timeout:"00:05:00"',
    "/commit:apphost",
  ])
    expect(appcmd[0]).toContain(part);
  const webConfig = fenced(iis, "xml");
  expect(webConfig).toHaveLength(1);
  const xml = webConfig[0];
  // Balanced elements: every opening tag is closed or self-closing.
  const opened = [...xml.matchAll(/<([a-zA-Z]+)(?:\s[^>]*)?(?<!\/)>/g)].map(([, name]) => name);
  const closed = [...xml.matchAll(/<\/([a-zA-Z]+)>/g)].map(([, name]) => name);
  expect(opened.sort()).toEqual(closed.sort());
  // The encoded slashes of ref names reach the server as sent.
  expect(xml).toContain(
    '<action type="Rewrite" url="http://127.0.0.1:3000{UNENCODED_URL}" appendQueryString="false" />',
  );
  expect(xml).toContain('<requestFiltering allowDoubleEscaping="true">');
  expect(xml).toContain('doDynamicCompression="false"');
  const bytes = Number(xml.match(/maxAllowedContentLength="(\d+)"/)[1]);
  expect(bytes).toBeGreaterThanOrEqual(Math.max(uploadBodyMiB, pushMiB) * MIB);
  expect(iis.replace(/\n */g, " ")).toContain("only **Anonymous Authentication** enabled");
  examples.push(xml);

  // Every example sends HSTS and adds no second CSP or X-Frame-Options (the server sends its own).
  for (const example of examples) {
    expect(example).toContain("Strict-Transport-Security");
    expect(example).not.toMatch(/Content-Security-Policy|X-Frame-Options/i);
  }
  // The general rules name the server's defaults.
  const rules = proxy.slice(0, proxy.indexOf("## Caddy")).replace(/\n */g, " ");
  expect(rules).toContain(`(${uploadBodyMiB} MB with the default of ${(uploadBodyMiB - 1) / 2};`);
  expect(rules).toContain(`\`C4V_GIT_MAX_PUSH_MB\` (default ${pushMiB}) on \`/git\``);
});

test("the Traefik example streams /git, keeps encoded slashes and sends only HSTS", () => {
  const proxy = read("docs/operate/reverse-proxy.md");
  const traefik = guideSection(proxy, "## Traefik");
  const [entryPoints, routes, ...rest] = fenced(traefik, "yaml");
  expect(rest).toHaveLength(0);
  // The static configuration: HTTP redirects to HTTPS, the ref names' encoded slashes pass, and a
  // large push is read longer than the default 60 seconds (the other proxies allow 300 s).
  expect(entryPoints).toContain("          to: websecure\n          scheme: https\n");
  expect(entryPoints).toContain("        allowEncodedSlash: true");
  const readTimeout = Number(entryPoints.match(/^ {8}readTimeout: (\d+)s/m)[1]);
  expect(readTimeout).toBeGreaterThanOrEqual(300);
  expect(entryPoints).toContain("    filename: /etc/traefik/c4visual.yml\n");
  expect(traefik).toContain("The routes, `/etc/traefik/c4visual.yml`:");
  // The routes: the router's only middleware sends HSTS, and nothing buffers or compresses.
  expect(routes).toContain("      rule: Host(`c4visual.example.com`)\n");
  expect(routes).toContain("      middlewares: [c4visual-hsts]\n");
  expect(routes).toContain("          - url: http://127.0.0.1:3000\n");
  const middlewares = routes.slice(
    routes.indexOf("  middlewares:\n"),
    routes.indexOf("  services:\n"),
  );
  expect(middlewares).toContain("Strict-Transport-Security");
  expect(middlewares.match(/^ {8}[a-zA-Z]+:/gm)).toEqual(["        stsSeconds:"]);
  expect(routes).not.toMatch(/\b(buffering|compress):/);
  expect(routes).not.toMatch(/Content-Security-Policy|X-Frame-Options|frameDeny|referrerPolicy/i);
});

test("the header check shows the security headers the server sends", () => {
  const proxy = read("docs/operate/reverse-proxy.md");
  const source = read("apps/server/src/web/security-headers.ts");
  const headers = source.slice(source.indexOf("export const SECURITY_HEADERS = {"));
  const sent = Object.fromEntries(
    [...headers.slice(0, headers.indexOf("}")).matchAll(/^ {2}"([a-z-]+)": ([^,]+),$/gm)].map(
      ([, name, value]) => [name, value],
    ),
  );
  expect(Object.keys(sent).sort()).toEqual([
    "content-security-policy",
    "referrer-policy",
    "x-content-type-options",
  ]);
  const policy = source.match(/export const CONTENT_SECURITY_POLICY = \[\n([\s\S]*?)\]\.join/)[1];
  const directives = [...policy.matchAll(/^ {2}"([^"]+)",$/gm)].map(([, directive]) => directive);

  const check = guideSection(proxy, "## Check the headers");
  expect(fenced(check, "sh")).toEqual(["curl -sI https://c4visual.example.com/\n"]);
  const [lines] = fenced(check, "text");
  const expected = Object.fromEntries(
    lines
      .trim()
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf(": ")), line.slice(line.indexOf(": ") + 2)]),
  );
  expect(Object.keys(expected).sort()).toEqual(
    ["strict-transport-security", ...Object.keys(sent)].sort(),
  );
  expect(expected["strict-transport-security"]).toBe("max-age=31536000");
  expect(`"${expected["x-content-type-options"]}"`).toBe(sent["x-content-type-options"]);
  expect(`"${expected["referrer-policy"]}"`).toBe(sent["referrer-policy"]);
  // The CSP is shown shortened: its directives in the server's order, then "...".
  const shown = expected["content-security-policy"].split("; ");
  expect(shown.at(-1)).toBe("...");
  expect(shown.slice(0, -1)).toEqual(directives.slice(0, shown.length - 1));

  // The section on the headers names the same values and what to leave out.
  const rules = guideSection(proxy, "## Security headers").replace(/\n */g, " ");
  expect(rules).toContain(
    `| \`X-Content-Type-Options\` | \`${expected["x-content-type-options"]}\` |`,
  );
  expect(rules).toContain(`| \`Referrer-Policy\` | \`${expected["referrer-policy"]}\` |`);
  expect(rules).toContain(`\`${shown.join("; ").replace("...", "…")}\``);
  for (const name of ["Caddy", "Traefik", "nginx", "IIS"])
    expect(rules).toContain(`- **${name}:**`);
  expect(rules).toContain("A browser enforces every policy it receives");
});

test("step 7 names the demo and how to start over", () => {
  const install = guideSection(read("docs/operate/install.md"), "## Install");
  const step = install.slice(install.indexOf("7. **First login.**"));
  const text = step.replace(/\n */g, " ");
  expect(text).toContain("„Beispielunternehmen laden“");
  // The refs it names are the ones the demo manifest creates.
  const manifest = JSON.parse(read("examples/demo-company-layer/demo.json"));
  const snapshot = manifest.steps.find((s) => s.kind === "snapshot");
  const scenario = manifest.steps.find((s) => s.kind === "scenario");
  expect(text).toContain(`\`snapshot/${snapshot.name}\``);
  expect(text).toContain(`\`scenario/${scenario.name}\``);
  expect(text).toContain(
    "refused while a [push mirror](git-and-mirror.md#push-mirror) is configured",
  );
  const startOver = fenced(step, "sh").find((body) => body.includes("docker compose down -v"));
  const commands = startOver
    ?.split("\n")
    .filter(Boolean)
    .map((line) => line.split("#")[0].trim());
  expect(commands).toEqual(["docker compose down -v", "docker compose up -d"]);
});

test("the runtime applies Debian base security updates and includes the bundled npm inventory", () => {
  const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
  expect(runtime).toContain(
    "RUN apt-get update \\\n && apt-get upgrade -y \\\n && apt-get install -y --no-install-recommends ca-certificates git",
  );
  expect(dockerfile).toContain("--sbom /src/c4visual.cdx.json");
  expect(runtime).toContain(
    "COPY --from=build /src/THIRD-PARTY-NOTICES.txt /src/LICENSE /src/c4visual.cdx.json ./",
  );
});

/** The service of compose.yaml named `name`, up to the next one. */
function serviceOf(name) {
  const [, rest] = compose.split("\nservices:")[1].split(`\n  ${name}:\n`);
  return rest.split(/\n {2}\S|\n\S/)[0];
}

test("the knowledge container is off by default, closed in, and holds nothing but its credential", () => {
  const knowledge = serviceOf("knowledge");
  expect(knowledge).toMatch(/^ {4}profiles:\n {6}- knowledge$/m);
  expect(envExample).toMatch(/^COMPOSE_PROFILES=$/m);
  // An install without it must start with an empty credential.
  expect(compose).not.toMatch(/C4V_KNOWLEDGE_[A-Z_]+:\?/);
  const environment = [...knowledge.matchAll(/^ {6}([A-Z][A-Z0-9_]*): /gm)].map(([, name]) => name);
  expect(environment).toEqual([
    "C4V_KNOWLEDGE_SERVER_URL",
    "C4V_KNOWLEDGE_TOKEN",
    "C4V_KNOWLEDGE_TOKEN_FILE",
    "C4V_KNOWLEDGE_HOSTS",
    "C4V_KNOWLEDGE_CONTACT",
    "C4V_KNOWLEDGE_PROXY",
  ]);
  expect(knowledge).not.toMatch(
    /^ {4}(?:ports|expose|volumes|env_file|depends_on|privileged|secrets|command|entrypoint):/m,
  );
  for (const line of [
    "    read_only: true",
    "    tmpfs:\n      - /tmp:size=",
    "    cap_drop:\n      - ALL",
    "    security_opt:\n      - no-new-privileges:true",
    "    mem_limit: ",
    "    memswap_limit: ",
    "    cpus: ",
    "    pids_limit: ",
  ]) {
    expect(knowledge).toContain(line);
  }
});

test("the knowledge container shares one network with the server, and PostgreSQL is not in it", () => {
  const networksOf = (name) =>
    serviceOf(name)
      .match(/^ {4}networks:\n((?: {6}- \S+\n?)+)/m)?.[1]
      .match(/[a-z][a-z-]*/g);
  expect(networksOf("knowledge")).toEqual(["knowledge", "knowledge-out"]);
  expect(networksOf("postgres")).toBeUndefined();
  const server = networksOf("c4visual");
  expect(server).toEqual(["default", "knowledge"]);
  // Of two ordinary networks Docker publishes the port through now one, now the other (7 of 50 starts, Engine 29.10),
  // and C4V_TRUST_PROXY names the gateway of `default`: the shared one is internal, which never carries a port.
  const networks = compose.slice(compose.indexOf("\nnetworks:\n"), compose.indexOf("\nvolumes:\n"));
  expect(networks).toMatch(/^ {2}knowledge:\n {4}internal: true$/m);
  expect(networks.match(/internal: true/g)).toHaveLength(1);
});

test("the knowledge container's image has a stage of its own before the server's, without git or a port", () => {
  const stage = dockerfile.slice(
    dockerfile.indexOf("AS knowledge"),
    dockerfile.indexOf("AS runtime"),
  );
  expect(stage).toContain("USER node\n");
  expect(stage).toContain("apt-get upgrade -y");
  expect(stage).not.toMatch(/^(?:EXPOSE|VOLUME)|apt-get install/m);
  expect([...stage.matchAll(/^COPY .+$/gm)].map(([line]) => line)).toEqual([
    "COPY --link --from=search-model /image/ /",
    "COPY --from=build /src/apps/knowledge/native/ ./",
    "COPY --from=build /src/apps/knowledge/licences/ ./licences/",
    "COPY --from=build /src/apps/knowledge/dist/ /src/LICENSE ./",
  ]);
  // Nothing comes from outside into the build without its checksum, which stands here and not beside the file it belongs to.
  const added = [...dockerfile.matchAll(/^ADD (?:.+\\\n)+.+$/gm)].map(([line]) => line);
  expect(added).toHaveLength(2);
  for (const line of added)
    expect(line).toMatch(
      /^ADD --chmod=644 --checksum=sha256:[0-9a-f]{64} \\\n +https:\/\/github\.com\/c4visual\/c4visual\/releases\/download\/search-model-1\//,
    );
  // Without it, a process that reads a hostile file could open the program's debugger and ask it for the credential.
  expect(stage).toContain('CMD ["node", "--disable-sigusr1", "knowledge.mjs"]\n');
  expect(composeBuildKnowledge).toContain("target: knowledge\n");
  // The quick start has no such container by itself (compose.quickstart.knowledge.yaml adds it), and compose.build.yaml is layered over it.
  expect(composeBuild).not.toContain("knowledge");
  expect(read("compose.quickstart.yaml")).not.toContain("knowledge");
});

test("every service rotates its logs and sensitive host backups stay outside source/build inputs", () => {
  const services = compose
    .split("\nnetworks:\n")[0]
    .split(/\n {2}(?:c4visual|postgres|knowledge):\n/)
    .slice(1);
  expect(services).toHaveLength(3);
  for (const service of services) expect(service).toContain("    logging:\n      driver: local\n");
  for (const file of [".gitignore", ".dockerignore"]) {
    for (const pattern of [
      "*.dump",
      "*.bundle",
      "compose.override.yaml",
      "compose.*.local.yaml",
      "compose.backup.yaml",
      "*.pem",
    ]) {
      expect(read(file).split("\n"), file).toContain(pattern);
    }
  }
  // An admin's certificate stays out of git; a test fixture, also a new one, is still added.
  // `check-ignore` prints the paths git ignores and exits 1 when it ignores none.
  const ignored = spawnSync(
    "git",
    [
      "check-ignore",
      "--no-index",
      "company-ca.pem",
      "apps/server/company-ca.pem",
      "packages/workspace/test/fixtures/mirror-tls/ca.pem",
      "packages/workspace/test/fixtures/mirror-tls/added-later.pem",
    ],
    { cwd: new URL("..", import.meta.url), encoding: "utf8" },
  );
  expect(ignored.stdout.split("\n").filter(Boolean)).toEqual([
    "company-ca.pem",
    "apps/server/company-ca.pem",
  ]);
  const guide = read("docs/operate/install.md");
  const backupPage = read("docs/operate/backup.md");
  const backup = [...backupPage.matchAll(/```sh\n([\s\S]*?)```/g)]
    .map(([, body]) => body)
    .find((body) => body.includes("bundle create - --all"));
  expect(backup).toContain("umask 077\n");
  expect(backup).toContain("/var/backups/c4visual");
  expect(backup).toContain('chmod 700 "$BACKUP_DIR"');
  expect(guide).toContain("chmod 600 .env");
  expect(guide).toContain("**The interactive prompt displays the password.**");
  expect(guide).toContain("DOCKER-USER");
  expect(backupPage).toContain(
    'update-ref --no-deref refs/heads/scenario/recovered-erp "$head" ""',
  );
});
