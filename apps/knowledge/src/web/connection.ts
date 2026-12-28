import { lookup } from "node:dns/promises";
import { connect as connectTcp, type Socket } from "node:net";
import { connect as connectTls, type TLSSocket } from "node:tls";
import { isPublicAddress } from "./addresses";
import { NotFetched } from "./not-fetched";

// Opens the one kind of connection the container makes to the outside: TLS to an allowed name, at an address that was checked. No variable and no option leaves a
// check out; a test hands in a connection of its own instead (`Connect`).

export interface Destination {
  /** The name on the certificate. */
  readonly name: string;
  readonly port: number;
}

/** Opens an encrypted connection; ends with the signal. */
export type Connect = (to: Destination, signal: AbortSignal) => Promise<Socket>;

const MOST_ADDRESSES = 4;
const ADDRESS_MS = 4000;

export type Resolve = (name: string) => Promise<readonly string[]>;

/** The container's own resolver, asked once for each connection. */
const ownResolver: Resolve = async (name) =>
  (await lookup(name, { all: true, verbatim: true })).map(({ address }) => address);

/**
 * Straight to the host. All its addresses must be public: a name with one that is not belongs to somebody who tries things. The connection goes to
 * an address that was checked, so another answer to the same question a moment later changes nothing.
 */
export const straight =
  (resolve: Resolve = ownResolver, open: typeof encrypted = encrypted): Connect =>
  async ({ name, port }, signal) => {
    let addresses: readonly string[];
    try {
      // The system's own way to ask cannot be stopped, but nobody has to wait for it.
      addresses = await Promise.race([resolve(name), whenAborted(signal)]);
    } catch {
      throw new NotFetched("name");
    }
    if (addresses.length === 0) throw new NotFetched("name");
    if (!addresses.every(isPublicAddress)) throw new NotFetched("not-public");
    // One of them may be out of order, or of a kind this network cannot reach. All of them have been checked.
    let failure = new NotFetched("connection");
    for (const host of addresses.slice(0, MOST_ADDRESSES)) {
      signal.throwIfAborted();
      try {
        const own = AbortSignal.any([signal, AbortSignal.timeout(ADDRESS_MS)]);
        return await open({ host, port, name }, own);
      } catch (error) {
        if (!(error instanceof NotFetched) || error.reason !== "connection") throw error;
        failure = error;
      }
    }
    throw failure;
  };

const whenAborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new Error("aborted"));
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });

/** Through the company's proxy, which has to refuse private addresses itself: the container does not see the address behind the name. */
export const throughProxy = (proxy: URL): Connect => {
  const user = decodeURIComponent(proxy.username);
  const login =
    user === ""
      ? ""
      : `Proxy-Authorization: Basic ${Buffer.from(`${user}:${decodeURIComponent(proxy.password)}`).toString("base64")}\r\n`;
  return async ({ name, port }, signal) => {
    const target = `${name}:${port}`;
    const socket = connectTcp({
      host: proxy.hostname.replace(/^\[|\]$/g, ""),
      port: Number(proxy.port || 80),
    });
    try {
      await ready(socket, "connect", signal);
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${login}\r\n`);
      await tunnel(socket, signal);
    } catch (error) {
      socket.destroy();
      throw error instanceof NotFetched ? error : new NotFetched("proxy");
    }
    return encrypted({ socket, name }, signal);
  };
};

/** @throws NotFetched `certificate`, `connection` */
export async function encrypted(
  to: { readonly name: string } & (
    | { readonly host: string; readonly port: number }
    | { readonly socket: Socket }
  ),
  signal: AbortSignal,
): Promise<TLSSocket> {
  const { name, ...where } = to;
  const socket = connectTls({
    ...where,
    servername: name,
    ALPNProtocols: ["http/1.1"],
    // Said outright: a variable of Node could switch it off otherwise.
    rejectUnauthorized: true,
  });
  await ready(socket, "secureConnect", signal);
  return socket;
}

/** Codes of errors that say something about the certificate. */
const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_|ISSUER|ALTNAME|HOSTNAME_MISMATCH/;

function ready(socket: Socket, event: "connect" | "secureConnect", signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const over = () => {
      socket.off(event, opened);
      socket.off("error", failed);
      socket.off("close", closed);
      signal.removeEventListener("abort", aborted);
    };
    const opened = () => {
      over();
      resolve();
    };
    const failed = (error: Error) => {
      over();
      socket.on("error", () => {});
      socket.destroy();
      const code = String((error as { code?: unknown }).code);
      reject(new NotFetched(CERTIFICATE.test(code) ? "certificate" : "connection"));
    };
    const closed = () => failed(new Error("closed"));
    const aborted = () => failed(new Error("aborted"));
    socket.once(event, opened);
    socket.once("error", failed);
    socket.once("close", closed);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) aborted();
  });
}

/** Waits for the proxy's answer; the tunnel is empty then, since we speak first in it. */
function tunnel(socket: Socket, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let head = "";
    const over = (error?: NotFetched) => {
      socket.off("data", data);
      socket.off("error", failed);
      socket.off("close", failed);
      signal.removeEventListener("abort", failed);
      if (error === undefined) resolve();
      else reject(error);
    };
    const failed = () => over(new NotFetched("proxy"));
    const data = (chunk: Buffer) => {
      head += chunk.toString("latin1");
      if (head.length > 16_384) return failed();
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      over(
        /^HTTP\/1\.[01] 2\d\d/.test(head) && end + 4 === head.length
          ? undefined
          : new NotFetched("proxy"),
      );
    };
    socket.on("data", data);
    socket.once("error", failed);
    socket.once("close", failed);
    signal.addEventListener("abort", failed, { once: true });
  });
}
