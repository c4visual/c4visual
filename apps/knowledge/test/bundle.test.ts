// What the image runs: the bundles in processes of their own.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, inject, onTestFinished, test } from "vitest";
import { type Heartbeat, Pulse, writeHeartbeat } from "../src/heartbeat";
import { fakeServer } from "./fake-server";

const TOKEN = "container-test-credential-0123456789";

/** Runs a bundle with a `/tmp` of its own; answers its output and exit code. */
function start(
  file: string,
  env: Record<string, string> = {},
  flags: readonly string[] = ["--disable-sigusr1"],
) {
  const folder = mkdtempSync(join(tmpdir(), "c4v-knowledge-run-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const run = (name: string) => {
    const child = spawn(process.execPath, [...flags, join(inject("dist"), name)], {
      env: { ...process.env, TMPDIR: folder, TEMP: folder, TMP: folder, ...env },
    });
    onTestFinished(() => void child.kill("SIGKILL"));
    const output: string[] = [];
    child.stdout.on("data", (data) => output.push(String(data)));
    child.stderr.on("data", (data) => output.push(String(data)));
    const ended = new Promise<number | null>((resolve) => child.once("close", resolve));
    return { child, ended, output: () => output.join("") };
  };
  return { ...run(file), again: run, heartbeat: join(folder, "c4visual-knowledge-heartbeat.json") };
}

async function until(condition: () => boolean): Promise<void> {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 5));
}

test("without an address it ends and names the variable", async () => {
  const run = start("knowledge.mjs", { C4V_KNOWLEDGE_SERVER_URL: "" });
  expect(await run.ended).toBe(1);
  expect(run.output()).toContain("C4V_KNOWLEDGE_SERVER_URL");
});

test("it does not start when a signal could open its debugger", async () => {
  const run = start("knowledge.mjs", { C4V_KNOWLEDGE_SERVER_URL: "http://127.0.0.1:9" }, []);
  expect(await run.ended).toBe(1);
  expect(run.output()).toContain("--disable-sigusr1");
});

test("it asks for both lanes and for texts, and is healthy while the server is away", async () => {
  const server = await fakeServer(() => null);
  const run = start("knowledge.mjs", {
    C4V_KNOWLEDGE_SERVER_URL: server.url,
    C4V_KNOWLEDGE_TOKEN: TOKEN,
  });
  await until(() => server.asked.length === 3);
  expect(server.asked.map(({ body }) => JSON.parse(String(body)).lane ?? "texts").sort()).toEqual([
    "other",
    "texts",
    "wiki",
  ]);
  const check = run.again("health.mjs");
  expect(await check.ended).toBe(0);
  expect(run.output()).not.toContain(TOKEN);
});

test("without a credential it goes on, asks without one and is not healthy", async () => {
  const server = await fakeServer(() => ({ status: 401, body: { refused: "not-set-up" } }));
  const run = start("knowledge.mjs", {
    C4V_KNOWLEDGE_SERVER_URL: server.url,
    C4V_KNOWLEDGE_TOKEN: "",
  });
  await until(() => server.asked.length === 3);
  expect(server.asked[0]?.headers.authorization).toBeUndefined();
  const check = run.again("health.mjs");
  expect(await check.ended).toBe(1);
  expect(check.output()).toContain("C4V_KNOWLEDGE_TOKEN is missing");
  expect(run.output()).toContain("C4V_KNOWLEDGE_TOKEN is missing");
});

test("an old sign of life or none is not healthy", async () => {
  const run = start("health.mjs");
  expect(await run.ended).toBe(1);
  writeHeartbeat({ at: Date.now() - 60_000, problem: null }, run.heartbeat);
  expect(await run.again("health.mjs").ended).toBe(1);
  writeHeartbeat({ at: Date.now(), problem: null }, run.heartbeat);
  expect(await run.again("health.mjs").ended).toBe(0);
  expect((JSON.parse(readFileSync(run.heartbeat, "utf8")) as Heartbeat).problem).toBeNull();
});

test("a loop that does not come back in time is named", () => {
  let now = 0;
  const pulse = new Pulse(() => now);
  pulse.alive("wiki", 100);
  pulse.alive("other", 300);
  expect(pulse.problem()).toBeNull();
  now = 200;
  expect(pulse.problem()).toBe("stands still: wiki");
  pulse.alive("wiki", 100);
  expect(pulse.problem()).toBeNull();
});

test("the image's notices and list of components cover all programs, and nothing else is left behind", () => {
  const files = readdirSync(inject("dist")).filter((name) => name !== "prober.mjs");
  expect(files.sort()).toEqual([
    "THIRD-PARTY-NOTICES.txt",
    "c4visual-knowledge.cdx.json",
    "health.mjs",
    "knowledge.mjs",
    "model.mjs",
    "reader.mjs",
  ]);
  const notices = readFileSync(join(inject("dist"), "THIRD-PARTY-NOTICES.txt"), "utf8");
  expect(notices).toContain("knowledge.mjs, reader.mjs and model.mjs");
  expect(notices).toMatch(/^ {2}zod \d/m);
  // Only the reading process has it, with the code it has bundled itself.
  expect(notices).toMatch(/^ {2}unpdf \d/m);
  expect(notices).toContain("dist/licenses/LICENSE_PDFJS");
  expect(notices).toMatch(/^ {2}onnxruntime-node 1\.31\.1 \(MIT; libonnxruntime.*MPL-2\.0\)$/m);
  expect(notices).toMatch(/^ {2}@huggingface\/tokenizers \d/m);
  // The two that only its installation needs are not in the image.
  expect(notices).not.toMatch(/^ {2}(?:adm-zip|global-agent) /m);
  const { components } = JSON.parse(
    readFileSync(join(inject("dist"), "c4visual-knowledge.cdx.json"), "utf8"),
  ) as { components: { name: string }[] };
  expect(components.map(({ name }) => name)).toEqual(
    expect.arrayContaining(["Snowflake/snowflake-arctic-embed-m-v2.0", "eigen", "unpdf", "zod"]),
  );
});
