// The test pre-receive hook (test/git-http-relay.ts, writeHooks): posts the ref updates from
// stdin, git's quarantine variables and the names of its environment variables to the relay's
// /hook, prints the answer as `remote:` lines and accepts the push on 200 only.
import { request } from "node:http";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const body = JSON.stringify({
  updates: Buffer.concat(chunks).toString("utf8"),
  objectDirectory: process.env.GIT_OBJECT_DIRECTORY,
  alternates: process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES,
  envNames: Object.keys(process.env),
});

const call = request(process.env.C4V_GIT_TEST_HOOK_URL, { method: "POST" }, (response) => {
  let text = "";
  response.setEncoding("utf8");
  response.on("data", (chunk) => {
    text += chunk;
  });
  response.on("end", () => {
    if (text) process.stderr.write(`${text}\n`);
    process.exit(response.statusCode === 200 ? 0 : 1);
  });
});
call.on("error", (error) => {
  process.stderr.write(`${error}\n`);
  process.exit(1);
});
call.end(body);
