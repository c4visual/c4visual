// The server's `slow request` log entries (apps/server/src/load-monitor.ts) of a compose
// stack's log, summed up for the E2E job's output: what each slow answer waited for. Pure, so
// scripts/slow-requests.test.mjs runs it on fixed log lines.

/** Each slow answer's figures from `docker compose logs` output, in log order. */
export function slowRequestsOf(logText) {
  const entries = [];
  for (const line of String(logText ?? "").split(/\r?\n/)) {
    const start = line.indexOf("{");
    if (start === -1 || !line.includes('"slow request"')) continue;
    let entry;
    try {
      entry = JSON.parse(line.slice(start));
    } catch {
      continue;
    }
    if (entry?.msg === "slow request" && typeof entry.responseTimeMs === "number")
      entries.push(entry);
  }
  return entries;
}

/**
 * What took the larger part of a slow answer: the event loop's lag, the wait for a pooled
 * connection, the time it held one ("held connection": its queries, a lock wait, or work done
 * inside an open transaction, such as git or an outbound call, so not proof of slow SQL), its
 * child processes (git), else something else (a compile worker, the AI provider, the client).
 */
export function causeOf(entry) {
  const total = entry.responseTimeMs;
  const parts = [
    ["event loop", entry.eventLoopLagMs?.total ?? 0],
    ["pool wait", entry.poolWaitMs?.total ?? 0],
    ["held connection", entry.poolHeldMs ?? 0],
    ["git", entry.childProcesses?.ms ?? 0],
  ].sort((a, b) => b[1] - a[1]);
  const [name, ms] = parts[0];
  return ms * 2 >= total ? name : "other";
}

/**
 * One line per slow answer, slowest first, after a count per cause (and how many of them their
 * client gave up on, `aborted`: the server logged them when the connection closed, before it had
 * answered); `undefined` when none.
 */
export function slowRequestReport(logText) {
  const entries = slowRequestsOf(logText);
  if (entries.length === 0) return undefined;
  const causes = new Map();
  for (const entry of entries) {
    const cause = causeOf(entry);
    causes.set(cause, (causes.get(cause) ?? 0) + 1);
  }
  const counts = [...causes]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([cause, count]) => `${cause} ${count}`)
    .join(", ");
  const aborted = entries.filter((entry) => entry.aborted === true).length;
  const lines = [...entries]
    .sort((a, b) => b.responseTimeMs - a.responseTimeMs)
    .map((entry) => {
      const pool = entry.pool
        ? ` pool ${entry.pool.total}/${entry.pool.size} open, ${entry.pool.idle} idle, ${entry.pool.waiting} waiting`
        : "";
      const usedUp = entry.poolUsedUp
        ? `; used up by ${entry.poolUsedUp.holders}: ${entry.poolUsedUp.longest
            .slice(0, 3)
            .map((holder) => `${holder.route} ${holder.heldMs} ms`)
            .join(", ")}`
        : "";
      return (
        `  ${entry.responseTimeMs} ms ${entry.route} ${entry.aborted === true ? "aborted" : entry.statusCode}` +
        ` [${causeOf(entry)}]:` +
        ` lag ${entry.eventLoopLagMs?.total ?? 0} (max ${entry.eventLoopLagMs?.max ?? 0}),` +
        ` pool wait ${entry.poolWaitMs?.total ?? 0} (max ${entry.poolWaitMs?.max ?? 0},` +
        ` ${entry.poolAcquires ?? 0} acquires), held ${entry.poolHeldMs ?? 0},` +
        ` git ${entry.childProcesses?.ms ?? 0} (${entry.childProcesses?.count ?? 0} processes);${pool}${usedUp}`
      );
    });
  const abortedNote = aborted === 0 ? "" : `; ${aborted} aborted by the client`;
  return [`Slow requests (#1255): ${entries.length} (${counts}${abortedNote})`, ...lines].join(
    "\n",
  );
}
