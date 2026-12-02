# Running build identity

`version.ts`'s `buildInfo()` reads the build once, on first use (never at import), from the
canonical root package version and image build stamps `C4V_VERSION` / `C4V_COMMIT`. A conflicting
SemVer stamp or malformed nonempty commit refuses startup: `loadConfig` reports `buildInfoProblems` in the
formatted configuration report, since `main.ts` imports the app before it runs;
legacy development labels remain development builds. Pre-release/unstamped builds explicitly use
`<root>-dev+<12 hex digits|unknown>`; canonical prerelease/build metadata remains intact
(`1.2.3-rc.1+build.1` becomes `1.2.3-rc.1.dev+build.1.<commit>`), with one SemVer plus sign.
The commit field is the full SHA or null. The public health
answer, every described session (including role-less identity), startup `server ready` log and
HTTP MCP `serverInfo.version` use that object. No authentication or workspace grants change.
Public version fingerprinting is intentional under the Notes and documented in security.md.
`health.test.ts`, `version.test.ts`, `mcp.test.ts` and `auth.test.ts` bind those surfaces. Docker keeps
its `/app` licence files and copies notices plus `LICENSE.txt` into the web root; `spa.test.ts` and
the real CI Docker smoke verify plain-text content rather than the SPA fallback.
