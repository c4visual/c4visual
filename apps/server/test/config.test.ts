import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, onTestFinished, test } from "vitest";
import packageJson from "../../../package.json" with { type: "json" };
import { hashPassword } from "../src/auth/password.ts";
import {
  CONFIG_VARIABLES,
  ConfigError,
  configErrorReport,
  loadConfig,
  UPLOAD_MAX_MB_LIMIT,
} from "../src/config.ts";
import { defaultCompileWorkers } from "../src/model/compile-pool.ts";
import { BODY_OVERHEAD } from "../src/routes/descriptors.ts";
import { FAST_SCRYPT } from "./helpers.ts";

const REQUIRED = {
  DATABASE_URL: "postgres://c4visual:db-password-1234@localhost:5432/c4visual",
  C4V_SESSION_SECRET: "s".repeat(32),
};

function issuesOf(env: Record<string, string | undefined>): readonly string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.issues;
    throw error;
  }
  throw new Error("expected a ConfigError");
}

describe("loadConfig", () => {
  test("applies defaults to a minimal environment", () => {
    expect(loadConfig(REQUIRED)).toEqual({
      host: "127.0.0.1",
      port: 3000,
      publicUrl: "http://localhost:3000",
      logLevel: "info",
      trustProxy: [],
      databaseUrl: REQUIRED.DATABASE_URL,
      session: { secret: REQUIRED.C4V_SESSION_SECRET, ttlHours: 12 },
      localAdmin: null,
      oidc: null,
      // ADR-0038: `auto`, on without OIDC.
      localAccounts: { setting: "auto", enabled: true },
      repoPath: ".data/repo",
      upload: { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 },
      pictures: { maxBytes: 10 * 1024 * 1024, maxTotalBytes: 2000 * 1024 * 1024 },
      knowledge: {
        pages: 20_000,
        textBytes: 250 * 1024 * 1024,
        pictureBytes: 1000 * 1024 * 1024,
        allPictureBytes: 3000 * 1024 * 1024,
        dictionaryBytes: 100 * 1024 * 1024,
        dictionaryColumns: 1_000_000,
        fileBytes: 100 * 1024 * 1024,
        files: 200,
        zip: { files: 50_000, unpackedBytes: 1024 * 1024 * 1024 },
      },
      compileWorkers: defaultCompileWorkers(),
      compileWorkerMemoryMb: null,
      compileCache: { keepNewest: 100, maxAgeDays: 7 },
      webDir: fileURLToPath(new URL("../../web/dist", import.meta.url)),
      demoDir: fileURLToPath(new URL("../../../examples/demo-company-layer", import.meta.url)),
      gitHttp: true,
      mcpOAuth: true,
      gitMaxPushBytes: 100 * 1024 * 1024,
      auditRetentionDays: 365,
      ai: { apiKey: null, defaultModel: "claude-opus-5-6" },
      searchByMeaning: true,
      knowledgeContainer: { token: null, hosts: [] },
      mirror: { url: null, token: null, username: "x-access-token", caFile: null, proxy: null },
      mail: { smtp: null, from: null },
      branding: { name: null, logo: null, accent: null },
      undeclaredErrors: "fail",
      publicDemo: null,
      quickStartLogins: null,
    });
  });

  test("an undeclared error code of a route only logs with NODE_ENV=production", () => {
    expect(loadConfig({ ...REQUIRED, NODE_ENV: "development" }).undeclaredErrors).toBe("fail");
    expect(loadConfig({ ...REQUIRED, NODE_ENV: "test" }).undeclaredErrors).toBe("fail");
    expect(loadConfig({ ...REQUIRED, NODE_ENV: "production" }).undeclaredErrors).toBe("log");
  });

  test("reads the demo layer's folder (the image sets its copy below /app/demo)", () => {
    const demoDir = "/app/demo/demo-company-layer";
    expect(loadConfig({ ...REQUIRED, C4V_DEMO_DIR: demoDir }).demoDir).toBe(demoDir);
  });

  test("reads the limits of pictures; an empty value is the default", () => {
    const pictures = (env: Record<string, string>) => loadConfig({ ...REQUIRED, ...env }).pictures;
    const MB = 1024 * 1024;
    expect(pictures({ C4V_PICTURE_MAX_MB: "3", C4V_DOCUMENT_PICTURES_MAX_MB: "3500" })).toEqual({
      maxBytes: 3 * MB,
      maxTotalBytes: 3500 * MB,
    });
    expect(pictures({ C4V_PICTURE_MAX_MB: "", C4V_DOCUMENT_PICTURES_MAX_MB: "" })).toEqual({
      maxBytes: 10 * MB,
      maxTotalBytes: 2000 * MB,
    });
    for (const [name, value] of [
      ["C4V_PICTURE_MAX_MB", "0"],
      ["C4V_PICTURE_MAX_MB", "51"],
      ["C4V_DOCUMENT_PICTURES_MAX_MB", "3501"],
      ["C4V_DOCUMENT_PICTURES_MAX_MB", "viel"],
    ] as const)
      expect(() => pictures({ [name]: value }), `${name}=${value}`).toThrow(name);
  });

  test("reads the limits of knowledge sources; the default is the highest value, but for a file", () => {
    const knowledge = (env: Record<string, string>) =>
      loadConfig({ ...REQUIRED, ...env }).knowledge;
    const MB = 1024 * 1024;
    expect(knowledge({ C4V_KNOWLEDGE_MAX_PAGES: "", C4V_KNOWLEDGE_TEXT_MAX_MB: "7" })).toEqual({
      pages: 20_000,
      textBytes: 7 * MB,
      pictureBytes: 1000 * MB,
      allPictureBytes: 3000 * MB,
      dictionaryBytes: 100 * MB,
      dictionaryColumns: 1_000_000,
      fileBytes: 100 * MB,
      files: 200,
      zip: { files: 50_000, unpackedBytes: 1024 * 1024 * 1024 },
    });
    expect(knowledge({ C4V_KNOWLEDGE_FILE_MAX_MB: "200" }).fileBytes).toBe(200 * MB);
    for (const [name, value] of [
      ["C4V_KNOWLEDGE_MAX_PAGES", "20001"],
      ["C4V_KNOWLEDGE_TEXT_MAX_MB", "0"],
      ["C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB", "1001"],
      ["C4V_KNOWLEDGE_PICTURES_MAX_MB", "viel"],
      ["C4V_KNOWLEDGE_FILE_MAX_MB", "201"],
      ["C4V_KNOWLEDGE_FILES_MAX", "1001"],
      ["C4V_KNOWLEDGE_ZIP_MAX_FILES", "200001"],
      ["C4V_KNOWLEDGE_ZIP_MAX_MB", "4097"],
    ] as const)
      expect(() => knowledge({ [name]: value }), `${name}=${value}`).toThrow(name);
  });

  test("reads the audit retention in days; 0 keeps events forever", () => {
    expect(loadConfig({ ...REQUIRED, C4V_AUDIT_RETENTION_DAYS: "90" }).auditRetentionDays).toBe(90);
    expect(loadConfig({ ...REQUIRED, C4V_AUDIT_RETENTION_DAYS: "0" }).auditRetentionDays).toBe(0);
    // compose.yaml passes an unset variable as empty text: the default.
    expect(loadConfig({ ...REQUIRED, C4V_AUDIT_RETENTION_DAYS: "" }).auditRetentionDays).toBe(365);
    for (const value of ["-1", "3651", "1.5", "year"]) {
      expect(issuesOf({ ...REQUIRED, C4V_AUDIT_RETENTION_DAYS: value })).toEqual([
        expect.stringMatching(
          /^C4V_AUDIT_RETENTION_DAYS: must be (between 0 and 3650|a whole number)$/,
        ),
      ]);
    }
  });

  test("reads the reverse proxies to trust: addresses and CIDR ranges, off by default", () => {
    expect(
      loadConfig({ ...REQUIRED, C4V_TRUST_PROXY: " 172.16.0.0/12, 127.0.0.1 ,::1,fd00::/8" })
        .trustProxy,
    ).toEqual(["172.16.0.0/12", "127.0.0.1", "::1", "fd00::/8"]);
    // compose.yaml passes an unset variable as empty text: nobody is trusted.
    expect(loadConfig({ ...REQUIRED, C4V_TRUST_PROXY: "" }).trustProxy).toEqual([]);
    // No hop count (it would trust whatever connects), no `true`, no malformed ranges.
    for (const value of ["1", "true", "10.0.0.0/33", "::/129", "10.0.0.1,", "proxy.example.com"]) {
      expect(issuesOf({ ...REQUIRED, C4V_TRUST_PROXY: value }), value).toEqual([
        "C4V_TRUST_PROXY: must be IP addresses or CIDR ranges, separated by commas",
      ]);
    }
  });

  test("turns the git endpoint off with C4V_GIT_HTTP=false", () => {
    expect(loadConfig({ ...REQUIRED, C4V_GIT_HTTP: "false" }).gitHttp).toBe(false);
    expect(loadConfig({ ...REQUIRED, C4V_GIT_HTTP: "true" }).gitHttp).toBe(true);
    expect(issuesOf({ ...REQUIRED, C4V_GIT_HTTP: "off" })).toEqual([
      "C4V_GIT_HTTP: must be true or false",
    ]);
  });

  test("a public demo (ADR-0037): off by default, with the admin's flag and noindex", () => {
    const DEMO = { ...REQUIRED, C4V_PUBLIC_DEMO: "true" };
    expect(loadConfig({ ...REQUIRED, C4V_PUBLIC_DEMO: "false" }).publicDemo).toBeNull();
    expect(loadConfig(DEMO).publicDemo).toEqual({
      adminLogin: false,
      noindex: true,
      imprintUrl: null,
      privacyUrl: null,
      otherLanguageUrl: null,
    });
    expect(loadConfig({ ...DEMO, C4V_PUBLIC_DEMO_NOINDEX: "false" }).publicDemo).toEqual({
      adminLogin: false,
      noindex: false,
      imprintUrl: null,
      privacyUrl: null,
      otherLanguageUrl: null,
    });
    expect(issuesOf({ ...REQUIRED, C4V_PUBLIC_DEMO: "yes" })).toEqual([
      "C4V_PUBLIC_DEMO: must be true or false",
    ]);
    // The flag and noindex alone turn nothing on.
    expect(
      loadConfig({
        ...REQUIRED,
        C4V_PUBLIC_DEMO_ADMIN_LOGIN: "true",
        C4V_PUBLIC_DEMO_NOINDEX: "true",
      }).publicDemo,
    ).toBeNull();
  });

  test("a public demo takes the operator's legal pages as URLs or own paths, and only a demo does", () => {
    const DEMO = { ...REQUIRED, C4V_PUBLIC_DEMO: "true" };
    expect(
      loadConfig({
        ...DEMO,
        C4V_PUBLIC_DEMO_IMPRINT_URL: "https://example.com/impressum",
        C4V_PUBLIC_DEMO_PRIVACY_URL: "/datenschutz",
      }).publicDemo,
    ).toMatchObject({ imprintUrl: "https://example.com/impressum", privacyUrl: "/datenschutz" });
    expect(
      loadConfig({ ...DEMO, C4V_PUBLIC_DEMO_IMPRINT_URL: "http://example.com/i" }).publicDemo,
    ).toMatchObject({ imprintUrl: "http://example.com/i", privacyUrl: null });
    // compose.yaml passes an unset variable as empty text: no link, also outside a demo.
    expect(
      loadConfig({ ...DEMO, C4V_PUBLIC_DEMO_IMPRINT_URL: "", C4V_PUBLIC_DEMO_PRIVACY_URL: "" })
        .publicDemo,
    ).toMatchObject({ imprintUrl: null, privacyUrl: null });
    expect(loadConfig({ ...REQUIRED, C4V_PUBLIC_DEMO_IMPRINT_URL: "" }).publicDemo).toBeNull();
    for (const bad of [
      "javascript:alert(1)",
      "//evil.example/x",
      "/\\evil.example",
      "impressum",
      "https://user:pw@example.com/",
    ]) {
      expect(issuesOf({ ...DEMO, C4V_PUBLIC_DEMO_PRIVACY_URL: bad })).toEqual([
        "C4V_PUBLIC_DEMO_PRIVACY_URL: must be an http(s) URL or a path starting with /",
      ]);
    }
    expect(
      issuesOf({
        ...REQUIRED,
        C4V_PUBLIC_DEMO_IMPRINT_URL: "https://example.com/impressum",
        C4V_PUBLIC_DEMO_PRIVACY_URL: "/datenschutz",
      }),
    ).toEqual([
      "C4V_PUBLIC_DEMO_IMPRINT_URL: applies only to a public demo (C4V_PUBLIC_DEMO=true)",
      "C4V_PUBLIC_DEMO_PRIVACY_URL: applies only to a public demo (C4V_PUBLIC_DEMO=true)",
    ]);
  });

  test("the demo in the other language is a whole http(s) address, and only a public demo has one (#1027)", () => {
    const name = "C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL";
    const DEMO = { ...REQUIRED, C4V_PUBLIC_DEMO: "true" };
    for (const url of ["https://demo.example.com/", "http://127.0.0.1:3000"])
      expect(loadConfig({ ...DEMO, [name]: url }).publicDemo?.otherLanguageUrl).toBe(url);
    expect(loadConfig({ ...DEMO, [name]: "" }).publicDemo?.otherLanguageUrl).toBeNull();
    for (const bad of [
      "/en",
      "//demo.example.com",
      "demo.example.com",
      "javascript:alert(1)",
      "https://user:pw@example.com/",
    ])
      expect(issuesOf({ ...DEMO, [name]: bad })).toEqual([`${name}: must be an http(s) URL`]);
    expect(issuesOf({ ...REQUIRED, [name]: "https://demo.example.com/" })).toEqual([
      `${name}: applies only to a public demo (C4V_PUBLIC_DEMO=true)`,
    ]);
    expect(loadConfig({ ...REQUIRED, [name]: "" }).publicDemo).toBeNull();
  });

  test("a public demo has git over HTTP and MCP sign-in off, and refuses them on", () => {
    const DEMO = { ...REQUIRED, C4V_PUBLIC_DEMO: "true" };
    expect(loadConfig(DEMO)).toMatchObject({ gitHttp: false, mcpOAuth: false });
    expect(loadConfig({ ...DEMO, C4V_GIT_HTTP: "false", C4V_MCP_OAUTH: "false" })).toMatchObject({
      gitHttp: false,
      mcpOAuth: false,
    });
    expect(issuesOf({ ...DEMO, C4V_GIT_HTTP: "true", C4V_MCP_OAUTH: "true" })).toEqual([
      "C4V_GIT_HTTP: git over HTTP cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
      "C4V_MCP_OAUTH: MCP sign-in cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
    ]);
  });

  test("a public demo refuses OIDC, a push mirror and an AI key", () => {
    const DEMO = { ...REQUIRED, C4V_PUBLIC_DEMO: "true" };
    expect(
      issuesOf({
        ...DEMO,
        C4V_OIDC_PROVIDER: "generic",
        C4V_OIDC_ISSUER: "https://idp.example.com/realms/werk",
        C4V_OIDC_CLIENT_ID: "c4visual",
        C4V_MIRROR_URL: "https://github.com/acme/architektur.git",
        C4V_MIRROR_TOKEN: "ghp_token",
      }),
    ).toEqual([
      "C4V_MIRROR_TOKEN: the push mirror cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
      "C4V_MIRROR_URL: the push mirror cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
      "C4V_OIDC_CLIENT_ID: OIDC sign-in cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
      "C4V_OIDC_ISSUER: OIDC sign-in cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
      "C4V_OIDC_PROVIDER: OIDC sign-in cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
    ]);
    expect(issuesOf({ ...DEMO, ANTHROPIC_API_KEY: "sk-ant-fictional" })).toEqual([
      "ANTHROPIC_API_KEY: the interview AI cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
    ]);
    // Mail is one more way out of the install (ADR-0036), the URL's file included.
    expect(
      issuesOf({
        ...DEMO,
        C4V_PUBLIC_URL: "https://demo.example.com",
        C4V_SMTP_URL: "smtp://mail.example.com",
        C4V_MAIL_FROM: "c4visual@example.com",
      }),
    ).toEqual([
      "C4V_MAIL_FROM: email notifications cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
      "C4V_SMTP_URL: email notifications cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
    ]);
    expect(issuesOf({ ...DEMO, C4V_SMTP_URL_FILE: "/run/secrets/smtp" })).toEqual([
      "C4V_SMTP_URL_FILE: email notifications cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
    ]);
    // The same variables without the mode are an ordinary install.
    expect(
      loadConfig({ ...REQUIRED, ANTHROPIC_API_KEY: "sk-ant-fictional" }).publicDemo,
    ).toBeNull();
  });

  test("a public demo has no local admin unless C4V_PUBLIC_DEMO_ADMIN_LOGIN allows the sign-in", () => {
    const DEMO = {
      ...REQUIRED,
      C4V_PUBLIC_DEMO: "true",
      C4V_ADMIN_USERNAME: "admin",
      C4V_ADMIN_PASSWORD: "correct horse battery staple",
    };
    expect(loadConfig(DEMO).localAdmin).toBeNull();
    const allowed = loadConfig({ ...DEMO, C4V_PUBLIC_DEMO_ADMIN_LOGIN: "true" });
    expect(allowed.publicDemo).toEqual({
      adminLogin: true,
      noindex: true,
      imprintUrl: null,
      privacyUrl: null,
      otherLanguageUrl: null,
    });
    expect(allowed.localAdmin).toEqual({
      username: "admin",
      password: "correct horse battery staple",
    });
    expect(
      issuesOf({ ...REQUIRED, C4V_PUBLIC_DEMO: "true", C4V_PUBLIC_DEMO_ADMIN_LOGIN: "true" }),
    ).toEqual([
      "C4V_PUBLIC_DEMO_ADMIN_LOGIN: needs the local admin: set C4V_ADMIN_USERNAME and its password or hash",
    ]);
  });

  test("turns MCP sign-in (OAuth) off with C4V_MCP_OAUTH=false", () => {
    expect(loadConfig(REQUIRED).mcpOAuth).toBe(true);
    expect(loadConfig({ ...REQUIRED, C4V_MCP_OAUTH: "false" }).mcpOAuth).toBe(false);
    expect(issuesOf({ ...REQUIRED, C4V_MCP_OAUTH: "no" })).toEqual([
      "C4V_MCP_OAUTH: must be true or false",
    ]);
  });

  test("reads the push size limit in MB (receive.maxInputSize)", () => {
    expect(loadConfig({ ...REQUIRED, C4V_GIT_MAX_PUSH_MB: "250" }).gitMaxPushBytes).toBe(
      250 * 1024 * 1024,
    );
    for (const value of ["0", "10241", "1.5", "big"]) {
      expect(issuesOf({ ...REQUIRED, C4V_GIT_MAX_PUSH_MB: value })).toEqual([
        expect.stringMatching(
          /^C4V_GIT_MAX_PUSH_MB: must be (between 1 and 10240|a whole number)$/,
        ),
      ]);
    }
  });

  test("reads each compile worker's memory limit in MB; none by default", () => {
    expect(loadConfig(REQUIRED).compileWorkerMemoryMb).toBeNull();
    expect(
      loadConfig({ ...REQUIRED, C4V_COMPILE_WORKER_MEMORY_MB: "1024" }).compileWorkerMemoryMb,
    ).toBe(1024);
    // compose.yaml passes an unset variable as empty text: no limit.
    expect(
      loadConfig({ ...REQUIRED, C4V_COMPILE_WORKER_MEMORY_MB: "" }).compileWorkerMemoryMb,
    ).toBe(null);
    for (const value of ["63", "65537", "1.5", "lots"]) {
      expect(issuesOf({ ...REQUIRED, C4V_COMPILE_WORKER_MEMORY_MB: value }), value).toEqual([
        expect.stringMatching(
          /^C4V_COMPILE_WORKER_MEMORY_MB: must be (between 64 and 65536|a whole number)$/,
        ),
      ]);
    }
  });

  test("reads the number of compile workers", () => {
    expect(loadConfig({ ...REQUIRED, C4V_COMPILE_WORKERS: "6" }).compileWorkers).toBe(6);
    expect(loadConfig({ ...REQUIRED, C4V_COMPILE_WORKERS: " " }).compileWorkers).toBe(
      defaultCompileWorkers(),
    );
    for (const value of ["0", "33", "1.5", "two"]) {
      expect(issuesOf({ ...REQUIRED, C4V_COMPILE_WORKERS: value })).toEqual([
        expect.stringMatching(/^C4V_COMPILE_WORKERS: must be (between 1 and 32|a whole number)$/),
      ]);
    }
  });

  test("reads the compile cache's prune policy", () => {
    expect(
      loadConfig({ ...REQUIRED, C4V_COMPILE_CACHE_KEEP: "0", C4V_COMPILE_CACHE_MAX_AGE_DAYS: "30" })
        .compileCache,
    ).toEqual({ keepNewest: 0, maxAgeDays: 30 });
    for (const value of ["-1", "100001", "1.5", "many"]) {
      expect(issuesOf({ ...REQUIRED, C4V_COMPILE_CACHE_KEEP: value })).toEqual([
        expect.stringMatching(
          /^C4V_COMPILE_CACHE_KEEP: must be (between 0 and 100000|a whole number)$/,
        ),
      ]);
    }
    for (const value of ["-1", "3651", "0.5"]) {
      expect(issuesOf({ ...REQUIRED, C4V_COMPILE_CACHE_MAX_AGE_DAYS: value })).toEqual([
        expect.stringMatching(
          /^C4V_COMPILE_CACHE_MAX_AGE_DAYS: must be (between 0 and 3650|a whole number)$/,
        ),
      ]);
    }
  });

  test("reads every variable", () => {
    const config = loadConfig({
      ...REQUIRED,
      C4V_HOST: "0.0.0.0",
      C4V_PORT: "8080",
      C4V_PUBLIC_URL: "https://c4visual.example.com",
      C4V_LOG_LEVEL: "warn",
      C4V_SESSION_TTL_HOURS: "8",
      C4V_ADMIN_USERNAME: "admin",
      C4V_ADMIN_PASSWORD: "a long admin password",
    });
    expect(config).toMatchObject({
      host: "0.0.0.0",
      port: 8080,
      publicUrl: "https://c4visual.example.com",
      logLevel: "warn",
      session: { ttlHours: 8 },
      localAdmin: { username: "admin", password: "a long admin password" },
    });
  });

  test("accepts a password hash instead of a password", async () => {
    const passwordHash = await hashPassword("a long admin password", FAST_SCRYPT);
    const config = loadConfig({
      ...REQUIRED,
      C4V_ADMIN_USERNAME: "admin",
      C4V_ADMIN_PASSWORD_HASH: passwordHash,
    });
    expect(config.localAdmin).toEqual({ username: "admin", passwordHash });
  });

  test("treats empty values as unset", () => {
    const config = loadConfig({
      ...REQUIRED,
      C4V_PORT: "",
      C4V_ADMIN_USERNAME: " ",
      C4V_ADMIN_PASSWORD: "",
      C4V_ADMIN_PASSWORD_HASH: "",
    });
    expect(config.port).toBe(3000);
    expect(config.localAdmin).toBeNull();
  });

  test("lists every missing required variable", () => {
    expect(issuesOf({})).toEqual([
      expect.stringMatching(/^C4V_SESSION_SECRET: /),
      expect.stringMatching(/^DATABASE_URL: /),
    ]);
  });

  test("C4V_PUBLIC_URL is the origin users open, without a path, query or fragment", () => {
    expect(issuesOf({ ...REQUIRED, C4V_PUBLIC_URL: "https://example.com/arch/" })).toEqual([
      "C4V_PUBLIC_URL: must be the address users open, without a path, query or fragment",
    ]);
    for (const value of ["https://C4V.example.com/", "https://c4v.example.com:443"]) {
      expect(loadConfig({ ...REQUIRED, C4V_PUBLIC_URL: value }).publicUrl).toBe(
        "https://c4v.example.com",
      );
    }
    expect(loadConfig({ ...REQUIRED, C4V_PUBLIC_URL: "http://10.0.0.5:8080" }).publicUrl).toBe(
      "http://10.0.0.5:8080",
    );
  });

  test("C4V_UPLOAD_MAX_MB stays within what one request body can be decoded into", () => {
    expect(loadConfig({ ...REQUIRED, C4V_UPLOAD_MAX_MB: "200" }).upload.maxBytes).toBe(
      200 * 1024 * 1024,
    );
    expect(issuesOf({ ...REQUIRED, C4V_UPLOAD_MAX_MB: "201" })).toEqual([
      "C4V_UPLOAD_MAX_MB: must be between 1 and 200",
    ]);
    // The write routes' largest body (twice the upload plus the overhead; imports take 4/3) is
    // read as one UTF-8 string: it stays well below the longest string V8 holds.
    const largestBody = UPLOAD_MAX_MB_LIMIT * 1024 * 1024 * 2 + BODY_OVERHEAD;
    expect(largestBody).toBeLessThan(0x1fffffe8 * 0.8);
  });

  test("says which variables are missing", () => {
    expect(issuesOf({})).toEqual(["C4V_SESSION_SECRET: is required", "DATABASE_URL: is required"]);
    expect(issuesOf({ ...REQUIRED, DATABASE_URL: "not a url" })).toEqual([
      "DATABASE_URL: must be a postgres:// connection URL",
    ]);
  });

  test.each([
    ["C4V_PORT", { C4V_PORT: "http" }],
    ["C4V_PORT", { C4V_PORT: "70000" }],
    ["C4V_PUBLIC_URL", { C4V_PUBLIC_URL: "ftp://example.com" }],
    ["C4V_PUBLIC_URL", { C4V_PUBLIC_URL: "https://example.com/c4visual" }],
    ["C4V_PUBLIC_URL", { C4V_PUBLIC_URL: "https://example.com/?tenant=werk" }],
    ["C4V_PUBLIC_URL", { C4V_PUBLIC_URL: "https://example.com/#start" }],
    ["C4V_PUBLIC_URL", { C4V_PUBLIC_URL: "https://user:secret@example.com" }],
    ["C4V_LOG_LEVEL", { C4V_LOG_LEVEL: "verbose" }],
    ["C4V_SESSION_TTL_HOURS", { C4V_SESSION_TTL_HOURS: "0" }],
    ["DATABASE_URL", { DATABASE_URL: "mysql://localhost/c4visual" }],
    ["C4V_SESSION_SECRET", { C4V_SESSION_SECRET: "too-short" }],
    ["C4V_ADMIN_USERNAME", { C4V_ADMIN_USERNAME: "has space", C4V_ADMIN_PASSWORD: "x".repeat(12) }],
  ])("rejects an invalid %s", (variable, env) => {
    expect(issuesOf({ ...REQUIRED, ...env })).toEqual([expect.stringMatching(`^${variable}: `)]);
  });

  test.each([
    ["a username without a password", { C4V_ADMIN_USERNAME: "admin" }, "C4V_ADMIN_PASSWORD"],
    [
      "both a password and a hash",
      {
        C4V_ADMIN_USERNAME: "admin",
        C4V_ADMIN_PASSWORD: "a long admin password",
        C4V_ADMIN_PASSWORD_HASH:
          "scrypt:ln=10,r=8,p=1:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      },
      "C4V_ADMIN_PASSWORD",
    ],
    [
      "a password without a username",
      { C4V_ADMIN_PASSWORD: "a long admin password" },
      "C4V_ADMIN_USERNAME",
    ],
    [
      "a short password",
      { C4V_ADMIN_USERNAME: "admin", C4V_ADMIN_PASSWORD: "short" },
      "C4V_ADMIN_PASSWORD",
    ],
    [
      "a malformed hash",
      { C4V_ADMIN_USERNAME: "admin", C4V_ADMIN_PASSWORD_HASH: "$2b$10$abc" },
      "C4V_ADMIN_PASSWORD_HASH",
    ],
  ])("rejects %s", (_case, env, variable) => {
    expect(issuesOf({ ...REQUIRED, ...env })).toContainEqual(
      expect.stringMatching(`^${variable}: `),
    );
  });

  test("never puts values into the error message", () => {
    const secrets = {
      DATABASE_URL: "mysql://root:hunter2-db-secret@db/c4visual",
      C4V_SESSION_SECRET: "short-secret-value",
      C4V_ADMIN_USERNAME: "admin",
      C4V_ADMIN_PASSWORD: "pw-secret",
    };
    let message = "";
    try {
      loadConfig(secrets);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("DATABASE_URL");
    for (const value of ["hunter2-db-secret", "short-secret-value", "pw-secret"]) {
      expect(message).not.toContain(value);
    }
  });
});

describe("loadConfig: OIDC", () => {
  const TENANT = "72f988bf-86f1-41af-91ab-2d7cd011db47";
  const GENERIC = {
    ...REQUIRED,
    C4V_OIDC_PROVIDER: "generic",
    C4V_OIDC_ISSUER: "https://keycloak.example.com/realms/werk",
    C4V_OIDC_CLIENT_ID: "c4visual",
  };

  test("derives the defaults of a generic provider from the public URL", () => {
    expect(loadConfig({ ...GENERIC, C4V_PUBLIC_URL: "https://c4v.example.com/" }).oidc).toEqual({
      provider: "generic",
      issuer: "https://keycloak.example.com/realms/werk",
      clientId: "c4visual",
      clientSecret: null,
      redirectUrl: "https://c4v.example.com/api/v1/auth/oidc/callback",
      postLogoutRedirectUrl: "https://c4v.example.com/login?signedOut=true",
      scopes: ["openid", "profile", "email"],
      groupsClaim: "groups",
    });
  });

  test("builds the Entra ID issuer from the tenant id", () => {
    const config = loadConfig({
      ...REQUIRED,
      C4V_OIDC_PROVIDER: "entra-id",
      C4V_OIDC_ENTRA_TENANT_ID: TENANT.toUpperCase(),
      C4V_OIDC_CLIENT_ID: "00000000-1111-2222-3333-444444444444",
      C4V_OIDC_CLIENT_SECRET: "entra-client-secret",
      C4V_OIDC_GROUPS_CLAIM: "roles",
    });
    expect(config.oidc).toMatchObject({
      provider: "entra-id",
      issuer: `https://login.microsoftonline.com/${TENANT}/v2.0`,
      clientSecret: "entra-client-secret",
      groupsClaim: "roles",
      redirectUrl: "http://localhost:3000/api/v1/auth/oidc/callback",
    });
  });

  test("accepts an explicit issuer for Entra ID (national clouds)", () => {
    const config = loadConfig({
      ...REQUIRED,
      C4V_OIDC_PROVIDER: "entra-id",
      C4V_OIDC_ISSUER: `https://login.microsoftonline.us/${TENANT}/v2.0`,
      C4V_OIDC_CLIENT_ID: "c4visual",
    });
    expect(config.oidc?.issuer).toBe(`https://login.microsoftonline.us/${TENANT}/v2.0`);
  });

  test("reads scopes, URLs and the groups claim", () => {
    const config = loadConfig({
      ...GENERIC,
      C4V_OIDC_SCOPES: "openid, profile groups  openid",
      C4V_OIDC_REDIRECT_URL: "https://proxy.example.com/c4v/api/v1/auth/oidc/callback",
      C4V_OIDC_POST_LOGOUT_REDIRECT_URL: "https://proxy.example.com/c4v/",
      C4V_OIDC_GROUPS_CLAIM: "realm_access.roles",
    });
    expect(config.oidc).toMatchObject({
      scopes: ["openid", "profile", "groups"],
      redirectUrl: "https://proxy.example.com/c4v/api/v1/auth/oidc/callback",
      postLogoutRedirectUrl: "https://proxy.example.com/c4v/",
      groupsClaim: "realm_access.roles",
    });
  });

  test("allows plain http only for a local issuer", () => {
    const local = { ...GENERIC, C4V_OIDC_ISSUER: "http://localhost:8080/realms/dev" };
    expect(loadConfig(local).oidc?.issuer).toBe("http://localhost:8080/realms/dev");
    expect(issuesOf({ ...GENERIC, C4V_OIDC_ISSUER: "http://idp.example.com" })).toEqual([
      expect.stringMatching(/^C4V_OIDC_ISSUER: must be https/),
    ]);
  });

  test.each([
    ["an issuer without a provider", { ...REQUIRED, C4V_OIDC_ISSUER: "https://idp.example.com" }],
    ["an unknown provider", { ...GENERIC, C4V_OIDC_PROVIDER: "okta" }],
  ])("rejects %s", (_case, env) => {
    expect(issuesOf(env)).toEqual([expect.stringMatching(/^C4V_OIDC_PROVIDER: /)]);
  });

  test.each([
    ["a missing client id", { C4V_OIDC_CLIENT_ID: undefined }, "C4V_OIDC_CLIENT_ID"],
    ["a missing issuer", { C4V_OIDC_ISSUER: undefined }, "C4V_OIDC_ISSUER"],
    [
      "an issuer with a query",
      { C4V_OIDC_ISSUER: "https://idp.example.com/?x=1" },
      "C4V_OIDC_ISSUER",
    ],
    [
      "a tenant id on a generic provider",
      { C4V_OIDC_ENTRA_TENANT_ID: TENANT },
      "C4V_OIDC_ENTRA_TENANT_ID",
    ],
    ["scopes without openid", { C4V_OIDC_SCOPES: "profile email" }, "C4V_OIDC_SCOPES"],
    ["a groups claim with spaces", { C4V_OIDC_GROUPS_CLAIM: "my groups" }, "C4V_OIDC_GROUPS_CLAIM"],
    ["a relative redirect URL", { C4V_OIDC_REDIRECT_URL: "/callback" }, "C4V_OIDC_REDIRECT_URL"],
  ])("rejects a generic provider with %s", (_case, overrides, variable) => {
    expect(issuesOf({ ...GENERIC, ...overrides })).toEqual([
      expect.stringMatching(`^${variable}: `),
    ]);
  });

  test.each([
    ["no tenant id or issuer", {}],
    ["a tenant name instead of its id", { C4V_OIDC_ENTRA_TENANT_ID: "contoso.onmicrosoft.com" }],
    ["the multi-tenant endpoint", { C4V_OIDC_ENTRA_TENANT_ID: "common" }],
    [
      "both a tenant id and an issuer",
      {
        C4V_OIDC_ENTRA_TENANT_ID: TENANT,
        C4V_OIDC_ISSUER: `https://login.microsoftonline.com/${TENANT}/v2.0`,
      },
    ],
  ])("rejects Entra ID with %s", (_case, overrides) => {
    const env = {
      ...REQUIRED,
      C4V_OIDC_PROVIDER: "entra-id",
      C4V_OIDC_CLIENT_ID: "c4visual",
      ...overrides,
    };
    expect(issuesOf(env)).toEqual([expect.stringMatching(/^C4V_OIDC_ENTRA_TENANT_ID: /)]);
  });

  test("never puts the client secret into the error message", () => {
    const env = {
      ...GENERIC,
      C4V_OIDC_CLIENT_ID: undefined,
      C4V_OIDC_CLIENT_SECRET: "s3cr3t-v4lue",
    };
    let message = "";
    try {
      loadConfig(env);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("C4V_OIDC_CLIENT_ID");
    expect(message).not.toContain("s3cr3t-v4lue");
  });
});

describe("loadConfig: local accounts (C4V_LOCAL_ACCOUNTS, ADR-0038)", () => {
  const OIDC = {
    ...REQUIRED,
    C4V_OIDC_PROVIDER: "generic",
    C4V_OIDC_ISSUER: "https://keycloak.example.com/realms/werk",
    C4V_OIDC_CLIENT_ID: "c4visual",
  };

  test("auto, the default: on without a company login, off with one", () => {
    expect(loadConfig(REQUIRED).localAccounts).toEqual({ setting: "auto", enabled: true });
    expect(loadConfig({ ...REQUIRED, C4V_LOCAL_ACCOUNTS: "auto" }).localAccounts.enabled).toBe(
      true,
    );
    expect(loadConfig(OIDC).localAccounts).toEqual({ setting: "auto", enabled: false });
  });

  test("true turns them on beside the company login, false off without one", () => {
    expect(loadConfig({ ...OIDC, C4V_LOCAL_ACCOUNTS: "true" }).localAccounts).toEqual({
      setting: "true",
      enabled: true,
    });
    expect(loadConfig({ ...REQUIRED, C4V_LOCAL_ACCOUNTS: "false" }).localAccounts).toEqual({
      setting: "false",
      enabled: false,
    });
  });

  test("any other value is refused by name", () => {
    expect(issuesOf({ ...REQUIRED, C4V_LOCAL_ACCOUNTS: "yes" })).toEqual([
      "C4V_LOCAL_ACCOUNTS: must be one of auto, true, false",
    ]);
  });

  test("a public demo (ADR-0037) has them off and refuses to start with them on", () => {
    const DEMO = { ...REQUIRED, C4V_PUBLIC_DEMO: "true" };
    // `auto` without OIDC would be on: not in a public demo.
    expect(loadConfig(DEMO).localAccounts).toEqual({ setting: "auto", enabled: false });
    expect(loadConfig({ ...DEMO, C4V_LOCAL_ACCOUNTS: "false" }).localAccounts.enabled).toBe(false);
    expect(issuesOf({ ...DEMO, C4V_LOCAL_ACCOUNTS: "true" })).toEqual([
      "C4V_LOCAL_ACCOUNTS: local accounts cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
    ]);
  });
});

describe("configErrorReport", () => {
  function errorOf(env: Record<string, string | undefined>): ConfigError {
    try {
      loadConfig(env);
    } catch (error) {
      if (error instanceof ConfigError) return error;
      throw error;
    }
    throw new Error("expected a ConfigError");
  }

  test("points to the compose .env, the installation guide and the local development file", () => {
    const error = errorOf({ DATABASE_URL: REQUIRED.DATABASE_URL, C4V_SESSION_SECRET: "short" });
    expect(configErrorReport(error)).toBe(
      [
        "Invalid configuration:",
        "  C4V_SESSION_SECRET: must be at least 32 characters",
        "Docker (compose.yaml): fix .env next to compose.yaml; .env.example explains every variable, docs/operate/install.md the installation.",
        "Local development: fix apps/server/.env; apps/server/.env.example explains every variable.",
        "",
      ].join("\n"),
    );
  });

  test("a conflicting build stamp is a line of the report, not a crash at import", () => {
    const error = errorOf({ ...REQUIRED, C4V_VERSION: "v99.0.0", C4V_COMMIT: "abc" });
    expect(configErrorReport(error)).toBe(
      [
        "Invalid configuration:",
        "  C4V_COMMIT: must be the full 40-character lowercase git commit",
        `  C4V_VERSION: must match the root package.json version ${packageJson.version} (or be dev)`,
        "Docker (compose.yaml): fix .env next to compose.yaml; .env.example explains every variable, docs/operate/install.md the installation.",
        "Local development: fix apps/server/.env; apps/server/.env.example explains every variable.",
        "",
      ].join("\n"),
    );
    // Among the other problems, sorted with them.
    expect(
      issuesOf({ C4V_SESSION_SECRET: REQUIRED.C4V_SESSION_SECRET, C4V_COMMIT: "abc" }),
    ).toEqual([
      "C4V_COMMIT: must be the full 40-character lowercase git commit",
      expect.stringMatching(/^DATABASE_URL: /),
    ]);
    expect(() => loadConfig({ ...REQUIRED, C4V_VERSION: "dev" })).not.toThrow();
  });

  test("a C4V_BRAND_* refusal also names the customisation guide", () => {
    const error = errorOf({ ...REQUIRED, C4V_BRAND_ACCENT: "#ffff00" });
    expect(error.issues).toEqual([expect.stringMatching(/^C4V_BRAND_ACCENT: /)]);
    expect(configErrorReport(error)).toBe(
      [
        error.message,
        "Docker (compose.yaml): fix .env next to compose.yaml; .env.example explains every variable, docs/operate/install.md the installation.",
        "Local development: fix apps/server/.env; apps/server/.env.example explains every variable.",
        "Branding (C4V_BRAND_*): see docs/operate/customization.md, section Company branding.",
        "",
      ].join("\n"),
    );
  });

  test("names the customisation guide for a brand problem among others", () => {
    const report = configErrorReport(
      new ConfigError([
        "C4V_BRAND_NAME: must be at most 80 characters",
        "DATABASE_URL: is required",
      ]),
    );
    expect(report).toContain("docs/operate/customization.md");
    expect(configErrorReport(new ConfigError(["DATABASE_URL: is required"]))).not.toContain(
      "customization.md",
    );
  });
});

test("an invalid admin hash gives the Docker operator and source developer usable commands", () => {
  const issues = issuesOf({
    ...REQUIRED,
    C4V_ADMIN_USERNAME: "admin",
    C4V_ADMIN_PASSWORD_HASH: "not-a-password-hash",
  }).join("\n");
  expect(issues).toContain("docker compose run --rm --no-deps c4visual node hash-password.mjs");
  expect(issues).toContain("pnpm --filter @c4visual/server hash-password");
  expect(issues).not.toContain("not-a-password-hash");
});

describe("the knowledge container's credential", () => {
  const TOKEN = "knowledge-credential-0123456789abcdef";

  test("comes from the variable or the file; empty means that there is no container", () => {
    const folder = mkdtempSync(join(tmpdir(), "c4v-knowledge-token-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const file = join(folder, "token");
    writeFileSync(file, `${TOKEN}\n`);
    expect(loadConfig({ ...REQUIRED, C4V_KNOWLEDGE_TOKEN: TOKEN }).knowledgeContainer.token).toBe(
      TOKEN,
    );
    expect(
      loadConfig({ ...REQUIRED, C4V_KNOWLEDGE_TOKEN_FILE: file }).knowledgeContainer.token,
    ).toBe(TOKEN);
    expect(
      loadConfig({ ...REQUIRED, C4V_KNOWLEDGE_TOKEN: "" }).knowledgeContainer.token,
    ).toBeNull();
    writeFileSync(file, "too short");
    expect(() => loadConfig({ ...REQUIRED, C4V_KNOWLEDGE_TOKEN_FILE: file })).toThrow(
      "C4V_KNOWLEDGE_TOKEN_FILE: its content must be at least 32",
    );
    expect(() =>
      loadConfig({ ...REQUIRED, C4V_KNOWLEDGE_TOKEN: TOKEN, C4V_KNOWLEDGE_TOKEN_FILE: file }),
    ).toThrow("configure only one");
  });

  test("a short one is refused without being repeated, and any in a public demo", () => {
    let message = "";
    try {
      loadConfig({ ...REQUIRED, C4V_KNOWLEDGE_TOKEN: "short-secret" });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("C4V_KNOWLEDGE_TOKEN: must be at least 32 characters");
    expect(message).not.toContain("short-secret");
    expect(() =>
      loadConfig({ ...REQUIRED, C4V_PUBLIC_DEMO: "true", C4V_KNOWLEDGE_TOKEN: TOKEN }),
    ).toThrow("C4V_KNOWLEDGE_TOKEN: the knowledge container cannot run in a public demo");
  });
});

describe("every problem begins with the name of one variable, which the support file shows (ADR-0056)", () => {
  const nameOf = (issue: string) => /^([A-Z][A-Z0-9_]*): ./.exec(issue)?.[1];

  test("whatever a variable is set to, alone or beside every other one", () => {
    const refused = new Set<string>();
    const problems = (env: Record<string, string>) => {
      try {
        loadConfig(env);
      } catch (error) {
        if (!(error instanceof ConfigError)) throw error;
        for (const issue of error.issues) {
          const name = nameOf(issue);
          expect(CONFIG_VARIABLES, issue).toContain(name);
          refused.add(name as string);
        }
      }
    };
    const values = ["\u0001 no value at all", "true", "-1", "https://a.example"];
    for (const value of values) {
      const all = Object.fromEntries(CONFIG_VARIABLES.map((name) => [name, value]));
      problems(all);
      problems({ ...all, ...REQUIRED });
      for (const name of CONFIG_VARIABLES) {
        problems({ ...REQUIRED, [name]: value });
        // Beside the one of a pair: `…` and `…_FILE`.
        problems({ ...REQUIRED, [name]: value, [`${name}_FILE`]: value });
      }
    }
    problems({});
    expect(refused).toContain("ANTHROPIC_API_KEY_FILE");
    expect(refused.size).toBeGreaterThan(40);
  });

  test("also those that depend on a file or on two settings", () => {
    const source = readFileSync(new URL("../src/config.ts", import.meta.url), "utf8");
    const made = [...source.matchAll(/new ConfigError\(\s*\[\s*(["`])(.*?)\1/gs)].map(
      ([, , text]) => text,
    );
    expect(made.length).toBeGreaterThan(12);
    for (const issue of made) expect(CONFIG_VARIABLES, issue).toContain(nameOf(issue as string));
    // The others hand on what was collected: by the settings, the image's stamps and the branding.
    const all = source.split("new ConfigError(").length - 1;
    expect(all - made.length).toBe(3);
    const collected = [...source.matchAll(/issues\.push\(\s*(["`])(.*?)\1/gs)];
    expect(collected.length).toBeGreaterThan(2);
    for (const [, , issue] of collected)
      expect(CONFIG_VARIABLES, issue).toContain(nameOf(issue as string));
  });
});
