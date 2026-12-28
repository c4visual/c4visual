// End-to-end test of the core journeys and the specs that change
// the repository (Playwright project `writes`) against the Docker deployment, run by CI (job
// `e2e`) and locally:
//
//   pnpm e2e [--port <n>] [--project <name>] [--image <tag>] [--no-build] [--keep]
//            [--keep-image] [--interview-mock | --demo | --public-demo | --retake-guides]
//            [-- <playwright test arguments>]
//
// Builds the image (default tag c4visual:e2e) and, for the suite itself, that of the knowledge container (c4visual-knowledge:e2e), starts compose.yaml as a compose project (default
// `c4visual-e2e`) with a throwaway configuration (random secrets, the local admin with a hash from
// hash-password.mjs) and empty volumes, waits until the stack is healthy and runs the Playwright
// suite of apps/web (apps/web/e2e) against it. Ends, passed or failed, with `docker compose down
// -v` and the removal of the mock images and the image it built unless --keep;
// --keep-image leaves the image for runs with --no-build (CI job e2e: every stack from one build).
// apps/web/e2e/compose.oidc.yaml adds the mock OIDC provider on the port below --port
// (default 3997), the server's IdP, so the suite signs in viewers, keyusers and experts via OIDC.
// apps/web/e2e/compose.knowledge.yaml adds the knowledge container with an invented wiki (ADR-0053), for the suite only.
// The stack comes from scripts/compose-stack.mjs, shared with scripts/docker-smoke.mjs. The HTML
// report is apps/web/playwright-report. Needs Docker with Compose v2, Node 24+ and Playwright's
// browsers (`pnpm --filter @c4visual/web exec playwright install chromium firefox webkit`); no shell, so it runs
// on Windows too. `--demo` defines the Playwright project `demo` ("Beispielunternehmen laden"),
// which needs a repository without refs and so a stack of its own, and after it `guides` (the user
// guides' screenshots of the demo company): `pnpm e2e --demo -- --project guides` (CI job e2e runs
// it after the suite). `--demo -- --project demo-case` runs the case that changes the demo company,
// again on a fresh stack. Both have the stand-in AI of `--interview-mock` on the port above --port, with the AI switched off
// as after an install, until a spec turns it on (#581). `--public-demo` starts the stack as a public demo (C4V_PUBLIC_DEMO=true with
// the local admin's flag, ADR-0037) without the mock IdP, which the mode refuses, and defines the
// Playwright project `public-demo`: `pnpm e2e --public-demo -- --project public-demo`.
// `--retake-guides` starts the `--demo` stack and takes the changed pictures of docs/img/ again, in
// Playwright's Linux image instead of on this machine (scripts/retake-guides.mjs). Every run
// ends with the server's slow answers and what they waited for (scripts/slow-requests.mjs).

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStack, parseStackArgs, ROOT, run } from "./compose-stack.mjs";
import { knowledgeImageOf } from "./knowledge-smoke.mjs";
import { retakeGuides } from "./retake-guides.mjs";
import { slowRequestReport } from "./slow-requests.mjs";

const WEB = path.join(ROOT, "apps", "web");
export const DEFAULTS = { port: 3998, project: "c4visual-e2e", image: "c4visual:e2e" };

/** The compose file with the mock OIDC provider, layered over compose.yaml. */
export const OIDC_COMPOSE_FILE = "apps/web/e2e/compose.oidc.yaml";
export const INTERVIEW_COMPOSE_FILE = "apps/web/e2e/compose.interview.yaml";
export const KNOWLEDGE_COMPOSE_FILE = "apps/web/e2e/compose.knowledge.yaml";
export const INTERVIEW_TEST_KEY = "c4v-e2e-fictional-anthropic-key";

/** Explicit fixture configuration, never an inherited API key or production endpoint setting. */
export function interviewMockSettings(port) {
  if (!Number.isInteger(port) || port < 2 || port >= 65535)
    throw new Error("Invalid interview mock port");
  const source = readFileSync(
    new URL("../apps/web/e2e/support/interview-provider-preload.mjs", import.meta.url),
  );
  return {
    ANTHROPIC_API_KEY: INTERVIEW_TEST_KEY,
    MOCK_ANTHROPIC_PORT: String(port + 1),
    C4V_E2E_PROVIDER_PRELOAD: `data:text/javascript;base64,${source.toString("base64")}`,
  };
}

/**
 * The server's settings of a public demo (ADR-0037) that the local admin may still sign in to, to
 * load the demo company into the empty install.
 */
export const PUBLIC_DEMO_SETTINGS = {
  C4V_PUBLIC_DEMO: "true",
  C4V_PUBLIC_DEMO_ADMIN_LOGIN: "true",
};

/**
 * What the `--demo` stack sets beside its mock IdP: local accounts on purpose (ADR-0038).
 * With a company login configured, `auto` would leave them off; the stack's spec
 * `demo/local-accounts.spec.ts` creates one and signs in with it. Its other specs sign in with
 * `/login?method=local`, which shows the form alone as before.
 */
export const DEMO_SETTINGS = {
  C4V_LOCAL_ACCOUNTS: "true",
};

/** Switches the knowledge container on, with an invented wiki as the one site it may read (#662). Only the suite's own stack has it. */
export function knowledgeSettings(project) {
  return {
    COMPOSE_PROFILES: "knowledge",
    // Named as Compose names what it builds for one project, so `stack.remove` takes it, too.
    C4V_KNOWLEDGE_IMAGE: `${project}-knowledge`,
    C4V_KNOWLEDGE_TOKEN: randomBytes(32).toString("base64url"),
    C4V_KNOWLEDGE_HOSTS: "wiki.example.com",
  };
}

/** Bundles the container's program with the invented wiki (apps/knowledge/test/e2e) into the folder compose.knowledge.yaml builds from. */
async function bundleKnowledge() {
  const cwd = path.join(ROOT, "apps", "knowledge");
  const vite = path.join(
    path.dirname(createRequire(path.join(cwd, "package.json")).resolve("vite/package.json")),
    "bin/vite.js",
  );
  // As the image has it, in this order (`pnpm build` there), and the start file beside it.
  for (const args of [
    [],
    ["--mode", "health"],
    ["--mode", "reader"],
    ["--config", "test/e2e/vite.config.ts"],
  ])
    await run(
      process.execPath,
      [vite, "build", ...args, "--outDir", "dist/e2e", "--logLevel", "warn"],
      {
        cwd,
        inherit: true,
      },
    );
}

/** Options before `--`; everything after it goes to `playwright test`. */
export function parseArgs(argv) {
  const separator = argv.indexOf("--");
  const before = separator === -1 ? argv : argv.slice(0, separator);
  const mockFlags = before.filter((arg) => arg === "--interview-mock").length;
  if (mockFlags > 1) throw new Error("--interview-mock may occur once");
  const demoFlags = before.filter((arg) => arg === "--demo").length;
  if (demoFlags > 1) throw new Error("--demo may occur once");
  const publicDemoFlags = before.filter((arg) => arg === "--public-demo").length;
  if (publicDemoFlags > 1) throw new Error("--public-demo may occur once");
  const retakeFlags = before.filter((arg) => arg === "--retake-guides").length;
  if (retakeFlags > 1) throw new Error("--retake-guides may occur once");
  if (mockFlags + demoFlags + publicDemoFlags + retakeFlags > 1)
    throw new Error(
      "--demo, --interview-mock, --public-demo and --retake-guides need stacks of their own",
    );
  const stackFlags = ["--interview-mock", "--demo", "--public-demo", "--retake-guides"];
  const filtered = [
    ...before.filter((arg) => !stackFlags.includes(arg)),
    ...(separator === -1 ? [] : argv.slice(separator)),
  ];
  const { rest, ...options } = parseStackArgs(filtered, DEFAULTS, {
    rest: true,
    hint: "Playwright arguments go after --",
  });
  if (options.port < 2) {
    throw new Error("--port needs a port number above 1 (the mock IdP listens on the one below)");
  }
  const standInAi = mockFlags + demoFlags + retakeFlags > 0;
  if (standInAi && options.port === 65535)
    throw new Error(
      "--interview-mock and --demo need a port below 65535 (the stand-in AI's is the one above)",
    );
  return {
    ...options,
    ...(mockFlags ? { interviewMock: true } : {}),
    // The guides' pictures show the demo company: its stack.
    ...(demoFlags || retakeFlags ? { demo: true } : {}),
    ...(retakeFlags ? { retakeGuides: true } : {}),
    ...(publicDemoFlags ? { publicDemo: true } : {}),
    playwright: rest,
  };
}

/**
 * The mock IdP of a stack on `port`: published on 127.0.0.1:`port - 1`, the same address for the
 * server (it shares the c4visual container's network) and the browser, and the server's
 * C4V_OIDC_* that point at it, with a random client secret.
 */
export function oidcSettings(port, clientSecret = randomBytes(24).toString("hex")) {
  const origin = `http://127.0.0.1:${port - 1}`;
  return {
    origin,
    env: {
      C4V_OIDC_PROVIDER: "generic",
      C4V_OIDC_ISSUER: `${origin}/realms/c4v`,
      C4V_OIDC_CLIENT_ID: "c4visual-e2e",
      C4V_OIDC_CLIENT_SECRET: clientSecret,
      MOCK_OIDC_PORT: String(port - 1),
    },
  };
}

async function main(options) {
  // Requests and the browser use the address the stack is published on (127.0.0.1, compose.yaml's
  // default bind address), so the public URL is the same origin.
  const oidc = oidcSettings(options.port);
  // The scripted stand-in for the AI provider: the demo company's stacks have it too (#581).
  const standInAi = options.interviewMock || options.demo;
  // The knowledge container belongs to the suite itself: its spec brings files in and stops the container.
  const knowledge = !standInAi && !options.publicDemo;

  const hasKnowledge = !standInAi && !options.publicDemo;

  const stack = createStack({
    project: options.project,
    image: options.image,
    port: options.port,
    version: "e2e",
    ...(knowledge ? { knowledgeImage: knowledgeImageOf(options.image) } : {}),
    // A public demo refuses OIDC (ADR-0037): its stack is compose.yaml alone.
    files: options.publicDemo
      ? []
      : [
          OIDC_COMPOSE_FILE,
          ...(standInAi ? [INTERVIEW_COMPOSE_FILE] : []),
          ...(hasKnowledge ? [KNOWLEDGE_COMPOSE_FILE] : []),
        ],
    env: options.publicDemo
      ? PUBLIC_DEMO_SETTINGS
      : {
          ...oidc.env,
          ...(standInAi ? interviewMockSettings(options.port) : {}),
          ...(options.demo ? DEMO_SETTINGS : {}),
          ...(hasKnowledge ? knowledgeSettings(options.project) : {}),
        },
  });

  let failed = false;
  try {
    if (options.build) {
      console.log(`Building ${stack.image} ...`);
      await stack.build({ inherit: true });
    }
    // The mock IdP's small image, also with --no-build: it has to match this checkout.
    if (!options.publicDemo) {
      await stack.compose(["build", "mock-oidc", ...(standInAi ? ["mock-anthropic"] : [])], {
        inherit: true,
      });
    }
    if (hasKnowledge) {
      await bundleKnowledge();
      await stack.compose(["build", "knowledge"], { inherit: true });
    }
    await stack.hashAdmin();

    console.log(`Starting compose project ${stack.project} on ${stack.baseUrl} ...`);
    // Fresh volumes: a stack left over by an interrupted run must not leak into this one.
    await stack.down();
    await stack.up({ timeout: 180 });

    const env = {
      C4V_E2E_BASE_URL: stack.baseUrl,
      C4V_E2E_ADMIN_USERNAME: stack.admin.username,
      C4V_E2E_ADMIN_PASSWORD: stack.admin.password,
      C4V_E2E_OIDC_URL: oidc.origin,
      C4V_E2E_INTERVIEW_MOCK: options.interviewMock ? "1" : "",
      C4V_E2E_MOCK_ORIGIN: standInAi ? `http://127.0.0.1:${options.port + 1}` : "",
      // The Playwright projects `demo` and `guides`: "Beispielunternehmen laden"
      // needs a repository without refs, so it runs on a stack of its own, never beside the
      // upload setup.
      C4V_E2E_DEMO: options.demo ? "1" : "",
      // The Playwright project `public-demo`: the stack is a public demo.
      C4V_E2E_PUBLIC_DEMO: options.publicDemo ? "1" : "",
      // The name of the knowledge container in Docker.
      C4V_E2E_KNOWLEDGE: knowledge ? `${stack.project}-knowledge-1` : "",
    };
    if (options.retakeGuides) {
      await retakeGuides({ stack, env, extra: options.playwright });
    } else {
      const cli = createRequire(path.join(WEB, "package.json")).resolve("@playwright/test/cli");
      console.log("Running the Playwright suite (apps/web/e2e) ...");
      await run(process.execPath, [cli, "test", ...options.playwright], {
        cwd: WEB,
        inherit: true,
        env: {
          ...process.env,
          ...env,
          // Its browser's own output in the job log: Playwright reports a renderer that
          // died only as "Target crashed"; Chromium's stderr says why (a fatal V8 error, a signal).
          ...(options.publicDemo ? { DEBUG: "pw:browser" } : {}),
        },
      });
      console.log("E2E suite passed.");
    }
  } catch (error) {
    failed = true;
    console.error(`\n${error instanceof Error ? error.message : error}`);
    const logs = await stack.logs({ tail: 80 });
    if (logs) console.error(`\n--- docker compose logs ---\n${logs}`);
  } finally {
    // What each answer slower than a second waited for, passed or failed.
    const serverLog = await stack.logs({ tail: "all", services: ["c4visual"] });
    if (serverLog !== undefined)
      console.log(slowRequestReport(serverLog) ?? "Slow requests (#1255): none");
    if (options.keep) {
      const { project, baseUrl, admin } = stack;
      console.log(`Kept ${project} at ${baseUrl} (admin password ${admin.password}).`);
      if (!options.publicDemo) console.log(`Mock IdP at ${oidc.origin} (C4V_E2E_OIDC_URL).`);
      console.log("Remove it:");
      console.log(`  ${stack.downCommand}`);
    } else {
      // Nothing of the run stays in Docker: the volumes, the mock images and the image it
      // built. With --no-build the image is someone else's and stays.
      await stack
        .remove({ image: options.build && !options.keepImage })
        .catch((error) => console.error(error.message));
      stack.dispose();
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Ctrl+C reaches Playwright and Docker directly; this process stays to tear the stack down.
  process.on("SIGINT", () => console.error("\nInterrupted: stopping the stack ..."));
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
}
