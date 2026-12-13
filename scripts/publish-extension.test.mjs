import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  extensionPublication,
  githubIdToken,
  MARKETPLACE_AUDIENCE,
  marketplaceCredential,
  openVsxToken,
  publishExtension,
  publishToMarketplace,
  publishToOpenVsx,
  registryPlan,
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

  test("a registry without its setting is skipped with a notice that names the setting", () => {
    expect(registryPlan("marketplace", {})).toMatchObject({
      action: "skip",
      notice: expect.stringContaining("VSCODE_MARKETPLACE"),
    });
    expect(registryPlan("marketplace", { VSCODE_MARKETPLACE: "yes" }).action).toBe("skip");
    expect(registryPlan("marketplace", { VSCODE_MARKETPLACE: "trusted-publishing" })).toEqual({
      action: "publish",
      credential: "trusted-publishing",
    });
    expect(registryPlan("open-vsx", { OVSX_PAT: "" })).toMatchObject({
      action: "skip",
      notice: expect.stringMatching(/OVSX_PAT.*OPEN_VSX/),
    });
    expect(registryPlan("open-vsx", { OVSX_PAT: "pat" }).credential).toBe("token");
    expect(registryPlan("open-vsx", { OPEN_VSX: "trusted-publishing" }).credential).toBe(
      "trusted-publishing",
    );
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

describe("Open VSX", () => {
  const ovsx = "https://open-vsx.org/api";
  const openTarget = { ...target, namespace: "c4visual" };

  test("the secret OVSX_PAT wins; otherwise trusted publishing with the registry's audience", async () => {
    expect(await openVsxToken(openTarget, { OVSX_PAT: "pat" }, fakeFetch({}).fetcher)).toBe("pat");
    const { fetcher, calls } = fakeFetch({
      [`GET ${ovsx}/version`]: [200, { trustedPublishingAudience: "https://open-vsx.org" }],
      "GET https://token.actions.example/id": [200, { value: "id-token" }],
      [`POST ${ovsx}/-/trusted-publishing/token`]: [200, { value: "issued" }],
    });
    expect(await openVsxToken(openTarget, OIDC, fetcher)).toBe("issued");
    expect(new URL(calls[1].key.slice(4)).searchParams.get("audience")).toBe(
      "https://open-vsx.org",
    );
    expect(JSON.parse(calls[2].init.body)).toEqual({
      namespace: "c4visual",
      extension: "c4visual-vscode",
      token: "id-token",
    });
    const refused = fakeFetch({
      [`GET ${ovsx}/version`]: [200, {}],
      "GET https://token.actions.example/id": [200, { value: "id-token" }],
      [`POST ${ovsx}/-/trusted-publishing/token`]: [200, { error: "No trusted publisher" }],
    });
    await expect(openVsxToken(openTarget, OIDC, refused.fetcher)).rejects.toThrow(
      /No trusted publisher/,
    );
  });

  test("uploads with the token as a bearer header; a version it has is a success", async () => {
    const { fetcher, calls } = fakeFetch({
      [`GET ${ovsx}/c4visual/c4visual-vscode/1.2.3`]: [404, { error: "not found" }],
      [`POST ${ovsx}/-/publish`]: [201, { name: "c4visual-vscode" }],
    });
    expect(await publishToOpenVsx({ ...openTarget, token: "t" }, fetcher)).toBe("published");
    expect(calls[1].init.headers.Authorization).toBe("Bearer t");
    expect(calls[1].init.body).toBe(vsix);
    expect(calls[1].key).not.toContain("token=");
    const has = fakeFetch({ [`GET ${ovsx}/c4visual/c4visual-vscode/1.2.3`]: [200, {}] });
    expect(await publishToOpenVsx({ ...openTarget, token: "t" }, has.fetcher)).toBe(
      "already published",
    );
    const raced = fakeFetch({
      [`GET ${ovsx}/c4visual/c4visual-vscode/1.2.3`]: [404, {}],
      [`POST ${ovsx}/-/publish`]: [
        400,
        { error: "Extension c4visual.c4visual-vscode 1.2.3 is already published." },
      ],
    });
    expect(await publishToOpenVsx({ ...openTarget, token: "t" }, raced.fetcher)).toBe(
      "already published",
    );
    const refused = fakeFetch({
      [`GET ${ovsx}/c4visual/c4visual-vscode/1.2.3`]: [404, {}],
      [`POST ${ovsx}/-/publish`]: [403, { error: "Insufficient access rights" }],
    });
    await expect(publishToOpenVsx({ ...openTarget, token: "t" }, refused.fetcher)).rejects.toThrow(
      /HTTP 403: Insufficient/,
    );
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

  test("a prerelease publishes nowhere and says so", async () => {
    const log = [];
    const result = await publishExtension({
      releaseDir: release({ publish: true, version: "1.2.3-rc.1", prerelease: true }),
      manifest,
      environment: { OVSX_PAT: "pat", VSCODE_MARKETPLACE: "trusted-publishing" },
      fetcher: fakeFetch({}).fetcher,
      log: (line) => log.push(line),
    });
    expect(result.failed).toEqual([]);
    expect(log).toEqual([expect.stringMatching(/^::notice .*1\.2\.3-rc\.1 is not a stable/)]);
  });

  test("a dry run's metadata never publishes", async () => {
    await expect(
      publishExtension({
        releaseDir: release({ publish: false, version: "1.2.3" }),
        manifest,
        environment: {},
        fetcher: fakeFetch({}).fetcher,
        log: () => {},
      }),
    ).rejects.toThrow(/tag publication/);
  });

  test("skips a registry without its setting, keeps going after a failure, masks credentials", async () => {
    const log = [];
    const { fetcher } = fakeFetch({
      "GET https://open-vsx.org/api/c4visual/c4visual-vscode/1.2.3": [404, {}],
      "POST https://open-vsx.org/api/-/publish": [503, "unavailable"],
    });
    const result = await publishExtension({
      releaseDir: release({ publish: true, version: "1.2.3", prerelease: false }),
      manifest,
      environment: { OVSX_PAT: "pat" },
      fetcher,
      log: (line) => log.push(line),
    });
    expect(result.failed).toEqual(["open-vsx"]);
    expect(log).toEqual([
      expect.stringMatching(/^::notice .*VSCODE_MARKETPLACE/),
      "::add-mask::pat",
      expect.stringMatching(/^::error title=VS Code extension \(open-vsx\)::.*HTTP 503/),
    ]);
  });

  test("refuses a .vsix of another version than the release", async () => {
    await expect(
      publishExtension({
        releaseDir: release({ publish: true, version: "1.2.3", prerelease: false }),
        manifest: { ...manifest, version: "1.2.4" },
        environment: {},
        fetcher: fakeFetch({}).fetcher,
        log: () => {},
      }),
    ).rejects.toThrow(/1\.2\.4/);
  });
});
