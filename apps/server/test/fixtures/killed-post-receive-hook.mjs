// A stand-in for src/git/git-hook.mjs (test/git-push-unconfirmed.test.ts): pre-receive
// runs the real hook script; post-receive, which git runs once the refs moved, kills itself
// before it calls the server back, as a crash or an OOM kill of the hook process would.
if (process.argv[2] === "post-receive") {
  // Kept alive until the signal lands (on POSIX it arrives asynchronously).
  setInterval(() => {}, 1000);
  process.kill(process.pid, "SIGKILL");
} else {
  await import("../../src/git/git-hook.mjs");
}
