// The publisher of a release against a stand-in for Docker, the registry, cosign and GitHub: no test starts
// a container or contacts a service. The literal commands below are those the workflow's bash sent for
// v0.6.1, whose release had the server's image alone; a dry run executes only a part of them, so the rest is
// held here. A release with a second image is held to the same list, extended by that image.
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
import { assertFirstStableVersion, assertRegistryVersionFree } from "./release-publication.mjs";

const sha256 = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const INDEX = Buffer.from('{"schemaVersion":2,"manifests":["the release"]}');
const DIGEST = sha256(INDEX);
const NAME = "ghcr.io/fixture/repo";
const KNOWLEDGE_INDEX = Buffer.from('{"schemaVersion":2,"manifests":["the knowledge container"]}');
const KNOWLEDGE_DIGEST = sha256(KNOWLEDGE_INDEX);
const KNOWLEDGE = `${NAME}-knowledge`;
const ONE = ["server"];
const TWO = ["knowledge", "server"];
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
 * A release folder and the services behind the runner. `images` are those of the release, `latest` is the
 * version that the server's tag of this name has (the other image has none). `fail` stops the command with that number (from 1)
 * `before` or `after` it had its effect; the other options are faults of the services.
 */
function world({
  images = ONE,
  version = "1.2.3",
  publish = true,
  address = LOCAL,
  latest = "1.2.2",
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "c4visual-publish-release-"));
  roots.push(root);
  mkdirSync(join(root, "release/assets"), { recursive: true });
  const imageTag = version.replace("+", "_");
  const metadata = {
    version,
    imageTag,
    images: images.map((id) => ({
      id,
      reference: `${id === "server" ? NAME : KNOWLEDGE}:${imageTag}`,
    })),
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
    ...(images.length > 1 ? [["assets/KNOWLEDGE-IMAGE-DIGEST", `${KNOWLEDGE_DIGEST}\n`]] : []),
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
    if (bytes.equals(INDEX) || bytes.equals(KNOWLEDGE_INDEX)) return [version, version];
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
        if (path(to))
          state.containers.get(path(to)[0]).archive = {
            "release/c4visual-image.oci.tar": INDEX,
            "release/c4visual-knowledge-image.oci.tar": KNOWLEDGE_INDEX,
          }[from];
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
      const { answer } = state;
      if (args[1] === "first-latest") {
        const image = `ghcr.io/${args[2]}`;
        const tags = [...state.refs.keys()].flatMap((reference) =>
          reference.startsWith(`${image}:`) ? [reference.slice(image.length + 1)] : [],
        );
        assertFirstStableVersion(
          { latest: answer(`${image}:latest`), tags: { status: 200, body: { tags } } },
          args[3],
        );
        return "";
      }
      if (state.release) throw new Error("GitHub release already exists");
      for (const { id, reference } of metadata.images)
        assertRegistryVersionFree(answer(reference), id === "server" ? DIGEST : KNOWLEDGE_DIGEST);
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
  /** What the registry answers about a tag, as release-publication.mjs reads it. */
  state.answer = (reference) => {
    const bytes = state.refs.get(reference);
    return bytes
      ? { status: 200, body: {}, digest: sha256(bytes) }
      : { status: 404, body: { errors: [{ code: "MANIFEST_UNKNOWN", message: "unknown" }] } };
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
    if (kind === "tags") {
      const prefix = `${host}/${repository}:`;
      const tags = [...state.refs.keys()].filter((reference) => reference.startsWith(prefix));
      return answer(200, JSON.stringify({ tags: tags.map((tag) => tag.slice(prefix.length)) }));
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
      if (release.release) {
        await expect(release.publish()).rejects.toThrow(/already exists/);
        expect(release.calls.slice(before)).toEqual([PUBLISH[0]]);
      } else {
        // Also after the version tag: it names this run's digest, so the re-run finishes the release.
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

describe("publish with a second image", () => {
  const K = "publication-copy-knowledge";
  const byDigest = `${KNOWLEDGE}@${KNOWLEDGE_DIGEST}`;
  const [preflight, copy, archive, ...rest] = PUBLISH;
  const renumber = (calls, from, to) =>
    calls.map((call) => call.map((word) => word.replaceAll?.(ID(from), ID(to)) ?? word));
  const serverTag = rest.slice(6, 11);
  // The list of one image, and before each of its stages the same stage for the other image.
  const PUBLISH_TWO = [
    preflight,
    create(K, "oci-archive:/tmp/image.oci.tar", byDigest),
    ["docker", "cp", "release/c4visual-knowledge-image.oci.tar", `${ID(1)}:/tmp/image.oci.tar`],
    ...compare(K, ID(1)),
    ...renumber([copy, archive, ...rest.slice(0, 4)], 1, 2),
    ["cosign", "sign", "--yes", byDigest],
    ...rest.slice(4, 6),
    create("publication-tag-knowledge", `docker://${byDigest}`, `${KNOWLEDGE}:1.2.3`),
    ...compare("publication-tag-knowledge", ID(3)),
    ...renumber(serverTag, 2, 4),
    [
      ...rest.at(-1).slice(0, 6),
      ...["release/assets/KNOWLEDGE-IMAGE-DIGEST", ...rest.at(-1).slice(6)],
    ],
  ];
  /** The number of the command that writes the version tag of the image whose copy is container `id`. */
  const tagging = (id) =>
    PUBLISH_TWO.findIndex((call) => call[1] === "start" && call[4] === ID(id)) + 1;

  test("copies and signs both, then tags both, the server last, then creates one release", async () => {
    const release = world({ images: TWO });
    await release.publish();
    expect(release.calls).toEqual(PUBLISH_TWO);
    expect(release.refs.get(`${KNOWLEDGE}:1.2.3`)).toEqual(KNOWLEDGE_INDEX);
    expect(release.refs.get(`${NAME}:1.2.3`)).toEqual(INDEX);
    expect(release.containers.size).toBe(0);
    for (const file of [`${K}`, "publication-tag", "publication-tag-knowledge"])
      expect(existsSync(join(release.root, `release/remote-index-${file}.json`))).toBe(true);
  });

  test.each(
    PUBLISH_TWO.flatMap((call, index) =>
      ["before", "after"].map((when) => ({
        at: index + 1,
        when,
        step: call.slice(0, 2).join(" "),
      })),
    ),
  )(
    "a failure $when command $at ($step): what is out, and a re-run completes it",
    async ({ at, when }) => {
      const release = world({ images: TWO });
      release.fail = { at, when };
      await expect(release.publish()).rejects.toThrow("injected failure");
      const done = (command) => at > command || (at === command && when === "after");
      const tagged = [`${KNOWLEDGE}:1.2.3`, `${NAME}:1.2.3`].map((tag) => release.refs.has(tag));
      expect(tagged).toEqual([done(tagging(3)), done(tagging(4))]);
      // No version tag before both images and the checksums are signed.
      if (tagged.includes(true))
        expect(release.signed).toEqual([
          byDigest,
          `${NAME}@${DIGEST}`,
          "release/assets/SHA256SUMS",
        ]);
      expect(release.release !== null).toBe(done(PUBLISH_TWO.length));

      release.fail = null;
      const before = release.calls.length;
      if (release.release) {
        await expect(release.publish()).rejects.toThrow(/GitHub release already exists/);
        expect(release.calls.slice(before)).toEqual([preflight]);
        return;
      }
      const written = new Map(release.refs);
      await release.publish();
      // What was out names the same bytes as before; the rest was added.
      for (const [reference, bytes] of written)
        expect(release.refs.get(reference), reference).toEqual(bytes);
      expect(release.refs.get(`${KNOWLEDGE}:1.2.3`)).toEqual(KNOWLEDGE_INDEX);
      expect(release.refs.get(`${NAME}:1.2.3`)).toEqual(INDEX);
      expect(release.release).toHaveLength(8);
    },
  );

  test("a version tag with other bytes stops a run before its first write, whichever image has it", async () => {
    for (const name of [KNOWLEDGE, NAME]) {
      const release = world({ images: TWO });
      release.refs.set(`${name}:1.2.3`, Buffer.from("another build of this version"));
      await expect(release.publish()).rejects.toThrow(/never replace a published image/);
      expect(release.calls).toEqual([preflight]);
    }
  });

  test("a damaged copy of one image leaves neither with a version tag", async () => {
    for (const name of [KNOWLEDGE, NAME]) {
      const release = world({ images: TWO });
      release.damage = (destination) =>
        destination.startsWith(`${name}@`) ? Buffer.from("other bytes") : null;
      await expect(release.publish()).rejects.toThrow(/not the verified/);
      expect(release.signed).toEqual([]);
      expect([...release.refs.keys()].filter((reference) => reference.endsWith(":1.2.3"))).toEqual(
        [],
      );
    }
    const missing = world({ images: TWO });
    rmSync(join(missing.root, "release/assets/KNOWLEDGE-IMAGE-DIGEST"));
    await expect(missing.publish()).rejects.toThrow(/KNOWLEDGE-IMAGE-DIGEST/);
    expect(missing.calls).toEqual([]);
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

  test("sends exactly the commands of v0.6.1 and names the signed digest", async () => {
    const release = published();
    expect(await release.latest()).toEqual({ server: "move" });
    expect(release.calls).toEqual(LATEST);
    expect(release.refs.get(`${NAME}:latest`)).toEqual(INDEX);
  });

  test("a second run only compares", async () => {
    const release = published();
    await release.latest();
    release.calls.length = 0;
    expect(await release.latest()).toEqual({ server: "stay" });
    expect(release.calls).toEqual([LATEST[0], LATEST[1], LATEST[3]]);
  });

  test.each(
    LATEST.flatMap((_, index) => ["before", "after"].map((when) => ({ at: index + 1, when }))),
  )("after a failure $when command $at the job can be run again alone", async ({ at, when }) => {
    const release = published();
    release.fail = { at, when };
    await expect(release.latest()).rejects.toThrow("injected failure");
    const moved = at > 3 || (at === 3 && when === "after");
    expect(named(release) === INDEX.toString()).toBe(moved);
    release.fail = null;
    expect(await release.latest()).toEqual({ server: moved ? "stay" : "move" });
    expect(named(release)).toBe(INDEX.toString());
  });

  test("a higher or unreadable version in latest, or a newer release on GitHub: nothing is written", async () => {
    const refused = [
      [published({ latest: "1.10.0" }), /stays where it is: .*names 1\.10\.0, above 1\.2\.3/],
      [published({ latest: "unknown" }), /stays where it is: .*unknown/],
      [published(), /GitHub's latest release is v1\.3\.0, not v1\.2\.3/],
      // The server's latest has been there since 0.4.5: a missing one is a fault, never a first release.
      [published(), /stays where it is: .*manifest unknown.*1\.2\.3 is complete without it/],
    ];
    refused[2][0].newest = "v1.3.0";
    refused[3][0].refs.delete(`${NAME}:latest`);
    for (const [release, message] of refused) {
      const before = release.refs.get(`${NAME}:latest`);
      await expect(release.latest()).rejects.toThrow(message);
      expect(release.calls.every(([command]) => command !== "node")).toBe(true);
      expect(release.refs.get(`${NAME}:latest`)).toBe(before);
    }
  });

  test("a prerelease or build metadata leaves it with a notice, before any command", async () => {
    for (const version of ["1.2.3-rc.1", "1.2.3+001"]) {
      const release = published({ version });
      expect(await release.latest()).toEqual({ server: "skip" });
      expect(release.calls).toEqual([]);
      expect(release.log).toEqual([expect.stringMatching(/^::notice::.* is not a stable version/)]);
    }
  });

  test("another index under latest fails the job", async () => {
    const release = published({ latest: "1.2.3" });
    await expect(release.latest()).rejects.toThrow(/not the signed/);
  });
});

describe("latest with a second image", () => {
  /** Both images are published; the other image's `latest` names `knowledge`, or it has none. */
  const published = ({ knowledge, ...options } = {}) => {
    const release = world({ images: TWO, ...options });
    rmSync(join(release.root, "release/metadata.json"));
    const { version } = release.metadata;
    for (const [name, digest, bytes] of [
      [KNOWLEDGE, KNOWLEDGE_DIGEST, KNOWLEDGE_INDEX],
      [NAME, DIGEST, INDEX],
    ]) {
      release.refs.set(`${name}@${digest}`, bytes);
      release.refs.set(`${name}:${version}`, bytes);
    }
    if (knowledge) release.refs.set(`${KNOWLEDGE}:latest`, Buffer.from(`an index of ${knowledge}`));
    return release;
  };
  const named = (release) =>
    [KNOWLEDGE, NAME].map((name) => release.refs.get(`${name}:latest`)?.toString() ?? null);
  const RELEASED = [KNOWLEDGE_INDEX.toString(), INDEX.toString()];
  const [newest, inspect, move, raw] = LATEST;
  const other = (call) =>
    call.map((word) => word.replace(DIGEST, KNOWLEDGE_DIGEST).replace(NAME, KNOWLEDGE));
  const first = [
    ...["node", "scripts/release.mjs", "first-latest"],
    ...["fixture/repo-knowledge", "1.2.3", "fixture-actor"],
  ];
  const FIRST = [newest, other(inspect), first, inspect, other(move), other(raw), move, raw];
  const LATER = [newest, other(inspect), inspect, other(move), other(raw), move, raw];

  test("both are checked before the first one moves, and the server's moves last", async () => {
    const release = published({ knowledge: "1.2.2" });
    expect(await release.latest()).toEqual({ knowledge: "move", server: "move" });
    expect(release.calls).toEqual(LATER);
    expect(named(release)).toEqual(RELEASED);
    expect(await release.latest()).toEqual({ knowledge: "stay", server: "stay" });
  });

  test("the first release of a new image creates its tag", async () => {
    const release = published();
    expect(await release.latest()).toEqual({ knowledge: "create", server: "move" });
    expect(release.calls).toEqual(FIRST);
    expect(named(release)).toEqual(RELEASED);
  });

  test("a prerelease of the new image before it does not count, and creates no tag itself", async () => {
    const candidate = published({ version: "1.2.3-rc.1" });
    expect(await candidate.latest()).toEqual({ knowledge: "skip", server: "skip" });
    expect(candidate.calls).toEqual([]);
    expect(named(candidate)).toEqual([null, "an index of 1.2.2"]);
    const release = published();
    release.refs.set(`${KNOWLEDGE}:1.2.3-rc.1`, Buffer.from("the candidate"));
    release.refs.set(`${KNOWLEDGE}:sha256-${"a".repeat(64)}`, Buffer.from("a signature"));
    expect(await release.latest()).toEqual({ knowledge: "create", server: "move" });
  });

  test.each([
    ...FIRST.map((_, index) => ({ at: index + 1, commands: FIRST })),
    ...LATER.map((_, index) => ({ at: index + 1, commands: LATER, knowledge: "1.2.2" })),
  ])(
    "after a failure at command $at the job can be run again alone (before: $knowledge)",
    async ({ at, commands, knowledge }) => {
      for (const when of ["before", "after"]) {
        const release = published({ knowledge });
        release.fail = { at, when };
        const failed = release.latest();
        // The first inspect of a tag that is not there may fail in any way: the registry is asked itself.
        if (commands[at - 1] === FIRST[1] && commands === FIRST) {
          expect(await failed).toEqual({ knowledge: "create", server: "move" });
          continue;
        }
        await expect(failed).rejects.toThrow("injected failure");
        const done = (call) =>
          at > commands.indexOf(call) + 1 ||
          (at === commands.indexOf(call) + 1 && when === "after");
        const moves = commands.filter((call) => call.includes("create"));
        expect(named(release).map((bytes, index) => bytes === RELEASED[index])).toEqual(
          moves.map(done),
        );
        release.fail = null;
        const steps = await release.latest();
        expect(Object.values(steps).map((step) => step === "stay")).toEqual(moves.map(done));
        expect(named(release)).toEqual(RELEASED);
      }
    },
  );

  test("one image that must not move keeps both where they are", async () => {
    const without = (release, ...references) => {
      for (const reference of references) release.refs.delete(reference);
      return release;
    };
    const with_ = (release, tag) => {
      release.refs.set(`${KNOWLEDGE}:${tag}`, Buffer.from("another release"));
      return release;
    };
    const unreachable = published();
    unreachable.answer = () => ({ status: 503, body: {} });
    const there = published({ knowledge: "1.2.2" });
    there.fail = { at: 2, when: "before" };
    for (const [release, message] of [
      [published({ knowledge: "1.3.0" }), /repo-knowledge: .*names 1\.3\.0, above 1\.2\.3/],
      [published({ knowledge: "1.2.2", latest: "1.3.0" }), /names 1\.3\.0, above 1\.2\.3/],
      [published({ latest: "1.3.0" }), /names 1\.3\.0, above 1\.2\.3/],
      [published({ knowledge: "unknown" }), /unknown/],
      [without(published(), `${NAME}:latest`), /manifest unknown/],
      // It has no latest, but this is not its first stable version: somebody has to look.
      [with_(published(), "1.2.2"), /not its only stable version/],
      [with_(published(), "1.3.0"), /not its only stable version/],
      [without(published(), `${KNOWLEDGE}:1.2.3`), /not its only stable version \(none\)/],
      // No clear answer is no absence.
      [unreachable, /absence is unverified \(HTTP 503\)/],
      [there, /has a tag latest already/],
    ]) {
      const before = named(release);
      await expect(release.latest()).rejects.toThrow(message);
      expect(named(release)).toEqual(before);
      expect(release.calls.some((call) => call.includes("create"))).toBe(false);
    }
  });

  test("a damaged move of the other image stops before the server's", async () => {
    const release = published({ knowledge: "1.2.3" });
    await expect(release.latest()).rejects.toThrow(/not the signed/);
    expect(named(release)[1]).toBe("an index of 1.2.2");
  });
});

describe("the rehearsal", () => {
  const local = `${LOCAL}/fixture/repo`;

  test("with a second image it is stopped before the last version tag, run again, and creates latest", async () => {
    const dry = world({ images: TWO, publish: false });
    await dry.rehearse();
    const tasks = dry.calls.flatMap((call) =>
      call[1] === "create" ? [call[8].replace("c4visual.release.task=publication-", "")] : [],
    );
    const both = ["copy-knowledge", "copy", "tag-knowledge"];
    expect(tasks).toEqual([...both, ...both, "tag"]);
    const moved = dry.calls.flatMap((call) =>
      call.includes("--tag") ? [call.at(-2).replace(`${LOCAL}/fixture/`, "")] : [],
    );
    // The first release, then a later one; the refusals write nothing.
    const each = ["repo-knowledge:latest", "repo:latest"];
    expect(moved).toEqual([...each, ...each]);
    expect(dry.log[0]).toMatch(/version tags: absent, absent/);
    expect(dry.log[1]).toMatch(/stopped before the server's version tag/);
    expect(dry.log[2]).toMatch(/version tags: same, absent/);
    expect(dry.refs.get(`${local}:1.2.3`)).toEqual(INDEX);
    expect(dry.refs.get(`${local}-knowledge:1.2.3`)).toEqual(KNOWLEDGE_INDEX);
    expect(JSON.stringify(dry.calls)).not.toMatch(/ghcr\.io|fictional-token/);
    expect(dry.calls.every(([command]) => command === "docker")).toBe(true);
  });

  test("with a second image a prerelease creates no latest", async () => {
    const dry = world({ images: TWO, publish: false, version: "1.2.3-rc.1" });
    await dry.rehearse();
    expect(dry.refs.has(`${local}-knowledge:latest`)).toBe(false);
    expect(dry.log.at(-1)).toMatch(/latest stayed/);
  });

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
    expect(dry.log.join("\n")).toMatch(/version tags: absent;.*\n.*release is left out\n.*refused/);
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
      tag: "1.2.3",
      rehearsal: true,
      images: [{ id: "server", name: "127.0.0.1:32768/fixture/repo" }],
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
    for (const reference of [`${LOCAL}/fixture/repo:1.2.3`, `${NAME}:1.2.4`, undefined])
      expect(() =>
        publicationTarget({ images: [{ id: "server", reference }], imageTag: "1.2.3" }),
      ).toThrow(/ghcr\.io/);
    // The server's image last, every other one named after it, each once.
    const server = { id: "server", reference: `${NAME}:1.2.3` };
    const knowledge = { id: "knowledge", reference: `${KNOWLEDGE}:1.2.3` };
    expect(publicationTarget({ images: [knowledge, server], imageTag: "1.2.3" }).images).toEqual([
      { id: "knowledge", name: KNOWLEDGE },
      { id: "server", name: NAME },
    ]);
    for (const images of [
      undefined,
      [],
      [knowledge],
      [server, knowledge],
      [knowledge, knowledge, server],
      [{ ...knowledge, reference: "ghcr.io/other/repo-knowledge:1.2.3" }, server],
      [{ ...knowledge, id: "other" }, server],
    ])
      expect(() => publicationTarget({ images, imageTag: "1.2.3" })).toThrow();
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
    await expect(early.rehearse()).rejects.toThrow(/version tags same, expected absent/);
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
