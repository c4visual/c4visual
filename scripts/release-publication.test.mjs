// All credentials and responses here are fictional; no test contacts GitHub or a registry.
import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import {
  assertGitHubReleaseAbsent,
  assertRegistryVersionAbsent,
  requireFirstStableVersion,
  requireFreeRegistryVersion,
  requireNoGitHubRelease,
} from "./release-publication.mjs";

const token = "fictional-job-token";
const missingRelease = { status: 404, body: { message: "Not Found", status: "404" } };
const missingManifest = {
  status: 404,
  body: { errors: [{ code: "MANIFEST_UNKNOWN", message: "manifest unknown" }] },
};

const DIGEST = `sha256:${"d".repeat(64)}`;
const requireFree = (repo, imageTag, actor, jobToken, fetcher, digest = DIGEST) =>
  requireFreeRegistryVersion({ repo, imageTag, digest }, actor, jobToken, fetcher);

function sequence(...responses) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url: String(url), ...options });
    const response = responses.shift();
    if (response instanceof Error) throw response;
    if (!response) throw new Error("No fallback or retry was expected");
    return new Response(response.raw ?? JSON.stringify(response.body), {
      status: response.status,
      headers: {
        "content-type": response.type ?? "application/json",
        ...(response.link ? { link: response.link } : {}),
      },
    });
  };
  return { calls, fetcher };
}

test("only the verified GitHub release-not-found response establishes absence", () => {
  expect(() => assertGitHubReleaseAbsent(missingRelease)).not.toThrow();
  for (const response of [
    { status: 200, body: { id: 1, tag_name: "v1.2.3" } },
    { status: 401, body: { message: "Bad credentials" } },
    { status: 403, body: { message: "Forbidden" } },
    { status: 404, body: {} },
    { status: 404, body: { message: "Not Found", status: "403" } },
    { status: 500, body: { message: "Not Found" } },
  ])
    expect(() => assertGitHubReleaseAbsent(response)).toThrow();
});

test("only registry 404 with specific OCI not-found codes permits a new tag", () => {
  expect(() => assertRegistryVersionAbsent(missingManifest)).not.toThrow();
  expect(() =>
    assertRegistryVersionAbsent({
      status: 404,
      body: { errors: [{ code: "NAME_UNKNOWN", message: "repository name not known" }] },
    }),
  ).not.toThrow();
  for (const response of [
    { status: 200, body: { schemaVersion: 2 } },
    { status: 401, body: missingManifest.body },
    { status: 403, body: missingManifest.body },
    { status: 404, body: { message: "Not Found" } },
    { status: 404, body: { errors: [] } },
    { status: 404, body: { errors: [{ code: "DENIED", message: "denied" }] } },
    { status: 404, body: { errors: [{ code: "MANIFEST_UNKNOWN" }] } },
    {
      status: 404,
      body: {
        errors: [
          ...missingManifest.body.errors,
          { code: "UNAUTHORIZED", message: "authentication required" },
        ],
      },
    },
    { status: 503, body: missingManifest.body },
  ])
    expect(() => assertRegistryVersionAbsent(response)).toThrow();
});

test("existing GitHub releases stop before registry probing or any publication action", async () => {
  const existing = sequence({ status: 200, body: { id: 1, tag_name: "v1.2.3" } });
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, existing.fetcher),
  ).rejects.toThrow(/already exists/);
  expect(existing.calls).toHaveLength(1);
  expect(existing.calls[0].url).toBe(
    "https://api.github.com/repos/fixture/repo/releases/tags/v1.2.3",
  );
  const missing = sequence(missingRelease);
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3+001", token, missing.fetcher),
  ).resolves.toEqual({ githubReleaseAbsent: true });
  expect(missing.calls[0].url).toContain("v1.2.3%2B001");
  expect(missing.calls[0].redirect).toBe("error");
});

test("existing registry tags are refused; authenticated specific 404 permits only this repository", async () => {
  const auth = { status: 200, body: { token: "fictional-registry-token" } };
  const existing = sequence(auth, { status: 200, body: { schemaVersion: 2 } });
  await expect(
    requireFree("Fixture/Repo", "1.2.3", "fixture", token, existing.fetcher),
  ).rejects.toThrow(/already exists/);
  const missing = sequence(auth, missingManifest);
  await expect(
    requireFree("Fixture/Repo", "1.2.3_001", "fixture", token, missing.fetcher),
  ).resolves.toBe("absent");
  expect(missing.calls).toHaveLength(2);
  const request = new URL(missing.calls[0].url);
  expect(request.origin).toBe("https://ghcr.io");
  expect(request.searchParams.get("scope")).toBe("repository:fixture/repo:pull,push");
  expect(missing.calls[1].url).toBe("https://ghcr.io/v2/fixture/repo/manifests/1.2.3_001");
  expect(missing.calls.every((call) => call.method === "GET" && call.redirect === "error")).toBe(
    true,
  );
});

test("a version tag is accepted only when it names exactly this run's index", async () => {
  const auth = { status: 200, body: { token: "fictional-registry-token" } };
  const raw = '{"schemaVersion":2,"manifests":[]}';
  const digest = `sha256:${createHash("sha256").update(raw).digest("hex")}`;
  const type = "application/vnd.oci.image.index.v1+json";
  const check = (reply, expected) =>
    requireFree("fixture/repo", "1.2.3", "fixture", token, sequence(auth, reply).fetcher, expected);
  await expect(check({ status: 200, raw, type }, digest)).resolves.toBe("same");
  await expect(check({ status: 200, raw: `${raw} `, type }, digest)).rejects.toThrow(
    /never replace a published image/,
  );
  // The bytes count, under an answer that says so: no other status, and no digest that is none.
  await expect(check({ status: 206, raw, type }, digest)).rejects.toThrow(/HTTP 206/);
  await expect(check({ status: 200, raw, type }, undefined)).rejects.toThrow(/already exists/);
});

test("a first latest needs a registry that names no latest and no other stable version", async () => {
  const auth = { status: 200, body: { token: "fictional-registry-token" } };
  const tags = (...names) => ({
    status: 200,
    body: { name: "fixture/repo-knowledge", tags: names },
  });
  const image = { repo: "Fixture/Repo-knowledge", version: "1.2.3" };
  const ask = (...replies) => {
    const mock = sequence(auth, ...replies);
    return {
      mock,
      answer: requireFirstStableVersion(image, "fixture", token, mock.fetcher),
    };
  };
  const signature = `sha256-${"a".repeat(64)}`;
  const { mock, answer } = ask(missingManifest, tags(signature, "1.2.3-rc.1", "1.2.3"));
  await expect(answer).resolves.toBeUndefined();
  expect(mock.calls.map(({ url }) => url).slice(1)).toEqual([
    "https://ghcr.io/v2/fixture/repo-knowledge/manifests/latest",
    "https://ghcr.io/v2/fixture/repo-knowledge/tags/list?n=1000",
  ]);
  expect(new URL(mock.calls[0].url).searchParams.get("scope")).toBe(
    "repository:fixture/repo-knowledge:pull,push",
  );
  for (const [latest, listed, message] of [
    [{ status: 200, body: { schemaVersion: 2 } }, tags("1.2.3"), /has a tag latest already/],
    [{ status: 403, body: missingManifest.body }, tags("1.2.3"), /HTTP 403/],
    [missingManifest, tags("1.2.2", "1.2.3"), /not its only stable version \(1\.2\.2, 1\.2\.3\)/],
    [missingManifest, tags("1.2.3-rc.1"), /not its only stable version \(none\)/],
    [missingManifest, { status: 404, body: missingManifest.body }, /not fully listed/],
    [missingManifest, { status: 200, body: {} }, /not fully listed/],
    // A second page could hold another version.
    [
      missingManifest,
      {
        ...tags("1.2.3"),
        link: '</v2/fixture/repo-knowledge/tags/list?last=1.2.3&n=1000>; rel="next"',
      },
      /not fully listed/,
    ],
  ])
    await expect(ask(latest, listed).answer).rejects.toThrow(message);
});

test("standard access_token replies are accepted only without conflicting token fields", async () => {
  const mock = sequence(
    { status: 200, body: { access_token: "fictional-registry-token" } },
    missingManifest,
  );
  await expect(requireFree("fixture/repo", "1.2.3", "fixture", token, mock.fetcher)).resolves.toBe(
    "absent",
  );
  expect(mock.calls).toHaveLength(2);
});

test("registry auth failures never fall back to anonymous or infer absence", async () => {
  for (const response of [
    { status: 401, body: { message: "unauthorized" } },
    { status: 403, body: {} },
    { status: 200, body: {} },
    { status: 200, body: { token: "" } },
    { status: 200, body: { token: "first", access_token: "second" } },
  ]) {
    const mock = sequence(response);
    await expect(
      requireFree("fixture/repo", "1.2.3", "fixture", token, mock.fetcher),
    ).rejects.toThrow(/authorization/);
    expect(mock.calls).toHaveLength(1);
  }
});

test("network failures, redirects, malformed JSON/content types and unknown responses fail closed", async () => {
  for (const response of [
    new Error("fictional offline"),
    { status: 404, raw: "<html>proxy error</html>" },
    { status: 404, body: { message: "Not Found" }, type: "text/html" },
    { status: 302, body: { message: "redirect" } },
  ]) {
    const mock = sequence(response);
    await expect(
      requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher),
    ).rejects.toThrow();
    expect(mock.calls).toHaveLength(1);
  }
  const registry = sequence(new Error("fictional offline"));
  await expect(
    requireFree("fixture/repo", "1.2.3", "fixture", token, registry.fetcher),
  ).rejects.toThrow(/probe failed/);
  expect(registry.calls).toHaveLength(1);
});

test("invalid repository/identity inputs request no credential or network operation", async () => {
  let calls = 0;
  const fetcher = () => {
    calls++;
    throw new Error("must not call");
  };
  await expect(requireNoGitHubRelease("../repo", "v1.2.3", token, fetcher)).rejects.toThrow();
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", undefined, fetcher),
  ).rejects.toThrow();
  await expect(
    requireFree("fixture/repo", "1.2.3/other", "fixture", token, fetcher),
  ).rejects.toThrow();
  expect(calls).toBe(0);
});

const released = (id, tag = `v0.0.${id}`, draft = false) => ({
  id,
  tag_name: tag,
  draft,
  prerelease: false,
});

test("publisher rejects a pending draft missed by the published-tag endpoint", async () => {
  const mock = sequence(missingRelease, { status: 200, body: [released(1, "v1.2.3", true)] });
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher, { includeDrafts: true }),
  ).rejects.toThrow(/already exists/);
  expect(mock.calls).toHaveLength(2);
});

test("publisher traverses short pages until an empty page and rejects a later draft", async () => {
  const mock = sequence(
    missingRelease,
    { status: 200, body: [released(1)] },
    { status: 200, body: [released(2, "v1.2.3", true)] },
  );
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher, { includeDrafts: true }),
  ).rejects.toThrow(/already exists/);
  expect(mock.calls[2].url).toBe(
    "https://api.github.com/repos/fixture/repo/releases?per_page=10&page=2",
  );
});

test("publisher establishes draft-aware absence only after an explicit empty list", async () => {
  const mock = sequence(
    missingRelease,
    { status: 200, body: [released(1, "v1.2.30", true)] },
    { status: 200, body: [] },
  );
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher, { includeDrafts: true }),
  ).resolves.toEqual({ githubReleaseAbsent: true, draftsChecked: true });
  expect(mock.calls).toHaveLength(3);
  expect(mock.calls.every((call) => call.method === "GET" && call.redirect === "error")).toBe(true);
});

test("publisher refuses malformed, unauthorized, repeated or incomplete release pages", async () => {
  for (const response of [
    { status: 404, body: missingRelease.body },
    { status: 401, body: { message: "Bad credentials" } },
    { status: 403, body: { message: "Forbidden" } },
    { status: 200, body: {} },
    { status: 200, body: [{ id: 1, tag_name: "v1.2.2" }] },
    { status: 200, body: [released(0)] },
    { status: 200, body: Array.from({ length: 11 }, (_, n) => released(n + 1)) },
    new Error("fictional offline"),
  ]) {
    const mock = sequence(missingRelease, response);
    await expect(
      requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher, {
        includeDrafts: true,
      }),
    ).rejects.toThrow();
    expect(mock.calls).toHaveLength(2);
  }
  const repeated = sequence(
    missingRelease,
    { status: 200, body: [released(1)] },
    { status: 200, body: [released(1)] },
  );
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, repeated.fetcher, {
      includeDrafts: true,
    }),
  ).rejects.toThrow(/pagination/);
  const incomplete = sequence(
    missingRelease,
    ...Array.from({ length: 1000 }, (_, n) => ({ status: 200, body: [released(n + 1)] })),
  );
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, incomplete.fetcher, {
      includeDrafts: true,
    }),
  ).rejects.toThrow(/pagination/);
});

test("publisher refuses uncertain pagination without following remote links", async () => {
  for (const link of [
    '<https://api.github.com/repos/fixture/repo/releases?per_page=10&page=2>; rel="next"',
    '<https://untrusted.invalid/releases?per_page=10&page=2>; rel="next"',
    "malformed",
  ]) {
    const mock = sequence(missingRelease, { status: 200, body: [], link });
    await expect(
      requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher, {
        includeDrafts: true,
      }),
    ).rejects.toThrow(/pagination/);
    expect(mock.calls).toHaveLength(2);
  }
  const mock = sequence(
    missingRelease,
    {
      status: 200,
      body: [released(1)],
      link: '<https://api.github.com/repos/fixture/repo/releases?per_page=10&page=2>; rel="next"',
    },
    {
      status: 200,
      body: [],
      link: '<https://api.github.com/repos/fixture/repo/releases?per_page=10&page=1>; rel="prev"',
    },
  );
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher, { includeDrafts: true }),
  ).resolves.toEqual({ githubReleaseAbsent: true, draftsChecked: true });
});

test("publisher accepts GitHub's pagination links by repository id", async () => {
  // GitHub's own form: one release on page 1, then an empty page that links back.
  const byId = (page, rel) =>
    `<https://api.github.com/repositories/1123581321/releases?per_page=10&page=${page}>; rel="${rel}"`;
  const mock = sequence(
    missingRelease,
    { status: 200, body: [released(1)] },
    { status: 200, body: [], link: `${byId(1, "prev")}, ${byId(1, "last")}, ${byId(1, "first")}` },
  );
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher, { includeDrafts: true }),
  ).resolves.toEqual({ githubReleaseAbsent: true, draftsChecked: true });
  for (const path of [
    "/repositories/0/releases",
    "/repositories/12/tags",
    "/repositories/x/releases",
  ]) {
    const bad = sequence(missingRelease, {
      status: 200,
      body: [],
      link: `<https://api.github.com${path}?per_page=10&page=1>; rel="prev"`,
    });
    await expect(
      requireNoGitHubRelease("fixture/repo", "v1.2.3", token, bad.fetcher, { includeDrafts: true }),
    ).rejects.toThrow(/pagination/);
  }
});

test("publisher also refuses an exact pending prerelease tag", async () => {
  const mock = sequence(missingRelease, {
    status: 200,
    body: [{ ...released(1, "v1.2.3-rc.1"), prerelease: true }],
  });
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3-rc.1", token, mock.fetcher, {
      includeDrafts: true,
    }),
  ).rejects.toThrow(/already exists/);
});

test("publisher reads a history of full-size releases page by page", async () => {
  // GitHub's list repeats notes and assets per entry; a full page must still be read.
  const full = (id) => ({
    ...released(id),
    body: "n".repeat(20_000),
    assets: Array.from({ length: 14 }, (_, n) => ({
      id: n + 1,
      uploader: { login: "x".repeat(900) },
    })),
  });
  const mock = sequence(
    missingRelease,
    { status: 200, body: Array.from({ length: 10 }, (_, n) => full(n + 1)) },
    { status: 200, body: Array.from({ length: 10 }, (_, n) => full(n + 11)) },
    { status: 200, body: [] },
  );
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, mock.fetcher, { includeDrafts: true }),
  ).resolves.toEqual({ githubReleaseAbsent: true, draftsChecked: true });
  expect(mock.calls.slice(1).map((call) => new URL(call.url).searchParams.get("per_page"))).toEqual(
    ["10", "10", "10"],
  );
  const oversized = sequence(missingRelease, {
    status: 200,
    raw: JSON.stringify([{ ...released(1), body: "n".repeat(5 * 1024 * 1024) }]),
  });
  await expect(
    requireNoGitHubRelease("fixture/repo", "v1.2.3", token, oversized.fetcher, {
      includeDrafts: true,
    }),
  ).rejects.toThrow(/larger than/);
});
