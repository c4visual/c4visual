---
description: List startable stories (ready, unblocked, no area overlap) and recommend one
---

Follow `docs/process/workflow.md`, step 1 "Pick".

1. `gh issue list --state open --label status:ready --json number,title,labels,milestone,body --limit 100`
   and `gh issue list --state open --label status:in-progress --json number,title,labels`.
2. For each ready issue, parse the "Blocked by" section (`- #<n>` lines) and check with
   `gh issue view <n> --json state` that every blocker is closed. Drop blocked ones.
3. Prefer the lowest open milestone. Flag stories whose `area:*` labels overlap with stories
   already in progress (merge-conflict risk).
4. Show a short table (number, title, areas, overlap yes/no) and recommend one story. Do **not**
   claim it; that's `/story-start <n>`.
