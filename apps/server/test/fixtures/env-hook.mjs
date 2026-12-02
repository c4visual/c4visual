// A stand-in for src/git/git-hook.mjs (test/git-push.test.ts): prints the names of the hook's
// environment variables as one `remote:` line, then runs the real hook script.
process.stderr.write(`env: ${Object.keys(process.env).sort().join(",")}\n`);
await import("../../src/git/git-hook.mjs");
