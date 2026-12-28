// Runs in the trial container as its first process: starts a fresh process for one file, ends it after
// a time, and says how it went, how much memory the whole container needed at most, and that this
// process itself is still alive. node guard.mjs <seconds> <node options …> -- <reader> <file> [--quiet]

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [seconds, ...rest] = process.argv.slice(2);
const cut = rest.indexOf("--");
const script = fileURLToPath(new URL("./read-pdf.mjs", import.meta.url));
const begin = performance.now();
const child = spawn(process.execPath, [...rest.slice(0, cut), script, ...rest.slice(cut + 1)], {
  // An empty environment: nothing of the container is handed on.
  env: {},
  stdio: ["ignore", "pipe", "pipe"],
});
const out = [];
let error = "";
child.stdout.on("data", (chunk) => out.push(chunk));
child.stderr.on("data", (chunk) => {
  error = (error + chunk).slice(-2000);
});
let late = false;
const timer = setTimeout(() => {
  late = true;
  child.kill("SIGKILL");
}, Number(seconds) * 1000);
child.on("close", (code, signal) => {
  clearTimeout(timer);
  const text = Buffer.concat(out).toString("utf8");
  const peak = Number(readFileSync("/sys/fs/cgroup/memory.peak", "utf8"));
  process.stdout.write(
    JSON.stringify({
      code,
      signal,
      late,
      wallMs: Math.round(performance.now() - begin),
      containerPeakMb: Math.round(peak / 1024 / 1024),
      error: code === 0 ? undefined : error,
      result: code === 0 && text !== "" ? JSON.parse(text) : undefined,
    }),
  );
});
