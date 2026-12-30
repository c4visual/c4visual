---
description: Verify, rebase and open the PR for the story of the current worktree
---

Finish the story on the current branch `story/<n>` following `docs/process/workflow.md`, step 4
"Finish". Stop and report if any step fails; never push to `main` directly. A story session stops
at an open PR with green CI (step 8). The coordinating session reads the PR and squash-merges it when all
required checks are green, on the owner's standing word. Releases, tags, ADRs and changes to security or
access rights wait for the owner: say so in the first lines of the PR.

1. Get `<n>` from the branch name and read the issue (`gh issue view <n>`).
2. `git fetch origin && git rebase origin/main`. Resolve conflicts; for `pnpm-lock.yaml` take
   main's version and rerun `pnpm install`. Renumber an ADR if `main` already used its number.
3. Run `pnpm lint`, `pnpm typecheck`, `pnpm test`. All must pass. `pnpm test` takes the one
   full server suite slot (workflow step 3, local tests): while another session's full server
   suite runs, wait for it, or run `pnpm turbo run test --filter="...[origin/main]"
   --filter="!@c4visual/server"` plus only the server test files the branch changed, and leave
   the full server suite to CI's `server` job.
4. Walk through the Definition of Done in the workflow doc and every acceptance criterion; fix
   gaps instead of reporting them as done.
5. `git push --force-with-lease`.
6. `gh pr create --draft --base main --head story/<n> --title "<type>(<area>): <summary> (#<n>)"`
   with a body that follows `.github/pull_request_template.md`, starts with `Closes #<n>`, and ends
   with the attribution line required for PRs.
7. Tick the met acceptance criteria in the issue, then
   `gh issue edit <n> --add-label status:review --remove-label status:in-progress`.
8. Once the work and any review round are done, mark the PR ready (`gh pr ready <n>`, the PR's
   number): CI skips drafts, so this starts the one CI run. Wait for CI
   (`gh pr checks <n> --watch`) and fix a red check with new commits. Stop at the open, green PR: do
   not run `gh pr merge` in a story session. A PR stacked on another story branch
   says so in its body; once its base is merged, rebase it onto `main` and retarget it.
   A release PR stays a draft until its version is published, and only the owner merges it
   ([release.md](../../docs/process/release.md)). A PR that waits for the owner's yes stays a draft until then, too.
9. Clean up: `git worktree remove ../C4visual-story-<n>` (the branch stays on `origin` for the
   review), then report the PR URL and, if something in it waits for the owner, what.
