import { createServer, type IncomingMessage } from "node:http";
import { type AddressInfo, connect, type Socket } from "node:net";

export interface ProxyOptions {
  /** Answer 407 to every `CONNECT` whose `Proxy-Authorization` header is not exactly this. */
  readonly requireAuthorization?: string;
}

export interface TestProxy {
  /** `http://127.0.0.1:<port>`, without credentials. */
  readonly url: string;
  /** The `host:port` of every `CONNECT`, in order, also the refused ones. */
  readonly connects: string[];
  /** The `Proxy-Authorization` header of every `CONNECT`, in order (`null`: none). */
  readonly authorizations: (string | null)[];
  /** Requests that were no `CONNECT` (a plain-http request through the proxy). */
  readonly others: string[];
  close(): Promise<void>;
}

/**
 * A minimal outbound HTTP proxy on `127.0.0.1` for the mirror tests: it answers
 * `CONNECT host:port` with a TCP tunnel to that address, so git's https stays end to end, and
 * refuses every other request (405). With `requireAuthorization`, a `CONNECT` without that exact
 * `Proxy-Authorization` gets 407 and `Proxy-Authenticate: Basic`, as a company proxy answers.
 */
export async function startProxy(options: ProxyOptions = {}): Promise<TestProxy> {
  const connects: string[] = [];
  const authorizations: (string | null)[] = [];
  const others: string[] = [];
  const sockets = new Set<Socket>();
  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  };
  const server = createServer((request, response) => {
    others.push(`${request.method} ${request.url}`);
    response.writeHead(405, { connection: "close" }).end();
  });
  server.on("connection", track);
  server.on("connect", (request: IncomingMessage, client: Socket, head: Buffer) => {
    const target = request.url ?? "";
    connects.push(target);
    const authorization = request.headers["proxy-authorization"] ?? null;
    authorizations.push(authorization);
    if (
      options.requireAuthorization !== undefined &&
      authorization !== options.requireAuthorization
    ) {
      client.end(
        "HTTP/1.1 407 Proxy Authentication Required\r\n" +
          'Proxy-Authenticate: Basic realm="test"\r\n' +
          "Content-Length: 0\r\nConnection: close\r\n\r\n",
      );
      return;
    }
    const match = /^([^:]+):(\d+)$/.exec(target);
    if (match === null) {
      client.end("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = connect(Number(match[2]), match[1], () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    track(upstream);
    const end = () => {
      upstream.destroy();
      client.destroy();
    };
    upstream.on("error", end);
    client.on("error", end);
    client.on("close", end);
    upstream.on("close", end);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    connects,
    authorizations,
    others,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
        for (const socket of sockets) socket.destroy();
      }),
  };
}
