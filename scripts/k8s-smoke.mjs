// The Kubernetes reference manifests (deploy/kubernetes/base, ADR-0001's update of 2026-12-12),
// checked by CI's job `kubernetes` and locally:
//
//   pnpm k8s-smoke [--cluster <name>] [--port <n>] [--image <tag>] [--no-build] [--keep]
//                  [--keep-image] [--render-only]
//
// 1. Renders the base with kustomize and validates it, with the Secret template
//    (secret.example.yaml), against the JSON schemas of the kind node's Kubernetes version with
//    kubeconform (strict: unknown fields fail). Both run as their publishers' official images,
//    pinned by digest in ci-images/kustomize and ci-images/kubeconform (ADR-0016's update of
//    2026-12-12); the files reach the containers by `docker cp`, since CI's runner and its Docker
//    daemon are separate containers (.github/runner/compose.yaml). --render-only stops here.
// 2. Builds the image from this checkout as `pnpm docker-smoke` does (compose.build.yaml through
//    scripts/compose-stack.mjs; --no-build takes the one there), creates a kind cluster (default
//    `c4visual-k8s`, the node image pinned below; any earlier cluster of that name is deleted
//    first) with the node's NodePort 30080 published on 127.0.0.1:<port>, and loads the image
//    into it.
// 3. Applies an overlay with throwaway secrets: the namespace c4visual-smoke under the Pod
//    Security Standard "restricted" (a pod the base defines against it is refused), the image,
//    C4V_PUBLIC_URL, the local admin, and the Service as a NodePort. Waits for both workloads,
//    then checks /api/v1/health = ok, the pod's user and read-only root file system, a sign-in of
//    the local admin, an upload to main, and a git clone over /git with an API token. Then it
//    restarts the server (Recreate on the ReadWriteOnce volume) and clones again: main is still
//    there.
// 4. Deletes the cluster and the image it built, passed or failed, unless --keep (cluster and
//    image stay) or --keep-image (the image stays).
//
// kubectl is the one inside the kind node (`docker exec`), so the host needs only Docker with
// Compose v2, git and Node 24+. The kind binary comes from its GitHub release, checked against
// the SHA-256 below and kept in the system's temporary folder. No shell: runs on Windows too.

import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStack, ROOT, removeImage, run } from "./compose-stack.mjs";

/**
 * kind, its release binaries' SHA-256 (the digests of the release's assets `kind-<os>-<arch>`)
 * and the node image the release names for its default Kubernetes version, with that release's
 * digest (kind's release notes: an image of the same tag built for another kind release may
 * differ). Bumped by hand, all three together: Dependabot reads neither (ADR-0016's update of
 * 2026-12-12). kubeconform validates against the node's Kubernetes version.
 */
export const KIND = {
  version: "v0.33.0",
  sha256: {
    "darwin-amd64": "5a99f26f57246dc9319dd294803313197a0f34d33c525b3ea8b655db5916ece0",
    "darwin-arm64": "0c8c7dbe5e23594a198b786c4bc13dacc101fa6196b0cb0b23a1ca44e61f4b4f",
    "linux-amd64": "aee6151561422756b764a4ae28e7f44cda5af5a9eead3cc9985112b1de8d8e0d",
    "linux-arm64": "20022bee6cfcd5086cb7234d218e3454e6090022f2a8f55d1fa7fcf42c3867a2",
    "windows-amd64": "4b22adaa135368c5a465d56bbd8e520cbea87272a06ca00b6078e7b81515c9fc",
  },
  node: "kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5",
};

/** The Kubernetes version of the kind node: the cluster's, and kubeconform's schemas. */
export const KUBERNETES_VERSION = /^kindest\/node:v(\d+\.\d+\.\d+)@sha256:[0-9a-f]{64}$/.exec(
  KIND.node,
)?.[1];

/** The base, relative to the repository root, and the folder it lies in. */
export const BASE = "deploy/kubernetes/base";
const KUBERNETES_DIR = "deploy/kubernetes";
/** The Dockerfiles that pin the CI-only tools by digest (ADR-0016). */
export const TOOL_DIRS = { kustomize: "ci-images/kustomize", kubeconform: "ci-images/kubeconform" };

export const DEFAULTS = { cluster: "c4visual-k8s", port: 3990, image: "c4visual:k8s-smoke" };
/** The namespace of the smoke overlay, and the NodePort kind publishes on 127.0.0.1:<port>. */
export const NAMESPACE = "c4visual-smoke";
export const NODE_PORT = 30080;

const CLUSTER_NAME = /^[a-z0-9][a-z0-9-]*$/;
const IMAGE_TAG = /^[a-z0-9][a-z0-9._/-]*:[A-Za-z0-9_][A-Za-z0-9._-]*$/;

export function parseArgs(argv) {
  const options = {
    ...DEFAULTS,
    build: true,
    keep: false,
    keepImage: false,
    renderOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--cluster") options.cluster = argv[++i];
    else if (arg === "--port") options.port = Number(argv[++i]);
    else if (arg === "--image") options.image = argv[++i];
    else if (arg === "--no-build") options.build = false;
    else if (arg === "--keep") options.keep = true;
    else if (arg === "--keep-image") options.keepImage = true;
    else if (arg === "--render-only") options.renderOnly = true;
    else
      throw new Error(
        `unknown argument ${arg}; usage: pnpm k8s-smoke [--cluster <name>] [--port <n>] [--image <tag>] [--no-build] [--keep] [--keep-image] [--render-only]`,
      );
  }
  if (typeof options.cluster !== "string" || !CLUSTER_NAME.test(options.cluster)) {
    throw new Error("--cluster needs a kind cluster name (lowercase letters, digits and -)");
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error("--port needs a port number");
  }
  if (typeof options.image !== "string" || !IMAGE_TAG.test(options.image)) {
    throw new Error("--image needs a local image name with a tag, such as c4visual:k8s-mine");
  }
  return options;
}

/** The pinned image of a tool: the one FROM line of its Dockerfile. */
export function toolImage(tool) {
  const dockerfile = readFileSync(path.join(ROOT, TOOL_DIRS[tool], "Dockerfile"), "utf8");
  const froms = dockerfile.split("\n").filter((line) => line.startsWith("FROM "));
  if (froms.length !== 1) throw new Error(`${TOOL_DIRS[tool]}/Dockerfile needs one FROM line`);
  return froms[0].slice("FROM ".length).trim();
}

/** The kind release asset of this machine: `kind-<os>-<arch>`. */
export function kindAsset(platform = process.platform, arch = process.arch) {
  const os = { win32: "windows", linux: "linux", darwin: "darwin" }[platform];
  const cpu = { x64: "amd64", arm64: "arm64" }[arch];
  const name = `${os}-${cpu}`;
  if (!os || !cpu || !KIND.sha256[name])
    throw new Error(`kind has no binary for ${platform}/${arch}`);
  return name;
}

/** The cluster: one node with the pinned image, its NodePort published on 127.0.0.1 only. */
export function kindConfig(port) {
  return `${JSON.stringify(
    {
      kind: "Cluster",
      apiVersion: "kind.x-k8s.io/v1alpha4",
      nodes: [
        {
          role: "control-plane",
          image: KIND.node,
          extraPortMappings: [
            {
              containerPort: NODE_PORT,
              hostPort: port,
              listenAddress: "127.0.0.1",
              protocol: "TCP",
            },
          ],
        },
      ],
    },
    null,
    2,
  )}\n`;
}

/**
 * The smoke test's overlay, file by file: the base in a namespace under the "restricted" Pod
 * Security Standard, the image built from this checkout, the public URL, the local admin, the
 * Secret with throwaway values and the Service as a NodePort. As an install's overlay
 * (docs/operate/install.md, "Kubernetes"), with a NodePort in place of an ingress.
 */
export function smokeOverlay({ image, port, secrets }) {
  const colon = image.lastIndexOf(":");
  const quote = (value) => JSON.stringify(value);
  return {
    "kustomization.yaml": [
      "apiVersion: kustomize.config.k8s.io/v1beta1",
      "kind: Kustomization",
      `namespace: ${NAMESPACE}`,
      "resources:",
      "  - namespace.yaml",
      "  - ../base",
      "  - secret.yaml",
      "images:",
      "  - name: ghcr.io/c4visual/c4visual",
      `    newName: ${image.slice(0, colon)}`,
      `    newTag: ${quote(image.slice(colon + 1))}`,
      "configMapGenerator:",
      "  - name: c4visual-config",
      "    behavior: merge",
      "    literals:",
      `      - C4V_PUBLIC_URL=http://127.0.0.1:${port}`,
      "      - C4V_ADMIN_USERNAME=admin",
      "patches:",
      "  - target:",
      "      kind: Service",
      "      name: c4visual",
      "    patch: |-",
      "      - op: replace",
      "        path: /spec/type",
      "        value: NodePort",
      "      - op: add",
      "        path: /spec/ports/0/nodePort",
      `        value: ${NODE_PORT}`,
      "",
    ].join("\n"),
    "namespace.yaml": [
      "apiVersion: v1",
      "kind: Namespace",
      "metadata:",
      `  name: ${NAMESPACE}`,
      "  labels:",
      "    pod-security.kubernetes.io/enforce: restricted",
      "    pod-security.kubernetes.io/enforce-version: latest",
      "",
    ].join("\n"),
    "secret.yaml": [
      "apiVersion: v1",
      "kind: Secret",
      "metadata:",
      "  name: c4visual-secrets",
      "type: Opaque",
      "stringData:",
      ...Object.entries(secrets).map(([name, value]) => `  ${name}: ${quote(value)}`),
      "",
    ].join("\n"),
  };
}

function check(condition, message) {
  if (!condition) throw new Error(`check failed: ${message}`);
  console.log(`ok   ${message}`);
}

/** A docker command; resolves with its stdout as text. */
async function docker(args, extra = {}) {
  return (await run("docker", args, { detailLines: 20, ...extra })).stdout.toString("utf8");
}

/**
 * `kustomize build` of `dir` (below deploy/kubernetes) in the pinned image, without network: the
 * folder deploy/kubernetes, and `overlay` (a folder of this machine) as deploy/kubernetes/smoke.
 */
async function render(dir, overlay) {
  const container = (
    await docker(["create", "--network", "none", toolImage("kustomize"), "build", `/work/${dir}`])
  ).trim();
  try {
    await docker(["cp", `${path.join(ROOT, KUBERNETES_DIR)}/.`, `${container}:/work`]);
    if (overlay) await docker(["cp", `${overlay}/.`, `${container}:/work/smoke`]);
    return await docker(["start", "--attach", container]);
  } finally {
    await docker(["rm", "--force", container]).catch(() => undefined);
  }
}

/** kubeconform, strict, against the schemas of the cluster's Kubernetes version. */
async function validate(manifests, what) {
  const output = await docker(
    [
      "run",
      "--rm",
      "--interactive",
      toolImage("kubeconform"),
      "-strict",
      "-summary",
      "-kubernetes-version",
      KUBERNETES_VERSION,
    ],
    { input: manifests },
  );
  process.stdout.write(output);
  check(
    /\bInvalid: 0, Errors: 0\b/.test(output),
    `kubeconform finds ${what} valid (Kubernetes ${KUBERNETES_VERSION})`,
  );
}

/** The kind binary of this machine, downloaded once and checked against its SHA-256 every time. */
async function kindBinary() {
  const asset = kindAsset();
  const dir = path.join(tmpdir(), "c4visual-tools");
  const file = path.join(
    dir,
    `kind-${KIND.version}-${asset}${asset.startsWith("windows") ? ".exe" : ""}`,
  );
  const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
  if (existsSync(file) && sha256(readFileSync(file)) === KIND.sha256[asset]) return file;
  const url = `https://github.com/kubernetes-sigs/kind/releases/download/${KIND.version}/kind-${asset}`;
  console.log(`Downloading ${url} ...`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== KIND.sha256[asset]) {
    throw new Error(`${url} does not have the pinned SHA-256 ${KIND.sha256[asset]}`);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, bytes);
  chmodSync(file, 0o755);
  return file;
}

/** A request to the published NodePort. */
async function request(port, method, url, { cookie, body, headers = {} } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${url}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: response.status, headers: response.headers, text, json };
}

/** Polls /api/v1/health until it answers ok, for at most `seconds`. */
async function waitHealthy(port, seconds) {
  const deadline = Date.now() + seconds * 1000;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const health = await request(port, "GET", "/api/v1/health");
      if (health.status === 200 && health.json?.status === "ok") return health.json;
      last = `${health.status} ${health.text.slice(0, 200)}`;
    } catch (error) {
      last = error instanceof Error ? (error.cause?.code ?? error.message) : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`/api/v1/health did not answer ok within ${seconds} s (last: ${last})`);
}

/**
 * git on this machine against the git endpoint, with the API token as the HTTP Basic password in
 * a header (no clone's config holds it), no system or global config, no prompts, no proxy.
 */
function gitClient(work, port, token) {
  const globalConfig = path.join(work, "gitconfig");
  writeFileSync(globalConfig, "");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")),
  );
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_TERMINAL_PROMPT: "0",
    LANGUAGE: "en",
    NO_PROXY: "127.0.0.1",
    no_proxy: "127.0.0.1",
  });
  const authorization = `Basic ${Buffer.from(`smoke:${token}`).toString("base64")}`;
  const remote = `http://127.0.0.1:${port}/git/c4visual.git`;
  return async (target) => {
    rmSync(path.join(work, target), { recursive: true, force: true });
    const options = [
      ["credential.helper", ""],
      ["http.extraHeader", `Authorization: ${authorization}`],
    ].flatMap(([name, value]) => ["-c", `${name}=${value}`]);
    await run("git", [...options, "clone", "--quiet", remote, target], { cwd: work, env });
    const head = await run("git", ["rev-parse", "HEAD"], { cwd: path.join(work, target), env });
    return head.stdout.toString("utf8").trim();
  };
}

async function main(options) {
  const { cluster, port, image } = options;
  const work = mkdtempSync(path.join(tmpdir(), `${cluster}-`));
  // kind writes the cluster's context into this file, never the user's ~/.kube/config: their
  // kubectl keeps its current context during and after the run (#431).
  const clusterArgs = ["--name", cluster, "--kubeconfig", path.join(work, "kubeconfig")];
  const node = `${cluster}-control-plane`;
  const kubectl = (args, extra = {}) =>
    docker(
      [
        "exec",
        ...(extra.input === undefined ? [] : ["--interactive"]),
        node,
        "kubectl",
        "--kubeconfig=/etc/kubernetes/admin.conf",
        ...args,
      ],
      extra,
    );
  let kind;
  let created = false;
  let failed = false;
  try {
    // 1. The base as it ships, with the Secret template.
    console.log(`Rendering ${BASE} with ${toolImage("kustomize")} ...`);
    const base = await render("base");
    const secretExample = readFileSync(path.join(ROOT, BASE, "secret.example.yaml"), "utf8");
    check(base.includes("\nkind: Deployment\n"), "kustomize renders the base");
    await validate(`${base}---\n${secretExample}`, "the base and secret.example.yaml");
    if (options.renderOnly) return 0;

    // 2. The image of this checkout and a cluster with it.
    if (options.build) {
      console.log(`Building ${image} ...`);
      const stack = createStack({ project: cluster, image, port, version: "k8s-smoke" });
      try {
        await stack.build({ echo: true, detailLines: 5 });
      } finally {
        stack.dispose();
      }
    }
    kind = await kindBinary();
    await run(kind, ["delete", "cluster", ...clusterArgs], { inherit: true });
    const config = path.join(work, "kind.json");
    writeFileSync(config, kindConfig(port));
    console.log(`Creating the kind cluster ${cluster} (${KIND.node.split("@")[0]}) ...`);
    created = true;
    await run(kind, ["create", "cluster", ...clusterArgs, "--config", config, "--wait", "180s"], {
      inherit: true,
    });
    await run(kind, ["load", "docker-image", image, "--name", cluster], { inherit: true });

    // 3. The overlay with throwaway secrets.
    const admin = { username: "admin", password: randomBytes(12).toString("base64url") };
    const overlay = path.join(work, "smoke");
    mkdirSync(overlay);
    const files = smokeOverlay({
      image,
      port,
      secrets: {
        POSTGRES_PASSWORD: randomBytes(18).toString("hex"),
        C4V_SESSION_SECRET: randomBytes(32).toString("base64url"),
        C4V_ADMIN_PASSWORD: admin.password,
      },
    });
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(overlay, name), text);
    const manifests = await render("smoke", overlay);
    await validate(manifests, "the smoke overlay");
    process.stdout.write(await kubectl(["apply", "--filename", "-"], { input: manifests }));
    for (const workload of ["statefulset/c4visual-postgres", "deployment/c4visual"]) {
      await kubectl(["rollout", "status", workload, "--namespace", NAMESPACE, "--timeout", "300s"]);
      check(true, `${workload} rolls out under the "restricted" Pod Security Standard`);
    }
    const health = await waitHealthy(port, 120);
    check(
      health.repository?.status === "ok" && health.repository.writable === true,
      "GET /api/v1/health answers ok with a writable repository",
    );
    check(
      typeof health.version === "string" && /^[0-9a-f]{40}$/.test(health.commit),
      `health identifies the version and commit (${health.version})`,
    );
    const inPod = (command) =>
      kubectl(["exec", "deployment/c4visual", "--namespace", NAMESPACE, "--", ...command]);
    check((await inPod(["id", "-u"])).trim() === "1000", "the server runs as uid 1000");
    const writable = await inPod([
      "sh",
      "-c",
      "touch /app/k8s-smoke 2>/dev/null && echo yes || echo no",
    ]);
    check(writable.trim() === "no", "the root file system is read-only");

    // 4. Sign-in, a commit, and git over /git.
    const login = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(admin),
    });
    check(login.status === 200, "the local admin signs in");
    const cookie = login.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const staged = await request(port, "POST", "/api/v1/refs/main/uploads", {
      cookie,
      body: {
        kind: "files",
        files: [
          { path: "c4visual.json", content: '{ "dslVersion": "0" }\n' },
          { path: "catalog/organization.c4v", content: 'company smoke "Kubernetes Smoke" { }\n' },
        ],
      },
    });
    check(staged.status === 201, "a workspace stages onto main");
    const committed = await request(
      port,
      "POST",
      `/api/v1/refs/main/uploads/${staged.json.id}/commit`,
      {
        cookie,
        body: { message: "Kubernetes smoke test" },
      },
    );
    check(committed.status === 200, "the upload commits to the repository volume");
    const token = await request(port, "POST", "/api/v1/api-tokens", {
      cookie,
      body: { name: "Kubernetes smoke test", expiresInDays: 1, scopes: ["read"] },
    });
    check(token.status === 201, "the admin creates an API token");
    const clone = gitClient(work, port, token.json.token);
    check((await clone("clone")) === committed.json.commit, "git clone over /git gets main");

    // 5. A restart: Recreate stops the old pod before the new one mounts the volume.
    await kubectl(["rollout", "restart", "deployment/c4visual", "--namespace", NAMESPACE]);
    await kubectl([
      "rollout",
      "status",
      "deployment/c4visual",
      "--namespace",
      NAMESPACE,
      "--timeout",
      "300s",
    ]);
    await waitHealthy(port, 120);
    check(
      (await clone("clone-after-restart")) === committed.json.commit,
      "after a restart, main is still on the repository volume",
    );
    console.log("Kubernetes smoke test passed.");
  } catch (error) {
    failed = true;
    console.error(`\n${error instanceof Error ? error.message : error}`);
    if (created) {
      for (const args of [
        ["get", "all,pvc,events", "--namespace", NAMESPACE],
        ["logs", "deployment/c4visual", "--namespace", NAMESPACE, "--tail", "50"],
        ["logs", "statefulset/c4visual-postgres", "--namespace", NAMESPACE, "--tail", "30"],
      ]) {
        const output = await kubectl(args).catch((reason) => reason.message);
        console.error(`\n--- kubectl ${args.join(" ")} ---\n${output}`);
      }
    }
  } finally {
    if (options.keep && created) {
      console.log(
        `Kept the kind cluster ${cluster} with the app on http://127.0.0.1:${port}. Remove it:`,
      );
      console.log(`  ${kind} delete cluster --name ${cluster}`);
      console.log(`For kubectl, add its context to your kubeconfig deliberately:`);
      console.log(`  ${kind} export kubeconfig --name ${cluster}`);
    } else if (kind) {
      await run(kind, ["delete", "cluster", ...clusterArgs], { inherit: true }).catch((error) =>
        console.error(error.message),
      );
    }
    rmSync(work, { recursive: true, force: true });
  }
  // Nothing of the run stays in Docker: the image it built goes last, passed or failed.
  if (!options.keep && options.build && !options.keepImage && !options.renderOnly) {
    await removeImage(image);
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Ctrl+C reaches Docker and kind directly; this process stays to delete the cluster.
  process.on("SIGINT", () => console.error("\nInterrupted: deleting the cluster ..."));
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
}
