# ADR-0050: The warning about a missing work instruction follows the department

- **Status:** Accepted
- **Date:** 2026-12-27
- **Amends:** [ADR-0049](0049-documents-belong-to-processes-and-steps.md) (section 8: C4V-DOC-006 no
  longer appears where a department has no work instruction, unless the company asks for it),
  [ADR-0021](0021-one-write-path.md) (one more floor beside `authorizeChange`) and
  [ADR-0022](0022-semantic-edit-operations.md) (a form whose change is no edit operation). Their updates
  of 2026-12-27 say what changes.
- **Builds on:** [ADR-0002](0002-own-dsl-with-langium.md) (the compatibility promise) and
  [ADR-0008](0008-roles-department-scope-oidc.md) (roles)

## Context

C4V-DOC-006 says that a process on a stage of a value stream has no work instruction. Since 0.6.0 it
appears for every such process, in every department.

Departments differ. One writes work instructions and wants to know which are missing. Another does not
write any and does not plan to. It gets one warning per process, cannot act on it, and learns to skip
warnings, also those that matter. ADR-0049 weighed this and decided for the visible gap. The owner decided
otherwise on 2026-12-27, for the next release (#604).

## Decision

### 1. Three choices, for the company and for each department

| Choice | C4V-DOC-006 for a process of the department |
|---|---|
| `automatic` (the default) | Once the department has a work instruction of its own |
| `always` | From the start, as in 0.6.0 |
| `never` | Not at all |

- A department without a choice of its own has the company's. A company without one has `automatic`.
- A sub-department (`partOf`) follows the company, never its parent. Each department answers for its own
  texts.
- The department is the one that owns the process.
- Only C4V-DOC-006 has this setting. C4V-DOC-001 to C4V-DOC-005 are about documents that exist.

### 2. "A work instruction of its own"

A department has one as soon as it declares a `document` of the kind `work_instruction`, as a text (`file`)
or as a link (`url`). What the document describes does not matter:

- One without `describes`, for an archived process, or with a finding of its own counts. The department
  writes instructions, and one mistake gives one finding.
- One that names another department's process counts for the department that declares it, not for the
  other one. It still answers no C4V-DOC-006.
- A test case does not count, nor does a guide to a system in the catalog.
- An instruction of a process that a step calls answers the calling process, as before
  ([ADR-0048](0048-a-step-calls-a-process.md)). It does not make the calling department one that writes
  instructions.

### 3. The choice is in `c4visual.json`

```json
{
  "dslVersion": "0",
  "defaultLocale": "de",
  "workInstructionWarnings": {
    "company": "automatic",
    "departments": { "vertrieb": "never", "service": "always" }
  }
}
```

- It stands beside the currency and the fiscal year. So the server, the command line, VS Code and MCP report
  the same findings for the same files.
- A missing or unknown value counts as not written. A department that does not exist is ignored. Neither is
  a finding.
- Each version has its own file. A scenario takes over the choice from `main` when it is refreshed.
- This is spec 1.7. `dslVersion` stays `"0"`.
- A comparison and a review list the change beside the other settings.

### 4. Admins change it on a page, with one commit per save

- **Administration · Arbeitsanweisungen** shows the company's choice and each department with its choice and
  the number of warnings it has now. One button saves all changes together.
- The route `setInstructionWarnings` takes only the choices that change and writes `main`. It is for admins,
  from a login session; no API token has it.
- It goes through the one write path: the path check, the "no new errors" gate, compare-and-swap with
  re-planning, one commit in the admin's name, and the `ref-update` audit event. Two admins who change
  different departments do not overwrite each other.
- It writes only the member `workInstructionWarnings`. The rest of the file stays as it is written. A file
  the app cannot read is refused, never rewritten.
- **The page is for admins, the file is not.** An Expert can still change `c4visual.json` in the editor, by
  upload, by proposal or over git, as every other setting in it. Forbidding that would take a right away on
  existing installs.

### 5. The page of a process always says it

A process on a value stream without a work instruction reads „Für diesen Prozess gibt es noch keine
Arbeitsanweisung.“ under every choice and offers to add one. That is a text on the page of this one process,
not a finding.

## Consequences

- **Fewer warnings after the upgrade.** Coming from 0.6.0, the warnings of departments without an instruction
  disappear. Coming from 0.5.x, the upgrade itself brings none. The release notes say so first, and how
  `always` brings them back.
- **The first instruction brings warnings.** With it the department's other processes on value streams get
  C4V-DOC-006. It is a warning, so nothing is blocked, and an admin can choose `never`.
- **A gap can stay unseen** in a company that has not started with work instructions. This is the price; a
  company that wants to see it chooses `always`.
- **A save on `main` has a cost, so there is one save for all changes.** Every commit on `main` makes the AI
  reports of all value streams read „veraltet“, and a weekly review that is switched on runs again, with a
  request to the provider ([ADR-0045](0045-value-stream-ai-review-report.md)). The reports themselves never
  hold findings about documents, so a new one says nothing new because of this setting. An Expert with
  unsaved work on `main` has to load the new state before saving. Fifteen departments saved one by one would
  do this fifteen times.
- **Whoever counts missing instructions never asks the finding.** A list of what is missing before a go-live
  (#574) or a check on a goal uses `processesWithoutInstruction` of `packages/model`, which does not look at the
  setting. Otherwise a gap would look closed because its warning is off.
- **Older tools report more.** A server, command line or VS Code extension up to 0.6.0 reads the file without
  an error, ignores the setting and warns as before. A browser tab that was open during the upgrade has to be
  reloaded before it can show a comparison that holds the setting.
- The next feature with a finding about work a department may not do can use the same three choices. It gets
  its own member in `c4visual.json`.

## Alternatives considered

- **Keep the warning everywhere** (ADR-0049 section 8): the gap is visible at once, but in departments that
  do not write instructions it stays forever.
- **Only `always` and `never`:** someone would have to set each department by hand, and again when it starts
  with instructions.
- **A setting in the database**, as the colour profiles: the command line, VS Code and a clone would report
  other findings than the server for the same files.
- **A statement in the department's `.c4v` file:** a new keyword, and the department would switch off its own
  warning, while the company decides who has to have instructions.
- **A switch for every finding:** most findings name a real mistake or gap in the model. Switching them off
  one by one would make two companies' numbers mean different things.
- **An edit operation** (ADR-0022): the vocabulary is about the declarations in `.c4v` files, a variant can
  never be removed, and its routes are for KeyUsers and Experts.
- **Only admins may change `c4visual.json`:** a new rule for one file that takes a right from Experts.
- **Save on each click:** no button to forget, but one commit per click, with the cost above each time.
