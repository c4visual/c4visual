import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import {
  ConfigError,
  configErrorReport,
  loadConfig,
  MAIL_OFF,
  parseSmtpUrl,
} from "../src/config.ts";

// The notifications' configuration (ADR-0036: environment only, off by default): an smtp:// or
// smtps:// URL (or a file with it, only one), a sender, and the public URL the links start with.
// Invalid values are startup errors that name the variable, never the value, a path or file
// contents; a URL without a sender, or a sender without a URL, leaves mail off.

const base = { DATABASE_URL: "postgres://test@localhost/test", C4V_SESSION_SECRET: "s".repeat(32) };
const PASSWORD = "p@ss/word-for-config-test";
const URL = `smtp://mailer:${encodeURIComponent(PASSWORD)}@mail.example.com:587`;
const FROM = "C4visual <c4visual@example.com>";
const PUBLIC = "https://c4visual.example.com";
const dir = mkdtempSync(join(tmpdir(), "c4v-mail-config-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function failureOf(env: Record<string, string>): string {
  try {
    loadConfig({ ...base, ...env });
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return String(error);
  }
  throw new Error("expected a ConfigError");
}

describe("mail configuration", () => {
  test("off without variables, and with empty ones as compose.yaml passes them", () => {
    expect(loadConfig(base).mail).toEqual(MAIL_OFF);
    expect(MAIL_OFF).toEqual({ smtp: null, from: null });
    expect(
      loadConfig({ ...base, C4V_SMTP_URL: "", C4V_SMTP_URL_FILE: "", C4V_MAIL_FROM: "" }).mail,
    ).toEqual(MAIL_OFF);
  });

  test("the URL's host, port, TLS mode and percent-decoded login; the sender as written", () => {
    expect(
      loadConfig({ ...base, C4V_SMTP_URL: URL, C4V_MAIL_FROM: FROM, C4V_PUBLIC_URL: PUBLIC }).mail,
    ).toEqual({
      smtp: {
        host: "mail.example.com",
        port: 587,
        secure: false,
        requireTls: true,
        auth: { user: "mailer", pass: PASSWORD },
      },
      from: FROM,
    });
    const tls = loadConfig({
      ...base,
      C4V_SMTP_URL: "smtps://mail.example.com",
      C4V_MAIL_FROM: "c4visual@example.com",
      C4V_PUBLIC_URL: PUBLIC,
    }).mail;
    expect(tls.smtp).toEqual({
      host: "mail.example.com",
      port: 465,
      secure: true,
      requireTls: false,
      auth: null,
    });
    expect(tls.from).toBe("c4visual@example.com");
    // A local mail catcher: no login, no TLS, the default port of smtp://.
    expect(
      loadConfig({
        ...base,
        C4V_SMTP_URL: "smtp://localhost",
        C4V_MAIL_FROM: FROM,
        C4V_PUBLIC_URL: "http://localhost:3000",
      }).mail.smtp,
    ).toEqual({ host: "localhost", port: 587, secure: false, requireTls: false, auth: null });
  });

  test.each([
    ["localhost", false],
    ["127.0.0.1", false],
    ["[::1]", false],
    ["mail.example.com", true],
  ])("a login over smtp:// needs STARTTLS except on this machine: %s", (host, requireTls) => {
    expect(parseSmtpUrl(`smtp://mailer:secret@${host}`)).toMatchObject({ requireTls });
  });

  test("one of the two alone leaves mail off and needs no public URL", () => {
    expect(loadConfig({ ...base, C4V_SMTP_URL: URL }).mail).toMatchObject({ from: null });
    expect(loadConfig({ ...base, C4V_SMTP_URL: URL }).mail.smtp).not.toBeNull();
    expect(loadConfig({ ...base, C4V_MAIL_FROM: FROM }).mail).toEqual({ smtp: null, from: FROM });
  });

  test("the URL from a file, read at startup; only one of the two", () => {
    const file = join(dir, "smtp-url");
    writeFileSync(file, `${URL}\n`);
    expect(
      loadConfig({ ...base, C4V_SMTP_URL_FILE: file, C4V_MAIL_FROM: FROM, C4V_PUBLIC_URL: PUBLIC })
        .mail.smtp?.auth,
    ).toEqual({ user: "mailer", pass: PASSWORD });

    expect(failureOf({ C4V_SMTP_URL: URL, C4V_SMTP_URL_FILE: file })).toContain(
      "C4V_SMTP_URL_FILE: configure only one of C4V_SMTP_URL and C4V_SMTP_URL_FILE",
    );
    const missing = failureOf({ C4V_SMTP_URL_FILE: join(dir, "missing") });
    expect(missing).toContain("C4V_SMTP_URL_FILE: cannot read the URL file");
    expect(missing).not.toContain(dir);

    const wrong = join(dir, "wrong");
    writeFileSync(wrong, `https://mailer:${PASSWORD}@mail.example.com\n`);
    const refused = failureOf({ C4V_SMTP_URL_FILE: wrong });
    expect(refused).toContain("C4V_SMTP_URL_FILE: its content must be an smtp:// or smtps:// URL");
    expect(refused).not.toContain(PASSWORD);
    expect(refused).not.toContain(dir);
  });

  test.each([
    ["another scheme", `https://mailer:${PASSWORD}@mail.example.com`],
    ["no host", "smtp://"],
    ["a path", `smtp://mailer:${PASSWORD}@mail.example.com/inbox`],
    ["a query", `smtp://mailer:${PASSWORD}@mail.example.com?tls=no`],
    ["a password without a user", `smtp://:${PASSWORD}@mail.example.com`],
    ["not a URL", `mail.example.com ${PASSWORD}`],
  ])("an SMTP URL with %s is a startup error that never shows the value", (_case, value) => {
    const failure = failureOf({ C4V_SMTP_URL: value, C4V_MAIL_FROM: FROM, C4V_PUBLIC_URL: PUBLIC });
    expect(failure).toContain("C4V_SMTP_URL: must be an smtp:// or smtps:// URL with a host");
    expect(failure).not.toContain(PASSWORD);
  });

  test.each(["not-an-address", "Name <no-at-sign>", "a@b.example\nBcc: x@y.example", "<a@b>"])(
    "the sender %j is a startup error",
    (from) => {
      expect(
        failureOf({ C4V_SMTP_URL: URL, C4V_MAIL_FROM: from, C4V_PUBLIC_URL: PUBLIC }),
      ).toContain("C4V_MAIL_FROM: must be an address (name@example.com) or a name and an address");
    },
  );

  test("mail needs C4V_PUBLIC_URL: the links in the mails start with it", () => {
    const failure = failureOf({ C4V_SMTP_URL: URL, C4V_MAIL_FROM: FROM });
    expect(failure).toContain(
      "C4V_PUBLIC_URL: is required when C4V_SMTP_URL and C4V_MAIL_FROM are set",
    );
    // What main.ts prints names where to fix it.
    try {
      loadConfig({ ...base, C4V_SMTP_URL: URL, C4V_MAIL_FROM: FROM });
    } catch (error) {
      expect(configErrorReport(error as ConfigError)).toContain(".env.example");
    }
  });
});
