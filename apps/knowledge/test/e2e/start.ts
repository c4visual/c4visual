// The knowledge container of `pnpm e2e` (#662): the real program with an invented wiki in place of the internet. It is built and started by scripts/e2e.mjs and is
// no part of the image. The connection is handed over in code; everything else is as in production, the lists of hosts and rules included.
import { createServer } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { runContainer } from "../../src/run";
import { inventedMediaWiki } from "../invented-media-wiki";
import { MEDIA_WIKI, WIKI } from "./wiki";

const mediaWiki = inventedMediaWiki(MEDIA_WIKI);

const site = createServer((request, response) => {
  if (request.headers.host === MEDIA_WIKI.host) {
    const { status = 200, headers, body = "" } = mediaWiki(request.url ?? "/") ?? { status: 404 };
    response.writeHead(status, headers ?? { "content-type": "text/html; charset=utf-8" });
    response.end(body);
    return;
  }
  const page = request.headers.host === "wiki.example.com" ? WIKI[request.url ?? ""] : undefined;
  response.writeHead(page === undefined ? 404 : 200, {
    "content-type": page?.type ?? "text/html; charset=utf-8",
  });
  response.end(page?.body ?? "<title>Not here</title><p>There is no such page.</p>");
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const { port } = site.address() as AddressInfo;

await runContainer({ connect: async () => connect({ port, host: "127.0.0.1" }), pauseMs: 20 });
