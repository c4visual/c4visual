import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { type AddressInfo, connect as connectTcp } from "node:net";
import { onTestFinished } from "vitest";
import type { Connect } from "../src/web/connection";

// A site on this machine that stands in for one on the internet. The connection is handed over in code: nothing in the program itself can lead
// it here, since the real one takes public addresses and certificates only.

export type Answer = {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string | string[]>>;
  readonly body?: string | Buffer;
  /** Breaks the connection off after the body. */
  readonly isBroken?: boolean;
  /** Never ends the answer. */
  readonly isOpen?: boolean;
};

export async function inventedSite(
  answer: (url: string, asked: IncomingMessage) => Answer | undefined,
) {
  const asked: {
    readonly url: string;
    readonly host: string | undefined;
    readonly headers: IncomingMessage["headers"];
    readonly at: number;
  }[] = [];
  const server = createServer((request, response: ServerResponse) => {
    const url = `https://${request.headers.host}${request.url}`;
    asked.push({
      url,
      host: request.headers.host,
      headers: request.headers,
      at: performance.now(),
    });
    const found = answer(request.url ?? "", request);
    // Never answered.
    if (found === undefined) return;
    const {
      status = 200,
      headers = { "content-type": "text/html; charset=utf-8" },
      body = "",
      isBroken,
      isOpen,
    } = found;
    response.writeHead(status, headers);
    if (isOpen === true) response.write(body);
    else if (isBroken === true) response.write(body, () => response.destroy());
    else response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const opened: string[] = [];
  const connect: Connect = async (to) => {
    opened.push(`${to.name}:${to.port}`);
    return connectTcp({ port, host: "127.0.0.1" });
  };
  return {
    connect,
    asked,
    opened,
    port,
    paths: () => asked.map(({ url }) => new URL(url).pathname),
  };
}
