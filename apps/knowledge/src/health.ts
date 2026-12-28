// The image's health check: whether the work goes on, never whether the server answers. It asks nobody.
import { readFileSync } from "node:fs";
import { HEARTBEAT_FILE, HEARTBEAT_MAX_AGE_MS, type Heartbeat } from "./heartbeat";

let problem: string | null;
try {
  const beat = JSON.parse(readFileSync(HEARTBEAT_FILE, "utf8")) as Heartbeat;
  problem = Date.now() - beat.at > HEARTBEAT_MAX_AGE_MS ? "gives no sign of life" : beat.problem;
} catch {
  problem = "has not started yet";
}
if (problem !== null) {
  process.stdout.write(`${problem}\n`);
  process.exitCode = 1;
}
