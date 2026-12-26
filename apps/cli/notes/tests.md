# Tests

In-process through `run` with captured streams (`test/helpers.ts`: `runCli`, temp workspaces),
against `examples/muster-fertigung` and tiny temp folders. `validate.test.ts` holds the
acceptance criterion: the example prints exactly the README's expected diagnostics (read from the
README table). `test/bundle.setup.ts` builds the real bundle once per run into a temp folder;
`bundle.test.ts` spawns it with `node` (validate, `--json`, exit codes, build, init,
`init --example` outside the repository, built with the README's diagnostics, and `mcp` through
the SDK's `StdioClientTransport`) and checks that `THIRD-PARTY-NOTICES.txt` lists exactly the npm
packages of the bundle's modules (the setup provides them). `diagnostic-params.test.ts`
holds the params contract: `packages/dsl` and `packages/model` cannot import `packages/i18n`, so it
compiles the example and broken fixtures that together raise every code of spec §15 and asserts
that each diagnostic's params, minus the optional hints (`suggestion`, `manualInterfaces` on
C4V-PR-003, `prefix` on C4V-REF-001 and `named` on C4V-REF-002), equal `diagnosticParams[code]`.
A new diagnostic code needs a fixture there.
`diff.test.ts` builds one bare repository (`test/git-fixture.ts`'s `importHistory`, one
`git fast-import`, shared with `git-ref.test.ts`) and a clone: the human report and `--json` of a
recorded rename, both sides' renames composed between diverged refs (and undone the other way), a
forged trailer (a kind change) that counts nothing, unrelated histories, the same commit twice in
both languages, a folder inside the clone, a changed text of a document, and the refusals.
`documents.test.ts` holds the texts of documents in every compile: the content ids of a folder, a
commit and a folder in it (CRLF, a byte order mark, not UTF-8, at and above the limit, a case twin in
git), `import` (through a recording `@c4visual/engine`, since no finding depends on them yet) and both
MCP hosts.
`import.test.ts` holds the criterion: the demo company's samples
(`examples/demo-company-layer/import/`) on a copy of the golden example give each row the
action their README lists (as `apps/server/test/import-sample.test.ts` pins for the server) and
the `planHash` of `planImport` with `applyOperations`; a preview writes nothing; `--apply` writes
the three catalog files, after which `validate` adds the two C4V-SYS-002 infos and both samples
plan nothing; CRLF and a BOM are kept, and in a file that mixes CRLF and LF each untouched line
its own ending (the cases in `import-write.test.ts`); a new error and more than 500 operations exit with 1 and
write nothing; an unreadable, empty or missing file exits with 2.
`init.test.ts` holds the criteria: the written example validates with exactly the README's
diagnostics, and an existing file is never overwritten.
`tutorial.test.ts` replays [docs/model/tutorial.md](../../../docs/model/tutorial.md)
from `c4visual init`: the steps are HTML comments before fenced blocks (`run`, `output [exit=<n>]`,
`write <path>`, `edit <path>` with a diff block); every output must match exactly, the last state
must equal `examples/tutorial` file by file, and the tutorial names no diagnostic code its outputs
do not show. `turbo.json` adds the tutorial to `test`'s inputs (with `examples/**`). `mcp.test.ts` covers `folderMcpContext` (in-memory
transport) and the stdio command in-process. `git-ref.test.ts` builds one bare repository per file
(`beforeAll`, one `git fast-import`) and a `git clone` of it: `validate`/`build --ref` on the bare
repository, the clone's top folder and its `.git` (never its working tree), revisions, language and
the refusals; `gitMcpContext` (`list_refs` kinds, a snapshot's date, author and note from its
annotated tag and none for a lightweight tag, any revision, overlays, a branch created
while serving, a clone's remote-tracking refs with a local branch and a second remote) and
`mcp --ref` over in-process stdio. A folder inside the clone (the branch `topic/nested` with a
workspace in `ws/`): validate, `--json`, the cwd inside it, a commit without it, build,
`gitMcpContext` with `folder` and `mcp`; and the criterion on this repository itself:
`validate examples/muster-fertigung --ref HEAD` reports exactly the README's diagnostics (the
README read from `HEAD` too, so an uncommitted edit of the example does not break it), and
`build` and `mcp` take the same folder. acceptance criterion:
this is the only test on this repository's own git; it reads `HEAD` and never writes, so the rule
against the developer's repos (docs/process/testing.md) still holds.
