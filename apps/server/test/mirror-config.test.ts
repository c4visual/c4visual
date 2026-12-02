import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { ConfigError, loadConfig, MIRROR_OFF } from "../src/config.ts";

// The push mirror's configuration (ADR-0031: environment only): https URL without user info,
// a token or a token file (only one), an optional user name, CA file and outbound proxy (an http://
// URL that may carry credentials). Invalid values are configuration errors that name the variable,
// never the value, a path or file contents; a URL without a token, or a token without a URL, leaves
// the mirror off.

const base = { DATABASE_URL: "postgres://test@localhost/test", C4V_SESSION_SECRET: "s".repeat(32) };
const URL = "https://git.example.com/acme/architektur.git";
const TOKEN = "glpat-test-only-mirror-token";
const dir = mkdtempSync(join(tmpdir(), "c4v-mirror-config-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const CA = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";

function failureOf(env: Record<string, string>): string {
  try {
    loadConfig({ ...base, ...env });
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return String(error);
  }
  throw new Error("expected a ConfigError");
}

describe("mirror configuration", () => {
  test("off without variables; URL, token, user name and CA file when set", () => {
    expect(loadConfig(base).mirror).toEqual(MIRROR_OFF);
    expect(MIRROR_OFF).toEqual({
      url: null,
      token: null,
      username: "x-access-token",
      caFile: null,
      proxy: null,
    });
    const caFile = join(dir, "company-ca.pem");
    writeFileSync(caFile, CA);
    expect(
      loadConfig({
        ...base,
        C4V_MIRROR_URL: URL,
        C4V_MIRROR_TOKEN: TOKEN,
        C4V_MIRROR_USERNAME: "oauth2",
        C4V_MIRROR_CA_FILE: caFile,
      }).mirror,
    ).toEqual({
      url: URL,
      token: TOKEN,
      username: "oauth2",
      caFile: resolve(caFile),
      proxy: null,
    });
    // compose.yaml passes unset variables as empty text.
    expect(
      loadConfig({ ...base, C4V_MIRROR_URL: "", C4V_MIRROR_TOKEN: "", C4V_MIRROR_PROXY: "" })
        .mirror,
    ).toEqual(MIRROR_OFF);
  });

  test("C4V_MIRROR_PROXY: an http:// proxy, with credentials too, passed on as configured", () => {
    for (const proxy of [
      "http://proxy.example.com:3128",
      "http://svc-c4v:p%40ss-secret@10.0.0.5:8080",
    ]) {
      expect(
        loadConfig({
          ...base,
          C4V_MIRROR_URL: URL,
          C4V_MIRROR_TOKEN: TOKEN,
          C4V_MIRROR_PROXY: ` ${proxy}`,
        }).mirror,
      ).toEqual({ ...MIRROR_OFF, url: URL, token: TOKEN, proxy });
    }
    // An inherited HTTPS_PROXY (Docker's client proxy settings set it) is not the mirror's.
    expect(
      loadConfig({ ...base, C4V_MIRROR_URL: URL, HTTPS_PROXY: "http://proxy.example.com:3128" })
        .mirror.proxy,
    ).toBeNull();
  });

  test("a URL without a token, or a token without a URL, is no error: the mirror stays off", () => {
    expect(loadConfig({ ...base, C4V_MIRROR_URL: URL }).mirror).toMatchObject({
      url: URL,
      token: null,
    });
    expect(loadConfig({ ...base, C4V_MIRROR_TOKEN: TOKEN }).mirror).toMatchObject({
      url: null,
      token: TOKEN,
    });
  });

  test("reads the token from C4V_MIRROR_TOKEN_FILE (a Docker secret) at startup", () => {
    const file = join(dir, "mirror-token");
    writeFileSync(file, `${TOKEN}\n`);
    expect(
      loadConfig({ ...base, C4V_MIRROR_URL: URL, C4V_MIRROR_TOKEN_FILE: file }).mirror,
    ).toEqual({ ...MIRROR_OFF, url: URL, token: TOKEN });
  });

  test("invalid values are configuration errors naming the variable, never the value", () => {
    const tokenFile = join(dir, "token-for-both");
    writeFileSync(tokenFile, TOKEN);
    const spaced = join(dir, "spaced-token");
    writeFileSync(spaced, "two words\n");
    const notPem = join(dir, "not-a-certificate");
    writeFileSync(notPem, "plain text\n");
    const cases: [Record<string, string>, string][] = [
      [
        { C4V_MIRROR_URL: "http://git.example.com/acme/a.git" },
        "C4V_MIRROR_URL: must be an https://",
      ],
      [{ C4V_MIRROR_URL: "ssh://git@git.example.com/acme/a.git" }, "C4V_MIRROR_URL"],
      [{ C4V_MIRROR_URL: "https://bot:secret-pass@git.example.com/a.git" }, "C4V_MIRROR_URL"],
      [
        { C4V_MIRROR_URL: "https://git.example.com/a.git?private_token=secret-pass" },
        "C4V_MIRROR_URL",
      ],
      [{ C4V_MIRROR_URL: "git.example.com:acme/a.git" }, "C4V_MIRROR_URL"],
      [
        { C4V_MIRROR_TOKEN: TOKEN, C4V_MIRROR_TOKEN_FILE: tokenFile },
        "C4V_MIRROR_TOKEN_FILE: configure only one of C4V_MIRROR_TOKEN and C4V_MIRROR_TOKEN_FILE",
      ],
      [{ C4V_MIRROR_TOKEN: "secret pass" }, "C4V_MIRROR_TOKEN: must be a single token"],
      [
        { C4V_MIRROR_TOKEN_FILE: join(dir, "missing-secret-path") },
        "C4V_MIRROR_TOKEN_FILE: cannot read the token file",
      ],
      [{ C4V_MIRROR_TOKEN_FILE: spaced }, "C4V_MIRROR_TOKEN_FILE: must hold a single token"],
      [{ C4V_MIRROR_USERNAME: "bot:secret-pass" }, "C4V_MIRROR_USERNAME"],
      [
        { C4V_MIRROR_CA_FILE: join(dir, "missing-secret-ca") },
        "C4V_MIRROR_CA_FILE: cannot read the CA file",
      ],
      [{ C4V_MIRROR_CA_FILE: notPem }, "C4V_MIRROR_CA_FILE: must be a PEM file"],
      [
        { C4V_MIRROR_PROXY: "https://bot:secret-pass@proxy.example.com:3128" },
        "C4V_MIRROR_PROXY: must be an http:// URL",
      ],
      [{ C4V_MIRROR_PROXY: "socks5://bot:secret-pass@proxy.example.com:1080" }, "C4V_MIRROR_PROXY"],
      [{ C4V_MIRROR_PROXY: "http://bot:secret-pass@proxy.example.com/x" }, "C4V_MIRROR_PROXY"],
      [{ C4V_MIRROR_PROXY: "bot:secret-pass@proxy.example.com:3128" }, "C4V_MIRROR_PROXY"],
    ];
    for (const [env, expected] of cases) {
      const message = failureOf(env);
      expect(message, JSON.stringify(env)).toContain(expected);
      expect(message).not.toMatch(/secret-pass|secret pass|missing-secret|two words|plain text/);
      expect(message).not.toContain(TOKEN);
      expect(message).not.toContain("git.example.com");
      expect(message).not.toContain("proxy.example.com");
    }
  });
});
