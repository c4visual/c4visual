import { createTransport } from "nodemailer";
import type { SmtpConfig } from "../config.ts";

/** One mail as the notifications send it: plain text plus a simple HTML part (ADR-0036). */
export interface MailMessage {
  /** `C4V_MAIL_FROM`. */
  readonly from: string;
  /** The recipient's address from sign-in (`users.email`). Never logged or audited. */
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * Hands one mail to the SMTP server; rejects when the server did not take it. Default
 * {@link smtpTransport}; tests pass their own or point it at a fake SMTP server on loopback.
 */
export type MailTransport = (message: MailMessage) => Promise<void>;

/** How long a connection may take to open, greet and answer: a dead server never holds a send. */
export interface SmtpTimeouts {
  readonly connectMs: number;
  readonly greetingMs: number;
  readonly socketMs: number;
}

export const SMTP_TIMEOUTS: SmtpTimeouts = {
  connectMs: 10_000,
  greetingMs: 10_000,
  socketMs: 20_000,
};

/**
 * One mailbox, `address` or `name <address>`, as nodemailer takes it apart from the header's
 * syntax: the name as it is written (nodemailer quotes or encodes it) and the address. As one text
 * it would be read as an address list, where a colon starts a group and brackets hold a comment.
 * For `C4V_MAIL_FROM` and the recipient: a mail has exactly one.
 */
function mailbox(text: string): { readonly name: string; readonly address: string } {
  const named = /^(.*) <([^<>]+)>$/.exec(text);
  return named === null
    ? { name: "", address: text }
    : { name: (named[1] ?? "").trim(), address: named[2] ?? "" };
}

/**
 * The SMTP transport (nodemailer, MIT-0): one connection per mail, closed after it. `smtps://` is
 * TLS from the first byte; `smtp://` upgrades with STARTTLS when the server offers it, and must
 * (`requireTls`) when the URL carries a password for a host other than this machine. No
 * nodemailer logger: its debug output would carry addresses and the login.
 */
export function smtpTransport(
  smtp: SmtpConfig,
  timeouts: SmtpTimeouts = SMTP_TIMEOUTS,
): MailTransport {
  const transport = createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    requireTLS: smtp.requireTls,
    ...(smtp.auth === null ? {} : { auth: { user: smtp.auth.user, pass: smtp.auth.pass } }),
    connectionTimeout: timeouts.connectMs,
    greetingTimeout: timeouts.greetingMs,
    socketTimeout: timeouts.socketMs,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
  });
  return async (message) => {
    await transport.sendMail({
      from: mailbox(message.from),
      to: mailbox(message.to),
      subject: message.subject,
      text: message.text,
      html: message.html,
      // An auto-reply (out of office) answers nobody: these mails come from a machine.
      headers: { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All" },
    });
  };
}

/** `AUTH <mechanism>` and the base64 text after it, in a command the server repeats. */
const AUTH_ARGUMENT = /\b(AUTH\s+(?:PLAIN|LOGIN|CRAM-MD5|XOAUTH2)\s+)([a-z0-9+/=]{4,})/gi;
const ADDRESS = /[^\s<>@"',;:()]+@[^\s<>@"',;:()]+/g;

/**
 * What an error says. A refused connection to a host with several addresses (`localhost`: `::1`
 * and `127.0.0.1`) is an `AggregateError` with an empty message: its parts say what happened,
 * and failing those its `code` (`ESOCKET`) or name does.
 */
function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.message !== "") return error.message;
  const parts = (error instanceof AggregateError ? error.errors : [])
    .map((part: unknown) => (part instanceof Error ? part.message : String(part)))
    .filter((part) => part !== "");
  if (parts.length > 0) return parts.join("; ");
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && code !== "" ? code : error.name;
}

/**
 * A delivery error as the status page, the test mail's answer and the log may show it: one line,
 * at most 300 characters, never empty, without the SMTP login (user name, password, in any
 * encoding the server could echo) and without any mail address (the recipient's, the sender's).
 */
export function sanitizeMailError(error: unknown, smtp: SmtpConfig | null): string {
  let text = errorText(error);
  if (smtp?.auth) {
    // The login in one piece, before its parts: `AUTH PLAIN` sends the first form.
    const { user, pass } = smtp.auth;
    const base64 = (login: string) => Buffer.from(login, "utf8").toString("base64");
    const whole = [base64(`\0${user}\0${pass}`), base64(`${user}:${pass}`)];
    for (const login of whole) text = text.split(login).join("***");
    // Cut off by the server, the argument is the start of one of the forms; any other word after
    // the command is the server's own ("AUTH LOGIN not supported").
    const starts = [...whole, base64(user), base64(pass)].map((form) => form.toLowerCase());
    text = text.replace(AUTH_ARGUMENT, (found, command: string, argument: string) =>
      starts.some((form) => form.startsWith(argument.toLowerCase())) ? `${command}***` : found,
    );
  }
  const secrets = smtp?.auth ? [smtp.auth.pass, smtp.auth.user] : [];
  for (const secret of secrets) {
    if (secret === "") continue;
    for (const form of [
      secret,
      encodeURIComponent(secret),
      Buffer.from(secret, "utf8").toString("base64"),
    ]) {
      text = text.split(form).join("***");
    }
  }
  text = text.replace(ADDRESS, "<address>");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters become spaces
  text = text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}
