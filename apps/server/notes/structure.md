# Structure

```
src/
  main.ts       entry point: config → repository → git ≥ 2.38 → stale ref locks removed →
                database → migrate on a connection of its own (retried while the database is not
                reachable yet, db/wait.ts; a database a newer build migrated is refused) → listen
  app.ts        buildApp(config, deps): the Fastify app without listening (tests use inject)
  logging.ts    root error serializer: safe SQL error output, public Pino default for ordinary errors
  schedule.ts   schedule: the one timer of every recurring job (prunes, budget expiry, interview and
                repository maintenance, value stream reports)
  stopping.ts   Stopping: the one timetable of a stop, every wait with a limit (stopping.md)
  load-monitor.ts  LoadMonitor: answers slower than 1 s logged as `slow request` with
                the event loop's lag, the pool's waits and holders (db/client.ts watches the pool,
                AsyncLocalStorage per request) and the git processes, also when the client gave up
                (`aborted`, on the response's close: onResponse does not run then); main.ts
                passes it to buildApp, tests without it log nothing; scripts/e2e.mjs sums the
                entries up after every run
  resolve-hooks.ts  Node resolve hooks for the workspace packages' TS sources (dev, start)
  config.ts     env parsing (zod), every variable documented in .env.example; configErrorReport
                (main.ts's refusal: names the compose .env and .env.example, docs/operate/install.md,
                apps/server/.env.example, and customization.md for a C4V_BRAND_* issue)
  loopback.ts   isLoopbackHost: which hosts are this machine, the one list for the OAuth redirect
                URIs, the http issuer, the Origin check, the cookie warning and the SMTP login
  errors.ts     error body { code, message, details? }; ApiProblem (thrown contract errors)
  auth/         roles, access (the central role and token-scope hook, grantAware), grants
                (effective roles), permissions (authorizeChange, principalFromAuth),
                refusal-messages (refusalMessage: the English message per RefusalReason),
                sessions,
                cookie (session + OIDC state), local-admin, local-accounts (ADR-0038:
                Credentials, the one user name and password check; the local_accounts table),
                password, oidc, oidc-users,
                public-demo (ADR-0037: the shared visitor, visitorMayCall, RateLimit),
                login-throttle (createLoginThrottle: the local login's one check at a time and
                failure limit per address), login-audit (createFailedLoginAudit: failed
                sign-ins as one audit event a minute),
                api-tokens (scopes; pruneExpiredApiTokens: 90 days after expiry),
                token-prune (its schedule: startup and daily), oauth (MCP sign-in, ADR-0034:
                clients, codes, connections),
                author (authorOf: the commit author of a write, the session user)
  model/        model-service (the compiled model of a ref), compare (compareRefModels: the
                semantic diff of two refs), app-commits (the app_commits table:
                databaseAppCommits, appWrittenCommits), compile-cache (LRU + table),
                cache-prune (the table's prune schedule), repository-maintenance (the
                `git gc --auto` schedule), preview-names (the names of every
                change preview: uploads, the proposal review, edit previews),
                compile-pool (worker threads: compiles and plans), compile-worker (+
                compile-worker-source: from the sources), diagram-nodes (a BPMN file's flow
                nodes, read in the worker), engine-version, repository (open or
                create the bare repo), lru, workspace-locale (workspaceLocaleReader: the
                defaultLocale of c4visual.json on main, read once per commit)
  upload/       extract (files or zip → checked files), staged-uploads (in memory),
                uploads (stage, commit, propose)
  routes/       descriptors.ts (addContractRoute; server-only route table + addRoute), one file
                per route group: health, auth, oidc, api-tokens, role-mappings,
                role-assignments, local-accounts, audit, model, uploads, commits, snapshots, compare, edits,
                proposals, scenarios, mcp, oauth (MCP sign-in), git (smart HTTP), branding, demo,
                imports, documents, pictures, word-imports, process-comments, reader-reports, waiting,
                instruction-warnings, preferences, mail (Administration → "E-Mail", the caller's own address)
  mcp/          context.ts: the McpContext of a request (authorizeMcp, mcpLocale)
  git/          validated pushes (ADR-0024): receive (hooks, receive-pack options, the push
                session), hook-channel (the per-push socket), push-policy (the push rules,
                judgePush, the proposal rules and the target push option), push-messages (de/en
                remote lines), git-hook.mjs (the hook script)
  locale.ts     localeFromAcceptLanguage (MCP tools, git push messages), workspaceLocale
                (the c4visual.json parser, as the CLI)
  proposals/    proposal-service (ProposalService: the one writer of proposal/*) with its parts
                core (ProposalCore, HeldProposal), recovery (ProposalRecovery: intents, reconcile)
                and interview-submission (InterviewSubmissions), push-plan (ProposalPushPlan, a leaf
                the schema types its column with), store (the proposal tables), comments (the comment table, reviewStateAfterDelete), paths
                (departments and catalog of changed paths: scopeOf, the stored proposalScope),
                keyed-lock, review (reviewProposal: merge-tree, diff, delta, merge check;
                reviewEtag; changesBetween, proposalRenamedKeys), review-cache (ReviewCache,
                reviewCacheKey: the reviews kept by heads, status and app commits), refresh (checkResolutions, takenBlobs, resolvedFiles,
                refreshGate, markedPaths, conflictBlobs, conflictTexts; the ref-level core
                planRefreshMerge, refreshPreviewOf, refreshConflicts; conflictsEtag)
  write/        the write path of every channel (ADR-0021): gate (writeGate, requireGate),
                renamed-keys (requireGenuineRenames: a client's renamedKeys),
                trailers (withTrailers; renamedKeysOf is @c4visual/model's), audit (the recordAudit port, recordAuditSafely),
                commit-changes (commitChanges: editor and modeler saves), edits (planEdits,
                previewEdits, commitEdits: the edit operations of forms and the review queue),
                instruction-warnings (changeInstructionWarnings: the setting in c4visual.json),
                import-reader (ImportReader: reads a spreadsheet or a Word file in import-worker),
                word-reader (readWordWithCleanPictures: the worker's part for a Word file),
                imports (previewImport, commitImport, proposeImport: the spreadsheet import;
                previewLocalImport, proposeLocalImport: a department's local tools),
                maintained-by (the ADR-0026 exception's entries: maintainedByOfPlan,
                replayMaintainedBy, combineMaintainedBy), scenarios (createScenario,
                archiveScenario; refreshScenario, previewScenarioRefresh,
                scenarioConflicts on the refresh core)
  knowledge-jobs/ jobs of the knowledge container: service (KnowledgeJobs, leases), kinds (what the server does
                with each kind's input), guard (the credential), presence (last contact)
  word-imports/ Word files being brought in: service (WordImportService, its limits and prune),
                propose (their change proposals)
  documents/    the documents' approvals, facts and search ([document-approvals.md](document-approvals.md),
                [document-search.md](document-search.md)): approvals (DocumentApprovals), text-records (the one
                writer of the approval tables), histories, pushed-merges, search
  knowledge/    documentation from outside ([knowledge.md](knowledge.md)): entrance (the one writer of its content),
                sources (who reads and maintains them), tidy, page-checker with its worker, check-page
  search/       the search in knowledge ([knowledge-search.md](knowledge-search.md)): passages and their index, words,
                meaning with its vectors in a worker
  pictures/     the pictures of documents ([pictures.md](pictures.md)): service (the one writer of the store),
                archive (the download of all documents), zip
  comments/     comments on processes ([process-comments.md](process-comments.md))
  reader-reports/ reports of readers ([reader-reports.md](reader-reports.md)): service (their one writer),
                places (where each stands today)
  waiting/      what waits for whom ([what-waits.md](what-waits.md))
  audit/        the audit log: store (the audit_events table: databaseAudit,
                listAuditEvents, pruneAuditEvents), prune (scheduleAuditPrune: daily)
  mirror/       the push mirror (ADR-0031): mirror-service (MirrorService, mirroredAudit)
  mail/         email notifications (ADR-0036): mail-service (MailService: scan, the
                proposal digest, status, sendTest), delivery (deliverAll: claim, send, retry of
                every queue), invitation-mails (the interview invitations), recipients
                (candidatesOf, recipientOf,
                accountsWithRole), texts (renderDigest, renderTestMail, the report mails),
                transport (smtpTransport on nodemailer, sanitizeMailError),
                value-stream-report-mails (#398: who gets a scheduled report's mail, its queue)
  ai/           the interview assistant, the value stream reports and the drafts (below)
  areas/        areas.ts: readAreasOff, what the session and the lists of work leave out (ADR-0055); nothing is refused because of it
  branding/     logo.ts: logoTypeOf (an SVG or PNG logo by its content)
  demo/         the demo company: demo-texts (the lists of its texts in another language, #1027), demo-exchange (worker-only: translateDemo), demo-layer (readDemoLayer: the manifest, the example,
                parsePatch/applyPatch), demo-pictures (the pictures its documents name), load-demo (loadDemo, createDemoLoader),
                public-demo-content (ADR-0037: publicDemoContent, requirePublicDemoContent)
  web/          spa.ts: the built web app (assets, app shell for deep links);
                security-headers.ts: CSP, nosniff, Referrer-Policy on every answer (the logo's
                stricter IMAGE_CONTENT_SECURITY_POLICY kept)
  db/           schema.ts, client.ts (pool and its timeouts), migrate.ts (the downgrade guard,
                then drizzle's migrator), wait.ts (waitForDatabase: the first
                connection with a bounded backoff, ~30 s, only for "not reachable yet" errors),
                errors.ts (what an error says about the database, by code: transient, unavailable,
                the startup's plain hint)
  cli/          hash-password.ts, support.ts (the support file without a server)
  support/      the support file (ADR-0056): shown.ts (what may stand in it), log.ts, checks.ts, file.ts, support-file.ts
  quickstart/   logins-list.ts (the quick start's list of logins, `C4V_QUICKSTART_LOGINS`, read by
                config.ts), quickstart-logins.ts (creates them as the demo load's last step)
git-hooks/      pre-receive, post-receive: sh wrappers (LF, mode 755) running git-hook.mjs
drizzle/        generated migrations (commit them)
vite.config.ts  the bundles (pnpm build → dist/); vitest.config.ts keeps the tests off its settings
```

`ai/` contains installation settings, budget accounting, invitations
and durable session lifecycle/ownership/retention, real trusted draft replay,
scoped participant metadata and the concrete provider/history coordinator.
Public streaming and the confirmed submission/recovery live in their own modules. The value
stream reports (ADR-0045) are `value-stream-report.ts` and their weekly schedule
`value-stream-report-schedule.ts` (#398: ValueStreamReportScheduler, nextRunAt, the hourly timer).
The drafts of documents (#577) are `document-draft.ts` (service), `document-draft-request.ts` (request and answer, pure) and
`draft-files.ts` (what a file is).
