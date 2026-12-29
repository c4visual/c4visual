// The Kubernetes reference manifests (deploy/kubernetes/base, ADR-0001's update of 2026-12-12)
// and scripts/k8s-smoke.mjs (`pnpm k8s-smoke`):
// - exactly one server (`replicas: 1`, `Recreate`), as compose.yaml runs one container;
// - the server and PostgreSQL hardened as compose.yaml's `c4visual` service: uid/gid 1000 (999
//   for PostgreSQL, the image's own user), read-only root file system, every capability dropped,
//   no privilege escalation, the RuntimeDefault seccomp profile, /tmp an emptyDir, PID 1 a reaper;
// - the ConfigMap's and the Secret's keys are compose.yaml's variables, which .env.example
//   explains: none missing, none added; the Secret template is not part of the base;
// - the optional component of the knowledge container (ADR-0053): hardened alike, one key of the Secret, no
//   Service, and a NetworkPolicy with nothing in and little out;
// - the smoke test's options, its tools pinned by digest and checksum, and its overlay.
// The image tag stays with the root version (scripts/version.test.mjs) and PostgreSQL with
// compose.yaml's digest (scripts/base-images.test.mjs). Rendering, kubeconform and the kind run
// need Docker: CI's job `kubernetes` does them.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  BASE,
  DEFAULTS,
  KIND,
  KNOWLEDGE_COMPONENT,
  KUBERNETES_VERSION,
  kindAsset,
  kindConfig,
  lacksSchemas,
  NAMESPACE,
  NODE_PORT,
  parseArgs,
  smokeOverlay,
  TOOL_DIRS,
  toolImage,
} from "./k8s-smoke.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

/** The documents of a manifest file, without their leading comment lines. */
const documents = (file) =>
  read(`${BASE}/${file}`)
    .split(/^---$/m)
    .map((text) => text.replace(/^(?:#.*\n|\n)+/, ""));

/** The one document of this kind in a manifest file. */
function resource(file, kind) {
  const found = documents(file).filter((text) => new RegExp(`^kind: ${kind}$`, "m").test(text));
  expect(found, `${file} ${kind}`).toHaveLength(1);
  return found[0];
}

const server = resource("c4visual.yaml", "Deployment");
const postgres = resource("postgres.yaml", "StatefulSet");

test("the base lists the server and PostgreSQL, and the ConfigMap from config.env, not the Secret", () => {
  const kustomization = read(`${BASE}/kustomization.yaml`)
    .split("\n")
    .filter((line) => /^\s*[^\s#]/.test(line));
  expect(kustomization).toEqual([
    "apiVersion: kustomize.config.k8s.io/v1beta1",
    "kind: Kustomization",
    "resources:",
    "  - c4visual.yaml",
    "  - postgres.yaml",
    "configMapGenerator:",
    "  - name: c4visual-config",
    "    envs:",
    "      - config.env",
  ]);
  const kinds = (file) => documents(file).map((text) => /^kind: (\w+)$/m.exec(text)?.[1]);
  expect(kinds("c4visual.yaml")).toEqual(["PersistentVolumeClaim", "Service", "Deployment"]);
  expect(kinds("postgres.yaml")).toEqual(["Service", "StatefulSet", "NetworkPolicy"]);
  // No ingress in the base: installs differ (docs/operate/kubernetes.md shows one).
  expect(read(`${BASE}/c4visual.yaml`)).not.toMatch(/^kind: Ingress$/m);
});

test("exactly one server: one replica, the old pod stops before the new one starts", () => {
  expect(server).toMatch(/^ {2}replicas: 1\n {2}strategy:\n {4}type: Recreate$/m);
  expect(postgres).toMatch(/^ {2}replicas: 1$/m);
  expect(read(`${BASE}/c4visual.yaml`)).not.toMatch(/^kind: HorizontalPodAutoscaler$/m);
  // The repository volume: one node at a time, mounted at /data (the server creates /data/repo,
  // C4V_REPO_PATH of the image, so lost+found in the volume's root does no harm).
  expect(resource("c4visual.yaml", "PersistentVolumeClaim")).toMatch(
    /^ {2}accessModes:\n {4}- ReadWriteOnce$/m,
  );
  expect(read("Dockerfile")).toMatch(/^ {4}C4V_REPO_PATH=\/data\/repo \\$/m);
  expect(server).toMatch(/^ {12}- name: data\n {14}mountPath: \/data$/m);
  // The Service on port 3000.
  expect(resource("c4visual.yaml", "Service")).toMatch(
    /^ {4}- name: http\n {6}port: 3000\n {6}targetPort: http$/m,
  );
});

test("the server is hardened as compose.yaml's service", () => {
  const compose = read("compose.yaml");
  // compose.yaml: read-only, /tmp as tmpfs, every capability dropped, no new privileges, init.
  for (const line of ["    read_only: true", "      - /tmp", "      - ALL", "    init: true"]) {
    expect(compose).toContain(`\n${line}\n`);
  }
  expect(server).toMatch(
    /^ {6}securityContext:\n {8}runAsNonRoot: true\n(?: {8}#.*\n)* {8}runAsUser: 1000\n {8}runAsGroup: 1000\n {8}fsGroup: 1000\n {8}fsGroupChangePolicy: OnRootMismatch\n {8}seccompProfile:\n {10}type: RuntimeDefault$/m,
  );
  for (const workload of [server, postgres]) {
    expect(workload).toMatch(
      /^ {10}securityContext:\n {12}allowPrivilegeEscalation: false\n {12}readOnlyRootFilesystem: true\n {12}capabilities:\n {14}drop:\n {16}- ALL$/m,
    );
    expect(workload).toMatch(/^ {6}automountServiceAccountToken: false$/m);
    expect(workload).toMatch(/^ {8}- name: tmp\n {10}emptyDir: \{\}$/m);
    expect(workload).toMatch(/^ {12}- name: tmp\n {14}mountPath: \/tmp$/m);
  }
  // `init: true`: the pause container is PID 1 and reaps git's children.
  expect(server).toMatch(/^ {6}shareProcessNamespace: true$/m);
  // PostgreSQL as the image's own user, never root.
  expect(postgres).toMatch(/^ {8}runAsUser: 999\n {8}runAsGroup: 999\n {8}fsGroup: 999$/m);
});

test("the probes ask /api/v1/health, the image's health check", () => {
  expect(read("Dockerfile")).toContain("/api/v1/health");
  for (const probe of ["startupProbe", "readinessProbe"]) {
    expect(server, probe).toMatch(
      new RegExp(
        `^ {10}${probe}:\\n {12}httpGet:\\n {14}path: /api/v1/health\\n {14}port: http$`,
        "m",
      ),
    );
  }
  // Liveness never depends on the database: an outage must not restart the server (#431).
  expect(server).toMatch(/^ {10}livenessProbe:\n {12}tcpSocket:\n {14}port: http$/m);
  // PostgreSQL over TCP, as compose.yaml's healthcheck.
  expect(read("compose.yaml")).toContain('"pg_isready -h 127.0.0.1 -U c4visual -d c4visual"');
  expect(postgres).toContain(
    'command: ["pg_isready", "-h", "127.0.0.1", "-U", "c4visual", "-d", "c4visual"]',
  );
});

test("PostgreSQL has a startup probe of at least ten minutes before liveness counts (#431)", () => {
  const block = (name) => {
    const start = postgres.indexOf(`          ${name}:\n`);
    expect(start, name).toBeGreaterThan(-1);
    const end = postgres.slice(start + 1).search(/\n {10}\S/);
    return postgres.slice(start, start + 1 + end);
  };
  const startup = block("startupProbe");
  expect(startup).toContain(
    'command: ["pg_isready", "-h", "127.0.0.1", "-U", "c4visual", "-d", "c4visual"]',
  );
  const number = (text, key) => Number(text.match(new RegExp(`${key}: (\\d+)`))?.[1]);
  expect(
    number(startup, "periodSeconds") * number(startup, "failureThreshold"),
  ).toBeGreaterThanOrEqual(600);
  expect(block("livenessProbe")).not.toContain("initialDelaySeconds");
});

test("k8s-smoke keeps the user's kubeconfig: every cluster call names its own (#431)", () => {
  const smoke = read("scripts/k8s-smoke.mjs");
  expect(smoke).toContain(
    'const clusterArgs = ["--name", cluster, "--kubeconfig", path.join(work, "kubeconfig")];',
  );
  const calls = [...smoke.matchAll(/\[\s*"(create|delete)",\s*"cluster",[^\]]*\]/g)].map(
    ([call]) => call,
  );
  expect(calls.length).toBeGreaterThanOrEqual(3);
  for (const call of calls) expect(call).toContain("...clusterArgs");
});

/** compose.yaml's `c4visual` environment: the names in order. */
function composeEnvironment() {
  const compose = read("compose.yaml");
  const service = compose.slice(
    compose.indexOf("\n  c4visual:\n"),
    compose.indexOf("\n  postgres:\n"),
  );
  const block = service.slice(
    service.indexOf("\n    environment:\n"),
    service.indexOf("\n    ports:\n"),
  );
  return [...block.matchAll(/^ {6}([A-Z][A-Z0-9_]+): /gm)].map(([, name]) => name);
}

/** The keys of config.env, in order. */
const configKeys = () =>
  [...read(`${BASE}/config.env`).matchAll(/^([A-Z][A-Z0-9_]+)=(.*)$/gm)].map(([, name, value]) => {
    expect(value, name).toBe("");
    return name;
  });

/** The keys of the Secret template, in order. */
const secretKeys = () =>
  [...read(`${BASE}/secret.example.yaml`).matchAll(/^ {2}([A-Z][A-Z0-9_]+): ""$/gm)].map(
    ([, name]) => name,
  );

test("the ConfigMap and the Secret carry compose.yaml's variables, none missing and none added", () => {
  const compose = composeEnvironment();
  expect(compose.length).toBeGreaterThan(40);
  const config = configKeys();
  const secret = secretKeys();
  // No key twice, none in both.
  expect(new Set([...config, ...secret]).size).toBe(config.length + secret.length);
  // compose.yaml builds DATABASE_URL from POSTGRES_PASSWORD; the base does the same from the
  // Secret, so the Secret holds the password and the Deployment the URL.
  expect(server).toContain(
    "              value: postgres://c4visual:$(POSTGRES_PASSWORD)@c4visual-postgres:5432/c4visual\n",
  );
  expect(read("compose.yaml")).toMatch(
    /^ {6}DATABASE_URL: postgres:\/\/c4visual:\$\{POSTGRES_PASSWORD:\?[^}]*\}@postgres:5432\/c4visual$/m,
  );
  // The base has no knowledge container (ADR-0053), so its server gets no credential for one.
  const optional = ["C4V_KNOWLEDGE_TOKEN", "C4V_KNOWLEDGE_TOKEN_FILE"];
  expect([...config, ...secret].sort()).toEqual(
    [
      ...compose.filter((name) => name !== "DATABASE_URL" && !optional.includes(name)),
      "POSTGRES_PASSWORD",
    ].sort(),
  );
  // The ConfigMap in compose.yaml's order; the secrets are the values a person keeps private.
  expect(config).toEqual(compose.filter((name) => config.includes(name)));
  expect(secret).toEqual([
    "POSTGRES_PASSWORD",
    "C4V_SESSION_SECRET",
    "C4V_ADMIN_PASSWORD_HASH",
    "C4V_ADMIN_PASSWORD",
    "C4V_OIDC_CLIENT_SECRET",
    "C4V_MIRROR_TOKEN",
    "C4V_SMTP_URL",
    "ANTHROPIC_API_KEY",
  ]);
  // A *_FILE variable names a path, never a secret itself.
  for (const name of secret) expect(name).not.toMatch(/_FILE$/);
});

test(".env.example explains every key of the ConfigMap and the Secret, and only Compose's own besides", () => {
  const example = [...read(".env.example").matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map(([, n]) => n);
  const keys = [...configKeys(), ...secretKeys()];
  // The image, its build identity and the published port belong to Compose alone.
  const composeOnly = ["C4V_IMAGE", "C4V_VERSION", "C4V_BIND_ADDRESS", "C4V_HTTP_PORT"];
  // So do the switch and the settings of the optional knowledge container (ADR-0053).
  const container =
    /^(?:COMPOSE_PROFILES|C4V_KNOWLEDGE_(?:TOKEN|TOKEN_FILE|IMAGE|MEMORY|CPUS|CONTACT|PROXY))$/;
  const others = example.filter((name) => !container.test(name));
  expect(others.filter((name) => !keys.includes(name)).sort()).toEqual([...composeOnly].sort());
  expect(keys.filter((name) => !example.includes(name))).toEqual([]);
});

test("the server reads both, and PostgreSQL its password from the Secret", () => {
  expect(server).toContain(
    [
      "          envFrom:",
      "            - configMapRef:",
      "                name: c4visual-config",
      "            - secretRef:",
      "                name: c4visual-secrets",
    ].join("\n"),
  );
  const password = [
    "            - name: POSTGRES_PASSWORD",
    "              valueFrom:",
    "                secretKeyRef:",
    "                  name: c4visual-secrets",
    "                  key: POSTGRES_PASSWORD",
  ].join("\n");
  expect(server).toContain(password);
  expect(postgres).toContain(password);
  expect(read(`${BASE}/secret.example.yaml`)).toMatch(
    /^kind: Secret\nmetadata:\n {2}name: c4visual-secrets$/m,
  );
});

test("defaults: cluster c4visual-k8s, port 3990, image c4visual:k8s-smoke, build, tear down", () => {
  expect(parseArgs([])).toEqual({
    cluster: "c4visual-k8s",
    port: 3990,
    image: "c4visual:k8s-smoke",
    build: true,
    keep: false,
    keepImage: false,
    renderOnly: false,
  });
  expect(DEFAULTS).toEqual({
    cluster: "c4visual-k8s",
    port: 3990,
    image: "c4visual:k8s-smoke",
  });
  expect(
    parseArgs(["--cluster", "c4visual-k8s-382", "--port", "3991", "--image", "c4visual:k8s-382"]),
  ).toMatchObject({ cluster: "c4visual-k8s-382", port: 3991, image: "c4visual:k8s-382" });
  expect(parseArgs(["--no-build", "--keep", "--keep-image", "--render-only"])).toMatchObject({
    build: false,
    keep: true,
    keepImage: true,
    renderOnly: true,
  });
  for (const argv of [
    ["--cluster", "Bad_Name"],
    ["--port", "0"],
    ["--image", "no-tag"],
    ["--image", "-x:1"],
    ["--unknown"],
  ]) {
    expect(() => parseArgs(argv), argv.join(" ")).toThrow();
  }
});

test("only a schema that could not be downloaded is worth another try", () => {
  const summary = (invalid, errors) =>
    `Summary: 2 resources found - Valid: 0, Invalid: ${invalid}, Errors: ${errors}, Skipped: 0`;
  const away = "stdin - ConfigMap a failed validation: failed downloading schema at https://…";
  const wrong = "stdin - ConfigMap b is invalid: additional properties 'specc' not allowed";
  expect(lacksSchemas(`${away}\n${summary(0, 1)}`)).toBe(true);
  expect(lacksSchemas(`${wrong}\n${summary(1, 0)}`)).toBe(false);
  expect(lacksSchemas(`${away}\n${wrong}\n${summary(1, 1)}`)).toBe(false);
});

test("the tools: kustomize and kubeconform as official images by digest, kind by checksum", () => {
  const DIGEST = "@sha256:[0-9a-f]{64}$";
  expect(toolImage("kustomize")).toMatch(
    new RegExp(`^registry\\.k8s\\.io/kustomize/kustomize:v\\d+\\.\\d+\\.\\d+${DIGEST}`),
  );
  expect(toolImage("kubeconform")).toMatch(
    new RegExp(`^ghcr\\.io/yannh/kubeconform:v\\d+\\.\\d+\\.\\d+${DIGEST}`),
  );
  expect(TOOL_DIRS).toEqual({
    kustomize: "ci-images/kustomize",
    kubeconform: "ci-images/kubeconform",
  });
  expect(KIND.version).toMatch(/^v\d+\.\d+\.\d+$/);
  expect(Object.keys(KIND.sha256).sort()).toEqual([
    "darwin-amd64",
    "darwin-arm64",
    "linux-amd64",
    "linux-arm64",
    "windows-amd64",
  ]);
  for (const sum of Object.values(KIND.sha256)) expect(sum).toMatch(/^[0-9a-f]{64}$/);
  // The node image by its tag and the digest of kind's release; kubeconform uses its version.
  expect(KIND.node).toMatch(/^kindest\/node:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
  expect(KUBERNETES_VERSION).toBe(/^kindest\/node:v([\d.]+)@/.exec(KIND.node)[1]);
  expect(kindAsset("win32", "x64")).toBe("windows-amd64");
  expect(kindAsset("linux", "arm64")).toBe("linux-arm64");
  expect(() => kindAsset("win32", "arm64")).toThrow();
});

test("the cluster publishes the NodePort on 127.0.0.1 only, with the pinned node image", () => {
  expect(JSON.parse(kindConfig(3991))).toEqual({
    kind: "Cluster",
    apiVersion: "kind.x-k8s.io/v1alpha4",
    nodes: [
      {
        role: "control-plane",
        image: KIND.node,
        extraPortMappings: [
          { containerPort: NODE_PORT, hostPort: 3991, listenAddress: "127.0.0.1", protocol: "TCP" },
        ],
      },
    ],
  });
});

describe("the optional knowledge container", () => {
  const folder = `deploy/kubernetes/${KNOWLEDGE_COMPONENT}`;
  const manifest = read(`${folder}/knowledge.yaml`)
    .split(/^---$/m)
    .map((text) => text.replace(/^(?:#.*\n|\n)+/, ""));
  const [deployment, policy] = manifest;

  test("is a component that the base does not name: a Deployment and a policy, no Service or volume", () => {
    const lines = read(`${folder}/kustomization.yaml`)
      .split("\n")
      .filter((line) => /^\s*[^\s#]/.test(line));
    expect(lines).toEqual([
      "apiVersion: kustomize.config.k8s.io/v1alpha1",
      "kind: Component",
      "resources:",
      "  - knowledge.yaml",
    ]);
    expect(manifest.map((text) => /^kind: (\w+)$/m.exec(text)?.[1])).toEqual([
      "Deployment",
      "NetworkPolicy",
    ]);
    expect(read(`${BASE}/kustomization.yaml`)).not.toMatch(/knowledge/i);
    expect(deployment).not.toMatch(/containerPort|persistentVolumeClaim|hostPath|envFrom/);
    // The image says how its program starts; one of its own here would lose the switches it needs.
    expect(deployment).not.toMatch(/^ {10}(?:command|args):/m);
  });

  test("is hardened as the server, with the limits of compose.yaml's service", () => {
    expect(deployment).toMatch(/^ {2}replicas: 1\n {2}strategy:\n {4}type: Recreate$/m);
    expect(deployment).toMatch(
      /^ {6}securityContext:\n {8}runAsNonRoot: true\n(?: {8}#.*\n)* {8}runAsUser: 1000\n {8}runAsGroup: 1000\n {8}seccompProfile:\n {10}type: RuntimeDefault$/m,
    );
    expect(deployment).toMatch(
      /^ {10}securityContext:\n {12}allowPrivilegeEscalation: false\n {12}readOnlyRootFilesystem: true\n {12}capabilities:\n {14}drop:\n {16}- ALL$/m,
    );
    expect(deployment).toMatch(/^ {6}automountServiceAccountToken: false$/m);
    expect(deployment).toMatch(/^ {6}enableServiceLinks: false$/m);
    expect(deployment).toMatch(/^ {10}emptyDir:\n {12}medium: Memory\n {12}sizeLimit: 64Mi$/m);
    expect(deployment).toMatch(/^ {12}limits:\n {14}cpu: "2"\n {14}memory: 2Gi$/m);
  });

  test("gets the server's address, its credential and what it may read on the internet, nothing else", () => {
    const env = deployment
      .slice(
        deployment.indexOf("          env:\n"),
        deployment.indexOf("          securityContext:\n"),
      )
      .replace(/^ *#.*\n/gm, "");
    expect(env).toBe(
      [
        "          env:",
        "            - name: C4V_KNOWLEDGE_SERVER_URL",
        "              value: http://c4visual:3000",
        "            - name: C4V_KNOWLEDGE_TOKEN",
        "              valueFrom:",
        "                secretKeyRef:",
        "                  name: c4visual-secrets",
        "                  key: C4V_KNOWLEDGE_TOKEN",
        ...[
          ["HOSTS", "configMapKeyRef", "c4visual-config"],
          ["CONTACT", "configMapKeyRef", "c4visual-config"],
          ["PROXY", "secretKeyRef", "c4visual-secrets"],
        ].flatMap(([name, kind, from]) => [
          `            - name: C4V_KNOWLEDGE_${name}`,
          "              valueFrom:",
          `                ${kind}:`,
          `                  name: ${from}`,
          `                  key: C4V_KNOWLEDGE_${name}`,
          "                  optional: true",
        ]),
        "",
      ].join("\n"),
    );
  });

  test("its policy lets nothing in, and out only DNS, the server and port 443 on public addresses", () => {
    expect(policy).toMatch(/^ {2}policyTypes:\n {4}- Ingress\n {4}- Egress$/m);
    expect(policy).not.toMatch(/^ {2}ingress:/m);
    const component = (text) => /^ {4,}app\.kubernetes\.io\/component: (\w+)$/m.exec(text)?.[1];
    expect(component(policy.slice(policy.indexOf("  podSelector:")))).toBe("knowledge");
    const [dns, toServer, outside, ...more] = policy
      .slice(policy.indexOf("\n  egress:\n"))
      .split(/^ {4}- to:$/m)
      .slice(1);
    expect(more).toEqual([]);
    const ports = (rule) => [...rule.matchAll(/^ {8}- port: (\S+)$/gm)].map(([, port]) => port);
    expect(dns).toContain("k8s-app: kube-dns\n");
    expect(ports(dns)).toEqual(["53", "53"]);
    expect(component(toServer)).toBe("server");
    expect(ports(toServer)).toEqual(["3000"]);
    expect(ports(outside)).toEqual(["443"]);
    // No private address behind the open port: a blocked range holds each of these.
    const number = (ip) => ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
    const blocked = [...outside.matchAll(/^ {14}- ([\d.]+)\/(\d+)$/gm)].map(([, ip, bits]) => [
      number(ip),
      number(ip) + 2 ** (32 - Number(bits)),
    ]);
    const isBlocked = (ip) => blocked.some(([from, to]) => number(ip) >= from && number(ip) < to);
    for (const ip of [
      ...["10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.255", "192.168.0.1"],
      ...["127.0.0.1", "169.254.169.254", "100.64.0.1", "100.127.255.255", "0.0.0.0", "224.0.0.1"],
      "255.255.255.255",
    ])
      expect(isBlocked(ip), ip).toBe(true);
    for (const ip of [
      "1.1.1.1",
      "9.255.255.255",
      "11.0.0.0",
      "172.15.0.1",
      "172.32.0.1",
      "100.128.0.1",
    ])
      expect(isBlocked(ip), ip).toBe(false);
    expect(outside).toContain("cidr: 2000::/3\n");
  });

  test("the smoke overlay names it only with its image", () => {
    const settings = { image: "c4visual:x", port: 3991, secrets: {} };
    expect(smokeOverlay(settings)["kustomization.yaml"]).not.toMatch(/components:|knowledge/);
    expect(
      smokeOverlay({ ...settings, knowledgeImage: "c4visual-knowledge:x" })["kustomization.yaml"],
    ).toContain(
      [
        "components:",
        "  - ../components/knowledge",
        "images:",
        "  - name: ghcr.io/c4visual/c4visual",
        "    newName: c4visual",
        '    newTag: "x"',
        "  - name: ghcr.io/c4visual/c4visual-knowledge",
        "    newName: c4visual-knowledge",
        '    newTag: "x"',
        "",
      ].join("\n"),
    );
  });
});

test("the smoke overlay: the base under the restricted Pod Security Standard, a NodePort, test secrets", () => {
  const files = smokeOverlay({
    image: "c4visual:k8s-382",
    port: 3991,
    secrets: { POSTGRES_PASSWORD: "p", C4V_SESSION_SECRET: "s", C4V_ADMIN_PASSWORD: "a" },
  });
  expect(Object.keys(files).sort()).toEqual([
    "kustomization.yaml",
    "namespace.yaml",
    "secret.yaml",
  ]);
  const kustomization = files["kustomization.yaml"];
  expect(kustomization).toContain(
    `namespace: ${NAMESPACE}\nresources:\n  - namespace.yaml\n  - ../base\n  - secret.yaml\n`,
  );
  expect(kustomization).toContain('    newName: c4visual\n    newTag: "k8s-382"\n');
  expect(kustomization).toContain("      - C4V_PUBLIC_URL=http://127.0.0.1:3991\n");
  expect(kustomization).toContain(`        value: ${NODE_PORT}\n`);
  expect(files["namespace.yaml"]).toContain("    pod-security.kubernetes.io/enforce: restricted\n");
  expect(files["secret.yaml"]).toContain("  name: c4visual-secrets\n");
  expect(files["secret.yaml"]).toContain('  POSTGRES_PASSWORD: "p"\n');
  // The overlay replaces the image the base names.
  expect(server).toMatch(/^ {10}image: ghcr\.io\/c4visual\/c4visual:/m);
});
