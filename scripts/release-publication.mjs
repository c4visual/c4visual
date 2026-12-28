// Publication target checks only. Manual rehearsals never call these authenticated probes.
// Absence needs protocol-defined not-found replies plus the final authenticated draft listing.
import { createHash } from "node:crypto";

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const IMAGE_TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
export const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");
// GitHub's release list has no field filter: every entry carries its notes and each asset with its
// uploader, some 30 KB per release. Ten per page keeps a page far below the size bound below, and
// 1,000 pages cover 10,000 releases.
const RELEASES_PER_PAGE = 10;
const RELEASE_PAGES = 1000;
const MAX_RESPONSE_CHARS = 4 * 1024 * 1024;
/** Only `major.minor.patch` moves `latest`: a suffix is a prerelease or build metadata. */
export const STABLE_VERSION = /^\d+\.\d+\.\d+$/;
/** The registry's list of an image's tags, in one page. */
export const TAGS_PATH = "tags/list?n=1000";

export function assertGitHubReleaseAbsent({ status, body }) {
  if (
    status === 404 &&
    body?.message === "Not Found" &&
    (body.status === undefined || body.status === "404")
  )
    return;
  if (status === 200)
    throw new Error("GitHub release already exists; never replace a released version");
  throw new Error(`GitHub release absence is unverified (HTTP ${status}); publication refused`);
}

export function assertRegistryVersionAbsent({ status, body }) {
  const notFound = new Set(["MANIFEST_UNKNOWN", "NAME_UNKNOWN"]);
  if (
    status === 404 &&
    Array.isArray(body?.errors) &&
    body.errors.length > 0 &&
    body.errors.every(
      (error) =>
        notFound.has(error.code) && typeof error.message === "string" && error.message.length > 0,
    )
  )
    return;
  if (status === 200)
    throw new Error("Registry version tag already exists; never replace a published image");
  throw new Error(`Registry version absence is unverified (HTTP ${status}); publication refused`);
}

/**
 * The version tag may be absent, or name exactly this run's index, which a run that failed after it left
 * there: a re-run then writes the same bytes again. Every other tag is refused. Answers `absent` or `same`.
 */
export function assertRegistryVersionFree(reply, digest) {
  if (reply.status === 200 && reply.digest === digest && /^sha256:[a-f0-9]{64}$/.test(digest))
    return "same";
  assertRegistryVersionAbsent(reply);
  return "absent";
}

/**
 * An image gets its first `latest` with its first stable release and at no other time: the registry says
 * that there is no `latest`, and `version` is the only stable version among the image's tags.
 */
export function assertFirstStableVersion({ latest, tags }, version) {
  if (latest.status === 200) throw new Error("The image has a tag latest already");
  assertRegistryVersionAbsent(latest);
  if (tags.status !== 200 || !Array.isArray(tags.body?.tags) || tags.link)
    throw new Error("The image's versions are not fully listed");
  const stable = tags.body.tags.filter((tag) => STABLE_VERSION.test(tag));
  if (stable.length !== 1 || stable[0] !== version)
    throw new Error(
      `The image has no tag latest, but ${version} is not its only stable version (${stable.join(", ") || "none"})`,
    );
}

function validate(repo, token) {
  if (
    !REPOSITORY.test(repo ?? "") ||
    repo.split("/").some((part) => part === "." || part === "..") ||
    typeof token !== "string" ||
    token.length === 0
  )
    throw new Error("Publication probes require the intended repository and job token");
}

async function reply(fetcher, url, headers) {
  let tooLarge = false;
  try {
    const response = await fetcher(url, {
      method: "GET",
      redirect: "error",
      headers,
      signal: AbortSignal.timeout(30_000),
    });
    const type = response.headers.get("content-type") ?? "";
    if (!/^application\/(?:json|[a-z0-9.+-]+\+json)(?:\s*;|$)/i.test(type))
      throw new Error("not JSON");
    const bytes = Buffer.from(await response.arrayBuffer());
    const text = bytes.toString();
    if (text.length > MAX_RESPONSE_CHARS) {
      tooLarge = true;
      throw new Error("response too large");
    }
    return {
      status: response.status,
      body: JSON.parse(text),
      link: response.headers.get("link"),
      digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    };
  } catch {
    // Never attach a request/credential or remote response body to an error/log.
    if (tooLarge)
      throw new Error(
        `Publication target probe failed: response larger than ${MAX_RESPONSE_CHARS} characters`,
      );
    throw new Error("Publication target probe failed: network, redirect or malformed response");
  }
}

export async function requireNoGitHubRelease(
  repo,
  tag,
  token,
  fetcher = fetch,
  { includeDrafts = false } = {},
) {
  validate(repo, token);
  if (typeof tag !== "string" || !tag.startsWith("v") || tag.includes("/"))
    throw new Error("Invalid release tag");
  const result = await reply(
    fetcher,
    `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2026-03-10",
    },
  );
  assertGitHubReleaseAbsent(result);
  if (!includeDrafts) return { githubReleaseAbsent: true };
  // The tag endpoint only finds published releases. Only the isolated contents:write
  // publisher enables this authenticated listing, so pending drafts are visible too.
  // Query fixed page URLs through an explicit empty page, even after a short page;
  // never follow a server-provided URL or infer absence from a failed command.
  const ids = new Set();
  for (let page = 1; page <= RELEASE_PAGES; page++) {
    const url = `https://api.github.com/repos/${repo}/releases?per_page=${RELEASES_PER_PAGE}&page=${page}`;
    const listed = await reply(fetcher, url, {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2026-03-10",
    });
    if (
      listed.status !== 200 ||
      !Array.isArray(listed.body) ||
      listed.body.length > RELEASES_PER_PAGE
    )
      throw new Error("Draft release listing is unverified; publication refused");
    if (listed.link) {
      for (const link of listed.link.split(",")) {
        const match = /^\s*<([^>]+)>;\s*rel="(next|prev|first|last)"\s*$/.exec(link);
        if (!match) throw new Error("Release pagination is unverified; publication refused");
        let target;
        try {
          target = new URL(match[1]);
        } catch {
          throw new Error("Release pagination is malformed; publication refused");
        }
        if (
          target.origin !== "https://api.github.com" ||
          // GitHub writes its links with the repository's numeric id (`/repositories/<id>/…`).
          (target.pathname !== `/repos/${repo}/releases` &&
            !/^\/repositories\/[1-9][0-9]*\/releases$/.test(target.pathname)) ||
          target.searchParams.get("per_page") !== String(RELEASES_PER_PAGE) ||
          !/^[1-9][0-9]*$/.test(target.searchParams.get("page") ?? "") ||
          (match[2] === "next" &&
            (listed.body.length === 0 || Number(target.searchParams.get("page")) !== page + 1))
        )
          throw new Error("Release pagination is unverified; publication refused");
      }
    }
    for (const release of listed.body) {
      if (
        !Number.isSafeInteger(release?.id) ||
        release.id <= 0 ||
        typeof release.tag_name !== "string" ||
        release.tag_name.length === 0 ||
        typeof release.draft !== "boolean" ||
        typeof release.prerelease !== "boolean"
      )
        throw new Error("Draft release listing is malformed; publication refused");
      if (ids.has(release.id))
        throw new Error("Release pagination repeated an entry; publication refused");
      ids.add(release.id);
      if (release.tag_name === tag)
        throw new Error("GitHub release already exists, including drafts; never replace it");
    }
    if (listed.body.length === 0) return { githubReleaseAbsent: true, draftsChecked: true };
  }
  throw new Error("Release pagination is incomplete; publication refused");
}

/** An authenticated reader of one image on ghcr.io: `read("manifests/<tag>")`. */
async function registryReader(repo, actor, token, fetcher) {
  validate(repo, token);
  if (!/^[A-Za-z0-9_.-]+(?:\[bot\])?$/.test(actor ?? "")) throw new Error("Invalid registry actor");
  const image = repo.toLowerCase();
  // Fixed trusted GHCR origin, scoped only to this repository. No challenge/redirect can send
  // the job credential to an arbitrary realm. The opaque token is never logged or persisted.
  const authUrl = new URL("https://ghcr.io/token");
  authUrl.searchParams.set("service", "ghcr.io");
  authUrl.searchParams.set("scope", `repository:${image}:pull,push`);
  const auth = await reply(fetcher, authUrl.toString(), {
    authorization: `Basic ${Buffer.from(`${actor}:${token}`).toString("base64")}`,
  });
  const registryToken = auth.body?.token ?? auth.body?.access_token;
  if (
    auth.status !== 200 ||
    typeof registryToken !== "string" ||
    registryToken.length === 0 ||
    registryToken.length > 64 * 1024 ||
    (auth.body.token !== undefined &&
      auth.body.access_token !== undefined &&
      auth.body.token !== auth.body.access_token)
  )
    throw new Error("Registry authorization failed; absence is not established");
  return (path) =>
    reply(fetcher, `https://ghcr.io/v2/${image}/${path}`, {
      accept: path.startsWith("manifests/") ? MANIFEST_TYPES : "application/json",
      authorization: `Bearer ${registryToken}`,
    });
}

/** Refuses a version tag that exists, unless it names `digest`, the index this run publishes. */
export async function requireFreeRegistryVersion(
  { repo, imageTag, digest },
  actor,
  token,
  fetcher = fetch,
) {
  if (!IMAGE_TAG.test(imageTag ?? "")) throw new Error("Invalid registry version");
  const read = await registryReader(repo, actor, token, fetcher);
  return assertRegistryVersionFree(await read(`manifests/${imageTag}`), digest);
}

/** Refuses unless `version` is the first stable one of an image without `latest`. */
export async function requireFirstStableVersion({ repo, version }, actor, token, fetcher = fetch) {
  const read = await registryReader(repo, actor, token, fetcher);
  const latest = await read("manifests/latest");
  const tags = await read(TAGS_PATH);
  assertFirstStableVersion({ latest, tags }, version);
}
