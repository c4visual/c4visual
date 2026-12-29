import { createServer, type Server, type Socket } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";

/** One mail the fake server took: the envelope and the raw message (headers and MIME body). */
export interface ReceivedMail {
  readonly from: string;
  readonly to: readonly string[];
  /** `user` and `pass` of `AUTH PLAIN`, when the client logged in. */
  readonly auth: { readonly user: string; readonly pass: string } | null;
  readonly data: string;
}

export interface FakeSmtpServer {
  readonly port: number;
  readonly received: ReceivedMail[];
  /** The verb of every command, in order, with `tls:` before those that came encrypted (`["EHLO", "STARTTLS", "tls:EHLO"]`). */
  readonly commands: string[];
  /** Answers every `RCPT TO` with this line from now on (`"550 5.1.1 no such user"`); `null`: accepts. */
  rejectRecipients: string | null;
  close(): Promise<void>;
}

/**
 * A fake SMTP server on loopback (no network): speaks enough of RFC 5321 for nodemailer to hand
 * over a mail (`EHLO`, `AUTH PLAIN`, `MAIL FROM`, `RCPT TO`, `DATA`, `QUIT`). With
 * `credentials` it takes mail only after that login. Without `tls` it speaks no TLS; with it, it encrypts from the first
 * byte (`atOnce`) or offers `STARTTLS`.
 */
export async function startFakeSmtp(
  options: {
    readonly credentials?: { readonly user: string; readonly pass: string };
    readonly tls?: { readonly key: string; readonly cert: string; readonly atOnce: boolean };
  } = {},
): Promise<FakeSmtpServer> {
  const received: ReceivedMail[] = [];
  const commands: string[] = [];
  const sockets = new Set<Socket>();
  const state = { rejectRecipients: null as string | null };
  const encrypted = (socket: Socket) => {
    const secureContext = createSecureContext({ key: options.tls?.key, cert: options.tls?.cert });
    return new TLSSocket(socket, { isServer: true, secureContext });
  };
  const converse = (socket: Socket, secure: boolean) => {
    socket.on("error", () => {});
    socket.setEncoding("utf8");
    let buffer = "";
    let inData = false;
    let auth: ReceivedMail["auth"] = null;
    let from = "";
    let to: string[] = [];
    const reply = (line: string) => socket.write(`${line}\r\n`);
    const command = (line: string) => {
      const verb = line.slice(0, 4).toUpperCase();
      const isStartTls = line.toUpperCase() === "STARTTLS";
      commands.push(`${secure ? "tls:" : ""}${isStartTls ? "STARTTLS" : verb}`);
      if (verb === "EHLO") {
        const offer = options.tls !== undefined && !secure ? "250-STARTTLS\r\n" : "";
        socket.write(`250-fake-smtp\r\n${offer}250-AUTH PLAIN\r\n250 8BITMIME\r\n`);
      } else if (isStartTls && options.tls !== undefined && !secure) {
        reply("220 2.0.0 go ahead");
        socket.removeAllListeners("data");
        converse(encrypted(socket), true);
      } else if (verb === "HELO") reply("250 fake-smtp");
      else if (verb === "AUTH") {
        const [, mechanism, token] = line.split(" ");
        const [, user = "", pass = ""] = Buffer.from(token ?? "", "base64")
          .toString("utf8")
          .split("\u0000");
        const expected = options.credentials;
        if (
          mechanism?.toUpperCase() === "PLAIN" &&
          (expected === undefined || (expected.user === user && expected.pass === pass))
        ) {
          auth = { user, pass };
          reply("235 2.7.0 authenticated");
        } else reply("535 5.7.8 authentication failed");
      } else if (verb === "MAIL") {
        if (options.credentials !== undefined && auth === null) {
          reply("530 5.7.0 authentication required");
          return;
        }
        from = /<([^>]*)>/.exec(line)?.[1] ?? "";
        to = [];
        reply("250 2.1.0 ok");
      } else if (verb === "RCPT") {
        if (state.rejectRecipients !== null) {
          reply(state.rejectRecipients);
          return;
        }
        to.push(/<([^>]*)>/.exec(line)?.[1] ?? "");
        reply("250 2.1.5 ok");
      } else if (verb === "DATA") {
        inData = true;
        reply("354 end with <CRLF>.<CRLF>");
      } else if (verb === "RSET") reply("250 2.0.0 ok");
      else if (verb === "QUIT") {
        reply("221 2.0.0 bye");
        socket.end();
      } else reply("502 5.5.2 not implemented");
    };
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) return;
          received.push({ from, to, auth, data: buffer.slice(0, end) });
          buffer = buffer.slice(end + 5);
          inData = false;
          reply("250 2.0.0 queued");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end === -1) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        command(line);
      }
    });
  };
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    const atOnce = options.tls?.atOnce === true;
    const talk = atOnce ? encrypted(socket) : socket;
    converse(talk, atOnce);
    talk.write("220 fake-smtp ESMTP\r\n");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return {
    port: address.port,
    received,
    commands,
    get rejectRecipients() {
      return state.rejectRecipients;
    },
    set rejectRecipients(value) {
      state.rejectRecipients = value;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
