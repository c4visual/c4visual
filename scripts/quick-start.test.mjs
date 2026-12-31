// The quick start (docs/getting-started/quick-start.md) and its files: every command the page and the
// README show names compose.quickstart.yaml and services it has; the file needs no edits (no
// required variable, no env file), publishes on 127.0.0.1 only, starts the image's own command,
// runs the PostgreSQL image of compose.yaml and keeps compose.yaml's hardening of the server; the
// README's quick start section comes before "Start here" and links the page. Besides the admin it
// has one ready login per role, the people of `pnpm demo`, which the server creates only when
// the demo company is loaded and only because the quick start names their list
// (`C4V_QUICKSTART_LOGINS`; apps/server/test/quickstart-logins.test.ts). The running quick
// start is checked by scripts/quick-start-smoke.mjs (CI job `docker`, from
// scripts/docker-smoke.mjs). compose.quickstart.knowledge.yaml adds the knowledge container to it (#931): the commands of
// docs/operate/knowledge-container.md, compose.yaml's hardening and networks, and a credential in a volume of its own.

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { DEMO_USERS } from "./demo-seed.mjs";
import {
  DEFAULTS,
  parseQuickStartLog,
  QUICK_START_FILE,
  QUICK_START_KNOWLEDGE_FILE,
  QUICK_START_LOGINS,
  quickStartServices,
} from "./quick-start-smoke.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const exists = (file) => existsSync(new URL(`../${file}`, import.meta.url));

const page = read("docs/getting-started/quick-start.md");
const pageDe = read("docs/de/getting-started/quick-start.md");
const readme = read("README.md");
const quickStart = read(QUICK_START_FILE);
const withKnowledge = read(QUICK_START_KNOWLEDGE_FILE);
const compose = read("compose.yaml");
const dockerfile = read("Dockerfile");

/** The lines of the fenced `sh` blocks of a Markdown text (a block quote's `> ` removed). */
function shellLines(markdown) {
  const lines = [];
  let inside = false;
  for (const raw of markdown.split("\n")) {
    const line = raw.replace(/^> ?/, "");
    if (/^```/.test(line)) inside = !inside && /^```sh\s*$/.test(line);
    else if (inside && line.trim() !== "") lines.push(line.trim());
  }
  return lines;
}

/** The block of one service of a compose file: from its key to the next key of that depth. */
function service(text, name) {
  const start = text.search(new RegExp(`^ {2}${name}:$`, "m"));
  expect(start, name).toBeGreaterThan(-1);
  const body = text.indexOf("\n", start) + 1;
  const end = text.slice(body).search(/^ {0,2}\S/m);
  return text.slice(start, end === -1 ? undefined : body + end);
}

/** A Compose variable with its default, as the file writes it: `${NAME:-fallback}`. */
const variable = (name, fallback) => `\${${name}:-${fallback}}`;
/** The published port: 3000 unless `C4V_HTTP_PORT` says otherwise. */
const PORT = variable("C4V_HTTP_PORT", "3000");

const composeCommands = [...shellLines(page), ...shellLines(readme)].filter((line) =>
  line.startsWith("docker compose "),
);

test("every documented compose command names the quick start's file, which exists", () => {
  expect(exists(QUICK_START_FILE)).toBe(true);
  const pageCommands = shellLines(page).filter((line) => line.startsWith("docker compose "));
  expect(pageCommands.length).toBeGreaterThanOrEqual(5);
  // A second file is one of the reader's own, which git ignores (the AI assistant's key), or
  // compose.build.yaml, the build from a checkout.
  for (const command of composeCommands) {
    expect(command, command).toMatch(
      /^docker compose -f compose\.quickstart\.yaml (?:-f compose\.(?:[\w-]+\.local|build)\.yaml )?(up|logs|down|ps|build)\b/,
    );
  }
  // Inline commands in the prose too.
  for (const [, file] of page.matchAll(/docker compose -f (\S+)/g)) {
    expect(file).toBe(QUICK_START_FILE);
  }
});

test("the three commands: get the file, start it, ask for the address and the password", () => {
  const commands = shellLines(page);
  // The file of `main`, which pulls the latest release (scripts/version.test.mjs): no checkout,
  // no build.
  expect(commands.slice(0, 3)).toEqual([
    `curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/${QUICK_START_FILE}`,
    "docker compose -f compose.quickstart.yaml up -d",
    "docker compose -f compose.quickstart.yaml logs quickstart",
  ]);
  // The README shows the same three, the third with a comment.
  expect(
    shellLines(readme)
      .slice(0, 3)
      .map((line) => line.replace(/\s+#.*$/, "")),
  ).toEqual(commands.slice(0, 3));
  // The stop and remove commands of the page.
  expect(commands).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^docker compose -f compose\.quickstart\.yaml down\b(?! -v)/),
      expect.stringMatching(/^docker compose -f compose\.quickstart\.yaml down -v\b/),
    ]),
  );
});

test("the German quick start shows the same commands, sample output and demo button", () => {
  const strip = (lines) => lines.map((line) => line.replace(/\s+#.*$/, ""));
  expect(strip(shellLines(pageDe))).toEqual(strip(shellLines(page)));
  const sample = (text) => /```text\n([\s\S]*?)```/.exec(text)?.[1] ?? "";
  expect(parseQuickStartLog(sample(pageDe))).toEqual(parseQuickStartLog(sample(page)));
  expect(pageDe).toContain("**Beispielunternehmen laden**");
  expect(pageDe).toContain("::: info");
});

test("the services a command names exist, and the log service prints what the page shows", () => {
  const services = quickStartServices(quickStart);
  expect(services).toEqual(["quickstart", "c4visual", "postgres"]);
  for (const command of composeCommands) {
    const [, named] = /\blogs (\S+)/.exec(command.replace(/\s+#.*$/, "")) ?? [];
    if (named !== undefined) expect(services, command).toContain(named);
  }
  // The sample output of the page parses as the service's real output does.
  const sample = /```text\n([\s\S]*?)```/.exec(page)?.[1] ?? "";
  expect(parseQuickStartLog(sample)).toEqual({
    url: "http://127.0.0.1:3000",
    username: "admin",
    password: "3f9c…",
    logins: QUICK_START_LOGINS.map(({ username }) => ({
      username,
      password: expect.stringMatching(/^[0-9a-f]{4}-…$/),
      person: expect.any(String),
    })),
  });
  for (const label of ["open:", "user:", "password:"]) {
    expect(service(quickStart, "quickstart")).toContain(`echo "  ${label}`);
  }
  // Each login's line, as the service prints it: its user name, password, the person and role.
  const init = service(quickStart, "quickstart");
  expect(init).toContain(
    `printf '  login:    %-11s %s  %s, %s\\n' "$$1" "$$(cat "login-$$1")" "$$4" "$$5"`,
  );
  const persons = logins().map(({ name, roleText }) => `${name}, ${roleText}`);
  expect(parseQuickStartLog(sample).logins.map(({ person }) => person)).toEqual(persons);
  // Below the address and the admin line.
  expect(init.indexOf("login expert")).toBeGreaterThan(init.indexOf('echo "  password:'));
});

/** The logins the quickstart service writes, from its `login …` lines. */
function logins() {
  const init = service(quickStart, "quickstart");
  return [...init.matchAll(/^ {8}login (\S+) +(\S+) +(\S+) +"([^"]+)" +"([^"]+)"$/gm)].map(
    ([, username, role, department, name, roleText]) => ({
      username,
      role,
      department: department === "-" ? undefined : department,
      name,
      roleText,
    }),
  );
}

test("one login per role: the people of pnpm demo but its admin, each with its own password", () => {
  const people = DEMO_USERS.filter((user) => user.role !== "admin").map(
    ({ username, name, role, department }) => ({ username, name, role, department }),
  );
  expect(logins().map(({ roleText: _, ...login }) => login)).toEqual(people);
  expect(logins().map(({ username }) => username)).toEqual(
    QUICK_START_LOGINS.map(({ username }) => username),
  );
  for (const { username, role, department } of logins()) {
    const expected = QUICK_START_LOGINS.find((login) => login.username === username);
    expect(expected?.role).toBe(role);
    expect(expected?.departments).toEqual(department === undefined ? [] : [`org:${department}`]);
  }
  const init = service(quickStart, "quickstart");
  // Generated once per volume (`down -v` removes it), random: three groups of four hex digits as
  // `pnpm demo`'s (scripts/demo.mjs), never a fixed one.
  expect(init).toContain(
    `[ -s "login-$$1" ] || head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \\n' |`,
  );
  expect(init).toContain(": > logins.tsv");
  // The page and the README name every login with its person.
  for (const { username, name } of logins()) {
    expect(page).toContain(`| \`${username}\` | ${name} |`);
    expect(readme).toContain(`\`${username}\` (${name},`);
  }
  for (const text of [page, readme]) {
    expect(text).toContain("logs quickstart");
    expect(text).toContain("Lokale Konten");
  }
});

test("only the quick start names the list; the server creates the logins on the demo load", () => {
  const init = service(quickStart, "quickstart");
  const server = service(quickStart, "c4visual");
  // The quickstart service writes the list into the secrets volume, which the server reads.
  expect(init).toContain("      - secrets:/run/c4visual\n");
  expect(init).toContain("        cd /run/c4visual\n");
  expect(server).toContain("      - secrets:/run/c4visual:ro\n");
  expect(server).toMatch(/^ {6}C4V_QUICKSTART_LOGINS: \/run\/c4visual\/logins\.tsv$/m);
  expect(read("apps/server/src/config.ts")).toMatch(/^ {4}C4V_QUICKSTART_LOGINS: z$/m);
  // Its log says when the logins work: once the demo company is loaded.
  expect(init).toContain(
    'echo "  The logins below sign in once the demo company is loaded (Beispielunternehmen laden):"',
  );
  expect(init.indexOf("The logins below")).toBeLessThan(init.indexOf("login expert"));
  // No service of its own any more, and no script beside the server.
  expect(quickStartServices(quickStart)).not.toContain("logins");
  expect(quickStart).not.toContain("quickstart-logins.mjs");
  expect(exists("apps/server/src/quickstart/quickstart-logins.mjs")).toBe(false);
  // An install never names it: neither compose.yaml, its env file nor the image.
  for (const text of [compose, read(".env.example"), dockerfile]) {
    expect(text).not.toContain("C4V_QUICKSTART_LOGINS");
    expect(text).not.toContain("logins.tsv");
  }
  const [, command] =
    /^CMD (\[.*\])$/m.exec(dockerfile.slice(dockerfile.lastIndexOf("\nCMD "))) ?? [];
  expect(JSON.parse(command)).toEqual(["node", "server.mjs"]);
});

test("the file needs no edits: no required variable, no env file, generated secrets", () => {
  expect(quickStart).not.toMatch(/\$\{[A-Z0-9_]+:\?/);
  expect(quickStart).not.toMatch(/^\s*env_file:/m);
  // Every variable it reads has a default; they are the port and the image (the released one, or
  // the smoke test's). It builds nothing: the build from a checkout is compose.build.yaml.
  const variables = [...quickStart.matchAll(/(?<!\$)\$\{([A-Z0-9_]+)(:-[^}]*)?\}/g)];
  expect(variables.every(([, , fallback]) => fallback !== undefined)).toBe(true);
  expect([...new Set(variables.map(([, name]) => name))].sort()).toEqual([
    "C4V_HTTP_PORT",
    "C4V_IMAGE",
  ]);
  expect(quickStart).not.toMatch(/^ {4}build:/m);
  const init = service(quickStart, "quickstart");
  for (const secret of ["session-secret 32", "postgres-password 24", "admin-password 12"]) {
    expect(init).toContain(`secret ${secret}`);
  }
  // Written once: a later start keeps what is there.
  expect(init).toContain('[ -s "$$1" ] ||');
  const server = service(quickStart, "c4visual");
  for (const secret of ["session-secret", "admin-password", "postgres-password"]) {
    expect(server).toContain(`$$(cat /run/c4visual/${secret})`);
  }
  expect(service(quickStart, "postgres")).toContain(
    "POSTGRES_PASSWORD_FILE: /run/c4visual/postgres-password",
  );
});

test("the app answers on this machine only, at the address the page names", () => {
  const server = service(quickStart, "c4visual");
  const ports = [...server.matchAll(/^ {6}- "([^"]+)"$/gm)].map(([, port]) => port);
  expect(ports).toEqual([`127.0.0.1:${PORT}:3000`]);
  expect(server).toContain(`C4V_PUBLIC_URL: http://127.0.0.1:${PORT}`);
  expect(service(quickStart, "postgres")).not.toMatch(/^ {4}ports:/m);
  expect(service(quickStart, "quickstart")).toContain("network_mode: none");
  expect(page).toContain("<http://127.0.0.1:3000>");
  expect(page).toContain("C4V_HTTP_PORT=3100");
});

test("the server starts with the image's own command and compose.yaml's hardening", () => {
  const [, command] =
    /^CMD (\[.*\])$/m.exec(dockerfile.slice(dockerfile.lastIndexOf("\nCMD "))) ?? [];
  expect(JSON.parse(command)).toEqual(["node", "server.mjs"]);
  const server = service(quickStart, "c4visual");
  expect(/^ {4}command: (\[.*\])$/m.exec(server)?.[1]).toBe(command);
  // A shell reads the secrets and then starts the command, whatever it is: also the support file's, which got none before and
  // left Node with the piped log as a program. The word after the script is the shell's own name; without it the command loses its first.
  expect(server).toContain("    entrypoint:\n      - /bin/sh\n      - -c\n      - |\n");
  expect(server).toContain('        exec "$$@"\n      - c4visual\n    command: ');
  const hardening = (text) => text.slice(text.indexOf("    read_only: true")).trimEnd();
  expect(hardening(server)).toBe(hardening(service(compose, "c4visual")));
  expect(server).toContain("init: true");
  // compose.yaml's image: the release (scripts/version.test.mjs); compose.build.yaml builds one.
  const image = (text) => /^ {4}image: (.+)$/m.exec(text)?.[1];
  expect(image(server)).toMatch(/^\$\{C4V_IMAGE:-ghcr\.io\/c4visual\/c4visual:\S+\}$/);
  expect(image(server)).toBe(image(service(compose, "c4visual")));
});

test("compose.build.yaml builds the quick start's server from a checkout", () => {
  const build = read("compose.build.yaml");
  expect(quickStartServices(build)).toEqual(["c4visual"]);
  expect(build).toContain(`image: ${variable("C4V_IMAGE", "c4visual:local")}`);
  // The page shows the build with and without the commit, after the three commands.
  const commands = shellLines(page);
  const start = commands.indexOf(
    "docker compose -f compose.quickstart.yaml -f compose.build.yaml up -d --build",
  );
  expect(start).toBeGreaterThan(2);
  expect(commands[start - 1]).toBe(
    "git clone https://github.com/c4visual/c4visual.git c4visual && cd c4visual",
  );
  expect(commands).toContain(
    "docker compose -f compose.quickstart.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)",
  );
});

test("PostgreSQL is compose.yaml's image and health check", () => {
  const image = (text) => /^ {4}image: (postgres:\S+)$/m.exec(text)?.[1];
  const pinned = image(service(compose, "postgres"));
  expect(pinned).toMatch(/^postgres:17@sha256:[0-9a-f]{64}$/);
  expect(image(service(quickStart, "postgres"))).toBe(pinned);
  expect(image(service(quickStart, "quickstart"))).toBe(pinned);
  const healthcheck = (text) => /^ {4}healthcheck:\n(?: {6}.*\n)+/m.exec(text)?.[0];
  expect(healthcheck(service(quickStart, "postgres"))).toBe(
    healthcheck(service(compose, "postgres")),
  );
});

test("Dependabot's docker-compose update reaches both quick start pins", () => {
  // dependabot-core (docker/lib/dependabot/docker_compose, 2026-08-18): the file fetcher reads
  // every root file matching FILENAME_REGEX and the updater rewrites, in each fetched file that
  // pins the old digest, every `image:` line matching YAML_REGEXP's files (JS has no atomic
  // group, `(?:…)` is the same here). So the PostgreSQL digest PR moves compose.yaml and both
  // lines of compose.quickstart.yaml together, as long as the name and the lines keep this form.
  const fetched = /(docker-)?compose(-[\w]+)?(?:\.[\w-]+)?\.ya?ml/i;
  const updated = /(docker-)?compose(?:\.[\w-]+)?\.ya?ml/i;
  for (const file of ["compose.yaml", QUICK_START_FILE]) {
    expect(file).not.toContain("/");
    expect(file).toMatch(fetched);
    expect(file).toMatch(updated);
  }
  const pins = (text) => text.match(/^ {4}image: postgres:17@sha256:[0-9a-f]{64}$/gm) ?? [];
  expect(pins(compose)).toHaveLength(1);
  expect(pins(quickStart)).toHaveLength(2);
});

test("the README's Try it follows what you get and links the quick start", () => {
  // The landing page: the promise, the problem, the hero with a pointer to Try it, the
  // benefits, then Try it with the quick start, before How it works and Start here.
  const headings = [...readme.matchAll(/^## (.+)$/gm)].map(([, heading]) => heading);
  expect(headings.slice(0, 3)).toEqual(["What you get", "Try it", "How it works"]);
  expect(headings.indexOf("Try it")).toBeLessThan(headings.indexOf("Start here"));
  const start = readme.indexOf("\n## Try it\n");
  const section = readme.slice(start, readme.indexOf("\n## ", start + 1));
  // The hero points to it, before the benefits.
  const hero = readme.indexOf("](docs/img/readme/hero.png)");
  const pointer = readme.indexOf("](#try-it)");
  expect(hero).toBeGreaterThan(-1);
  expect(pointer).toBeGreaterThan(hero);
  expect(pointer).toBeLessThan(readme.indexOf("\n## What you get\n"));
  // Its one page is the quick start. It names the released image the first start pulls.
  const pages = [...section.matchAll(/\]\((docs\/[^)#]+)/g)].map(([, target]) => target);
  expect(pages).toEqual(["docs/getting-started/quick-start.md"]);
  expect(exists("docs/getting-started/quick-start.md")).toBe(true);
  expect(section).toContain("the first start pulls the released, signed image");
  expect(section).toContain("`ghcr.io/c4visual/c4visual`");
});

test("the page names its limits and the pages that go further", () => {
  for (const target of [
    "../operate/install.md",
    "../operate/public-demo.md",
    "tour.md",
    "../de/getting-started/tour.md",
  ]) {
    expect(page, target).toContain(`](${target}`);
    expect(exists(`docs/getting-started/${target}`), target).toBe(true);
  }
  // The image it pulls, how to verify it, and the build from a checkout.
  expect(page).toContain("`ghcr.io/c4visual/c4visual`");
  expect(page).toContain("](../operate/install.md#verify-the-image)");
  expect(page).toContain("](#build-it-from-the-source-code)");
  // The demo load's button, as the app names it (a label in bold, as the reader guides set it).
  const ui = (locale) => JSON.parse(read(`packages/i18n/src/locales/${locale}/ui.json`));
  const find = (node, text) =>
    typeof node === "string" ? node === text : Object.values(node).some((n) => find(n, text));
  expect(find(ui("de"), "Beispielunternehmen laden")).toBe(true);
  expect(find(ui("en"), "Load the demo company")).toBe(true);
  expect(page).toContain("**Load the demo company**");
});

test("the AI assistant's key comes from an ignored override file, never from the quick start's", () => {
  // compose.quickstart.yaml passes no key (its variables are pinned above); the page's override
  // mounts a key file read-only and names it in ANTHROPIC_API_KEY_FILE.
  expect(quickStart).not.toContain("ANTHROPIC");
  const start = page.indexOf("\n## Trying the AI assistant\n");
  expect(start).toBeGreaterThan(-1);
  const note = page.slice(start, page.indexOf("\n## ", start + 1));
  const [, override] = /```yaml\n([\s\S]*?)```/.exec(note) ?? [];
  const yaml = override.replace(/^ {3}/gm, "");
  expect(yaml).toMatch(/^ {4}environment:\n {6}ANTHROPIC_API_KEY_FILE: (\S+)\n/m);
  const [, keyFile] = /ANTHROPIC_API_KEY_FILE: (\S+)/.exec(yaml);
  expect(yaml).toContain(`target: ${keyFile}\n`);
  expect(yaml).toContain("read_only: true");
  expect(yaml).not.toMatch(/ANTHROPIC_API_KEY:/);
  // The command sits in an indented block of the numbered steps.
  const [file] = note
    .split("\n")
    .map((line) => line.trim())
    .map((line) => /^docker compose -f compose\.quickstart\.yaml -f (\S+) up -d$/.exec(line))
    .filter(Boolean)
    .map(([, name]) => name);
  expect(note).toContain(`Write \`${file}\``);
  // Git ignores it, so the key's path never reaches a commit.
  expect(file).toMatch(/^compose\.[\w-]+\.local\.yaml$/);
  expect(read(".gitignore").split("\n")).toContain("compose.*.local.yaml");
  expect(note).toContain("](../operate/install.md#behind-a-tls-inspecting-proxy)");
});

test("the smoke test runs the same file on a port and project of its own", () => {
  expect(DEFAULTS).toEqual({
    port: 3996,
    project: "c4visual-quickstart-smoke",
    image: "c4visual:smoke",
  });
  const smoke = read("scripts/docker-smoke.mjs");
  expect(smoke).toContain("await quickStartSmoke(quickStart)");
  // The project beside the smoke test's own, named after it.
  expect(smoke).toMatch(/project: `\$\{options\.project\}-quickstart`/);
});

describe("the knowledge container beside the quick start (#931)", () => {
  /** What the guide says for the quick start, in either language. */
  const guides = [
    ["docs/operate/knowledge-container.md", "## Quick start"],
    ["docs/de/operate/knowledge-container.md", "## Schnellstart"],
  ].map(([file, heading]) => {
    const text = read(file);
    const start = text.indexOf(`\n${heading}\n`);
    expect(start, file).toBeGreaterThan(-1);
    // The commands of a numbered step are indented.
    return text.slice(start + 1, text.indexOf("\n## ", start + 1)).replace(/^ {3}/gm, "");
  });
  const both = `docker compose -f ${QUICK_START_FILE} -f ${QUICK_START_KNOWLEDGE_FILE}`;
  /** A setting of a service with everything below it. */
  const setting = (block, name) =>
    new RegExp(`^ {4}${name}:.*\\n(?: {6,}.*\\n)*`, "m").exec(block)?.[0];

  test("the guide gets both files, of one version, and starts them with one command", () => {
    const [guide, german] = guides.map(shellLines);
    expect(guide.slice(0, 3)).toEqual([
      `curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/${QUICK_START_FILE}`,
      `curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/${QUICK_START_KNOWLEDGE_FILE}`,
      `${both} up -d`,
    ]);
    expect(guide).toContain(`${both} down -v`);
    // Off again: the server without the second file, and the container it leaves behind gone.
    expect(guide).toContain(`docker compose -f ${QUICK_START_FILE} up -d --remove-orphans`);
    const strip = (lines) => lines.map((line) => line.replace(/\s+#.*$/, ""));
    expect(strip(german)).toEqual(strip(guide));
    for (const text of [page, pageDe])
      expect(text).toMatch(/knowledge-container\.md#(?:quick-start|schnellstart)\)/);
  });

  test("nothing to edit: no required variable, no profile, nothing published", () => {
    expect(withKnowledge).not.toMatch(/\$\{[A-Z0-9_]+:\?/);
    expect(withKnowledge).not.toMatch(/^ +(?:profiles|ports|env_file):/m);
    expect(quickStartServices(withKnowledge)).toEqual([
      "knowledge-credential",
      "c4visual",
      "knowledge",
    ]);
  });

  test("the container has compose.yaml's limits and networks, and the server its two", () => {
    const [here, there] = [service(withKnowledge, "knowledge"), service(compose, "knowledge")];
    for (const name of [
      "restart",
      "init",
      "networks",
      "pids_limit",
      "read_only",
      "tmpfs",
      "cap_drop",
      "security_opt",
    ]) {
      const wanted = setting(there, name);
      expect(wanted, name).toBeDefined();
      expect(setting(here, name), name).toBe(wanted);
    }
    for (const [name, value] of [
      ["mem_limit", "2g"],
      ["memswap_limit", "2g"],
      ["cpus", "2"],
    ]) {
      expect(setting(there, name), name).toContain(`:-${value}}`);
      expect(setting(here, name), name).toBe(`    ${name}: ${value}\n`);
    }
    expect(setting(service(withKnowledge, "c4visual"), "networks")).toBe(
      setting(service(compose, "c4visual"), "networks"),
    );
    expect(withKnowledge).toMatch(/^networks:\n(?: +#.*\n)* {2}knowledge:\n {4}internal: true\n/m);
  });

  test("the credential has a volume of its own: the container that reads foreign files sees none of the other secrets", () => {
    const volumes = (name) => setting(service(withKnowledge, name), "volumes");
    expect(volumes("knowledge-credential")).toBe(
      "    volumes:\n      - knowledge-credential:/run/c4visual-knowledge\n",
    );
    for (const name of ["c4visual", "knowledge"]) {
      expect(volumes(name), name).toBe(
        "    volumes:\n      - knowledge-credential:/run/c4visual-knowledge:ro\n",
      );
      expect(service(withKnowledge, name), name).toContain(
        "      C4V_KNOWLEDGE_TOKEN_FILE: /run/c4visual-knowledge/token\n",
      );
    }
    // The quick start's own volume, with the passwords.
    expect(withKnowledge).not.toMatch(/\bsecrets:/);
    const init = service(withKnowledge, "knowledge-credential");
    const postgres = /^ {4}image: (postgres:\S+)$/m.exec(compose)?.[1];
    expect(init).toContain(`    image: ${postgres}\n`);
    expect(init).toContain("    network_mode: none\n");
  });
});
