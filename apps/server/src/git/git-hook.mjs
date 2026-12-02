// The hook script behind git-hooks/pre-receive and git-hooks/post-receive (ADR-0024). git runs it
// inside `receive-pack`, which the server started with a minimal environment: no DATABASE_URL, no
// server secrets, only the `C4V_GIT_*` variables of this one push. Node built-ins only, plain
// JavaScript, so the image runs it as it is (no bundling, no resolve hooks).
//
// It reads the ref updates from stdin, sends them with git's quarantine variables and the push's
// one-time secret over the push's local socket (a Unix socket or a Windows named pipe), prints
// the server's messages (git shows them as `remote:` lines) and exits 0 only if the server
// accepted. No socket, a refused connection, a broken answer or no answer in time: exit 1, so
// `pre-receive` refuses the push (fail closed) and git drops the quarantined objects.
//
// One request, one answer, each a line of JSON:
//   → { "secret", "hook": "pre-receive" | "post-receive", "updates": "<old> <new> <ref>\n…",
//       "objectDirectory", "alternates", "pushOptions": ["target=scenario/erp-2027", …] | null }
//   ← { "accept": true | false, "messages": ["…"] }
import { connect } from "node:net";

/** Longest answer the server sends; a longer one is broken. */
const MAX_ANSWER = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 300_000;

const hook = process.argv[2];
const env = process.env;
const timeoutMs =
  Number(env.C4V_GIT_HOOK_TIMEOUT_MS) > 0
    ? Number(env.C4V_GIT_HOOK_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
// The server passes these texts in the push's language; English if it could not.
const failure =
  hook === "post-receive"
    ? env.C4V_GIT_HOOK_UNCONFIRMED ||
      "C4visual: the push landed, but the server did not confirm it."
    : env.C4V_GIT_HOOK_REFUSED ||
      "C4visual refused the push: the server did not answer. Nothing was written.";

let done = false;

/** Prints the lines and sets the exit code; the process ends once nothing is left to do. */
function finish(accept, lines) {
  if (done) return;
  done = true;
  for (const line of lines) process.stderr.write(`${line}\n`);
  process.exitCode = accept ? 0 : 1;
}

/** git's push options (`git push -o`), from GIT_PUSH_OPTION_COUNT and GIT_PUSH_OPTION_<i>. */
function pushOptions() {
  if (env.GIT_PUSH_OPTION_COUNT === undefined) return null;
  const count = Number(env.GIT_PUSH_OPTION_COUNT);
  if (!Number.isSafeInteger(count) || count < 0) return null;
  const options = [];
  for (let index = 0; index < count; index++) options.push(env[`GIT_PUSH_OPTION_${index}`] ?? "");
  return options;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function ask(request) {
  const socket = connect(env.C4V_GIT_HOOK_SOCKET);
  const timer = setTimeout(() => {
    finish(false, [failure]);
    socket.destroy();
  }, timeoutMs);
  const end = (accept, lines) => {
    clearTimeout(timer);
    finish(accept, lines);
    socket.destroy();
  };
  let answer = "";
  socket.setEncoding("utf8");
  socket.on("connect", () => socket.write(`${JSON.stringify(request)}\n`));
  socket.on("data", (chunk) => {
    answer += chunk;
    if (answer.length > MAX_ANSWER) return end(false, [failure]);
    const newline = answer.indexOf("\n");
    if (newline === -1) return;
    let parsed;
    try {
      parsed = JSON.parse(answer.slice(0, newline));
    } catch {
      return end(false, [failure]);
    }
    const messages = Array.isArray(parsed?.messages)
      ? parsed.messages.filter((message) => typeof message === "string")
      : [];
    end(parsed?.accept === true, messages);
  });
  socket.on("error", () => end(false, [failure]));
  socket.on("close", () => end(false, [failure]));
}

if (hook !== "pre-receive" && hook !== "post-receive") {
  finish(false, [failure]);
} else if (!env.C4V_GIT_HOOK_SOCKET || !env.C4V_GIT_HOOK_SECRET) {
  finish(false, [failure]);
} else {
  readStdin().then(
    (updates) =>
      ask({
        secret: env.C4V_GIT_HOOK_SECRET,
        hook,
        updates,
        objectDirectory: env.GIT_OBJECT_DIRECTORY ?? null,
        alternates: env.GIT_ALTERNATE_OBJECT_DIRECTORIES ?? null,
        pushOptions: pushOptions(),
      }),
    () => finish(false, [failure]),
  );
}
