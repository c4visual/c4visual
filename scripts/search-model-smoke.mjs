// The search model in the knowledge container's image (#665, ADR-0053 §11): `checkSearchModel(image)`. By hand:
//
//   node scripts/search-model-smoke.mjs --image c4visual-knowledge:local
//
// The real program runs in a network that has nothing but this file's other half: a server that hands out texts, a name server that knows every name
// and takes whatever comes to the ports of the web. So it shows that a German question is nearest to the right English text, how long a question
// takes while passages are worked through, and **that nothing tries to reach anybody**. The same library without its switch runs beside it: there
// the attempts of its maker's usage data have to show up, or this check would see nothing at all.

import { execFile } from "node:child_process";
import { createSocket } from "node:dgram";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const docker = async (...args) =>
  (await run("docker", args, { maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The first attempt came 12 to 15 seconds after the model was loaded (#658), on a slower machine later. */
const RECORD_MS = 40_000;
const CONTROL_MS = 90_000;
/** Between two passages a question waits for at most five of them. */
const QUESTION_MS = 3000;

const QUESTION = "Wie gebe ich eine Bestellung frei?";
const TEXTS = [
  "Release a purchase order\nOpen the order and choose Release.",
  "Pay an invoice\nThe invoice is paid on its due date.",
  "Printer without paper\nPut new paper into tray 1.",
];

// ------------------------------------------------------------------------------------------------- inside the container

/** Answers every name with this machine and writes down every question and connection. Its own state is at `/state`. */
function otherHalf() {
  const attempts = [];
  const names = createSocket("udp4");
  names.on("message", (message, from) => {
    const labels = [];
    let at = 12;
    while (message[at] > 0) {
      labels.push(message.toString("latin1", at + 1, at + 1 + message[at]));
      at += message[at] + 1;
    }
    attempts.push(`name ${labels.join(".")}`);
    const isV4 = message.readUInt16BE(at + 1) === 1;
    const head = Buffer.from(message.subarray(0, at + 5));
    head.writeUInt16BE(0x8180, 2);
    head.writeUInt16BE(isV4 ? 1 : 0, 6);
    head.fill(0, 8, 12);
    const address = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 30, 0, 4, 127, 0, 0, 1]);
    names.send(isV4 ? Buffer.concat([head, address]) : head, from.port, from.address);
  });
  names.bind(53, "127.0.0.1");
  for (const port of [80, 443, 4317, 4318, 8080])
    createTcpServer((socket) => {
      attempts.push(`connection ${port}`);
      socket.on("error", () => {});
      socket.destroy();
    }).listen(port);

  const near = (a, b) => a.reduce((sum, value, at) => sum + value * b[at], 0) / 254 ** 2;
  const numbers = (text) => new Int8Array(Buffer.from(text, "base64"));
  const vectors = new Map();
  const asked = new Map();
  const state = { texts: 0, questions: [], order: null };
  const [question, ...texts] = JSON.parse(process.argv[1]);
  let round = 0;
  createServer(async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    const answer = (body) =>
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (request.url === "/state") return answer({ ...state, attempts });
    if (!request.url.endsWith("/texts/next"))
      return setTimeout(() => response.writeHead(204).end(), 5000);
    for (const { id, vector } of JSON.parse(Buffer.concat(parts)).done) {
      state.texts += 1;
      vectors.set(id, numbers(vector));
      if (asked.has(id)) state.questions.push(Math.round(performance.now() - asked.get(id)));
    }
    if (state.order === null && vectors.has("q0") && vectors.has("t0"))
      state.order = texts.map((_, at) => near(vectors.get("q0"), vectors.get(`t${at}`)));
    round += 1;
    // First the texts that are compared, then passages without an end, with a question every now and then. One "comes" while the five before it are worked on.
    if (round === 1)
      return answer({ texts: texts.map((text, at) => ({ id: `t${at}`, kind: "passage", text })) });
    if (round === 2 || round % 10 === 0) {
      const id = `q${round === 2 ? 0 : round}`;
      asked.set(id, asked.get("next") ?? performance.now());
      return answer({ texts: [{ id, kind: "question", text: question }] });
    }
    if (round % 10 === 9) asked.set("next", performance.now());
    const text = `${texts[round % texts.length]} `.repeat(8);
    answer({
      texts: [0, 1, 2, 3, 4].map((at) => ({ id: `p${round}-${at}`, kind: "passage", text })),
    });
  }).listen(3000, "127.0.0.1");
}

// -------------------------------------------------------------------------------------------------------------- outside

const HARDENED = [
  ...["--read-only", "--tmpfs", "/tmp:size=64m", "--cap-drop", "ALL"],
  ...["--security-opt", "no-new-privileges:true", "--pids-limit", "256"],
  ...["--memory", "2g", "--memory-swap", "2g", "--cpus", "2"],
];

/** The image has everything the other half needs: Node. Root, because the port of a name server is below 1024. */
async function startOtherHalf(image, name) {
  const imports = `import { createSocket } from "node:dgram"; import { createServer } from "node:http"; import { createServer as createTcpServer } from "node:net";`;
  await docker(
    ...[
      "run",
      "--detach",
      "--name",
      name,
      "--network",
      "none",
      "--dns",
      "127.0.0.1",
      "--user",
      "root",
    ],
    ...[image, "node", "--input-type=module", "--eval", `${imports}\n(${otherHalf})();`],
    JSON.stringify([QUESTION, ...TEXTS]),
  );
}

const stateOf = async (name) =>
  JSON.parse(
    await docker(
      ...["exec", name, "node", "--eval"],
      `fetch("http://127.0.0.1:3000/state").then((answer) => answer.text()).then(console.log)`,
    ),
  );

async function until(what, ask, done, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const last = await ask();
    if (done(last)) return last;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)}`);
    await pause(500);
  }
}

/** The library as it is without the switch: the program sets it, so the process with the model is started directly. */
async function control(image, name) {
  await startOtherHalf(image, `${name}-heard`);
  await docker(
    ...[
      "run",
      "--detach",
      "--name",
      `${name}-loud`,
      "--network",
      `container:${name}-heard`,
      ...HARDENED,
    ],
    ...["--interactive", "--entrypoint", "node", image, "--permission", "--allow-addons"],
    ...["--allow-fs-read=/app/", "/app/model.mjs"],
  );
  const { attempts } = await until(
    "the library without its switch tried to reach nobody, so this check sees nothing",
    () => stateOf(`${name}-heard`),
    (state) => state.attempts.length > 0,
    CONTROL_MS,
  );
  return attempts[0];
}

async function quiet(image, name) {
  await startOtherHalf(image, `${name}-server`);
  await docker(
    ...[
      "run",
      "--detach",
      "--name",
      `${name}-model`,
      "--network",
      `container:${name}-server`,
      ...HARDENED,
    ],
    ...[
      "--env",
      "C4V_KNOWLEDGE_SERVER_URL=http://127.0.0.1:3000",
      "--env",
      `C4V_KNOWLEDGE_TOKEN=${"x".repeat(40)}`,
    ],
    image,
  );
  const first = await until(
    "the search model",
    () => stateOf(`${name}-server`),
    (state) => state.order !== null,
    60_000,
  );
  const [right, ...others] = first.order;
  if (!(right > 0.4 && others.every((other) => other < right - 0.1)))
    throw new Error(`nearness of the right text and the others: ${first.order.join(", ")}`);
  await pause(RECORD_MS);
  const { attempts, questions, texts } = await stateOf(`${name}-server`);
  if (attempts.length > 0) throw new Error(`the container tried to reach: ${attempts.join(", ")}`);
  const slowest = Math.max(...questions.slice(1));
  if (!(slowest < QUESTION_MS)) throw new Error(`a question took ${slowest} ms beside passages`);
  const peak = Number(await docker("exec", `${name}-model`, "cat", "/sys/fs/cgroup/memory.peak"));
  return { right, slowest, texts, peak };
}

/** Every check; `log` gets one line per step. */
export async function checkSearchModel(
  image,
  { name = "c4visual-search-model", log = () => {} } = {},
) {
  const names = ["heard", "loud", "server", "model"].map((part) => `${name}-${part}`);
  const remove = () => docker("rm", "--force", "--volumes", ...names).catch(() => {});
  await remove();
  try {
    const [seen, { right, slowest, texts, peak }] = await Promise.all([
      control(image, name),
      quiet(image, name),
    ]);
    log(
      `a German question finds the English text (${right.toFixed(2)}), ${texts} texts, ${Math.round(peak / 2 ** 20)} MB at most`,
    );
    log(`a question beside passages took ${slowest} ms at most`);
    log(`it tried to reach nobody; without the switch its library asks for: ${seen}`);
  } catch (error) {
    for (const one of names)
      console.error(`${one}: ${await docker("logs", "--tail", "15", one).catch(() => "-")}`);
    throw error;
  } finally {
    await remove();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [flag, image] = process.argv.slice(2);
  if (flag !== "--image" || !image) throw new Error("--image <the knowledge container's image>");
  await checkSearchModel(image, { log: (line) => console.log(line) });
}
