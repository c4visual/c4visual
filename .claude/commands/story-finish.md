---
description: Verify, rebase and open the PR for the story of the current worktree
---

Finish the story on the current branch `story/<n>` following `docs/process/workflow.md`, step 4
"Finish". Stop and report if any step fails; never push to `main` directly. Until the first release
tag the session merges its own PR (step 8); after that, the maintainer merges.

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
6. `gh pr create --base main --head story/<n> --title "<type>(<area>): <summary> (#<n>)"` with a
   body that follows `.github/pull_request_template.md`, starts with `Closes #<n>`, and ends with
   the attribution line required for PRs.
7. Tick the met acceptance criteria in the issue, then
   `gh issue edit <n> --add-label status:review --remove-label status:in-progress`.
8. Wait for CI (`gh pr checks <n> --watch`). When it is green and the PR is based on `main`,
   `gh pr merge <n> --squash --delete-branch` with the PR title as subject. A PR stacked on another
   story branch waits until its base is merged and it has been rebased onto `main`.
9. Clean up: `git worktree remove ../C4visual-story-<n>`, then report the merged PR URL.
