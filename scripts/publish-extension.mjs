// Publishes the release's VS Code extension on the Visual Studio Marketplace (ADR-0047). Only
// release.yml's `extension` job runs it, after the publisher created the GitHub release; a manual
// dry run never reaches it. No registry tool: the upload is plain HTTPS requests with Node's fetch,
// so `@vscode/vsce` (whose `@vscode/vsce-sign` is proprietary, ADR-0014) is never installed. It is
// idempotent: a version the Marketplace already has is a success, so the job can be re-run alone.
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
/** The value of the repository variable `VSCODE_MARKETPLACE` that turns the publication on. */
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
 * Whether the job publishes, from its environment: `publish` once the repository variable
 * `VSCODE_MARKETPLACE` is `trusted-publishing` (the owner set up the publisher and its Trusted
 * Publishing policy), else `skip` with the notice that names the missing variable.
 */
export function marketplacePlan(environment) {
  if (environment.VSCODE_MARKETPLACE === TRUSTED_PUBLISHING) return { action: "publish" };
  return {
    action: "skip",
    notice: `Visual Studio Marketplace skipped: the repository variable VSCODE_MARKETPLACE is not "${TRUSTED_PUBLISHING}" (docs/process/release.md)`,
  };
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
 * Publishes `<releaseDir>/assets/c4visual-vscode-<version>.vsix` of the publisher's artifact
 * `release-publication` (the bytes the signed `SHA256SUMS` covers, with their
 * `BUILD-METADATA.json`) on the Marketplace, or logs the notice why it does not. Returns
 * `{ failed }`: whether the upload failed, so that the job fails.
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
    return { failed: false };
  }
  if (manifest.version !== metadata.version)
    throw new Error(
      `apps/vscode/package.json is ${manifest.version}, the release ${metadata.version}`,
    );
  const plan = marketplacePlan(environment);
  if (plan.action === "skip") {
    log(`::notice title=VS Code extension::${plan.notice}`);
    return { failed: false };
  }
  const vsix = readFileSync(
    join(releaseDir, "assets", `${manifest.name}-${metadata.version}.vsix`),
  );
  const target = {
    vsix,
    publisher: manifest.publisher,
    name: manifest.name,
    version: metadata.version,
  };
  try {
    const credential = await marketplaceCredential(target.publisher, environment, fetcher);
    // The short-lived credential comes from no secret: mask it in the log before anything else.
    log(`::add-mask::${credential}`);
    const result = await publishToMarketplace({ ...target, credential }, fetcher);
    log(
      `Visual Studio Marketplace: ${target.publisher}.${target.name} ${target.version} ${result}`,
    );
    return { failed: false };
  } catch (error) {
    log(`::error title=VS Code extension (Visual Studio Marketplace)::${error.message}`);
    return { failed: true };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(readFileSync(join(ROOT, "apps/vscode/package.json"), "utf8"));
  publishExtension({
    releaseDir: resolve(ROOT, process.argv[2] ?? "release"),
    manifest,
    environment: process.env,
  }).then(
    ({ failed }) => {
      if (failed) process.exitCode = 1;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
