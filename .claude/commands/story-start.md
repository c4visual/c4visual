---
description: Claim story #<n> race-safely and set up its git worktree
argument-hint: <issue-number>
---

Claim issue #$ARGUMENTS following `docs/process/workflow.md`, step 2 "Claim". Stop at the first
failed check and report why.

1. `gh issue view $ARGUMENTS --json number,title,state,labels,body,milestone`. It must be open and
   labelled `status:ready`, and every issue in its "Blocked by" list must be closed. Otherwise stop.
2. `git fetch origin`. If `git ls-remote --heads origin story/$ARGUMENTS` returns anything, the
   story is taken: stop.
3. `git worktree add ../C4visual-story-$ARGUMENTS -b story/$ARGUMENTS origin/main`
4. In the worktree: `git commit -s --allow-empty -m "chore: claim #$ARGUMENTS (<marker>)"`, where
   `<marker>` is unique to this session (e.g. hostname + timestamp), then
   `git push -u origin story/$ARGUMENTS`. **If the push is rejected, another session won: remove the
   worktree (`git worktree remove --force ../C4visual-story-$ARGUMENTS`), delete the local branch,
   and stop.**
5. `gh issue edit $ARGUMENTS --add-label status:in-progress --remove-label status:ready --add-assignee @me`
   and `gh issue comment $ARGUMENTS --body "Claimed by session <marker>, branch story/$ARGUMENTS"`.
6. Run `pnpm install` in the worktree.
7. Summarize the story's goal, acceptance criteria, blockers and shared files. Tell the user the
   worktree path (`../C4visual-story-$ARGUMENTS`); if this session can't switch into it, ask them to
   open a session there. All further work for this story happens in that worktree.
