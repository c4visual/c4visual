import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  extensionPublication,
  githubIdToken,
  MARKETPLACE_AUDIENCE,
  marketplaceCredential,
  marketplacePlan,
  publishExtension,
  publishToMarketplace,
} from "./publish-extension.mjs";

/** A fetch that answers from `routes` (`"METHOD url"` → `[status, body]`) and records the calls. */
function fakeFetch(routes) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const key = `${init.method ?? "GET"} ${url}`;
    calls.push({ key, init });
    const route = Object.entries(routes).find(([pattern]) => key.startsWith(pattern));
    if (!route) throw new Error(`unexpected request ${key}`);
    const [status, body] = typeof route[1] === "function" ? route[1](init) : route[1];
    return new Response(typeof body === "string" ? body : JSON.stringify(body ?? ""), { status });
  };
  return { fetcher, calls };
}

const OIDC = {
  ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.actions.example/id?api-version=2.0",
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request-token",
};
const vsix = new Uint8Array([80, 75, 3, 4]);
const target = { vsix, publisher: "c4visual", name: "c4visual-vscode", version: "1.2.3" };
const gallery = "https://marketplace.visualstudio.com/_apis/gallery";
const extensionUrl = `${gallery}/publishers/c4visual/extensions/c4visual-vscode`;

describe("which releases publish the extension", () => {
  test("only a stable major.minor.patch version, never a prerelease or build metadata", () => {
    expect(extensionPublication({ version: "1.2.3", prerelease: false })).toEqual({
      publish: true,
    });
    for (const [version, prerelease] of [
      ["0.9.0-rc.1", true],
      ["1.2.3+001", false],
      ["1.2.3-rc.1+build.1", true],
      ["01.2.3", false],
      [undefined, false],
    ])
      expect(extensionPublication({ version, prerelease }).publish, version).toBe(false);
  });

  test("without the repository variable the Marketplace is skipped with a notice naming it", () => {
    expect(marketplacePlan({})).toMatchObject({
      action: "skip",
      notice: expect.stringContaining("VSCODE_MARKETPLACE"),
    });
    expect(marketplacePlan({ VSCODE_MARKETPLACE: "yes" }).action).toBe("skip");
    expect(marketplacePlan({ VSCODE_MARKETPLACE: "trusted-publishing" })).toEqual({
      action: "publish",
    });
  });
});

describe("the Marketplace", () => {
  test("trusted publishing exchanges the workflow's OIDC token for the publisher's credential", async () => {
    const { fetcher, calls } = fakeFetch({
      "GET https://token.actions.example/id": [200, { value: "id-token" }],
      [`POST ${gallery}/token?api-version=7.2-preview.1`]: [200, { credential: "short-lived" }],
    });
    expect(await marketplaceCredential("c4visual", OIDC, fetcher)).toBe("short-lived");
    const audience = new URL(calls[0].key.slice(4)).searchParams.get("audience");
    expect(audience).toBe(MARKETPLACE_AUDIENCE);
    expect(calls[0].init.headers.Authorization).toBe("Bearer request-token");
    expect(calls[1].init.headers.Authorization).toBe("FederatedToken id-token");
    expect(JSON.parse(calls[1].init.body)).toEqual({ publisherName: "c4visual" });
  });

  test("without id-token: write or with a refused exchange it fails, naming why", async () => {
    await expect(githubIdToken("x", {}, fakeFetch({}).fetcher)).rejects.toThrow(/id-token: write/);
    const { fetcher } = fakeFetch({
      "GET https://token.actions.example/id": [200, { value: "id-token" }],
      [`POST ${gallery}/token`]: [403, { message: "No trusted publishing policy matches" }],
    });
    await expect(marketplaceCredential("c4visual", OIDC, fetcher)).rejects.toThrow(
      /HTTP 403: No trusted publishing policy/,
    );
  });

  test("the first publication creates the extension with the .vsix as the body", async () => {
    const { fetcher, calls } = fakeFetch({
      [`GET ${extensionUrl}?flags=1`]: [404, { message: "not found" }],
      [`POST ${gallery}/extensions`]: [200, { extensionName: "c4visual-vscode" }],
    });
    expect(await publishToMarketplace({ ...target, credential: "cred" }, fetcher)).toBe(
      "published",
    );
    const upload = calls[1].init;
    expect(upload.body).toBe(vsix);
    expect(upload.headers["Content-Type"]).toBe("application/octet-stream");
    expect(upload.headers.Authorization).toBe(
      `Basic ${Buffer.from("OAuth:cred").toString("base64")}`,
    );
    expect(upload.headers.Accept).toBe("application/json;api-version=7.2-preview.2");
  });

  test("a later version is added; a version it has, or a 409, is a success", async () => {
    const add = fakeFetch({
      [`GET ${extensionUrl}?flags=1`]: [200, { versions: [{ version: "1.2.2" }] }],
      [`PUT ${extensionUrl}`]: [200, {}],
    });
    expect(await publishToMarketplace({ ...target, credential: "c" }, add.fetcher)).toBe(
      "published",
    );
    expect(add.calls.map((call) => call.key.split("?")[0])).toEqual([
      `GET ${extensionUrl}`,
      `PUT ${extensionUrl}`,
    ]);
    const has = fakeFetch({
      [`GET ${extensionUrl}?flags=1`]: [200, { versions: [{ version: "1.2.3" }] }],
    });
    expect(await publishToMarketplace({ ...target, credential: "c" }, has.fetcher)).toBe(
      "already published",
    );
    expect(has.calls).toHaveLength(1);
    const raced = fakeFetch({
      [`GET ${extensionUrl}?flags=1`]: [200, { versions: [] }],
      [`PUT ${extensionUrl}`]: [409, { message: "exists" }],
    });
    expect(await publishToMarketplace({ ...target, credential: "c" }, raced.fetcher)).toBe(
      "already published",
    );
  });

  test("any other answer fails", async () => {
    for (const routes of [
      { [`GET ${extensionUrl}?flags=1`]: [401, "Unauthorized"] },
      {
        [`GET ${extensionUrl}?flags=1`]: [404, {}],
        [`POST ${gallery}/extensions`]: [400, { message: "Invalid manifest" }],
      },
    ])
      await expect(
        publishToMarketplace({ ...target, credential: "c" }, fakeFetch(routes).fetcher),
      ).rejects.toThrow(/HTTP 40[01]/);
  });
});

describe("the release job's run", () => {
  let dir;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function release(metadata) {
    dir = mkdtempSync(join(tmpdir(), "c4visual-publish-extension-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "assets", "BUILD-METADATA.json"), JSON.stringify(metadata));
    writeFileSync(join(dir, "assets", `c4visual-vscode-${metadata.version}.vsix`), vsix);
    return dir;
  }
  const manifest = { name: "c4visual-vscode", publisher: "c4visual", version: "1.2.3" };

  const ENABLED = { ...OIDC, VSCODE_MARKETPLACE: "trusted-publishing" };
  const stable = { publish: true, version: "1.2.3", prerelease: false };

  test("a prerelease publishes nowhere and says so", async () => {
    const log = [];
    const result = await publishExtension({
      releaseDir: release({ publish: true, version: "1.2.3-rc.1", prerelease: true }),
      manifest,
      environment: ENABLED,
      fetcher: fakeFetch({}).fetcher,
      log: (line) => log.push(line),
    });
    expect(result.failed).toBe(false);
    expect(log).toEqual([expect.stringMatching(/^::notice .*1\.2\.3-rc\.1 is not a stable/)]);
  });

  test("a dry run's metadata never publishes", async () => {
    await expect(
      publishExtension({
        releaseDir: release({ publish: false, version: "1.2.3" }),
        manifest,
        environment: ENABLED,
        fetcher: fakeFetch({}).fetcher,
        log: () => {},
      }),
    ).rejects.toThrow(/tag publication/);
  });

  test("without the variable it only says what is missing, and sends nothing", async () => {
    const log = [];
    const { fetcher, calls } = fakeFetch({});
    const result = await publishExtension({
      releaseDir: release(stable),
      manifest,
      environment: OIDC,
      fetcher,
      log: (line) => log.push(line),
    });
    expect(result.failed).toBe(false);
    expect(calls).toEqual([]);
    expect(log).toEqual([expect.stringMatching(/^::notice .*VSCODE_MARKETPLACE/)]);
  });

  test("publishes with the masked credential; a failure is an error that fails the job", async () => {
    const routes = {
      "GET https://token.actions.example/id": [200, { value: "id-token" }],
      [`POST ${gallery}/token`]: [200, { credential: "short-lived" }],
      [`GET ${extensionUrl}?flags=1`]: [200, { versions: [] }],
    };
    const log = [];
    const ok = await publishExtension({
      releaseDir: release(stable),
      manifest,
      environment: ENABLED,
      fetcher: fakeFetch({ ...routes, [`PUT ${extensionUrl}`]: [200, {}] }).fetcher,
      log: (line) => log.push(line),
    });
    expect(ok.failed).toBe(false);
    expect(log).toEqual([
      "::add-mask::short-lived",
      "Visual Studio Marketplace: c4visual.c4visual-vscode 1.2.3 published",
    ]);
    rmSync(dir, { recursive: true, force: true });
    const failed = [];
    const broken = await publishExtension({
      releaseDir: release(stable),
      manifest,
      environment: ENABLED,
      fetcher: fakeFetch({ ...routes, [`PUT ${extensionUrl}`]: [503, "unavailable"] }).fetcher,
      log: (line) => failed.push(line),
    });
    expect(broken.failed).toBe(true);
    expect(failed.at(-1)).toMatch(/^::error title=VS Code extension .*HTTP 503/);
  });

  test("refuses a .vsix of another version than the release", async () => {
    await expect(
      publishExtension({
        releaseDir: release(stable),
        manifest: { ...manifest, version: "1.2.4" },
        environment: ENABLED,
        fetcher: fakeFetch({}).fetcher,
        log: () => {},
      }),
    ).rejects.toThrow(/1\.2\.4/);
  });
});
