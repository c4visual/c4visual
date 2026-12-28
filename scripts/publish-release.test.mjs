// The publisher of a release against a stand-in for Docker, the registry, cosign and GitHub: no test starts
// a container or contacts a service. The literal commands below are those the workflow's bash sent for
// v0.6.1; a dry run executes only a part of them, so the rest is held here.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  cleanup,
  commandRunner,
  moveLatest,
  publicationTarget,
  publishRelease,
  rehearsalRunner,
  rehearsalTarget,
  rehearse,
} from "./publish-release.mjs";

const sha256 = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const INDEX = Buffer.from('{"schemaVersion":2,"manifests":["the release"]}');
const DIGEST = sha256(INDEX);
const NAME = "ghcr.io/fixture/repo";
const LOCAL = "127.0.0.1:5001";
const VERSION_LABEL = "org.opencontainers.image.version";
const environment = {
  GITHUB_RUN_ID: "42",
  GITHUB_ACTOR: "fixture-actor",
  GITHUB_REPOSITORY: "Fixture/Repo",
  GITHUB_REF_NAME: "v1.2.3",
  GH_TOKEN: "fictional-token",
};

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/**
 * A release folder and the services behind the runner. `fail` stops the command with that number (from 1)
 * `before` or `after` it had its effect; the other options are faults of the services.
 */
function world({ version = "1.2.3", publish = true, address = LOCAL, latest = "1.2.2" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "c4visual-publish-release-"));
  roots.push(root);
  mkdirSync(join(root, "release/assets"), { recursive: true });
  const imageTag = version.replace("+", "_");
  const metadata = {
    version,
    imageTag,
    imageReference: `${NAME}:${imageTag}`,
    prerelease: version.includes("-"),
    publish,
  };
  for (const [file, text] of [
    ["metadata.json", JSON.stringify(metadata)],
    ["assets/BUILD-METADATA.json", JSON.stringify(metadata)],
    ["assets/IMAGE-DIGEST", `${DIGEST}\n`],
    ["assets/RELEASE-NOTES.md", "notes"],
    ["assets/SHA256SUMS", "sums"],
    ["assets/c4visual.mjs", "cli"],
  ])
    writeFileSync(join(root, "release", file), text);

  const state = {
    root,
    metadata,
    calls: [],
    /** The commands whose output came back instead of going to the log. */
    captured: [],
    /** `name:tag` or `name@digest` → the raw index or manifest. */
    refs: new Map([[`${NAME}:latest`, Buffer.from(`an index of ${latest}`)]]),
    signed: [],
    release: null,
    newest: `v${version}`,
    containers: new Map(),
    log: [],
    fail: null,
    damage: null,
  };
  const blobs = new Map();
  let created = 0;

  const versionsOf = (reference) => {
    const bytes = state.refs.get(reference);
    if (!bytes) throw new Error("manifest unknown");
    if (bytes.equals(INDEX)) return [version, version];
    const old = /^an index of (.+)$/.exec(bytes.toString());
    if (old) return [old[1], old[1]];
    const name = reference.slice(0, reference.lastIndexOf(":"));
    return JSON.parse(bytes).manifests.map(({ digest }) => {
      const { config } = JSON.parse(state.refs.get(`${name}@${digest}`));
      return JSON.parse(blobs.get(config.digest)).config.Labels[VERSION_LABEL];
    });
  };
  const newContainer = (container) => {
    const id = String(++created).padStart(64, "a");
    state.containers.set(id, container);
    return `${id}\n`;
  };
  const docker = (args, input) => {
    const path = (text) => /^([a-f0-9]{64}):(.+)$/.exec(text)?.slice(1);
    switch (args[0]) {
      case "create": {
        const [source, destination] = args.slice(-2);
        return newContainer({ source, destination });
      }
      case "run":
        return newContainer({ registry: true });
      case "port":
        return `${address}\n`;
      case "start": {
        if (!input) throw new Error("no token on stdin");
        const container = state.containers.get(args.at(-1));
        const from = container.source.replace("docker://", "");
        const bytes = from.startsWith("oci-archive:") ? container.archive : state.refs.get(from);
        const stored = state.damage?.(container.destination) ?? bytes;
        state.refs.set(container.destination, stored);
        container.index = stored;
        return "";
      }
      case "inspect":
        return `${state.exitCode ?? 0}\n`;
      case "cp": {
        const [from, to] = args.slice(1);
        if (path(to)) state.containers.get(path(to)[0]).archive = INDEX;
        else writeFileSync(join(root, to), state.containers.get(path(from)[0]).index);
        return "";
      }
      case "rm":
        state.containers.delete(args.at(-1));
        return "";
      case "ps":
        return [...state.containers.keys()].join("\n");
      case "image":
        return "";
      case "buildx": {
        const reference = args.at(-1);
        if (args.includes("create")) {
          state.refs.set(args[args.indexOf("--tag") + 1], state.refs.get(reference));
          return "";
        }
        if (args.includes("--raw")) return state.refs.get(reference);
        return JSON.stringify(
          Object.fromEntries(
            versionsOf(reference).map((label, at) => [
              `linux/${at}`,
              { config: { Labels: { [VERSION_LABEL]: label } } },
            ]),
          ),
        );
      }
    }
    throw new Error(`unexpected docker ${args[0]}`);
  };
  const execute = (command, args, input) => {
    if (command === "docker") return docker(args, input);
    if (command === "node") {
      if (state.release || state.refs.has(metadata.imageReference))
        throw new Error("already exists; never replace a published version");
      return "";
    }
    if (command === "cosign") {
      state.signed.push(args.at(-1));
      if (args[0] === "sign-blob") writeFileSync(join(root, args[3]), "bundle");
      return "";
    }
    if (command === "gh" && args[0] === "api") return `${state.newest}\n`;
    if (command === "gh" && args[0] === "release") {
      state.release = args.filter((arg) => arg.startsWith("release/assets/"));
      return "";
    }
    throw new Error(`unexpected ${command}`);
  };
  state.run = (command, args, { input, capture = false } = {}) => {
    state.calls.push([command, ...args, ...(input === undefined ? [] : [{ input }])]);
    if (capture) state.captured.push(state.calls.at(-1));
    const failing = state.fail?.at === state.calls.length ? state.fail.when : null;
    if (failing === "before") throw new Error("injected failure");
    const output = execute(command, args, input);
    if (failing === "after") throw new Error("injected failure");
    return capture ? Buffer.from(output) : null;
  };

  /** The registry's HTTP interface, as far as the rehearsal uses it. */
  state.requests = [];
  state.fetcher = async (url, { method = "GET", body } = {}) => {
    state.requests.push(url);
    const { origin, pathname, searchParams, host } = new URL(url);
    const answer = (status, content = "{}", headers = {}) =>
      new Response(content, { status, headers });
    if (pathname === "/v2/") return state.requests.length < 3 ? answer(503) : answer(200);
    const repository = pathname.split("/").slice(2, 4).join("/");
    const [kind, last] = pathname.split("/").slice(4);
    if (kind === "blobs" && method === "POST")
      return answer(202, "", { location: `${state.uploads ?? origin}/v2/${repository}/blobs/u1` });
    if (kind === "blobs") {
      blobs.set(searchParams.get("digest"), body);
      return answer(201);
    }
    const key = `${host}/${repository}${last.startsWith("sha256:") ? "@" : ":"}${last}`;
    if (method === "PUT") {
      state.refs.set(key, body);
      return answer(201);
    }
    return state.refs.has(key)
      ? answer(200, state.refs.get(key))
      : answer(404, '{"errors":[{"code":"MANIFEST_UNKNOWN","message":"manifest unknown"}]}');
  };
  state.context = () => ({
    root,
    run: state.run,
    environment: { ...environment, GITHUB_REF_NAME: `v${version}` },
    log: (line) => state.log.push(line),
  });
  state.publish = () => publishRelease(state.context(), publicationTarget(metadata));
  state.latest = () => moveLatest(state.context(), publicationTarget(metadata));
  state.rehearse = () =>
    rehearse({ ...state.context(), fetcher: state.fetcher, wait: async () => {} });
  return state;
}

/** The script inside the Skopeo container and the commands around it, byte for byte. */
const COPY_SCRIPT = `
    IFS= read -r token
    printf "%s" "$token" | skopeo login --authfile /tmp/auth.json --username "$1" --password-stdin ghcr.io
    skopeo copy --all --preserve-digests --authfile /tmp/auth.json "$2" "docker://$3"
    skopeo inspect --raw --authfile /tmp/auth.json "docker://$3" > /tmp/remote-index.json
  `;
const ID = (number) => String(number).padStart(64, "a");
const create = (task, source, destination) => [
  ...["docker", "create", "--interactive", "--network", "host"],
  ...["--label", "c4visual.release.run=42", "--label", `c4visual.release.task=${task}`],
  ...["--entrypoint", "/bin/sh", "c4visual-release-skopeo:42", "-ec", COPY_SCRIPT],
  ...[`release-${task}`, "fixture-actor", source, destination],
];
const compare = (task, id) => [
  ["docker", "start", "--attach", "--interactive", id, { input: "fictional-token\n" }],
  ["docker", "inspect", "--format", "{{.State.ExitCode}}", id],
  ["docker", "cp", `${id}:/tmp/remote-index.json`, `release/remote-index-${task}.json`],
  ["docker", "rm", "--force", id],
];
const PUBLISH = [
  [
    ...["node", "scripts/release.mjs", "publication-preflight"],
    ...["Fixture/Repo", "fixture-actor"],
  ],
  create("publication-copy", "oci-archive:/tmp/image.oci.tar", `${NAME}@${DIGEST}`),
  ["docker", "cp", "release/c4visual-image.oci.tar", `${ID(1)}:/tmp/image.oci.tar`],
  ...compare("publication-copy", ID(1)),
  ["cosign", "sign", "--yes", `${NAME}@${DIGEST}`],
  [
    ...["cosign", "sign-blob", "--yes", "--bundle", "release/assets/SHA256SUMS.sigstore.json"],
    "release/assets/SHA256SUMS",
  ],
  create("publication-tag", `docker://${NAME}@${DIGEST}`, `${NAME}:1.2.3`),
  ...compare("publication-tag", ID(2)),
  [
    ...["gh", "release", "create", "v1.2.3"],
    "release/assets/BUILD-METADATA.json",
    "release/assets/IMAGE-DIGEST",
    "release/assets/RELEASE-NOTES.md",
    "release/assets/SHA256SUMS",
    "release/assets/SHA256SUMS.sigstore.json",
    "release/assets/c4visual.mjs",
    ...["--verify-tag", "--title", "C4visual 1.2.3"],
    ...["--notes-file", "release/assets/RELEASE-NOTES.md"],
  ],
];
const LATEST = [
  ["gh", "api", "repos/Fixture/Repo/releases/latest", "--jq", ".tag_name"],
  [
    ...["docker", "buildx", "imagetools", "inspect", "--format", "{{json .Image}}"],
    `${NAME}:latest`,
  ],
  [...["docker", "buildx", "imagetools", "create", "--tag", `${NAME}:latest`], `${NAME}@${DIGEST}`],
  ["docker", "buildx", "imagetools", "inspect", "--raw", `${NAME}:latest`],
];

describe("publish", () => {
  test("sends exactly the commands of v0.6.1: digest, compare, sign, tag, compare, release", async () => {
    const release = world();
    await release.publish();
    expect(release.calls).toEqual(PUBLISH);
    // Everything else writes to the job's log, which says how far a failed release came.
    expect(release.captured.map((call) => call[1])).toEqual([
      ...["create", "inspect"],
      ...["create", "inspect"],
    ]);
    expect(release.refs.get(`${NAME}:1.2.3`)).toEqual(INDEX);
    // The moving tag is the job latest's alone.
    expect(release.refs.get(`${NAME}:latest`).toString()).toBe("an index of 1.2.2");
    expect(release.containers.size).toBe(0);
    expect(existsSync(join(release.root, "release/remote-index-publication-tag.json"))).toBe(true);
  });

  test("a prerelease is marked as one, build metadata is encoded in the image tag only", async () => {
    const candidate = world({ version: "1.2.3-rc.1" });
    await candidate.publish();
    expect(candidate.calls.at(-1)).toContain("v1.2.3-rc.1");
    expect(candidate.calls.at(-1).at(-1)).toBe("--prerelease");
    const build = world({ version: "1.2.3+001" });
    await build.publish();
    expect(build.refs.has(`${NAME}:1.2.3_001`)).toBe(true);
    expect(build.calls.at(-1).slice(0, 4)).toEqual(["gh", "release", "create", "v1.2.3+001"]);
    expect(build.calls.at(-1)).toContain("C4visual 1.2.3+001");
    expect(build.calls.at(-1)).not.toContain("--prerelease");
  });

  const steps = PUBLISH.flatMap((call, index) =>
    ["before", "after"].map((when) => ({ at: index + 1, when, step: call.slice(0, 2).join(" ") })),
  );
  test.each(steps)(
    "a failure $when command $at ($step): what is out, and what a re-run does",
    async ({ at, when }) => {
      const release = world();
      release.fail = { at, when };
      await expect(release.publish()).rejects.toThrow("injected failure");
      expect(release.calls).toHaveLength(at);
      const tagged = release.refs.has(`${NAME}:1.2.3`);
      // The start of the second copy is the one command that makes the version pullable by its name.
      const tagging = PUBLISH.findIndex((call) => call[1] === "start" && call[4] === ID(2)) + 1;
      expect(tagged).toBe(at > tagging || (at === tagging && when === "after"));
      if (tagged) expect(release.signed).toEqual([PUBLISH[7].at(-1), PUBLISH[8].at(-1)]);
      expect(release.release !== null).toBe(at === PUBLISH.length && when === "after");

      release.fail = null;
      const before = release.calls.length;
      if (tagged) {
        // Only the release is left, by hand (docs/process/release.md): a re-run writes nothing.
        await expect(release.publish()).rejects.toThrow(/already exists/);
        expect(release.calls.slice(before)).toEqual([PUBLISH[0]]);
      } else {
        await release.publish();
        expect(release.refs.get(`${NAME}:1.2.3`)).toEqual(INDEX);
        // The bundle of a first, failed run is an asset once, never twice.
        expect(release.release).toEqual([...PUBLISH.at(-1).slice(4, 10), PUBLISH.at(-1).at(-1)]);
      }
    },
  );

  test("another index in the registry stops it: no signature after the copy, no release after the tag", async () => {
    const copy = world();
    copy.damage = () => Buffer.from("other bytes");
    await expect(copy.publish()).rejects.toThrow(/holds the index sha256:.*not the verified/);
    expect(copy.signed).toEqual([]);
    expect(copy.refs.has(`${NAME}:1.2.3`)).toBe(false);
    const tag = world();
    tag.damage = (destination) => (destination.endsWith(":1.2.3") ? Buffer.from("other") : null);
    await expect(tag.publish()).rejects.toThrow(/not the verified/);
    expect(tag.release).toBeNull();
  });

  test("a copy container that failed, a bad digest or a missing variable stops it", async () => {
    const failed = world();
    failed.exitCode = 1;
    await expect(failed.publish()).rejects.toThrow(/copy container failed/);
    expect(failed.signed).toEqual([]);
    const digest = world();
    writeFileSync(join(digest.root, "release/assets/IMAGE-DIGEST"), "sha256:abc\n");
    await expect(digest.publish()).rejects.toThrow(/Invalid image index digest/);
    expect(digest.calls).toEqual([]);
    const variable = world();
    const context = { ...variable.context(), environment: { ...environment, GH_TOKEN: "" } };
    await expect(publishRelease(context, publicationTarget(variable.metadata))).rejects.toThrow(
      "GH_TOKEN is not set",
    );
    expect(variable.signed).toEqual([]);
  });
});

describe("latest", () => {
  /** A world whose version is published, with the files of the artifact `release-publication`. */
  const published = (options) => {
    const release = world(options);
    rmSync(join(release.root, "release/metadata.json"));
    release.refs.set(`${NAME}@${DIGEST}`, INDEX);
    return release;
  };
  const named = (release) => release.refs.get(`${NAME}:latest`).toString();

  test("sends exactly the commands of v0.6.1 and names the signed digest", () => {
    const release = published();
    expect(release.latest()).toBe("move");
    expect(release.calls).toEqual(LATEST);
    expect(release.refs.get(`${NAME}:latest`)).toEqual(INDEX);
  });

  test("a second run only compares", () => {
    const release = published();
    release.latest();
    release.calls.length = 0;
    expect(release.latest()).toBe("stay");
    expect(release.calls).toEqual([LATEST[0], LATEST[1], LATEST[3]]);
  });

  test.each(
    LATEST.flatMap((_, index) => ["before", "after"].map((when) => ({ at: index + 1, when }))),
  )("after a failure $when command $at the job can be run again alone", ({ at, when }) => {
    const release = published();
    release.fail = { at, when };
    expect(() => release.latest()).toThrow("injected failure");
    const moved = at > 3 || (at === 3 && when === "after");
    expect(named(release) === INDEX.toString()).toBe(moved);
    release.fail = null;
    expect(release.latest()).toBe(moved ? "stay" : "move");
    expect(named(release)).toBe(INDEX.toString());
  });

  test("a higher or unreadable version in latest, or a newer release on GitHub: nothing is written", () => {
    const refused = [
      [published({ latest: "1.10.0" }), /stays where it is: .*names 1\.10\.0, above 1\.2\.3/],
      [published({ latest: "unknown" }), /stays where it is: .*unknown/],
      [published(), /GitHub's latest release is v1\.3\.0, not v1\.2\.3/],
      [published(), /stays where it is: manifest unknown.*1\.2\.3 is complete without it/],
    ];
    refused[2][0].newest = "v1.3.0";
    refused[3][0].refs.delete(`${NAME}:latest`);
    for (const [release, message] of refused) {
      const before = release.refs.get(`${NAME}:latest`);
      expect(() => release.latest()).toThrow(message);
      expect(release.refs.get(`${NAME}:latest`)).toBe(before);
    }
  });

  test("a prerelease or build metadata leaves it with a notice, before any command", () => {
    for (const version of ["1.2.3-rc.1", "1.2.3+001"]) {
      const release = published({ version });
      expect(release.latest()).toBe("skip");
      expect(release.calls).toEqual([]);
      expect(release.log).toEqual([expect.stringMatching(/^::notice::.* is not a stable version/)]);
    }
  });

  test("another index under latest fails the job", () => {
    const release = published({ latest: "1.2.3" });
    expect(() => release.latest()).toThrow(/not the signed/);
  });
});

describe("the rehearsal", () => {
  const local = `${LOCAL}/fixture/repo`;

  test("publishes to the loopback registry with the publisher's own steps, without signing", async () => {
    const dry = world({ publish: false });
    await dry.rehearse();
    const [start, port, ...steps] = dry.calls;
    expect(start).toEqual([
      ...["docker", "run", "--detach", "--publish", "127.0.0.1::5000"],
      ...["--label", "c4visual.release.run=42"],
      ...["--label", "c4visual.release.task=rehearsal-registry", "c4visual-release-registry:42"],
    ]);
    expect(port).toEqual(["docker", "port", ID(1), "5000/tcp"]);
    // The commands of publish and latest, but for the address, plain HTTP, the token and the container.
    const real = (value) =>
      typeof value === "object"
        ? { input: value.input.replace("no-credential", "fictional-token") }
        : value
            .replaceAll(LOCAL, "ghcr.io")
            .replace(/ --(?:(?:src|dest)-)?tls-verify=false/g, "")
            .replace(ID(2), ID(1))
            .replace(ID(3), ID(2));
    const docker = (calls) => calls.filter(([command]) => command === "docker");
    const [, inspect, move, raw] = LATEST;
    expect(steps.map((call) => call.map(real))).toEqual([
      ...docker(PUBLISH),
      ...[inspect, move, raw],
      ...[inspect, raw],
      inspect,
    ]);
    expect(dry.refs.get(`${local}:1.2.3`)).toEqual(INDEX);
    expect(dry.log.join("\n")).toMatch(/no version tag yet.*\n.*release is left out\n.*refused/);
    // The registry is left to cleanup; the copies removed their own containers.
    expect([...dry.containers.values()]).toEqual([{ registry: true }]);
  });

  test("nothing in it names ghcr.io, runs cosign or gh, or carries the job's token", async () => {
    const dry = world({ publish: false });
    const real = new Map([...dry.refs].filter(([reference]) => reference.startsWith(NAME)));
    await dry.rehearse();
    expect(JSON.stringify(dry.calls)).not.toMatch(/ghcr\.io|fictional-token/);
    expect(dry.calls.every(([command]) => command === "docker")).toBe(true);
    expect(dry.requests.every((url) => url.startsWith(`http://${LOCAL}/v2/`))).toBe(true);
    expect(new Map([...dry.refs].filter(([reference]) => reference.startsWith(NAME)))).toEqual(
      real,
    );
  });

  test("its target is a registry on 127.0.0.1 and no other address", async () => {
    const { metadata } = world();
    expect(rehearsalTarget("127.0.0.1:32768", metadata)).toEqual({
      registry: "127.0.0.1:32768",
      name: "127.0.0.1:32768/fixture/repo",
      tag: "1.2.3",
      rehearsal: true,
    });
    for (const address of [
      ...["ghcr.io", "ghcr.io:443", "0.0.0.0:5000", "10.0.0.1:5000", "localhost:5000", ""],
      ...["127.0.0.1", "127.0.0.1:0", "127.0.0.1:5000/x", "127.0.0.1:5000\n[::1]:5000"],
      ...["127.0.0.1.example.com:5000", "x@127.0.0.1:5000"],
    ]) {
      expect(() => rehearsalTarget(address, metadata), address).toThrow(/only writes to/);
    }
    const open = world({ publish: false, address: "0.0.0.0:5000" });
    await expect(open.rehearse()).rejects.toThrow(/only writes to/);
    expect(open.calls).toHaveLength(2);
    expect(open.requests).toEqual([]);
  });

  test("its runner refuses the signatures, the release and every command that names ghcr.io", () => {
    const sent = [];
    const run = rehearsalRunner((...call) => sent.push(call));
    for (const call of [...PUBLISH, ...LATEST].filter(
      ([command, ...args]) => command !== "docker" || args.some((arg) => arg.includes?.(NAME)),
    ))
      expect(() => run(call[0], call.slice(1)), call.join(" ")).toThrow(/must not run/);
    expect(sent).toEqual([]);
    run("docker", ["ps"]);
    expect(sent).toHaveLength(1);
  });

  test("an answer of the registry that points elsewhere is not followed", async () => {
    const dry = world({ publish: false });
    dry.uploads = "http://ghcr.io";
    await expect(dry.rehearse()).rejects.toThrow(/only sends requests to its own registry/);
  });

  test("a tag has no rehearsal, and a publication only ever goes to ghcr.io", async () => {
    const tag = world();
    await expect(tag.rehearse()).rejects.toThrow(/no rehearsal/);
    expect(tag.calls).toEqual([]);
    for (const imageReference of [`${LOCAL}/fixture/repo:1.2.3`, `${NAME}:1.2.4`, undefined])
      expect(() => publicationTarget({ imageReference, imageTag: "1.2.3" })).toThrow(/ghcr\.io/);
  });

  test("it fails on a changed image and on a version tag that came too early", async () => {
    const damaged = world({ publish: false });
    damaged.damage = () => Buffer.from("other bytes");
    await expect(damaged.rehearse()).rejects.toThrow(/not the verified/);
    const early = world({ publish: false });
    early.damage = () => {
      early.refs.set(`${local}:1.2.3`, INDEX);
      return INDEX;
    };
    await expect(early.rehearse()).rejects.toThrow(/tag already exists/);
  });

  test("for a prerelease it shows that latest stays", async () => {
    const dry = world({ publish: false, version: "1.2.3-rc.1" });
    await dry.rehearse();
    expect(dry.log.at(-1)).toMatch(/latest stayed, 1\.2\.3-rc\.1 is not a stable version/);
    expect(dry.refs.get(`${local}:latest`)).not.toEqual(INDEX);
    expect(dry.calls.some((call) => call.includes("imagetools"))).toBe(false);
  });

  test("a registry that never answers ends it", async () => {
    const dry = world({ publish: false });
    dry.fetcher = async () => {
      throw new Error("refused");
    };
    await expect(dry.rehearse()).rejects.toThrow(/does not answer/);
  });
});

describe("the command line", () => {
  /** Runs a copy of the script with nothing on PATH: the first command it tries fails the run. */
  function start(args, options) {
    const { root } = world(options);
    if (args[0] === "latest") rmSync(join(root, "release/metadata.json"));
    mkdirSync(join(root, "scripts"));
    mkdirSync(join(root, "empty"));
    for (const file of ["publish-release.mjs", "release.mjs", "release-publication.mjs"])
      copyFileSync(new URL(file, import.meta.url), join(root, "scripts", file));
    const { SystemRoot } = { ...process.env };
    return spawnSync(process.execPath, [join(root, "scripts/publish-release.mjs"), ...args], {
      encoding: "utf8",
      env: { ...environment, PATH: join(root, "empty"), ...(SystemRoot ? { SystemRoot } : {}) },
    });
  }

  // `latest` and the Marketplace upload start only after a publisher that ended with 0.
  test.each([
    { args: ["publish"], first: "node scripts/release.mjs" },
    { args: ["latest"], first: "gh api" },
    { args: ["rehearse"], first: "docker run", publish: false },
    { args: ["cleanup", "an-image"], first: "docker ps" },
  ])("$args.0 starts with `$first`, and its failure fails the job", ({ args, first, publish }) => {
    const { status, stderr } = start(args, { publish });
    expect(stderr).toContain(`::error::${first} failed (ENOENT)`);
    expect(status).toBe(1);
  });

  test("anything else is refused", () => {
    for (const args of [[], ["release"], ["cleanup"]]) {
      const { status, stderr } = start(args);
      expect(stderr).toMatch(/^::error::Use publish or latest/);
      expect(status).toBe(1);
    }
  });
});

test("cleanup removes the containers of this run alone, with their volumes, and the tool image", () => {
  const release = world();
  release.containers.set("b".repeat(12), {});
  cleanup(release.context(), ["c4visual-release-skopeo:42"]);
  expect(release.calls).toEqual([
    ["docker", "ps", "--all", "--quiet", "--filter", "label=c4visual.release.run=42"],
    ["docker", "rm", "--force", "--volumes", "b".repeat(12)],
    ["docker", "image", "rm", "c4visual-release-skopeo:42"],
  ]);
});

test("the runner passes stdin and bytes on, and a failure names no argument", () => {
  const root = mkdtempSync(join(tmpdir(), "c4visual-publish-runner-"));
  roots.push(root);
  const run = commandRunner(root);
  const copy =
    "process.stdin.pipe(require('fs').createWriteStream('in')); process.stdout.write(Buffer.from([0, 255]))";
  expect(run(process.execPath, ["-e", copy], { input: "x\n", capture: true })).toEqual(
    Buffer.from([0, 255]),
  );
  expect(readFileSync(join(root, "in"), "utf8")).toBe("x\n");
  expect(() => run(process.execPath, ["-e", "process.exit(3)", "secret"])).toThrow(
    /-e failed \(exit code 3\)$/,
  );
  expect(() => run("c4visual-no-such-command", ["x"])).toThrow(/ENOENT/);
});
