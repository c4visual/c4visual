// Publishes the release's VS Code extension on the Visual Studio Marketplace and on Open VSX
// (ADR-0047). Only release.yml's `extension` job runs it, after the publisher created the GitHub
// release; a manual dry run never reaches it. No registry tool: both uploads are plain HTTPS
// requests with Node's fetch, so neither `@vscode/vsce` (whose `@vscode/vsce-sign` is proprietary,
// ADR-0014) nor `ovsx` is installed. Every step is idempotent: a version a registry already has is
// a success, so the job can be re-run alone.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

export const MARKETPLACE_URL = "https://marketplace.visualstudio.com";
/** The audience Marketplace Trusted Publishing expects in the workflow's OIDC token. */
export const MARKETPLACE_AUDIENCE = "marketplace.visualstudio.com";
/** The gallery API version of the extension routes (`azure-devops-extension-api`'s client). */
const GALLERY_API = "7.2-preview.2";
/** `ExtensionQueryFlags.IncludeVersions`. */
const INCLUDE_VERSIONS = 1;
export const OPEN_VSX_URL = "https://open-vsx.org";
/** The repository variable value that turns trusted publishing on for a registry. */
export const TRUSTED_PUBLISHING = "trusted-publishing";
/** Each request's limit: an upload of about 2 MB, a registry that stops answering fails the job. */
const TIMEOUT_MS = 120_000;
/** Only `major.minor.patch`: the Marketplace takes no other version, and a suffix is a prerelease. */
const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * Whether a release publishes its extension: only a stable `major.minor.patch` version. A
 * prerelease (`0.9.0-rc.1`) or a version with build metadata stays a GitHub release asset, so a
 * registry never offers it as the current version (the Marketplace refuses such versions anyway).
 */
export function extensionPublication({ version, prerelease }) {
  if (typeof version !== "string" || !STABLE_VERSION.test(version) || prerelease)
    return {
      publish: false,
      reason: `${version} is not a stable major.minor.patch version; its .vsix stays on the GitHub release`,
    };
  return { publish: true };
}

/**
 * What a registry step does with the job's environment: `publish` with how it signs in, or
 * `skip` with the notice that says which setting is missing.
 */
export function registryPlan(registry, environment) {
  if (registry === "marketplace") {
    if (environment.VSCODE_MARKETPLACE === TRUSTED_PUBLISHING)
      return { action: "publish", credential: "trusted-publishing" };
    return {
      action: "skip",
      notice: `Visual Studio Marketplace skipped: the repository variable VSCODE_MARKETPLACE is not "${TRUSTED_PUBLISHING}" (docs/process/release.md)`,
    };
  }
  if (registry === "open-vsx") {
    if (environment.OVSX_PAT) return { action: "publish", credential: "token" };
    if (environment.OPEN_VSX === TRUSTED_PUBLISHING)
      return { action: "publish", credential: "trusted-publishing" };
    return {
      action: "skip",
      notice: `Open VSX skipped: neither the secret OVSX_PAT nor the repository variable OPEN_VSX="${TRUSTED_PUBLISHING}" is set (docs/process/release.md)`,
    };
  }
  throw new Error(`Unknown registry ${registry}`);
}

async function request(fetcher, url, init = {}) {
  const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await response.text();
  let body = null;
  try {
    body = text === "" ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body, text };
}

function failure(operation, { status, body, text }) {
  const detail = body?.message ?? body?.error ?? text.slice(0, 300);
  return new Error(`${operation} failed with HTTP ${status}${detail ? `: ${detail}` : ""}`);
}

/** The workflow's OIDC ID token for `audience` (GitHub Actions, `id-token: write`). */
export async function githubIdToken(audience, environment, fetcher = fetch) {
  const url = environment.ACTIONS_ID_TOKEN_REQUEST_URL;
  const token = environment.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !token)
    throw new Error("No OIDC token source: the job needs `permissions: id-token: write`");
  const tokenUrl = new URL(url);
  tokenUrl.searchParams.set("audience", audience);
  const reply = await request(fetcher, tokenUrl, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
  });
  if (reply.status !== 200 || typeof reply.body?.value !== "string" || !reply.body.value)
    throw failure("The GitHub OIDC token request", reply);
  return reply.body.value;
}

/**
 * The Marketplace credential of Trusted Publishing: the workflow's OIDC token, exchanged for a
 * short-lived credential of the publisher (the request `vsce publish --oidc` sends).
 */
export async function marketplaceCredential(publisher, environment, fetcher = fetch) {
  const idToken = await githubIdToken(MARKETPLACE_AUDIENCE, environment, fetcher);
  const reply = await request(
    fetcher,
    `${MARKETPLACE_URL}/_apis/gallery/token?api-version=7.2-preview.1`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `FederatedToken ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ publisherName: publisher }),
    },
  );
  if (reply.status !== 200 || typeof reply.body?.credential !== "string" || !reply.body.credential)
    throw failure("The Marketplace trusted publishing exchange", reply);
  return reply.body.credential;
}

/**
 * Uploads the `.vsix` to the Marketplace, as `vsce publish` does through the gallery API: the
 * extension is looked up with its versions; a version it has is a success; otherwise the package
 * creates the extension (the first publication) or adds the version (a 409 means another run
 * added it meanwhile). Returns `"published"` or `"already published"`.
 */
export async function publishToMarketplace(
  { vsix, publisher, name, version, credential },
  fetcher = fetch,
) {
  const headers = {
    Accept: `application/json;api-version=${GALLERY_API}`,
    Authorization: `Basic ${Buffer.from(`OAuth:${credential}`).toString("base64")}`,
  };
  const extensionUrl = `${MARKETPLACE_URL}/_apis/gallery/publishers/${encodeURIComponent(publisher)}/extensions/${encodeURIComponent(name)}`;
  const found = await request(fetcher, `${extensionUrl}?flags=${INCLUDE_VERSIONS}`, { headers });
  if (found.status !== 200 && found.status !== 404)
    throw failure("The Marketplace extension lookup", found);
  const exists = found.status === 200;
  if (exists && (found.body?.versions ?? []).some((entry) => entry.version === version))
    return "already published";
  const upload = await request(
    fetcher,
    exists ? extensionUrl : `${MARKETPLACE_URL}/_apis/gallery/extensions`,
    {
      method: exists ? "PUT" : "POST",
      headers: { ...headers, "Content-Type": "application/octet-stream" },
      body: vsix,
    },
  );
  if (upload.status === 409) return "already published";
  if (upload.status < 200 || upload.status > 299) throw failure("The Marketplace upload", upload);
  return "published";
}

/**
 * The Open VSX access token: the secret `OVSX_PAT`, or a short-lived token from trusted
 * publishing (the workflow's OIDC token for the audience the registry names, as `ovsx publish
 * --trusted-publishing` asks).
 */
export async function openVsxToken({ namespace, name }, environment, fetcher = fetch) {
  if (environment.OVSX_PAT) return environment.OVSX_PAT;
  const about = await request(fetcher, `${OPEN_VSX_URL}/api/version`, {
    headers: { Accept: "application/json" },
  });
  const audience =
    about.status === 200 && typeof about.body?.trustedPublishingAudience === "string"
      ? about.body.trustedPublishingAudience
      : OPEN_VSX_URL;
  const idToken = await githubIdToken(audience, environment, fetcher);
  const reply = await request(fetcher, `${OPEN_VSX_URL}/api/-/trusted-publishing/token`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ namespace, extension: name, token: idToken }),
  });
  if (reply.status !== 200 || reply.body?.error || typeof reply.body?.value !== "string")
    throw failure("The Open VSX trusted publishing exchange", reply);
  return reply.body.value;
}

/**
 * Uploads the `.vsix` to Open VSX (`POST /api/-/publish`, the request of `ovsx publish`): a
 * version the registry already has, found before or refused as "already published", is a
 * success. Returns `"published"` or `"already published"`.
 */
export async function publishToOpenVsx({ vsix, namespace, name, version, token }, fetcher = fetch) {
  const path = [namespace, name, version].map(encodeURIComponent).join("/");
  const found = await request(fetcher, `${OPEN_VSX_URL}/api/${path}`, {
    headers: { Accept: "application/json" },
  });
  if (found.status === 200) return "already published";
  if (found.status !== 404) throw failure("The Open VSX version lookup", found);
  const upload = await request(fetcher, `${OPEN_VSX_URL}/api/-/publish`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
    },
    body: vsix,
  });
  if (upload.status >= 200 && upload.status <= 299 && !upload.body?.error) return "published";
  if (/is already published\.?$/.test(upload.body?.error ?? "")) return "already published";
  throw failure("The Open VSX upload", upload);
}

/**
 * Publishes `<releaseDir>/assets/c4visual-vscode-<version>.vsix` of the publisher's artifact
 * `release-publication` (the bytes the signed `SHA256SUMS` covers, with their
 * `BUILD-METADATA.json`) on each registry whose setting is there; a registry without it gets a notice. One
 * registry's failure does not stop the other; the job fails afterwards.
 */
export async function publishExtension({
  releaseDir,
  manifest,
  environment,
  fetcher = fetch,
  log = console.log,
}) {
  const metadata = JSON.parse(
    readFileSync(join(releaseDir, "assets", "BUILD-METADATA.json"), "utf8"),
  );
  if (!metadata.publish) throw new Error("Only a tag publication publishes the extension");
  const decision = extensionPublication(metadata);
  if (!decision.publish) {
    log(`::notice title=VS Code extension not published::${decision.reason}`);
    return { failed: [] };
  }
  if (manifest.version !== metadata.version)
    throw new Error(
      `apps/vscode/package.json is ${manifest.version}, the release ${metadata.version}`,
    );
  const vsix = readFileSync(
    join(releaseDir, "assets", `${manifest.name}-${metadata.version}.vsix`),
  );
  const target = {
    vsix,
    publisher: manifest.publisher,
    namespace: manifest.publisher,
    name: manifest.name,
    version: metadata.version,
  };
  // A credential that the job's secrets do not hold is masked in the log before anything else.
  const masked = (value) => {
    log(`::add-mask::${value}`);
    return value;
  };
  const steps = {
    marketplace: async () =>
      publishToMarketplace(
        {
          ...target,
          credential: masked(await marketplaceCredential(target.publisher, environment, fetcher)),
        },
        fetcher,
      ),
    "open-vsx": async () =>
      publishToOpenVsx(
        { ...target, token: masked(await openVsxToken(target, environment, fetcher)) },
        fetcher,
      ),
  };
  const failed = [];
  for (const [registry, step] of Object.entries(steps)) {
    const plan = registryPlan(registry, environment);
    if (plan.action === "skip") {
      log(`::notice title=VS Code extension::${plan.notice}`);
      continue;
    }
    try {
      const result = await step();
      log(`${registry}: ${target.publisher}.${target.name} ${target.version} ${result}`);
    } catch (error) {
      failed.push(registry);
      log(`::error title=VS Code extension (${registry})::${error.message}`);
    }
  }
  return { failed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(readFileSync(join(ROOT, "apps/vscode/package.json"), "utf8"));
  publishExtension({
    releaseDir: resolve(ROOT, process.argv[2] ?? "release"),
    manifest,
    environment: process.env,
  }).then(
    ({ failed }) => {
      if (failed.length > 0) process.exitCode = 1;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
