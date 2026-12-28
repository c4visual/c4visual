import net from "node:net";
import { KNOWLEDGE_JOBS_PATHS, KNOWLEDGE_VERSION_HEADER } from "@c4visual/api-contract";
import { test } from "vitest";
import { buildInfo } from "../src/version.ts";
import { useTestServer } from "./helpers.ts";
const startServer = useTestServer({ warm: true });
const TOKEN = "knowledge-test-credential-0123456789";
const V = buildInfo().version;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const req = (body = '{"lane":"wiki"}', len = body.length, v = V, url: string = KNOWLEDGE_JOBS_PATHS.wait, token = TOKEN) =>
  `POST ${url} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${token}\r\n${KNOWLEDGE_VERSION_HEADER}: ${v}\r\nContent-Type: application/json\r\nContent-Length: ${len}\r\n\r\n${body}`;
async function raw(port: number, data: string, ms = 300) {
  const s = net.connect(port, "127.0.0.1"); let out = "";
  s.on("data", (d) => (out += d)); s.on("error", () => {});
  s.write(data); await sleep(ms); s.destroy(); await sleep(50); return out;
}
const status = (o: string) => o.match(/HTTP\/1\.1 \d+/g);
test("pipelining", { timeout: 60000 }, async () => {
  const server = await startServer({ config: { knowledge: { token: TOKEN } } });
  const a = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const port = Number(new URL(a).port);
  console.log("before", status(await raw(port, req(), 300)), "(null = held open, admitted)");
  for (let i = 0; i < 2; i++) await raw(port, req().repeat(3), 500);
  await sleep(1000);
  console.log("after pipelined+closed", status(await raw(port, req(), 300)));
  await sleep(1000);
  console.log("again", status(await raw(port, req(), 300)));
});
test("urls, flood", { timeout: 60000 }, async () => {
  const server = await startServer({ config: { knowledge: { token: TOKEN } } });
  const a = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const port = Number(new URL(a).port);
  for (const u of ["/internal/%6bnowledge/jobs/wait", "/Internal/Knowledge/jobs/wait", "/internal/knowledge/jobs/wait/", "//internal/knowledge/jobs/wait", "/internal/knowledge/jobs/wait?x=1", "/internal/knowledge/jobs/wait;a"]) 
    console.log(u, status(await raw(port, req("{}", 2, V, u, "x".repeat(32)), 100)));
  const n0 = server.logs.length;
  let all = "";
  for (let i = 0; i < 500; i++) all += req("{}", 2, i % 2 ? "1.0.0" : "1.0.1");
  await raw(port, all, 1500);
  console.log("log lines from 500 alternating versions", server.logs.length - n0);
  const n1 = server.logs.length;
  for (let i = 0; i < 100; i++) await server.app.inject({ method: "POST", url: KNOWLEDGE_JOBS_PATHS.wait, headers: { authorization: `Bearer ${TOKEN}`, [KNOWLEDGE_VERSION_HEADER]: V }, payload: { lane: "zz" } });
  console.log("log lines from 100 bad wait bodies", server.logs.length - n1);
});
