# Backup and restore

<p class="lead">Back up the git repository and the database together, every day, and restore them as one matching pair.</p>

C4visual keeps its data in two places: the company's architecture in the git repository (the
`repo` volume) and everything else in PostgreSQL. Back up both in the same maintenance window,
and restore both. This page uses the reference install of [Install C4visual](install.md); on
Kubernetes, take the same pair as [Run it on Kubernetes](kubernetes.md#run-it-on-kubernetes) shows.

## What to back up

| What | Holds | Without it |
|---|---|---|
| `repo` volume, as a `git bundle` | All architecture content with its full history, every ref below `refs/`: `main`, the scenarios (`refs/heads/scenario/*`), the open proposals (`refs/heads/proposal/<n>`), the snapshot tags (`refs/tags/snapshot/*`), the heads of closed proposals (`refs/archive/proposal/<n>`) and the read-only demo beside real data (`refs/demo/*`) | Nothing can replace it |
| Database, as a `pg_dump` | Users, roles, sessions and API tokens; local accounts; MCP connections; each person's view mode, language, theme and colour profile; the admins' colour profiles; which areas are switched off; the audit log; the commits the app wrote; proposals with their events, comments and change summaries; comments on processes and their replies; the reports of readers, without who sent them; the AI settings and usage; interviews with their consent, project briefing (with its notes on the organization), turns and submission evidence; interview invitations waiting for a first sign-in; AI value stream reports, their draft proposals and weekly schedules; the pictures of documents; the knowledge sources with their pages, pictures and lists of tables and columns; who approved, took over or confirmed which text of a document, and the facts of its step then; Word files somebody is bringing in at that moment; files and drafts of somebody who has a document drafted with AI at that moment; which texts came from such a draft; the mail outbox; the compile and search caches (rebuilt automatically) | The git history remains, but people, accounts, permissions, proposals, comments, reports of readers, interviews, AI reports, the pictures of documents, the knowledge sources and the audit log cannot be rebuilt from it: the documents come back as texts without their pictures, and each text then counts as taken over, not as approved, and without a name, since the accounts are gone too. Confirmations with „Still valid“ are lost as well, so a text can say again that its step changed, and so is the mark „Drafted with AI“. Restoring git alone does not safely restore an interview. |
| `.env` and any secret file a `_FILE` variable names | The install's secrets and settings. A `_FILE` path does not back up the secret it points to | Keep copies in the company's password manager or secret store, apart from the app's data |

## Prepare once

A git bundle and a database dump are each consistent, but
separate commands do not form one atomic cross-store snapshot. So the backup stops the application while it runs (the more pictures and knowledge sources the database holds, the longer: [how long](#how-long-the-app-is-away)), keeps PostgreSQL
running, and reads the repository through a one-off helper that mounts the `repo` volume
read-only, without starting the server.

Create the directory `/var/backups/c4visual` with mode 700, readable only by the backup operator,
and write the helper's override into it as `compose.backup.yaml`:

```yaml
services:
  c4visual:
    volumes:
      - type: volume
        source: repo
        target: /data/repo
        read_only: true
```

Keep both **outside the checkout and the Docker build context**. The override replaces the mount
at `/data/repo` of the same Compose project; it selects no other volume. Use the same project and
`.env` as the install.

## Take a backup

Run this in the install's folder, during a maintenance window. If you run more than one
application instance, stop all of them.

```sh
(
set -eu
umask 077
BACKUP_DIR=${BACKUP_DIR:-/var/backups/c4visual}
chmod 700 "$BACKUP_DIR"
DAY=$(date +%F)
PAIR=$(mktemp -d "$BACKUP_DIR/$DAY.XXXXXX")
docker compose stop c4visual
trap 'status=$?; trap - 0; docker compose up -d --wait c4visual || exit 1; exit "$status"' 0
docker compose -f compose.yaml -f "$BACKUP_DIR/compose.backup.yaml" run --rm --no-deps -T c4visual git -C /data/repo bundle create - --all > "$PAIR/c4visual-repo-$DAY.bundle"
docker compose exec -T postgres pg_dump -U c4visual -d c4visual -Fc --compress=zstd:1 > "$PAIR/c4visual-db-$DAY.dump"
(
cd "$PAIR"
git bundle list-heads "c4visual-repo-$DAY.bundle" > /dev/null
test -s "c4visual-db-$DAY.dump"
sha256sum "c4visual-repo-$DAY.bundle" "c4visual-db-$DAY.dump" > SHA256SUMS.partial
mv SHA256SUMS.partial SHA256SUMS
)
printf '%s\n' "$PAIR"
)
```

- **Daily.** Run it from cron or a systemd timer and copy the completed directory off the host,
  including `SHA256SUMS`. Each run gets its own directory, even on the same day.
- **Every ref.** `--all` bundles every ref, the archived heads of closed proposals included;
  `git bundle list-heads` lists them. A bundle of only some branches loses the proposals.
- **A failed run is no backup.** Only a directory with a finished `SHA256SUMS` is ready to copy.
  The shell attempts to restart the app even if the backup fails. Check the exit status and app
  health after a failure or interruption.
- **An empty repository** cannot be bundled yet: git refuses a bundle without a commit.
- **The dump holds the pictures of documents** and grows with them, up to
  [`C4V_DOCUMENT_PICTURES_MAX_MB`](customization.md#pictures-of-documents). To take the documents of one version
  out in a form people can open, an Expert downloads them with their pictures: Architecture, „Export
  catalog“, „Documents with pictures (.zip)“. That is a copy to read, not a backup: it holds no history and
  cannot be brought in again.
- **The dump holds the knowledge sources too,** pages, pictures and the lists of tables and columns, up to the
  [limits set for them](customization.md#knowledge-sources). What an Expert deletes stays in the dumps made before.
  A restore brings them back without the knowledge container; a restore of the repository alone does not, and nobody can make them again from it. As
  a rough guide: a list of 1,000,000 columns takes about 120 MB in the database.
  The index of their search is in it as well. In the database it takes several times the size of the texts, in a dump much less, because a dump is compressed. To save that, add
  `--exclude-table-data='public.search_*'` to `pg_dump`: after a restore the server makes the index again by itself, in about two minutes for 20,000 pages. What the [search by meaning](knowledge-container.md#search-by-meaning) computed is computed anew then, too, which takes hours for as many.
- **A dump taken while somebody brings in Word files holds those files** as they are, with authors and comments.
  The app deletes them within 24 hours, a restored one when it starts; the dump keeps them until you rotate it
  out ([Backups in the security overview](security.md#backup-and-restore)). The same holds for the files somebody uploaded for an
  [AI draft of a document](ai-assistant.md#drafts-of-documents).

### How long the app is away

Nearly all of the time goes into the compression of the dump. Measured with 3,000 MB of pictures:

| Command | App away | Dump |
|---|---|---|
| With `--compress=zstd:1`, as above | about half a minute | 3.0 GB |
| Without it, as this guide had it up to version 0.6.3 | about 3 minutes | 3.4 GB |

With few pictures both take seconds. If you have a script of your own, add the option to its `pg_dump`.

- **Backups you already have** restore as before. The commands under [Restore](#restore) read both kinds of dump. We tried both with those
  3,000 MB: every table, every picture and every ref came back.
- **PostgreSQL version:** the option needs PostgreSQL 16 or newer with zstd, and a dump goes back into the major version it comes from or a newer one. The image of
  `compose.yaml`, PostgreSQL 17, can do both. If your PostgreSQL refuses the option, leave it out: the backup is just as good, it only takes longer.
- **On Kubernetes** the option stands in [the commands there](kubernetes.md#run-it-on-kubernetes).
- **With single containers,** without Compose, it goes into the same place. Write no `-t`, which would damage the file:
  `docker exec <PostgreSQL container> pg_dump -U c4visual -d c4visual -Fc --compress=zstd:1 > c4visual-db.dump`

::: warning Protect the backup like the install
`umask 077` makes the files readable only by you. The bundle holds the company's architecture
and its history; the dump holds interview text and the AI provider's replies that are not yet
pruned. Encrypt, rotate and restrict both under the company's retention policy: cleaning up in the
app does not change older copies. Keep `.env` at mode 600 too, and the AI key in the secret store,
never in the dump.
:::

## Restore

Restore onto a new host, or to replace the current data:

1. Install as in [Install C4visual](install.md#install) with the same `.env` (the same
   `C4V_SESSION_SECRET` keeps existing sessions valid), but do not start the stack yet.
2. Set `PAIR` to the absolute path of the completed backup directory. On an existing installation,
   keep users out for the maintenance window and record its current Compose project name.
   **Only if this host has the [firewall rule](knowledge-container.md#the-firewall-rule) of the knowledge container:**
   run `docker compose down` first, without `-v`, so that the volumes stay. The rule gives two networks fixed names, which only one
   project can have; otherwise the restore stops with `networks have same bridge name`. The app is then away until the restore
   is finished.
3. Run:

```sh
(
set -eu
PAIR=${PAIR:-/var/backups/c4visual/2026-11-08.ABC123}
while [ "$PAIR" != "${PAIR%/}" ]; do PAIR=${PAIR%/}; done
NAME=${PAIR##*/}
DAY=${NAME%.*}
BUNDLE="$PAIR/c4visual-repo-$DAY.bundle"
DUMP="$PAIR/c4visual-db-$DAY.dump"
if ! test -s "$BUNDLE" || ! test -s "$DUMP"; then
  printf 'No complete backup. Missing or empty: %s or %s\n' "$BUNDLE" "$DUMP" >&2
  exit 1
fi
(cd "$PAIR" && sha256sum --check SHA256SUMS)
RESTORE_PROJECT="c4visual-restore-$(date -u +%Y%m%d%H%M%S)-$$"
printf 'Restore project: %s\n' "$RESTORE_PROJECT"
volumes=$(docker volume ls --format '{{.Name}}')
if printf '%s\n' "$volumes" | grep -Fx -e "${RESTORE_PROJECT}_repo" -e "${RESTORE_PROJECT}_postgres"; then exit 1; fi
restore() { docker compose -p "$RESTORE_PROJECT" "$@"; }
restore up -d --wait postgres
restore exec -T postgres pg_restore --exit-on-error --single-transaction -U c4visual -d c4visual < "$DUMP"
restore run --rm --no-deps -T c4visual sh -c \
  'cat > /tmp/repo.bundle && git init --bare -q -b main /data/repo && git -C /data/repo fetch -q /tmp/repo.bundle "+refs/*:refs/*"' \
  < "$BUNDLE"
docker compose stop c4visual
restore up -d --wait c4visual
)
```

The commands verify both files and restore into a new Compose project. The original volumes stay
available, so the host needs room for both sets. Record the printed project name. The new project has a network of its own
(`<restore-project>_default`): with the reverse proxy on the same host, set `C4V_TRUST_PROXY` to
its gateway ([Reverse proxy](reverse-proxy.md)). After checking health, proposal history and a login,
set `COMPOSE_PROJECT_NAME` in the install's `.env` to that name for subsequent commands and backups.
If startup fails at cutover, stop the new app with `docker compose -p <restore-project> stop c4visual`,
then start the original with `docker compose -p <original-project> up -d --wait c4visual`.
If you ran `docker compose down` in step 2, remove the new project's containers and networks first
(`docker compose -p <restore-project> down`, without `-v`). Afterwards `docker compose -p <original-project> up -d` starts the
original's knowledge container again as well.
Keep both sets of volumes until the restore is accepted.

**With the [knowledge container](knowledge-container.md):** the commands above do not start it in the new project. Once
`COMPOSE_PROJECT_NAME` is set, stop the old one, if it still runs, and start the new one:

```sh
docker compose -p <original-project> --profile knowledge stop knowledge
docker compose up -d
```

For a backup taken before this procedure, copy the matching dated bundle and dump into a new
directory named `YYYY-MM-DD.legacy`. Verify them against your retained backup records, then run
`sha256sum c4visual-repo-*.bundle c4visual-db-*.dump > SHA256SUMS` inside that directory.
Use its absolute path as `PAIR`. A newly calculated checksum only protects against subsequent changes.

- `--wait` waits for the database's health check, so `pg_restore` runs against the real server,
  not the temporary one that sets up the fresh volume.
- `+refs/*:refs/*` brings back every ref of the bundle, the archived ones included.
- The bundle passes through the service's `/tmp` tmpfs, so a size limit on it must fit the whole
  bundle ([Operations](running.md#operations), hardening).

**A new PostgreSQL major version** (17 to 18, say) also needs a restore: take a backup, change the
image in `compose.yaml`, then restore into the new, empty volume ([Upgrade](upgrade.md)).

## When only one half was restored

If PostgreSQL holds proposals or app-written commits and the repository has no ref pointing to a
commit, startup stops before recovery can change proposal history. Check which volume is mounted.
Reconnect the original repository or restore the matching Git bundle and database dump, then restart.
Two nonempty stores can still come from different backups.

If only one store was restored, stop writes and keep copies of both current stores before you try
to recover anything. Prefer restoring the matching bundle and dump together. Restoring only git
recovers the model files, but not the proposals' metadata, comments, people, consent or the audit
log; an empty database cannot rebuild them from branch names or commit messages. Do not remove the
paired-file guard above to make an incomplete backup look complete.

When the dump and the bundle come from different times, the server repairs the proposals at
startup:

- A proposal whose branch is missing from the repository is closed: merged if `main` or its
  scenario carries the merge commit, else declined, with the entry „Closed as accepted at
  startup“ or „Closed as declined at startup“ in its timeline. Its head is archived under
  `refs/archive/proposal/<n>`.
- When a dump newer than the bundle names a head the repository lacks, the newest commit of the
  proposal that the repository still has takes its place (logged as a warning). The same holds
  for a proposal the dump has closed but the bundle still had open; the branch the bundle left
  behind for it is removed.
- A new proposal never takes a number the repository already uses.
- A proposal of which the bundle has no commit at all (its base on `main` does not count) keeps
  its timeline and comments and is closed if it was open. Its head stays unarchived, every startup
  logs an error for it, and its review answers 404 `proposal_head_missing` until a bundle with that
  commit is restored.

### Partial-restore diagnostics and admin recovery

Startup reports both mismatch directions in its log, without inventing database history:

| Log line | Means | Do |
|---|---|---|
| `reconcile: a merged proposal's merge commit is missing from the repository; restore a matching backup pair` | A newer dump describes a merge that the older bundle never contained. The proposal stays merged; startup neither reopens it nor makes up a merge. The line names the proposal and the merge commit. | Restore the matching pair, then check the proposal's review and the target's model. |
| `reconcile: a numeric proposal branch has no database row; restore a matching backup pair or recover its content into a new scenario` | An older or empty database lacks a newer repository's proposal. The line names the ref and its head. Interviews still waiting to submit count as registered. | Restore the matching pair first. If the metadata is lost for good, keep the branch and copy its commit into a new scenario (below); an Expert then proposes those changes as usual. |

These lines are not a full consistency check: passing health does not prove that git and
PostgreSQL came from the same backup. Without a matching pair, keep the logs and backups for a
manual investigation. Never insert a made-up row, rename a numeric branch, rewrite statuses or
delete interview receipts to silence an error.

### Recover an archived scenario or a closed proposal's content

Archived scenarios and closed proposals stay in the repository as archive refs; the app has no
page for them, and an ordinary clone may leave them out. To bring one back as a new scenario, on
the Docker host, with the same project and `.env` as the install:

1. Take a backup, then stop the app and list the archive refs with their commits (a scenario
   archived twice shows as `refs/archive/scenario/erp-next.2`):

   ```sh
   docker compose stop c4visual
   docker compose run --rm --no-deps -T c4visual git -C /data/repo for-each-ref --format='%(refname) %(objectname)' refs/archive/scenario/ refs/archive/proposal/
   ```

2. Copy the chosen ref into an **unused** scenario name. Set `C4V_RECOVER_ARCHIVE` to the archive
   (`refs/archive/proposal/42` for a declined proposal, `refs/heads/proposal/42` for a branch the
   database has no row for):

   ```sh
   docker compose run --rm --no-deps -T -e C4V_RECOVER_ARCHIVE=refs/archive/scenario/erp-next.2 c4visual sh -c '
     head=$(git -C /data/repo rev-parse --verify --end-of-options "$C4V_RECOVER_ARCHIVE^{commit}") &&
     git -C /data/repo merge-base refs/heads/main "$head" > /dev/null &&
     git -C /data/repo update-ref --no-deref refs/heads/scenario/recovered-erp "$head" ""
   '
   docker compose up -d --wait c4visual
   ```

3. An Expert opens `scenario/recovered-erp`, checks its findings and its changes against `main`,
   and proposes it for `main` if the changes should come back.

- The `merge-base` check refuses content without history in common with `main`.
- The empty old value makes `update-ref` **create-only**: it fails when the name already exists
  ([git's compare-and-swap](https://git-scm.com/docs/git-update-ref)). Choose another name; never
  replace an existing scenario or archive.
- Recovering a declined proposal's content is new work: it does not reopen the proposal or bring
  back its number or comments.
- This runs past the app, so the audit log does not record it: note it in your own change log.
- Leave the original archive as it is. Keep a branch without a database row too, until the
  matching backup has been looked for and the recovered content checked. Removing it later is a
  deliberate admin decision with a backup, never something startup does. Snapshots stay unchanged.

### Interview recovery after restore

Restore the matching repository and database with the same secrets. At startup, and once a minute
after it, C4visual finishes interview submissions that were under way: it checks the original
consent, the operations, the content and the proposal before it links them. It needs no AI key
and calls no model for that.

An association it cannot prove stays pending, or is marked unresolved. A matching title, an empty
branch, a commit message or a reserved proposal number does not count as a receipt; an empty
partial draft may need a fresh review and confirmation. Do not delete submission attempts, turns
or usage rows to force a retry, and do not mark a submission complete in SQL: that breaks the
chain of consent and evidence. A restore cannot bring back text pruned before the dump was taken,
and the retention cleanup at startup may prune content that has meanwhile expired. What to do
when a submission's outcome is unknown: [Interview submission
recovery](interview-submission-recovery.md).

## A file the app cannot read

A restored or adopted repository can hold a `.c4v`, `.bpmn` or `c4visual.json` file that the app
cannot read: its name has a control character or a backslash or is not valid UTF-8, or its content
is not UTF-8. The app and git pushes never write such a file. While a branch holds one, nothing of
that branch loads and a git push onto it is refused, also the push that would remove the file:
it is repaired with git on the repository volume.

A Markdown file (`.md`) below `departments/<id>/` or `catalog/` is different: whatever it holds, the branch
loads and takes pushes. Such a file can be deleted or replaced by a save, an upload or a push. Only one
whose name holds a colon, a backslash or a control character is removed with git on the repository volume.

How it shows:

- Every view of the branch fails to load. The API answers 500 `internal_error` with
  `details.reason` (`unsupported-name` or `invalid-encoding`) and `details.path`.
- The server log has a line `request failed` per read, with `err.code` (`invalid-path` or
  `invalid-encoding`) and `err.details.path`.
- A name that is not valid UTF-8 appears with `�` in place of each invalid byte, in the answer
  and in the log.

To repair it, on the Docker host, with the same project and `.env` as the install:

1. Take a backup, then stop the app and list the names in question on `main`. `cat -v` shows a
   control character as `^A` and an invalid byte as `M-|`; no output means no name has either
   (a name with a backslash is not listed: take it from the answer or the log):

   ```sh
   docker compose stop c4visual
   docker compose run --rm --no-deps -T c4visual sh -c '
     git -C /data/repo ls-tree -r -z --name-only main | tr "\0" "\n" |
       LC_ALL=C.UTF-8 grep -axv "[^[:cntrl:]]*" | cat -v
   '
   ```

2. Rename the file in a temporary working tree and commit. Write the old name with `*` in
   place of the characters that cannot be typed (here `catalog/sch*ler.c4v`); `git mv` fails
   without changing anything when the pattern matches more than one file:

   ```sh
   docker compose run --rm --no-deps -T c4visual sh -c '
     set -e
     git -C /data/repo worktree add -q /tmp/repair main
     cd /tmp/repair
     git mv -- catalog/sch*ler.c4v catalog/schueler.c4v
     git -c user.name="Admin" -c user.email="admin@example.com" commit -q -m "Rename a file the app cannot read"
     cd /
     git -C /data/repo worktree remove /tmp/repair
   '
   ```

3. Run the command of step 1 again: it prints nothing. Start the app and open the branch:

   ```sh
   docker compose up -d --wait c4visual
   ```

- For content that is not UTF-8 (`invalid-encoding`), convert the file instead of the `git mv`
  line, from the encoding it was written in:
  `iconv -f ISO-8859-1 -t UTF-8 catalog/systems.c4v > /tmp/converted && cat /tmp/converted > catalog/systems.c4v && git add -- catalog/systems.c4v`.
- A scenario that holds the file needs the same steps with its branch (`scenario/erp-2027`) in
  place of `main`, in step 1 and in `worktree add`.
- A snapshot keeps the commit it was taken from, so one taken while the file was there stays
  unreadable. Open proposals made from such a state are not covered by these steps.
- This runs past the app, so the audit log does not record it: note it in your own change log.
