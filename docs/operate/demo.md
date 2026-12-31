# Prepare a demo for your team

<p class="lead">Set up the demo company for a team exercise, before you hand its address to the readers of the tour.</p>

Readers outside IT need the address and their accounts for the [tour](../getting-started/tour.md),
not Node or pnpm. Choose one of these three setups; never run an exercise that writes over real
company data. For a look on one machine, the [quick start](../getting-started/quick-start.md) is
enough: one file, the demo company and a login per role, without a checkout.

In each of them the demo company brings its documents along: work instructions, two test cases and a guide to its ERP, nine of them with
text and pictures. For three systems it also has [knowledge sources](customization.md#knowledge-sources), all invented: for the ERP the wiki of the vendor and the list of all tables, for the MES a manual as PDF, for the CRM training slides. Loading it puts
pictures, pages and tables into the database, without the knowledge container. The read-only demo beside real data has no knowledge sources.

Four of the instructions are approved, so that you see both: **Approved by Purchasing (demo company)**, in the German one Einkauf (Beispielunternehmen). No person stands behind these approvals. Only a demo company
loaded with 0.6.4 or later has them, and never the read-only demo beside real data. The guide *ERP: known error messages* belongs to IT and to no
department. In a demo company you can write to, it reads as approved by whoever loaded it, because what an admin brings in counts as IT's word; nobody has read it for you.

## English or German

The demo company exists in English and in German (from 0.6.7). It is the same company: the same IDs, links, findings and figures, with other names,
instructions, pictures and knowledge sources. Names of tables and columns are German in both, as in a German company's database. Whoever loads
it chooses:

- *On an empty install:* **Load the demo company** asks for the **Language of the demo company**. The interface's language is preselected.
- *Beside your own data:* **Load the demo company alongside** at the foot of the version list asks the same.
- *From a checkout:* `pnpm demo up --language en`.

The language cannot be changed afterwards; DE / EN at the top switches the interface only. **If you loaded the German one with an earlier version**,
an upgrade changes nothing about it. To get the English one, load it alongside, read-only: click `main` at the top left, then **Load the demo company alongside** and
**English**. An install that has the read-only demo already keeps that one. For an English one to write to, start with an empty install.

## A dedicated seeded demo from a checkout

This provides the named demonstration accounts, prepared proposals and interview for the full
tour. People sign in on C4visual's own sign-in page with [local accounts](sign-in.md) (no company
login is configured). The prepared interview ran against an SDK replacement, not a paid AI call;
afterwards the AI assistant is off again.

The demo company comes in German unless you say otherwise: `pnpm demo up --language en` sets it up in English, with its proposals
and its interview. The first `up` decides, and another language needs a reset.

Requirements: Docker with Compose v2, Node 24 or later, pnpm through `corepack enable`, and a
checkout of this source version. From the repository run:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo up --language en
pnpm demo status
```

The output gives the address (normally <http://127.0.0.1:4100>) and each role account's username
and password; the passwords are generated for this install. Hand the team that address and the
exercise accounts through your company's usual channel. A localhost address works on that machine
only. The output also names a setup admin (`setup`): the break-glass administrator from the
environment that `pnpm demo` signs in with to create the accounts; the tour does not use it.

The dedicated Compose project is `c4visual-demo`. Its app/mock-SDK ports are 4100/4101, separate
from CI. Its keys and the accounts' passwords stay in `~/.c4visual-demo` until reset. A later up
keeps the saved model and the accounts as they are. The initial up creates the accounts, seeds
the company and runs the prepared interview with the SDK replacement. A demo set up by an earlier
version with its test sign-in asks for `pnpm demo down --reset` first.

Stop without deleting the demo's data:

```sh
pnpm demo down
```

To discard this disposable demo and start it fresh, use `pnpm demo down --reset`, then
`pnpm demo up --language en`. Reset deletes the dedicated demo's data; save anything you want to keep first.

## A fresh test installation

An admin can [install C4visual](install.md) and use the empty landscape's demo-company action.
It is available only with no repository refs and no configured push mirror. It writes the
company, snapshot and scenario onto the installation's own repository, permanently in its history.
It does not seed the dedicated demo's role accounts or prepared proposals/interview.

Create accounts or use the company identity provider as described in [sign-in and roles](sign-in.md).
If this test install is to become a real company install, follow **Starting over** in
[Install C4visual](install.md#install), with a backup first for anything that matters. There is no
remove-demo action that erases history.

## Read-only beside an existing company model

An admin can load the demo alongside real refs from the ref switcher's footer. It creates
`demo/main`, `demo/ist-2026-q3` and `demo/soll-2027`; no ordinary ref is overwritten. These refs
are read-only: nobody edits them or proposes their changes, and git clones/the mirror omit them.
There is no remove action. See [the customization guide](customization.md).

Use this option to explain the views. The tour's writing exercises require a disposable writable
test install instead. Load the language your readers need, since it stays,
and give them the demo ref's address.

Next: hand the team the [tour](../getting-started/tour.md) or its [German version](../de/getting-started/tour.md).
Each goes with the demo company in its own language.
For your own company, use [the rollout checkpoints](../getting-started/rollout.md).
