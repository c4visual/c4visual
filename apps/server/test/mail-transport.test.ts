import { createServer } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { parseSmtpUrl, type SmtpConfig } from "../src/config.ts";
import { sanitizeMailError, smtpTransport } from "../src/mail/transport.ts";
import { type FakeSmtpServer, startFakeSmtp } from "./fake-smtp.ts";

// The SMTP transport (ADR-0036: nodemailer) against a fake SMTP server on loopback, no network:
// a mail arrives with its envelope, both parts and the auto-submitted headers; the URL's login is
// used; a refusal rejects with the server's line; a server that is not there fails fast; and what
// a failure shows never carries the login or an address.

const USER = "mailer";
const PASS = "pass:with/special@chars";
const MESSAGE = {
  from: "C4visual <c4visual@example.com>",
  to: "karl.key@example.com",
  subject: "C4visual: Vorschlag #7 „Vertrieb umbenennen“",
  text: "Guten Tag,\n\nzum Vorschlag gibt es eine Neuigkeit.\n",
  html: "<p>Guten Tag,</p>",
};

let server: FakeSmtpServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

function smtpOf(url: string): SmtpConfig {
  const smtp = parseSmtpUrl(url);
  if (smtp === null) throw new Error("not an SMTP URL");
  return smtp;
}

describe("smtpTransport", () => {
  test("hands a mail to the server: envelope, subject, text and HTML part, machine headers", async () => {
    server = await startFakeSmtp();
    await smtpTransport(smtpOf(`smtp://127.0.0.1:${server.port}`))(MESSAGE);

    expect(server.received).toHaveLength(1);
    const [mail] = server.received;
    expect(mail?.from).toBe("c4visual@example.com");
    expect(mail?.to).toEqual(["karl.key@example.com"]);
    expect(mail?.auth).toBeNull();
    expect(mail?.data).toContain("From: C4visual <c4visual@example.com>");
    expect(mail?.data).toContain("To: karl.key@example.com");
    expect(mail?.data).toContain("Auto-Submitted: auto-generated");
    expect(mail?.data).toContain("X-Auto-Response-Suppress: All");
    expect(mail?.data).toContain("multipart/alternative");
    expect(mail?.data).toContain("Content-Type: text/plain");
    expect(mail?.data).toContain("Content-Type: text/html");
    // The subject's umlauts and quotes travel encoded (RFC 2047).
    expect(mail?.data).toMatch(/Subject: =\?UTF-8\?/);
  });

  test("the sender's name goes out as it is written, quoted where the header needs it", async () => {
    server = await startFakeSmtp();
    const send = smtpTransport(smtpOf(`smtp://127.0.0.1:${server.port}`));
    for (const from of [
      "IT: C4visual <c4v@example.com>",
      "Muster (IT) <c4v@example.com>",
      "Muster, IT <c4v@example.com>",
      "c4v@example.com",
    ])
      await send({ ...MESSAGE, from });
    expect(server.received.map((mail) => mail.from)).toEqual(Array(4).fill("c4v@example.com"));
    expect(server.received.map((mail) => /^From: .*$/m.exec(mail.data)?.[0].trim())).toEqual([
      'From: "IT: C4visual" <c4v@example.com>',
      'From: "Muster (IT)" <c4v@example.com>',
      'From: "Muster, IT" <c4v@example.com>',
      "From: c4v@example.com",
    ]);
  });

  test("a mail has one recipient, with or without a name", async () => {
    server = await startFakeSmtp();
    const send = smtpTransport(smtpOf(`smtp://127.0.0.1:${server.port}`));
    for (const to of [
      "karl.key@example.com",
      "Key, Karl (IT) <karl.key@example.com>",
      "karl@müller.example",
    ])
      await send({ ...MESSAGE, to });
    expect(server.received.map((mail) => mail.to)).toEqual([
      ["karl.key@example.com"],
      ["karl.key@example.com"],
      ["karl@xn--mller-kva.example"],
    ]);
    // Two addresses in one text are no list: neither of them gets the mail alone or together.
    await send({ ...MESSAGE, to: "karl@example.com, eva@example.org" }).catch(() => undefined);
    const last = server.received.slice(3).flatMap((mail) => mail.to);
    expect(last).not.toContain("karl@example.com");
    expect(last).not.toContain("eva@example.org");
  });

  test("logs in with the URL's user name and password, percent-decoded", async () => {
    server = await startFakeSmtp({ credentials: { user: USER, pass: PASS } });
    const url = `smtp://${USER}:${encodeURIComponent(PASS)}@127.0.0.1:${server.port}`;
    await smtpTransport(smtpOf(url))(MESSAGE);
    expect(server.received[0]?.auth).toEqual({ user: USER, pass: PASS });
  });

  test("a wrong password rejects, and the sanitised error names neither login nor address", async () => {
    server = await startFakeSmtp({ credentials: { user: USER, pass: PASS } });
    const smtp = smtpOf(
      `smtp://${USER}:wrong-${encodeURIComponent(PASS)}@127.0.0.1:${server.port}`,
    );
    const failure = await smtpTransport(smtp)(MESSAGE).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect(server.received).toEqual([]);
    const shown = sanitizeMailError(failure, smtp);
    expect(shown).toContain("535");
    expect(shown).not.toContain(PASS);
    expect(shown).not.toContain(USER);
  });

  test("a refused recipient rejects with the server's line, without the address", async () => {
    server = await startFakeSmtp();
    server.rejectRecipients = "550 5.1.1 no such user";
    const smtp = smtpOf(`smtp://127.0.0.1:${server.port}`);
    const failure = await smtpTransport(smtp)(MESSAGE).then(
      () => null,
      (error: unknown) => error,
    );
    const shown = sanitizeMailError(failure, smtp);
    expect(shown).toContain("550");
    expect(shown).not.toContain("karl.key@example.com");
  });

  test("a server that is not there fails instead of hanging", async () => {
    // A port nothing listens on: bind one, read its number, close it.
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const address = probe.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    await new Promise<void>((resolve) => probe.close(() => resolve()));

    const timeouts = { connectMs: 2000, greetingMs: 2000, socketMs: 2000 };
    const smtp = smtpOf(`smtp://127.0.0.1:${port}`);
    const failure = await smtpTransport(
      smtp,
      timeouts,
    )(MESSAGE).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect(sanitizeMailError(failure, smtp)).toContain("ECONNREFUSED");

    // `localhost` has two addresses: Node then rejects with an AggregateError whose own message
    // is empty. What the status page shows still says what happened.
    const local = smtpOf(`smtp://localhost:${port}`);
    const both = await smtpTransport(
      local,
      timeouts,
    )(MESSAGE).then(
      () => null,
      (error: unknown) => error,
    );
    expect(sanitizeMailError(both, local)).toContain("ECONNREFUSED");
  });

  test("a password for another machine is never sent without TLS", async () => {
    expect(smtpOf("smtp://mailer:secret@mail.example.com").requireTls).toBe(true);
    expect(smtpOf("smtp://mail.example.com").requireTls).toBe(false);
    expect(smtpOf("smtp://mailer:secret@localhost:1025").requireTls).toBe(false);
    expect(smtpOf("smtps://mailer:secret@mail.example.com")).toMatchObject({
      secure: true,
      requireTls: false,
      port: 465,
    });
  });
});

describe("sanitizeMailError", () => {
  const smtp = smtpOf(`smtp://${USER}:${encodeURIComponent(PASS)}@mail.example.com`);

  test("removes the login in every form a server could echo, and every address", () => {
    const base64 = Buffer.from(PASS, "utf8").toString("base64");
    const text = sanitizeMailError(
      new Error(
        `535 bad login ${USER} ${PASS} ${encodeURIComponent(PASS)} ${base64} for <anna@example.com>, bob@example.org`,
      ),
      smtp,
    );
    expect(text).toBe("535 bad login *** *** *** *** for <<address>>, <address>");

    // The refused command as the server repeats it: the whole login in one base64 text.
    const plain = Buffer.from(`\0${USER}\0${PASS}`, "utf8").toString("base64");
    const basic = Buffer.from(`${USER}:${PASS}`, "utf8").toString("base64");
    const echoed = (line: string) => sanitizeMailError(new Error(line), smtp);
    expect(echoed(`500 5.3.3 Unrecognized command 'AUTH PLAIN ${plain}'`)).toBe(
      "500 5.3.3 Unrecognized command 'AUTH PLAIN ***'",
    );
    expect(echoed(`500 unknown: ${plain} ${basic}`)).toBe("500 unknown: *** ***");
    // Cut off by the server, it is no known form any more; the command says what it is.
    expect(echoed(`500 unknown: AUTH PLAIN ${plain.slice(0, 20)}`)).toBe(
      "500 unknown: AUTH PLAIN ***",
    );
    const user = Buffer.from(USER, "utf8").toString("base64");
    expect(echoed(`500 unknown: AUTH LOGIN ${user.slice(0, 6)}...`)).toBe(
      "500 unknown: AUTH LOGIN ***...",
    );
  });

  test("keeps the server's own words after an AUTH command", () => {
    for (const line of [
      "504 5.7.4 AUTH LOGIN not supported here",
      "535 AUTH PLAIN mechanism disabled, enable TLS",
    ]) {
      expect(sanitizeMailError(new Error(line), smtp)).toBe(line);
    }
  });

  test("is never empty: an error without a message shows its parts, its code or its name", () => {
    const refused = new AggregateError(
      [new Error("connect ECONNREFUSED ::1:25"), new Error("connect ECONNREFUSED 127.0.0.1:25")],
      "",
    );
    expect(sanitizeMailError(refused, null)).toBe(
      "connect ECONNREFUSED ::1:25; connect ECONNREFUSED 127.0.0.1:25",
    );
    expect(sanitizeMailError(Object.assign(new Error(""), { code: "ESOCKET" }), null)).toBe(
      "ESOCKET",
    );
    expect(sanitizeMailError(new TypeError(""), null)).toBe("TypeError");
  });

  test("is one line of at most 300 characters", () => {
    const text = sanitizeMailError(new Error(`first\r\nsecond\n${"x".repeat(400)}`), null);
    expect(text.startsWith("first second x")).toBe(true);
    expect(text).toHaveLength(300);
    expect(text.endsWith("…")).toBe(true);
  });
});
