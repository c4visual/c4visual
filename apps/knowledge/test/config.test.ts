import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import packageJson from "../../../package.json" with { type: "json" };
import { ConfigError, loadConfig } from "../src/config";

const TOKEN = "container-test-credential-0123456789";
const base = { C4V_KNOWLEDGE_SERVER_URL: "http://c4visual:3000", C4V_KNOWLEDGE_TOKEN: TOKEN };

function problems(env: Record<string, string>): readonly string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.issues;
    throw error;
  }
  return [];
}

test("needs the server's address and the credential, nothing else", () => {
  expect(loadConfig({ ...base, C4V_VERSION: packageJson.version })).toEqual({
    serverUrl: "http://c4visual:3000",
    token: TOKEN,
    version: packageJson.version,
    web: { hosts: [], contact: null, proxy: null },
  });
});

test("the hosts of the internet are exact names; nothing else starts", () => {
  const web = (env: Record<string, string>) => loadConfig({ ...base, ...env }).web;
  expect(web({ C4V_KNOWLEDGE_HOSTS: "Wiki.Example.com, bilder.example.com:8443" }).hosts).toEqual([
    "wiki.example.com:443",
    "bilder.example.com:8443",
  ]);
  for (const entry of [
    "*.example.com",
    "192.0.2.1",
    "https://a.example",
    "a.example/x",
    "[::1]",
    "0x7f.1",
    "0x7f.0x1",
    "a.example:0",
    "a.example:70000",
    "a..example",
    "bücher.example",
    "localhost",
  ])
    expect(problems({ ...base, C4V_KNOWLEDGE_HOSTS: entry })[0], entry).toMatch(
      /^C4V_KNOWLEDGE_HOSTS: .*exact name/,
    );
  expect(web({ C4V_KNOWLEDGE_CONTACT: "it@example.com" }).contact).toBe("it@example.com");
  expect(problems({ ...base, C4V_KNOWLEDGE_CONTACT: "a\r\nX: b" })[0]).toMatch(/CONTACT/);
  expect(web({ C4V_KNOWLEDGE_PROXY: "http://proxy:3128" }).proxy?.host).toBe("proxy:3128");
  expect(problems({ ...base, C4V_KNOWLEDGE_PROXY: "http://u:100%@proxy:1" })[0]).toMatch(/%25/);
  const secret = problems({ ...base, C4V_KNOWLEDGE_PROXY: "ftp://u:geheim@proxy" });
  expect(secret[0]).toMatch(/PROXY/);
  expect(secret.join()).not.toContain("geheim");
});

test("reads the credential from a file", () => {
  const folder = mkdtempSync(join(tmpdir(), "c4v-knowledge-config-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "token");
  writeFileSync(file, `${TOKEN}\n`);
  const env = { C4V_KNOWLEDGE_SERVER_URL: base.C4V_KNOWLEDGE_SERVER_URL };
  expect(loadConfig({ ...env, C4V_KNOWLEDGE_TOKEN_FILE: file }).token).toBe(TOKEN);
  expect(problems({ ...base, C4V_KNOWLEDGE_TOKEN_FILE: file })[0]).toMatch(/only one/);
  expect(problems({ ...env, C4V_KNOWLEDGE_TOKEN_FILE: join(folder, "none") })[0]).toMatch(/read/);
});

test("an empty credential is none; a short one is refused without being repeated", () => {
  expect(loadConfig({ ...base, C4V_KNOWLEDGE_TOKEN: "" }).token).toBeNull();
  const [problem] = problems({ ...base, C4V_KNOWLEDGE_TOKEN: "short-secret" });
  expect(problem).toMatch(/^C4V_KNOWLEDGE_TOKEN: must be at least 32/);
  expect(problem).not.toContain("short-secret");
});

test.each(["", "c4visual:3000", "ftp://c4visual", "http://c4visual/path", "http://a:b@c4visual"])(
  "refuses the address %j",
  (address) => {
    expect(problems({ ...base, C4V_KNOWLEDGE_SERVER_URL: address })).toHaveLength(1);
  },
);
