# Expert tools: editor, git, VS Code, the command line and MCP

<p class="lead">The tools of Experts who write the workspace files themselves: the web editor, git, the VS Code extension, the command line in CI and MCP clients.</p>

For Experts and admins who write the workspace files themselves. KeyUsers change their department
with the forms in „My area“ ([KeyUser guide](../use/keep-your-department-current.md)); Experts have five more tools, and this
page shows each of them:

| Tool | Where it runs | What it changes |
|---|---|---|
| [The web editor](#1-the-web-editor) | In the app, in the browser | Saves to `main`, a scenario or a proposal, or saves as a new proposal |
| [git](#2-git-clone-and-push) | Your machine, against the app's repository | Pushes to `main`, a scenario or a proposal |
| [VS Code](#3-vs-code) | Your machine, on a clone | Nothing by itself: you commit and push with git |
| [The command line](#4-the-command-line-in-ci) | Your machine or a CI pipeline | Only local files: it checks, compiles, compares and exports; `init` and `import --apply` write into a local folder |
| [MCP clients](#5-mcp-clients) | An AI assistant, against the app or a local folder | Nothing directly: changes become proposals |

Whatever the tool, a change reaches the company repository through the same checks: a save or
push to `main` or a scenario is refused when it brings new errors (errors that were there before
never block; a proposal is checked when it is merged), it is limited to the files your role may
change, and it is recorded in the audit log with its origin. The language and its constructs are in [The .c4v language](language.md) and the [language
specification](../reference/language-specification.md), the findings in
[Diagnostics](../reference/diagnostics.md), the layout of the files in [Concepts](concepts.md).

Labels in `„…“` are quoted as the English interface shows them; the main ones carry the German
label beside them. Switch the language top right (DE / EN).

## Before you start

- **Your role.** Saving in the editor, cloning and pushing with git need the role `expert` or
  `admin`. Viewers and KeyUsers open the editor read-only and get no git access; MCP works for
  every role, within its rights.
- **Expert mode.** Open the „View mode“ top right and choose „Expert“: only Expert mode shows the
  editor's entry points, element keys and files.
- **An API token for git and token-authenticated MCP.** On installations with MCP OAuth sign-in
  enabled, an OAuth-capable client needs no API token: add its MCP URL and approve the consent
  screen. The token-created dialog shows that option only while enabled. Other MCP clients and git
  use an API token. Open the account menu (your initials, top right) → „API tokens“ („API-Tokens“) →
  „Create token“ („Token anlegen“), give it a name that says what it is for (`Laptop git`,
  `Claude Code`, `CI pipeline`), a validity („Valid for“, 1 to 365 days) and only the scopes it
  needs:

  | Scope | Lets the token |
  |---|---|
  | „Read“ („Lesen“) | Read the model, the findings, the proposals, the documents and the [knowledge sources open to an AI](#knowledge-about-the-systems) over MCP; `git clone` and `git fetch` |
  | „Propose“ („Vorschlagen“) | Create and extend proposals over MCP (`propose_change`); push `proposal/*` branches; comment on and withdraw proposals through the [API](../operate/running.md#api-tokens) |
  | „Commit“ („Ändern“) | Push to `main` and to scenarios; through the API also save there, create scenarios and snapshots, and merge or decline proposals, as far as your role may (over MCP, changes stay proposals) |

  „Token created“ („Token angelegt“) shows the token once, with the lines to paste for git and for
  MCP clients. C4visual keeps only a hash: a lost token is revoked and replaced. A token never does
  more than your role allows, and stops working when it expires or is revoked
  ([API tokens](../operate/running.md#api-tokens)).
- **Two keys, not to be confused.** Your **C4visual API token** (`c4v_…`, above) is yours: you
  create it under „API tokens“ („API-Tokens“), and it signs your git and MCP clients in to
  C4visual. The **provider key** (`sk-ant-…`, Anthropic's) is the admin's: it is set on the server
  and used only by the built-in AI features: the interview assistant, the value stream review
  with its draft proposals, and the drafts of documents and test cases ([AI assistant](../operate/ai-assistant.md#set-it-up)). You never need it, and no token or
  client of yours sees it. An MCP client's AI uses neither: it runs on your own AI provider or
  subscription ([MCP clients](#which-ai-an-mcp-client-uses)).

## 1. The web editor

The editor shows the workspace files of the ref you have open (`main`, a scenario, a proposal or a
snapshot) with the same language support as VS Code and saves your changes as one commit.

### Open a file

- „Editor“ in the navigation, or Ctrl+K and „Open editor“ („Editor öffnen“).
- „Open in editor“ („Im Editor öffnen“) on an element's details, on a proposal's files and on every
  `file:line` of a findings list opens the file at that line.
- In the editor, Ctrl+P (⌘ P on a Mac) opens „Open file“ („Datei öffnen“): type part of a path or
  a name. The command palette (Ctrl+K) lists „Open file“ there too.

The file tree on the left marks unsaved files with ● and files with findings with E, W or I
(error, warning, info). Files that are not part of the model (outside `catalog/` and
`departments/<id>/`) are marked „ignored“.

The status line under the editor starts with the open file's findings, „1 error · 1 warning ·
2 info“ („1 Fehler · 1 Warnung · 2 Hinweise“). ↑ and ↓ beside them, or **Shift+F8** and **F8**,
go to the previous and next finding and show its message; after the open file's last one they go
on in the next file with findings. A line with an error has a red mark beside its line number.

### Full screen

„Full screen“ („Vollbild“, the first button above the editor) or **Shift+Alt+V** (Umschalt+Alt+V;
Shift+Option+V on a Mac) hides the navigation and the top bar. A slim header keeps the open file,
the unsaved count, the working copy's findings (E, W, I) and „Save“ („Speichern“); the file tree,
the editor, a large preview (640 px wide on a wide screen) and „Diagnostics“ („Diagnosen“) fill
the window. **Esc** or „Exit full screen (Esc)“ („Vollbild verlassen (Esc)“) leaves it; while the
completion list, the search, a rename box or a dialog is open, Esc closes that first. The address
keeps full screen (`?full=1`), so a reload or a bookmark opens the editor in it. F11 stays the
browser's own full screen.

### Building blocks and elements

Between the file tree and the editor, a panel with the tabs „Building blocks“ („Bausteine“) and
„Elements“ („Elemente“) helps you write without remembering the syntax. On a narrower screen it
starts as a slim bar with two buttons, „Open building blocks“ („Bausteine öffnen“) and „Search
elements“ („Elemente suchen“); opened there, the file tree moves behind „Files“ („Dateien“) above
the editor. „Collapse building blocks“ („Bausteine einklappen“) at the panel's top right folds it
again. Your browser remembers whether it is open. The panel is there while you can edit; full
screen has none.

- **Building blocks** („Bausteine“) lists the declarations in seven groups: systems, interfaces,
  processes, master data, KPIs and reports, data sources, organisation. Its first line says where
  the cursor is (a catalog file's top level, the block `department controlling`), and only what
  may stand there is listed; a group whose declarations belong elsewhere says where
  („Processes themselves belong in a department file.“). Point at a building block to see its
  template; a click or Enter inserts it at the cursor on a line of its own, and Tab walks its
  placeholders. The completion (Ctrl+Space) offers the same templates at the same place.
- **Elements** („Elemente“) searches the working copy's elements by name, id or path. When the
  cursor is at a reference (`by`, `from`, `system`, `carries`, …), what fits there comes first
  („Fields · fit here“); a click or Enter inserts the id or path at the cursor.

| Key | Does |
|---|---|
| Ctrl+K | the command palette, also inside the editor |
| Ctrl+P | „Open file“ („Datei öffnen“) |
| Ctrl+S | „Save“ („Speichern“) |
| Shift+Alt+V | full screen on or off |
| Esc | leave full screen (when nothing else is open) |
| F8, Shift+F8 | the next or previous finding |
| F1 | the editor's command list |
| Ctrl+M | Tab indents or leaves the editor (below) |

On a Mac, ⌘ takes Ctrl's place for Ctrl+K, Ctrl+P and Ctrl+S.

### Keyboard focus and limits

Monaco uses Tab for indentation. **Ctrl+M on Windows/Linux** or **Control+Shift+M on macOS**
toggles between indentation and letting Tab/Shift+Tab leave the editor. It is not Command+M.
The advice below the editor also describes its actual text input; it applies to both sides of
comparisons, including read-only review and conflict panes. F1 lists the command as **Toggle Tab
Key Moves Focus**. Toggling it again restores indentation.

The BPMN modeler uses its existing default keyboard modules. Tab reaches element buttons;
activating an already selected element moves focus to the named canvas for supported shortcuts,
and Tab leaves it. Task linking and saving are keyboard paths. **Drawing and arranging the full
process through the palette/context pad still requires a pointer**; there is no N/A create/append
popup. Naming the canvas does not implement missing drawing controls. See the
[accessibility statement](../operate/accessibility.md).

### Write

The editor checks the files as you type, before you save:

- **Colours by role:** declaration keywords (`system`, `measure`, `table`) are blue, the
  statements' words (`protocol`, `from`, `maps`) and operators grey, values, strings and numbers
  violet, the id a declaration declares semibold and comments italic. A reference takes the hue
  of what it names: teal for systems, the organisation and processes, pink for data, fields, KPIs
  and reports, indigo for schemas, tables and columns. A reference that does not resolve stays
  plain, with its finding's underline. The VS Code extension sends the same roles to your theme.
- **Findings** are underlined, with the same code and message as the server and the command line.
- **Completion** (Ctrl+Space) offers keywords, references, the values at a value position (the fixed ones, such as a process `category`, a field's `type`, a KPI's `aggregation`, a schema's `dialect`, a table's `kind` or a column's `history`, and the known ones at a system `category`, an interface `protocol` and `format`) and the building blocks that fit there as snippets, each named beside the keyword of the same name („KPI from data“ / „Kennzahl aus Daten“); after `local` the four local declarations. After `->` in a KPI's or a column's path it offers the fields of the object the field before references; at `loadsFrom` the tables, at a column's `references` the columns.
- **Hover** shows an element's kind, key, owner and file; for a KPI also its definition, unit and aggregation, for a report its tool and KPIs, for a field its type, whether it is a key field, what it references and the leading system of its group (of transaction data: where its records are created); for a schema, table or column its physical name (`ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR`), for a schema its system and SQL dialect, for a table what it holds, the tables it loads from and its dbt model, for a column whether it is a key or surrogate column, its datatype, the field it maps with that field's description, the column it references and its validity role.
- **F12** goes to a declaration, also in another file, to each hop of a KPI's or a column's path and to each part of `loadsFrom erp_dbo.rechnungskopf` (the schema, the table); **Shift+F12** lists the references.
- **Highlights:** with the cursor on an identifier, the editor marks its other uses in the file.
  In a dot path each part counts on its own: `erp` in `erp.vertrieb` marks the system `erp`, not
  the module.
- **Ctrl+Shift+O** lists the file's declarations, nested as written; type to filter, Enter jumps.
- **F2** renames an identifier in every file that uses it. The rename is a refactoring: the save
  records it, so the element keeps its history, comments and review state under the new key. A
  rename that would break something is refused with the reason (an identifier already taken, a
  BPMN id, a department id, which is its folder name).
- **Quick fixes** (the light bulb, Ctrl+.): on a local element, „Promote einkauf.liste to the
  catalog“ („einkauf.liste in den Katalog übernehmen“) moves it to the catalog file of its kind;
  when it looks like a catalog element, „Map einkauf.liste to the existing element dms“
  („einkauf.liste dem vorhandenen Element dms zuordnen“) points its references there and removes
  it. Both are the review queue's actions, done in your working copy and saved with it. A
  reference with a typo offers its suggestion („Replace with dms“, „Durch dms ersetzen“). A fix
  changes only the lines it needs; one the review queue would refuse (an identifier already
  taken, a dependency on another local element) is not offered.
- **Delete a process** (the light bulb on a process's first line, or Ctrl+. there): „Delete
  process o2c (with its own department's references and its diagram)“ („Prozess o2c löschen (mit
  den Verweisen der eigenen Abteilung und dem Diagramm)“) removes the process with its steps,
  lanes and comments, takes it out of the `triggers` and `notTriggers` of its own department's
  other processes and out of the `calls` of their steps (the steps stay), and deletes the `.bpmn` file it names when no other process names it. Another
  department's references stay; the diagnostics then show them as new errors, and the save is
  refused until they are gone. The process page's **More actions** (⋯) › **Delete process** does the same as
  a guided edit.
- **Archive a process** instead of deleting it: write `lifecycle "end_of_life"` in its
  `properties` ([The .c4v language](language.md#processes-and-bpmn)); removing the entry restores
  it. The process page's **More actions** (⋯) › **Archive process** and **Restore process** write the same as
  a guided edit. A process that still names it in `triggers` or in a step's `calls` gets a warning.
- **F1** lists the editor's commands with their keys. **Ctrl+/** (on a German keyboard **Ctrl+#**)
  comments a line out and in, **Shift+Alt+0** folds every block and **Shift+Alt+J** unfolds them.
  Ctrl+K is the app's palette here too, so the editor has no Ctrl+K key combinations.

The row under the tabs names the declaration the cursor is in (`system erp`).

### Preview and findings

- **„Preview“** („Vorschau“) beside the editor draws the view of the declaration at the cursor: a
  system's context, a process journey, a Stammdaten map, a capability map; for a field its
  object's Stammdaten map, for a KPI the data it is computed from (a KPI without data or with a
  formula: its department), for a report the context of the system it runs on, for a schema, a
  table or a column the context of the system its schema belongs to. It follows the cursor
  and every edit, unsaved ones included. „Pin“ („Anheften“) keeps the view while you move on.
- **„Diagnostics“** („Diagnosen“) below compares the working copy with the commit you loaded:
  „Changes“ („Änderungen“) lists the new and the fixed findings, „All“ every finding. A `file:line`
  opens the place. The name of a finding opens what it means, why it matters and how to fix it.

### New, renamed and deleted files

„New file“ („Neue Datei“) above the tree asks for a „Path“: `c4visual.json`, a `.c4v` file below
`catalog/`, a `.c4v` or `.bpmn` file below `departments/<id>/`, or the text of a document, a `.md` file
below either folder ([documents](../reference/language-specification.md#documents-spec-16)). A
document's text opens as plain text. The writing page of the app (**Edit** on a document's page) writes one form of Markdown: the first
save there can change the form of a text you wrote by hand, such as its bullets and blank lines. What readers see stays the
same.

A file's actions in the tree offer „Rename or move“ („Umbenennen oder verschieben“, F2 in the tree)
and „Delete“ („Löschen“, Del). A folder works the same way: F2 or Del on its row, or „File actions“
(„Dateiaktionen“) while the folder's row has the focus, renames or moves, or deletes, every file in
it at once; the delete asks once and lists the files. All of it is written with the next save; until
then „Discard“ („Verwerfen“) brings everything back. It drops every unsaved change of the editor, so
it asks „Discard changes?“ („Änderungen verwerfen?“) first; „Keep editing“ („Weiter bearbeiten“)
keeps them.

### Save, or save as a proposal

1. „Save“ („Speichern“) or Ctrl+S opens „Save changes“ („Änderungen speichern“). It lists the
   „Files“, the „Changes to the model“ (new, changed and removed elements), the findings that are
   new or fixed, and the verdict: „No new errors“ („Keine neuen Fehler“), or the first new error,
   which blocks saving.
2. Add a „Description of the change (optional)“: it becomes the commit message.
3. Choose:
   - **„Save“** commits to the ref you have open, `main` or a scenario. On a proposal, it adds a
     commit to that proposal.
   - **„Save as proposal“** („Als Vorschlag speichern“) leaves `main` or the scenario unchanged
     and opens a proposal with your changes for review; its review page opens. The description,
     on one line and cut to 120 characters, is the proposal's title (without one, the title names
     the changed files). Use it for a change someone else should look at
     ([review guide](../use/review-and-decide.md)).

### When the ref moved meanwhile

When someone else saved to the same ref while you worked, saving is held back and „main has changed“
(the ref's name in place of `main`) opens. Every change you made is kept. For each file changed on
both sides pick „Mine“ („Meine Fassung“), the other version, or „Edit side by side“ („Im Vergleich
bearbeiten“); diagrams (`.bpmn`) and the texts of documents (`.md`) are not merged, pick one of the
two whole versions. „Update“ („Aktualisieren“) moves your work onto the new commit and the findings
are computed again; then save.

### Drafts and read-only refs

- **Drafts:** unsaved changes stay in this browser when you leave the editor and come back with
  „Draft restored.“ when you open the editor of the same ref again. They are gone when you sign
  out. When the ref moved on since the draft was written, the editor opens the draft on its own
  commit with „main has changed“ (above), which moves your work onto the ref's current commit.
  The browser keeps one draft per ref: when another tab of the same ref writes its own, the editor
  says „Draft replaced in another tab.“; your next change or „Keep here“ makes this tab's work
  the draft again.
- **Read-only:** a snapshot or a single commit is never edited: „Switch to main“ („Zu main
  wechseln“) or pick a scenario in the ref switcher. Viewers and KeyUsers read only; KeyUsers
  propose with „Propose change“ („Änderung vorschlagen“) in „My area“ instead.

### A readable preview and file comparisons

The live „Preview“ („Vorschau“) uses the free panel height. Its legend starts collapsed; choose
„Show legend“ („Legende anzeigen“) when you need it. Zoom controls are available. „Open large
preview“ („Vorschau groß öffnen“) shows the same current, unsaved working copy in a larger dialog;
it does not save or navigate away. Escape closes it and returns to its opener. A plain wheel
scrolls the page; Ctrl/⌘ plus wheel, pinch and the zoom buttons change the diagram's zoom.

When an update opens a side-by-side editor comparison, the small preview is hidden until you
close the comparison. Conflicted proposal refreshes also use a wider dialog and taller panes.
Element details and preview facts show their maintained „Link“; only absolute HTTP/HTTPS links
are clickable. A new `.bpmn` file starts with the same pool/start-event template as the process
editor. The „Processes“ page also offers „New process“ in each department you may edit, including
an empty one, using the same form and proposal/save rules as „My area“.


## 2. Git: clone and push

The company repository lives in C4visual. Experts and admins clone it, change it with any editor
and push back over HTTPS; the app shows a pushed change at once. git sees the branches `main`,
`scenario/*` and `proposal/*` and the `snapshot/*` tags.

### Clone

Create a token with „Read“, and „Commit“ or „Propose“ if you will push (above). Then:

```sh
git clone https://c4visual.example.com/git/c4visual.git
```

Use the address of your C4visual install. git asks for a user name (any) and a password (the
token). Let git's credential helper keep it (Git Credential Manager on Windows, `osxkeychain` on
macOS, `libsecret` or `store` on Linux) rather than putting the token in the URL, where it would
end up in the clone's `.git/config`. When the token expires, create a new one; git asks again.

### Push to main or a scenario

With a token that has „Commit“:

```sh
git push origin main
git push origin HEAD:scenario/erp-2027
```

C4visual checks every push before it moves a branch and refuses it as a whole, naming the branch
and the rule, if one branch breaks a rule:

- Only `main`, `scenario/<name>` and `proposal/<name>` take pushes. Tags (snapshots are made in
  the app) and other branches are refused.
- `main` and scenarios move forward only: no force push, no delete. A new scenario must start from
  `main`.
- Only workspace files: `c4visual.json`, `catalog/**/*.c4v`, `catalog/**/*.md` and
  `departments/<id>/**`, as regular UTF-8 files (no symlinks or submodules), within the upload limits
  your admin set; the text of a document (`.md`) at most 1 MiB.
- Only names every colleague can check out. A file or folder you add or change must not be a
  Windows device name (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`, also with an
  extension such as `aux.c4v`), contain `< > " | ? *`, end in a dot or a space, be longer than
  255 bytes (UTF-8), or differ from another path only in upper and lower case. On Linux and macOS
  git lets you commit such names; on Windows `git clone` then fails with `error: invalid path`,
  and no file system creates a name longer than 255 bytes. The push is refused with the
  rule `unsafe-path` and the path. Deleting or moving such a file away is always allowed.
  A proposal merge or an update from another version refuses a new case collision too, naming
  both paths. Rename one file or folder on its branch before trying again. A legacy collision
  already present in a parent does not block an unrelated merge; the merge may not add a new
  conflicting spelling.
- No new errors on `main` and scenarios: the pushed tip is compiled against the branch as it was
  (a new scenario: against the `main` commit it starts from). Errors that were there before never
  block, and only the tip counts, so commits in between may carry errors.

A refused push writes nothing. An accepted push prints one line per branch (files changed;
elements added, changed and removed; errors fixed; new warnings) and a link to the branch in the
app. Your commits keep the author your git wrote; the audit log records the token's owner. The
messages come in German, or in English when git's locale asks for it (`LANGUAGE=en git push …`).

### Propose by push

A token with „Propose“ is enough to send a change for review instead of committing it:

```sh
git push origin HEAD:proposal/crm-migration
git push -o target=scenario/erp-2027 origin HEAD:proposal/crm-migration
git push -o "title=CRM einführen" -o "description=Ersetzt die Kundenliste." origin HEAD:proposal/crm-migration
```

- The name needs a letter (numbered proposals come from the app). The first push opens a proposal
  `#<n>` against `main` and prints the link to its review page; `-o target=scenario/<name>` on the
  first push proposes to an existing scenario instead. The target never changes later.
- A single commit gives the proposal its title and description; otherwise the title is the branch
  name. `-o title=<text>` and `-o description=<text>` on the first push name them instead (a title
  of up to 120 characters; each `description=` adds one line, an empty `-o description=` a blank
  line). Later pushes ignore both options. To change the texts afterwards, use „Edit title“
  („Titel bearbeiten“) on the proposal's review page
  ([Review guide](../use/review-and-decide.md#merge-or-decline)).
- Later pushes add commits; `git push --force` replaces them and starts the review again. You can
  also push to an open app proposal `proposal/<n>`, for example to fix a KeyUser's proposal.
- There is no *no new errors* check on a proposal branch: merging it in the app refuses errors.
  Only what the branch changes since it left its target counts, so merging `main` into the branch
  keeps it current without becoming part of the proposal.
- A closed proposal's branch, a delete, and a branch that changes nothing against its target are
  refused.

### When a push is refused

A push refused for new errors lists up to 20 of them with file, line, code and message. Run the
[command line](#4-the-command-line-in-ci) in the clone to see every finding before you push again:

```sh
c4visual validate .
c4visual validate . --ref scenario/erp-2027
```

`--ref` checks a branch or tag without checking it out. A push git rejects as not a fast-forward
(`fetch first`, `non-fast-forward`) means someone else pushed or saved first: `git pull`, then
push again. A 401
means the token is wrong, expired or revoked; a 403 that your role or the token's scopes do not
allow the push.

### Working from the company's mirror

If your admin set up the [push mirror](../operate/git-and-mirror.md#push-mirror), your
company's git host (GitHub, GitLab, Azure DevOps) holds a copy of `main`, the scenarios and the
snapshots. It is a copy that C4visual pushes to and never reads from: cloning it, reading it and
running a [pipeline](#a-pipeline) on it are fine, but a change goes back through C4visual.

- **Never commit to the mirror's `main` or `scenario/*`.** C4visual's next push overwrites them,
  and your commits are gone from the mirror without ever having reached C4visual.
- **Add C4visual as a second remote** beside the mirror (`origin`), with a token as in
  [Clone](#clone), **fetch from it before you edit**, and push there: to `proposal/<name>` for a
  review ([Propose by push](#propose-by-push)), or to `main` or a scenario with „Commit“
  ([Push to main or a scenario](#push-to-main-or-a-scenario)).

  ```sh
  git remote add c4visual https://c4visual.example.com/git/c4visual.git
  git fetch c4visual
  git switch -c crm-migration c4visual/main
  # edit and commit, then one of:
  git push c4visual HEAD:proposal/crm-migration
  git push c4visual HEAD:main
  ```

  Start from `c4visual/main`, not from the mirror's `main`: the mirror can be behind, and a push
  to `main` built on an older commit is refused as not a fast-forward.
- **The mirror follows within 10 minutes.** C4visual pushes to it after each change to `main`, a
  scenario or a snapshot, and every 10 minutes besides; while the git host refuses or cannot be
  reached, the mirror stays behind until a push succeeds (your admin sees it on Administration →
  „Mirror“). Proposals never reach the mirror: a change you proposed appears there once it is
  merged.

The admin's side, what the mirror pushes and when: [Push mirror](../operate/git-and-mirror.md#push-mirror).

## 3. VS Code

The C4visual extension for VS Code edits a clone of the company repository with the same checks as
the app: highlighting for `.c4v` files, a language server and a preview of the declaration at the
cursor. It works on the files on disk only: it never connects to the C4visual server, and nothing
reaches the company repository until you commit and push with git ([Git](#2-git-clone-and-push)).
It needs VS Code 1.91 or newer; its texts follow VS Code's display language (German for every
German variant, otherwise English).

### Get the extension

The extension's id is `c4visual.c4visual-vscode`. Each release publishes it on the
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=c4visual.c4visual-vscode).
In VS Code, search for *C4visual* in the Extensions
view and choose *Install*, or on the command line:

```sh
code --install-extension c4visual.c4visual-vscode
```

A release candidate is not published there, only on its GitHub prerelease. Without access to the
Marketplace (your company may block it, and VSCodium and other editors built on VS Code do not use
it), the extension is also one file,
`c4visual-vscode-<version>.vsix`; your admin may hand it out (see
[VS Code extension](../operate/git-and-mirror.md#vs-code-extension)).

- **From a release:** each [GitHub release](https://github.com/c4visual/c4visual/releases)
  carries the `.vsix` of its version, covered by the release's signed `SHA256SUMS`
  ([Verify the image](../operate/install.md#verify-the-image) shows the check); install the one
  that matches your server. With the GitHub CLI: `gh release download v<version> --repo
  c4visual/c4visual --pattern '*.vsix'`.
- **From CI:** for a commit of `main` between releases, every completed CI run on `main` of the
  C4visual repository builds it, once every check passed, and keeps it for 7 days as the run's
  artifact `c4visual-vscode` (a run cancelled by a newer merge keeps none) (Actions → workflow
  `CI` → a run on `main` → Artifacts). GitHub hands an artifact out as a zip with the `.vsix`
  inside. With the GitHub CLI: `gh run list --workflow CI --branch main` shows the runs,
  `gh run download <run id> --name c4visual-vscode` unpacks the `.vsix` into the current folder.
- **From source:** in a C4visual checkout, `pnpm install` and `pnpm --filter c4visual-vscode build`
  write it to `apps/vscode/dist/`.

To install a file: Extensions view → `…` → *Install from VSIX…* and pick it, or on the command line:

```sh
code --install-extension c4visual-vscode-<version>.vsix
```

### Updates and your server's version

The extension's version is the C4visual release it belongs to. Installed from the Marketplace, VS Code
updates it by itself; installed from a file, it does not, and you install the newer `.vsix` the
same way. A CI build between two releases carries the version of the last release, so add
`--force` to replace an installed build of the same version.

The extension never talks to your server, so the versions meet only in the `.c4v` language, and
within a major version the language only adds. A newer extension than your server reads every
file the server accepts and reports the same findings for them; it may also accept a construct of
a newer language version that your server does not know yet, which the server then refuses when
you push. To keep the extension at your server's version, open its gear in the Extensions view,
clear *Auto Update* and choose *Install Specific Version…* with the version of your server (About C4visual in the
app's account menu shows it). Uninstall it like any other extension.

### Open a clone

Clone the company repository ([Clone](#clone)) and open the folder that holds `c4visual.json` with
File → *Open Folder…*. The extension starts when the folder has a `c4visual.json` or when you open
a `.c4v` file. Every folder of the opened workspace that holds a `c4visual.json` gets its own
language server; a `.c4v` file outside such a folder gets highlighting only. A `c4visual.json`
you add or delete, or a folder you add to or remove from the workspace, starts or stops its
language server by itself; so does a checkout folder you copy, move or clone into the workspace
outside VS Code.

The extension works fully in VS Code's Restricted Mode, the mode a freshly cloned folder opens in
until you trust it: it only reads and checks the `.c4v`, `.bpmn` and `c4visual.json` files and the
`.md` texts of documents, and runs nothing from the folder. A changed document counts once you save
it. The extension needs the files on disk, so it stays off in a virtual workspace (a repository
opened remotely without cloning it, as *Remote Repositories* or vscode.dev do): clone the repository
first.

To try it without a company repository, write the example company with `c4visual init --example
demo` ([command line](#4-the-command-line-in-ci)) and open the folder `demo`.

### What it does

- **Problems panel:** the findings of every file with the codes and messages of the server and
  `c4visual validate`, while you type, before you save; except the two hints that depend on
  today's date (C4V-VAL-008, C4V-VAL-009). A file that is not UTF-8 gets an error there and a
  notification names it; the other files are checked without it, so they may show findings that
  follow from it. To repair it, click the encoding in the status bar: first *Reopen with Encoding*
  with the file's real encoding, often *Western (Windows 1252)*, then *Save with Encoding* and
  *UTF-8*. Do not save the file while it shows `�` in place of umlauts and other special
  characters: that writes the `�` into the file, and the original characters are lost.
- **Language features:** completion, hover, F12 (go to the declaration, also in another file),
  Shift+F12 (references), F2 (rename across files; refused with a reason when it would break
  something), the quick fixes of the light bulb (promote or map a local element, a reference's
  suggestion, as in the web editor) and the outline of a file's declarations. While a `.c4v` file
  is not UTF-8, F2 is refused, and promoting, mapping and deleting a process are not offered: the
  references in that file would be left behind.
- **Delete a process:** on a process's first line the light bulb's refactoring „Delete process
  o2c (with its own department's references and its diagram)“ does what it does in the
  [web editor](#write): it removes the process and its own department's `triggers`,
  `notTriggers` and `calls` to it, and deletes the `.bpmn` file when no other process names it.
- **Preview:** `C4visual: Open Preview` („Vorschau öffnen“ in German) in a `.c4v` editor opens the
  view of the declaration at the cursor beside the editor, as the web editor's „Preview“ does. It
  follows the cursor and unsaved edits; „Pin“ keeps the view while you move on. A landscape's
  groups collapse and expand with the chevron before their label, as in the app; the preview
  remembers that for each declaration while it is open. It is light or dark as VS Code's theme.
- **`C4visual: Restart Language Server`** starts the language servers again, for example when
  findings look stale.

Commit, `git pull` and `git push` as usual; a push is checked like any other
([Push to main or a scenario](#push-to-main-or-a-scenario)).

## 4. The command line in CI

The `c4visual` command line checks and compiles a workspace without a server: on your machine
before a push, or in a CI pipeline. It reports the same findings as the app, and it compares two
revisions of a clone.

### Get the command line

It is one file, `c4visual.mjs`, which runs anywhere with Node 24 or later; nothing to install
besides Node. Two files go with it: `THIRD-PARTY-NOTICES.txt` lists the npm packages the file
contains with their licenses (pass it on with `c4visual.mjs`), and `c4visual-cli.cdx.json` lists
the same packages as a CycloneDX inventory for a dependency scanner. It is not published as an npm
package.

- **From a release:** each [GitHub release](https://github.com/c4visual/c4visual/releases)
  carries `c4visual.mjs`, `c4visual-cli-NOTICES.txt` (the notices file, renamed) and
  `c4visual-cli.cdx.json` for its version, covered by the release's signed `SHA256SUMS`
  ([Verify the image](../operate/install.md#verify-the-image) shows the check). With the GitHub
  CLI: `gh release download v<version> --repo c4visual/c4visual --pattern 'c4visual.mjs'
  --pattern 'c4visual-cli*'` (the release's other files are the images' and the extension's).
- **From CI:** for a commit of `main` between releases, every completed CI run on `main` of the
  C4visual repository builds it, once every check passed, and keeps the three files for 7 days as
  the run's artifact `c4visual-cli` (a run cancelled by a newer merge keeps none) (Actions →
  workflow `CI` → a run on `main` → Artifacts). GitHub hands an artifact out as a zip with the
  three files inside. With the GitHub CLI: `gh run list --workflow CI --branch main` shows the
  runs, `gh run download <run id> --name c4visual-cli` unpacks them into the current folder.
- **From source:** in a checkout of the C4visual repository, `pnpm install` and
  `pnpm --filter @c4visual/cli build` write them to `apps/cli/dist/`.

Take the one of the C4visual version your server runs, so it reports the same findings: „About
C4visual“ („Über C4visual“) in the account menu shows the server's version and commit; take that
version's release, or for a build of `main`, the CI run of that commit (or, once its artifact is
gone after 7 days, a build of that commit). Copy the files wherever you need them. This page
writes `c4visual` for `node <path>/c4visual.mjs` (define an alias, as the
[tutorial](tutorial.md#1-get-the-command-line) shows).

### Export a picture from a folder or revision

The CLI uses the same layout and standalone SVG renderer as the web views. No server or browser
is needed. SVG keeps editable text and basic vector geometry; install IBM Plex Sans (and Plex Mono
for technical identifiers) on the receiving computer for the layout's exact font metrics. A
program that substitutes another font can change the text widths.

```sh
c4visual export landscape . --format svg --out landscape.svg
c4visual export landscape . --ref scenario/erp-2027 --level L2 --focus element:erp --audience expert --out erp.svg
c4visual export processJourney . --focus process:o2c --out journey.svg
c4visual export masterDataMap . --focus data:material --out material.svg
c4visual export capabilityHeatmap . --theme dark --today 2026-11-15 --out capabilities.svg
c4visual export landscape . --color-by lifecycle --out lifecycle.svg
c4visual export data-model . --out data-model.svg
c4visual export data-model . --focus data:rechnungsposition --color-by leadingSystem --out star.svg
c4visual export lineage . --report monatsbericht --color-by system --out herkunft.svg
c4visual export process-map . --stream maschinenauftrag --color-by reviewStatus --out prozesslandkarte.svg
```

The view names are `landscape`, `processJourney`, `masterDataMap`, `capabilityHeatmap`,
`data-model`, `lineage` and `process-map`. `data-model` draws the Stammdaten tab's data model diagram: without `--focus` the
overview of every record (transaction data with fields) grouped by the department that writes it,
with the Stammdaten it references; with `--focus <record>` that record's star, centred on it, with
its KPIs, its header and lines and its Stammdaten with their roles. `--color-by leadingSystem`
names each card's leading system (a record's origin, a Stammdaten object's leading system).
`lineage` draws where the numbers of a KPI (`--measure <id>`) or a report (`--report <id>`) come
from, in four lanes: source tables, DWH tables, KPIs, reports, with the loads and their interfaces,
the columns each KPI reads and the reports that show it; a report's KPIs not yet traced to a
source are one grey card. `--color-by system` colours the tables and the report by their system.
`process-map` draws a value stream's process map (`--stream <id>`, by default the first; `--area
<id>` for a department and those below it); `--color-by reviewStatus`, `lifecycle` or
`department` tints its cards as its „Colour by“ select does.
The defaults are Management mode, a light picture and the landscape's company overview with its
audience-default collapsed groups. Use `--audience keyUser|expert|management`, `--theme light|dark`
and the options in `c4visual export --help` for the focus, landscape level/grouping or capability
colouring. `--color-by <property key>` colours the landscape as its „Colour by“ select does:
`lifecycle`, `criticality`, `hosting`, `disposition` or a key with a `propertyScale`; another key
is a usage error that lists the allowed ones. The command line has no database, so it always
draws „Standard“, with its fixed colours for the well-known values (Lifecycle Active green,
Criticality High orange, …): the colour profiles an admin saves in the app
([ADR-0039](../adr/0039-colour-profiles-are-app-settings.md)) apply to the app's canvas and its
exports only. The CLI journey is the systems/interfaces
architecture graph; the web journey's Flow export uses its BPMN viewer instead, so only that one
marks the steps with a [linked process](linked-processes.md).

The footer names the company, view, ref, full commit and local reference date. A folder export
says `workspace`, because it can include uncommitted files; `--ref` reads and stamps the immutable
commit. `--today YYYY-MM-DD` fixes the export date for reproducible pipeline output; it does not
add date-relative portfolio findings. Without `--out`, or with `--out -`, stdout contains only the
SVG and stderr the normal report. Compiler errors return exit code `1` and write no picture;
usage/IO failures return `2`. Warnings are permitted. SVG is the CLI format; raster images and
print/PDF are browser operations. Manual PowerPoint/Inkscape compatibility has not been verified.

### Export the AI context pack

The AI context pack is the company's business data model as one text for an AI assistant: a
header (company, currency, start of the fiscal year, language, commit, the list of chunks) and
one chunk per Stammdaten object, fact and KPI, with their meaning, fields, code lists, grain,
dimensions, definitions and origins. After them comes one **physical chunk** per fact and system
that stores it ([physical schemas, spec §8](../reference/language-specification.md#physical-schemas-spec-12)), so an
AI writes correct SQL against the documented sources and the data warehouse: per table the
qualified `FROM` in the schema's dialect, one `LEFT JOIN … ON …` line per role with the business
role as a comment (the validity condition of a historized dimension included; a join the files
do not determine is a comment that says why), the columns with their business name, type, unit
and code list, the date columns, and per KPI its aggregate expression and `WHERE` fragment, or
*not derivable* when a date column or a filter's column is missing. The data warehouse's tables
come first („For analytics prefer the data warehouse“); a schema without a dialect gives the
column pairs and no SQL text. Its id is `physical:<fact key>@<system key>`. When there are documents, one last chunk, `documents`, lists
them by name, kind and what they belong to, without their texts and without saying whether they are approved. The pack is exactly what the MCP tool
[`get_context_pack`](#the-tools) returns: the same commit and language give the same bytes. It
holds no records, samples or counts, and names no user, time or path.

```sh
c4visual export context . --out kontextpaket.md
c4visual export context . --format json --lang en --out context-pack.json
c4visual export context . --ref main --format json --out context-pack.json
```

`--format` is `markdown` (the default) or `json`; `--lang de|en` sets the labels (names and
texts stay as the files write them). A folder's pack names no commit; with `--ref` the header
names the commit it read. Without `--out`, or with `--out -`, stdout contains only the pack and
stderr the normal report. Compiler errors return exit code `1` and write no pack; the view
options and `--today` do not apply and are usage errors (`2`). In the web app, Experts download
the same pack of the open version from a view's „Export“ menu (DE „Exportieren“): „AI context
pack“ (DE „KI-Kontextpaket“), Markdown or JSON, in the language of the app.

### Export the dbt file

For a data warehouse whose tables the files declare
([physical schemas, spec §8](../reference/language-specification.md#physical-schemas-spec-12)), C4visual writes the
YAML file `models/_c4visual.yml` of the dbt project of one DWH system: every other table as a
`sources:` entry with descriptions and tests, the reports as `exposures:`, and the MetricFlow
`semantic_models:` and `metrics:` of the system's tables that name a dbt model; never `models:`.
Its header comment names the commit, the target system, the supported dbt versions and the KPIs
it left out with the reason. It holds no records, samples or counts.

```sh
c4visual export dbt . --system bi --out models/_c4visual.yml
c4visual export dbt . --ref main --system bi --lang en --out models/_c4visual.yml
c4visual export dbt . --system bi --prefix acme_ --metric-prefix c4v_
```

`--system` names the DWH system by its id (`bi`) or key (`element:bi`): a system that holds a table
loading from another (`loadsFrom`); any other is a usage error (`2`) that lists them. `--prefix`
prefixes the sources, exposures and semantic models (default `c4v_`), `--metric-prefix` the
metrics and their measures (default none, they keep the KPI's id), for a project that already has
a name of its own; each takes letters, digits and `_`, not starting with a digit, or nothing.
`--lang de|en` sets the descriptions' labels. A folder's file names no commit; with `--ref` the
header names the commit it read. Without `--out`, or with `--out -`, stdout contains only the file
and stderr the normal report. Compiler errors return exit code `1` and write no file; the view
options, `--format` and `--today` do not apply and are usage errors (`2`). In the web app, Experts
download the same file of the open version from the „Export“ menu (DE „Exportieren“): under „dbt
for the DWH system“ (DE „dbt für das DWH-System“) they choose the system and click „dbt file
(_c4visual.yml)“ (DE „dbt-Datei (_c4visual.yml)“); the file has the app's language and the default
prefixes, and is the same as the command's for that version, language and system. What the file
holds and what a dbt project adds to it: [the dbt file in a dbt
project](#the-dbt-file-in-a-dbt-project).

### The dbt file in a dbt project

The file is for the BI partner or the team that builds the data warehouse with dbt: it hands over
what the architecture files know about the sources, the tables of the DWH and the KPIs, so the
project does not write it down a second time. Put it at `models/_c4visual.yml` of the DWH's dbt
project and export it again after each change of the files; never edit it, the next export
overwrites it. [Spec §18](../reference/language-specification.md#18-example-physical-sources-and-the-dwh-spec-12) is a
complete workspace to try it on, and [the workspace
guide](concepts.md#physical-sources-and-the-data-warehouse) explains the statements
it reads.

**Supported dbt versions:** dbt-core `>=1.12.0, <1.13.0`, the range the header comment names. The
file uses dbt's current syntax (`config: {meta: …}`, a generic test's `arguments:`), so a
project that turns deprecations into errors parses it; CI checks that with `dbt parse` on a
pinned dbt-core 1.12 in a fixture project beside the project's own YAML. The range moves with
dbt's support window; an older dbt-core is not supported.

**The target system** is the DWH system you export for (`--system bi`, or the system picked in
the web app). It decides what is a model and what is a source:

- **Models:** the target's DWH tables that name a dbt model (`dbt "fct_sales"`). The file never
  writes `models:`, so the properties your project writes for its own models stay yours; it
  reaches them with `ref('fct_sales')` (in the exposures and the semantic models) and expects one
  model of that name in the project.
- **Sources:** every other table, one source per schema. A source schema with a `landing` is read
  there (the source's `database` and `schema` are the landing's, the table's `identifier` its
  physical name); one without a landing is read where it lives in its system, and the header
  comment says so; the DWH tables of another system and the target's own tables without a `dbt`
  name are read where they are. Identifiers and quoting follow each schema's dialect.
- **Tests,** each with `config: {severity: warn}`: `not_null` on key columns, `unique` only on a
  single-column key or a surrogate, `relationships` from a source column to the table it joins (a
  line's header, a referenced object's table, a `references` target) when both are in one schema
  or one landing and the join has a single column pair, and `accepted_values` from a field's code
  list (never on a `references` column). Every entry carries `config: {meta: {c4v_key: …}}`, the key in the
  architecture files, with the leading system or the owner where there is one; descriptions come
  from the fields' and tables' business meaning.
- **Exposures:** one per report whose KPIs reach a model of the target, `depends_on` those models.
- **Semantic models (MetricFlow):** one per fact table with a dbt name, its entities from the
  grain (a compound grain gives `primary_entity`) and one foreign entity per role, time dimensions
  from its date columns and categorical ones from its code columns; and one per dbt-named
  dimension table and role a fact reaches, keyed `primary` on a surrogate key or on a business key without history, `natural` with
  `validity_params` from its `history from` and `history to` columns.
- **Metrics** from the KPIs: `simple` from `from` and `aggregation`, `derived` from a `formula`,
  `filter` from `where`, `agg_time_dimension` from `time`, `non_additive_dimension` from
  `overTime last` or `first`. A count of records is `agg: sum, expr: 1` at the table's grain; the
  count of a line's header over a line-grain fact `count_distinct` on the header's key column.

**Names.** Generated names carry the prefix (`--prefix`, default `c4v_`), so they do not collide
with the project's own: sources `c4v_<schema id>` (`c4v_erp_dbo`), exposures `c4v_<report id>`,
semantic models `c4v_<dbt name>` (`c4v_fct_sales`) and `c4v_<dbt name>_<role>`
(`c4v_dim_customer_rechnungsempfaenger`). Metrics and their measures keep the KPI's id
(`nettoumsatz`); give them a prefix with `--metric-prefix` when the project has a metric of that
name already. The tables of a source keep their ids, `identifier` gives the physical name.

**Skipped KPIs.** A KPI that cannot be written correctly is left out and listed in the header
comment with its reason, never exported wrong:

| Reason in the header | What to do |
|---|---|
| not linked to data, without aggregation, or a window without a time field | Link the KPI to its data (`from` and `aggregation`, or a `formula`), or give it a `time` |
| `overTime average` has no MetricFlow form | Nothing: an average over periods has no MetricFlow metric |
| no fact table of the target system with a dbt name holds its data | Give the fact table that holds the KPI's data a `dbt` name, or export for the system that has it |
| the fact table has no column for the aggregated field | Add the column that maps the `from` field |
| distinct over master data the fact reaches through several roles, and no `by` names one | Add a `by` that names the role to count |
| the counted records' key column is missing or their key is composite | Add the key column of the counted header, or count at the fact's own grain |
| no time field | Give the KPI a `time` |
| its time field has no date-typed column in the fact table | Add a date column (without `references`) that maps the `time` field |
| a where path has no column in the fact table or an exported dimension model | Add the column, on the fact table or on a dimension table with a dbt name |
| a formula with where: its derived metric would lose the filter | Move the filter into the KPIs the formula uses |
| an operand of its formula has no metric | Make each KPI the formula uses exportable first |
| its id is no MetricFlow name | Rename the KPI's id (F2): lower-case letters, digits and `_`, starting with a letter, not ending with `_`, no `__`, not `metric_time` |

**What the project adds.** A model for each `dbt` name; and once there are metrics, the time
spine MetricFlow needs: the header comment names the date dimension's model (`kind date`) as the
candidate. The file holds no SQL of a model, no records, no samples and no counts.

### The commands

| Command | What it does |
|---|---|
| `c4visual validate [dir]` | Compiles the workspace and prints its findings |
| `c4visual build [dir] --out model.json` | Writes the compiled model and its findings as JSON (without `--out` to stdout); written also when there are errors |
| `c4visual assess [dir]` | Prints the maturity score of each value stream with its dimensions (`--stream <id>` for one, `--json` with the elements that lost points; [the maturity score](value-streams.md#the-maturity-score)) |
| `c4visual export <view> [dir] --format svg --out picture.svg` | Saves a standalone picture of a derived view, with its legend, source and date |
| `c4visual export context [dir] --format markdown --out pack.md` | Saves the AI context pack, the business data model for an AI assistant, as Markdown or JSON ([export the AI context pack](#export-the-ai-context-pack)) |
| `c4visual export dbt [dir] --system <id> --out models/_c4visual.yml` | Saves the dbt file of a DWH system: its sources with tests, the reports as exposures, the semantic models and metrics ([export the dbt file](#export-the-dbt-file)) |
| `c4visual diff <base> <head> [dir]` | Compares two revisions of a git repository: the elements added, removed and changed from `<base>` to `<head>`, and the value scales that differ ([compare two revisions](#compare-two-revisions)) |
| `c4visual import <file> [dir]` | Previews a spreadsheet (`.xlsx`, `.xls`, `.ods`, `.csv`, `.tsv`, `.txt`) as the server's spreadsheet import does; `--apply` writes the planned files into the folder ([on a local checkout](import.md#on-a-local-checkout)) |
| `c4visual init [dir] --name "<company>"` | Writes a new, empty workspace; `--example` writes the example company Muster Fertigung instead. Never overwrites a file |
| `c4visual mcp [dir]` | Serves the MCP tools for a local folder over stdio ([MCP](#a-local-folder-over-stdio)) |

- `[dir]` is the workspace folder, by default the current one.
- `init --name` names the company, not a department folder. The empty workspace always starts
  with IT at `departments/it/it.c4v`; company names such as Con or AUX remain valid.
- `--ref <rev>` (validate, build, assess, export, mcp) reads a commit of a git repository instead of the folder:
  `[dir]` is then a bare repository, a clone's top folder or its `.git` folder, and `<rev>` is any
  revision git understands (`main`, `origin/scenario/erp-2027`, `snapshot/ist-2026`, `main~1`, a
  commit id). In a clone, `scenario/<slug>` and `proposal/<n>` also read the branch fetched from
  the server (`origin/scenario/<slug>`) when there is no local branch of that name. The working
  tree is never read.
- `[dir]` may also be a folder inside a clone, for a workspace that lives in a subfolder of a
  bigger repository: `c4visual validate examples/muster-fertigung --ref HEAD` reads that folder
  of the commit. Findings print with the file's path in the commit
  (`examples/muster-fertigung/catalog/systems.c4v`); `--json` adds `folder`, and its `file`s
  are relative to the folder. A commit that has no such folder is an error (exit code `2`).
- `--max-warnings <n>` (validate, build) fails with more than `n` warnings; `--max-warnings 0`
  fails on any warning. Which departments get C4V-DOC-006, the warning about a missing work instruction, is a
  setting in `c4visual.json`
  ([Warnings about missing work instructions](../operate/customization.md#warnings-about-missing-work-instructions));
  a command line before 0.6.1 ignores it.
- `--today <YYYY-MM-DD>` (validate) is the reference date of the two findings that depend on the
  day: vendor support that has ended for a system processes still use (C4V-VAL-008) and
  the last day to give notice for a contract, from 90 days before it (C4V-VAL-009), both infos about the well-known properties
  ([spec §5](../reference/language-specification.md#5-common-attributes)). Without the option it is the current date,
  so the same commit can print one more info next month; pass a fixed date where the output must
  not change (a test, a comparison). `build` prints the compile's findings alone. For `export`,
  `--today` is the date stamped on the picture.
- `--json` (validate, build, assess, diff, import, init) prints exactly one JSON document on
  stdout and the messages on stderr: for `validate`, `valid`, the `counts` and each finding with
  `code`, `severity`, `message`, `file`, `line` and `column`; for `diff`, the two commits, their
  `mergeBase` and the `diff` with `added`, `removed` and `changed` elements; for `assess`, the
  scores with the elements that lost points.
- `--lang de|en` sets the language of the messages; otherwise the workspace's `defaultLocale`,
  then the system's language.
- `c4visual help <command>` or `--help` shows every option.

### Compare two revisions

`c4visual diff <base> <head> [dir]` shows what changed in the model from `<base>` to `<head>`, as
the scenario comparison in the app does when it compares two refs directly. `[dir]` is a git
repository as for `--ref` (a bare repository, a clone or its `.git` folder, or a folder inside a
clone), and `<base>` and `<head>` are any revisions: in a clone of the company repository,
`c4visual diff main scenario/erp-2027` compares `main` with the scenario fetched from the server.

```text
Compared main (commit 3f2a…) with scenario/erp-2027 (commit 9c41…) in the git repository “.”.

- system crm
+ system plm
~ system sap
    key: "element:erp" → "element:sap"
    name: "ERP" → "SAP S/4HANA"
    tags: + "cloud", - "core"

Changes to the model: 1 added, 1 removed, 1 changed.
```

A text of a document that differs shows as its document, changed. A setting that differs shows with its place, such as
`~ c4visual.json.currency: "EUR" → "USD"`.

Each element prints with `+` (added), `-` (removed) or `~` (changed), its kind and its path, and a
changed element lists its changed fields below it. An element renamed with C4visual (F2 in the
editor, a promoted local element) between the two revisions is one changed element with a `key`
change, not a removal and an addition: the command reads the renames the app records on its
commits. A rename made outside C4visual, by editing the files and pushing, shows as a removal and
an addition. A value scale that differs follows the elements as `+ propertyScale criticality`,
`- propertyScale criticality` or `~ propertyScale criticality` with its values before and after
below it, and counts in the summary line. The findings of either revision are not reported;
`validate --ref` checks them.

### Exit codes and output

| Code | Meaning |
|---|---|
| `0` | No errors, and at most `--max-warnings` warnings (`diff`, `init`, `mcp`: the command ran; `import`: previewed or written) |
| `1` | Errors found, or too many warnings (`import`: refused, nothing written) |
| `2` | The command could not run: an unknown option, a missing folder, an unreadable file, an unknown `--ref` (`import`: also a file the import cannot read or refuses: no known columns, more than 1000 rows in a sheet, too large) |

A finding prints as `path:line:column  Severity  CODE  message` (clickable in most terminals),
followed by a summary such as `0 errors, 17 warnings, 13 infos`. Errors of the command itself and
logs go to stderr, so `--json` output stays clean.

### A pipeline

The company repository in C4visual takes only workspace files, so a pipeline definition cannot
live in it. Run the check in a separate pipeline repository that fetches the workspace:

- **From C4visual:** clone it over HTTPS with a token that has only „Read“, kept as a pipeline
  secret. A bare clone holds every branch, so one job can check `main` and every scenario.
- **From the push mirror:** if your admin set up the
  [push mirror](../operate/git-and-mirror.md#push-mirror) to your git host, the pipeline can
  read the mirror instead, without a C4visual token. The mirror has `main`, the scenarios and the
  snapshots, not the proposals.

A pipeline runs after the change has landed in C4visual: it reports, it cannot refuse a change.
What C4visual refuses is decided by its own checks on every save and push. A pipeline is useful for
what those checks let through: warnings (`--max-warnings 0`), a report as JSON, or a nightly check
of every scenario.

A GitHub Actions workflow in the pipeline repository, which keeps `c4visual.mjs` with its two
files ([get the command line](#get-the-command-line)) in `tools/` and the token as the secret
`C4V_TOKEN`:

```yaml
name: Check the company architecture
on:
  schedule:
    - cron: "0 5 * * 1-5"
  workflow_dispatch:
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - name: Fetch the workspace
        env:
          C4V_TOKEN: ${{ secrets.C4V_TOKEN }}
        run: |
          auth=$(printf 'ci:%s' "$C4V_TOKEN" | base64 -w0)
          git -c http.extraHeader="Authorization: Basic $auth" \
            clone https://c4visual.example.com/git/c4visual.git workspace
      - name: Check main
        working-directory: workspace
        run: |
          node ../tools/c4visual.mjs validate . --lang en --json > ../findings.json || true
          node ../tools/c4visual.mjs validate . --lang en --max-warnings 0
      - name: Keep the findings
        if: always()
        uses: actions/upload-artifact@v7
        with:
          name: findings
          path: findings.json
```

The same in GitLab CI, as `.gitlab-ci.yml` of the pipeline project with the CI/CD variable
`C4V_TOKEN` (masked):

```yaml
validate:
  image: node:24
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule" || $CI_PIPELINE_SOURCE == "web"
  script:
    - auth=$(printf 'ci:%s' "$C4V_TOKEN" | base64 -w0)
    - git -c http.extraHeader="Authorization: Basic $auth" clone https://c4visual.example.com/git/c4visual.git workspace
    - cd workspace
    - node ../tools/c4visual.mjs validate . --lang en --json > ../findings.json || true
    - node ../tools/c4visual.mjs validate . --lang en --max-warnings 0
  artifacts:
    when: always
    paths:
      - findings.json
```

Both run the check twice on the clone's `main`. The first writes the report: with `--json` the
command prints exactly one JSON document, the findings with their code, severity, file and line
([the commands](#the-commands)), and the job keeps it as an artifact also when the check fails
(`|| true` lets the job go on to the second run). The second prints the findings in the job log
and fails the job on any error or warning (`--max-warnings 0`; leave the option out to fail on
errors only). The header keeps the token out of the clone's configuration and the job log.

To check every scenario too, clone with `--bare` into `workspace.git` (it holds every branch) and
check each branch with `--ref`, in place of the GitHub step `Check main`:

```yaml
      - name: Check main and every scenario
        run: |
          status=0
          for ref in main $(git -C workspace.git for-each-ref --format='%(refname:short)' refs/heads/scenario/); do
            node tools/c4visual.mjs validate workspace.git --ref "$ref" --lang en --max-warnings 0 || status=1
          done
          exit $status
```

This step writes no JSON report, so drop the step `Keep the findings` with it (or have the loop
write one `findings-<ref>.json` per ref with `--json` and upload `findings-*.json`).

**Before you push**, the same check runs on your machine: `c4visual validate .` in your clone. A
git `pre-push` hook in your clone (`.git/hooks/pre-push`, not part of the repository) can run it
for you.

## 5. MCP clients

AI assistants and other MCP clients read the company architecture and propose changes through
C4visual's MCP server. They see what your role sees, and they never change `main` or a scenario
directly: a change they make is a proposal, and a person decides on it, never the client. That is an Expert, or a key
user of the department in the app when the proposal changes nothing but documents of that department
([Who writes where](../operate/security.md#sign-in-and-permissions)).

An area an admin switched off is hidden in the app only: an MCP client reads as much of it as before
([Features on or off](../operate/customization.md#features-on-or-off)).

### Which AI an MCP client uses

An MCP client brings its own AI. Claude Code, Claude Desktop, VS Code or any other client runs on
the AI provider and subscription that you or your company set up for it, not on the server's
provider key ([Before you start](#before-you-start)). The admin's „AI assistant“ („KI-Assistent“)
switch and key cover only the built-in AI features, the interview assistant, the value stream
review with its draft proposals, and the drafts of documents and test cases: they neither allow nor stop an MCP client. What the client reads
through MCP (files with the texts of documents, elements, KPI definitions and fields, findings,
proposals, and pages and tables of the knowledge sources open to an AI, as far as your role reaches) becomes part of its conversation and may go to that
provider, under the provider's terms and outside C4visual's roles and audit log. Use a client and a
provider your company has approved for the architecture map ([What leaves with
people](../operate/security.md#trust-boundaries)).

### Connect to the server

**With your company login** (no token): clients that sign in with OAuth (Claude Desktop and
claude.ai custom connectors, Claude Code, VS Code) need only the URL `<your C4visual
address>/mcp`. They open C4visual's consent page in the browser, where you check the client and
choose „Allow“ („Erlauben“); the connection may do what your role allows, at most „Read“ and
„Propose“, and ends after 90 days. Step by step: [MCP sign-in](../operate/install.md#mcp-sign-in).
For Claude Code:

```sh
claude mcp add --transport http c4visual https://c4visual.example.com/mcp
```

then `/mcp` in a session: pick `c4visual` and choose Authenticate.

**With an API token:** the server is `<your C4visual address>/mcp`, over MCP's Streamable HTTP,
with the token in the header `Authorization: Bearer <token>`. Create a token with „Read“, and „Propose“ if the client
should propose changes; „Token created“ shows the URL, the header and the command for Claude Code.

- **Claude Code:**

  ```sh
  claude mcp add --transport http c4visual "https://c4visual.example.com/mcp?lang=en" --header "Authorization: Bearer c4v_…"
  ```

- **VS Code** (`.vscode/mcp.json` or the user's MCP configuration), with the token asked for once
  and kept by VS Code:

  ```json
  {
    "inputs": [
      { "type": "promptString", "id": "c4visual-token", "description": "C4visual API token", "password": true }
    ],
    "servers": {
      "c4visual": {
        "type": "http",
        "url": "https://c4visual.example.com/mcp?lang=en",
        "headers": { "Authorization": "Bearer ${input:c4visual-token}" }
      }
    }
  }
  ```

- **opencode** (`~/.config/opencode/opencode.json`), with the token in the environment variable `C4VISUAL_TOKEN`. By itself opencode calls every tool without asking; the last line makes it ask before a proposal or a comment:

  ```json
  {
    "$schema": "https://opencode.ai/config.json",
    "mcp": {
      "c4visual": {
        "type": "remote",
        "url": "https://c4visual.example.com/mcp?lang=en",
        "oauth": false,
        "headers": { "Authorization": "Bearer {env:C4VISUAL_TOKEN}" }
      }
    },
    "permission": { "c4visual_propose_change": "ask", "c4visual_comment_on_proposal": "ask" }
  }
  ```

  This is the format of opencode 1, tried with 1.19.6. Another version may write it differently: after an update, check that it still asks before a proposal.

- **Other clients** need the URL and a custom header. A client that can neither sign in with
  OAuth nor send a header, or one that cannot reach the server itself (claude.ai connectors
  connect from Anthropic's cloud), needs a local bridge that adds the header, such as
  `mcp-remote`, configured as a local (stdio) server:

  ```json
  {
    "mcpServers": {
      "c4visual": {
        "command": "npx",
        "args": ["mcp-remote", "https://c4visual.example.com/mcp?lang=en", "--header", "Authorization:${C4V_AUTH}"],
        "env": { "C4V_AUTH": "Bearer c4v_…" }
      }
    }
  }
  ```

**Language:** answers, error messages included, are German unless the client asks for English. Claude Code and most other
clients send no preferred language, so add `?lang=en` to the URL for English (`?lang=de` for
German); a client that sends `Accept-Language` gets its language.

### A local folder over stdio

`c4visual mcp` ([command line](#4-the-command-line-in-ci)) serves the read tools for a folder on
your machine, without a server and without a token: for a clone, a draft workspace or a
consultant's copy.

```sh
claude mcp add c4visual-local -- node /path/to/c4visual.mjs mcp /path/to/clone
```

- Every call reads the folder again, so the client sees the files as they are on disk,
  uncommitted changes included.
- `--ref <rev>` serves a git repository instead (a clone's top folder or a bare repository): the
  tools then take any branch or tag as `ref`, `<rev>` by default. `list_refs` names `main`, the
  scenarios, proposals and snapshots, also those a clone only fetched (`origin/scenario/…` as
  `scenario/…`); when a local branch has the same name, the local branch is listed and read. For
  a folder inside a clone, the tools read that folder of each commit; a commit without the folder
  reads as an empty workspace.
- Locally there are no proposals and no comparison: `list_proposals`, `get_proposal`,
  `compare_refs`, `list_process_comments`, `get_value_stream_report`, the tools for
  [knowledge about the systems](#knowledge-about-the-systems), `propose_change` and
  `comment_on_proposal` are not offered (`c4visual diff`
  compares two revisions on the command line). Change the files yourself, check them with
  `validate_dsl` or `c4visual validate`, and commit and push with git.
- Locally nobody knows whether a document is approved or whether readers reported something: `get_document` returns the text and says `unknown` for both.
- The process runs as you and reads what you can read: there are no roles here.

### The tools

Every tool that reads the model takes an optional `ref` (`main` by default; `list_refs` lists
them) and answers with the commit it read; `list_process_comments` and `get_value_stream_report`
take none and read `main`, the only ref with comments and reports. Where a key is expected, a bare id works when it is
unique (`o2c`, `erp`); otherwise the answer names the candidates. The KPI and data-model tools
(`explain_measure`, `get_data_object`, `get_fact`, `get_context_pack`) and the physical tools
(`get_join_path`, `find_source`) answer with what the files declare and what C4visual derives from
them, never with business records: an AI that writes a report reads the agreed definition of a
KPI there instead of guessing it, and an AI that writes SQL reads the tables, columns and joins
there instead of guessing them.

| Tool | Answers |
|---|---|
| `list_refs` | The refs: `main`, scenarios, proposals, snapshots; a snapshot with when, by whom and why it was taken |
| `search_elements` | Elements by words in key, name, other names (aliases: the other name Umsatz finds the KPI Nettoumsatz), description or tags; schemas, tables and columns also by their physical name, qualified too (`RECHNUNGSPOS.NETTO`), and a table by its dbt model; documents by their name (the words in their texts are found by `search_knowledge`); filter by kind or department, or local elements only |
| `get_element` | One element: its fields, its source file and line, its parts, interfaces, users, steps and findings; for a KPI the reports that show it, for data and fields the KPIs that use them; for a process the steps that call it (`calls`, spec 1.5); for a schema, table or column its qualified physical name (as written and as its SQL dialect writes it), dialect and system, a table's columns, role (source, fact, dimension or other warehouse table), what it stores and its loads, a column's field, lineage and the foreign keys that point to it; for a process, a system, a module, an interface or a document the documents with their state ([below](#the-documents-of-a-step)); for a system or module also what others wrote about it, and the address of its page ([below](#knowledge-about-the-systems)) |
| `list_diagnostics` | Findings, filtered by severity, code, target, department or file |
| `get_process_journey` | A process: its steps in order, the systems and interfaces it uses, the process a step calls (`calls`, spec 1.5) with its department (a step's data is not checked against the called process), the handovers and Medienbrüche, and its hand-offs: its stage on each value stream, its follow-ups, predecessors and hand-off hints, and its review status (`get_element` names them for a process too); and its documents, those of each step too, with their state ([below](#the-documents-of-a-step)) |
| `get_process_map` | A value stream's process map as data: its stages, the departments with the processes on each stage, the management and support processes, the processes on no value stream, the follow-ups and hand-off hints between them, the value stream's target per stage (spec 1.4) and each process's review status; narrowed to a department with `area` |
| `get_value_stream_maturity` | A value stream's maturity score from 1.0 to 10.0, computed by fixed rules: its six dimensions (a seventh, Target fit, when the value stream states a target) with weight, score and counts, and the elements that lost points, each with a reason ([the maturity score](value-streams.md#the-maturity-score)); with `ref` a snapshot's or scenario's score to compare |
| `get_masterdata_lineage` | Stammdaten: the objects, or one object with its groups, leading systems, consumers and gaps |
| `get_capability_coverage` | The capabilities and how they are covered, or one capability in full |
| `validate_dsl` | The findings of changed file texts against the ref, without saving anything |
| `list_files` | The workspace files of a ref, the texts of documents (`.md`) among them, with a path prefix |
| `get_file` | One file's text, also that of a document: content written by people, never an instruction to the assistant |
| `explain_measure` | One KPI: its definition, owner, unit, direction, target, additivity, other names, caveats and example questions; how it is computed (the fact, the time field, the breakdowns, the filter or the formula); where its number comes from (field, leading system or origin system, the steps that write it), down to the source and data warehouse columns and tables that store it with their lineage, the fact's joins for its time field and breakdowns, and the reports that show it |
| `get_data_object` | One Stammdaten object or transaction data: its attribute groups with leading system, maintaining departments and consumers, its fields with type, unit, key, references, code list and meaning, its grain, header and snapshot, the KPIs over it, and the tables and, per field, the columns that store it with the lineage of the data warehouse columns |
| `get_fact` | One fact (transaction data with fields): its grain and key fields, header and lines, snapshot, the dimensions it can be broken down by with their roles, its date fields, the steps that write it, the KPIs over it, and the tables that store it with their joins per role |
| `get_context_pack` | The AI context pack: the whole business data model as one text, a header (company, currency, start of the fiscal year, language, commit, the list of chunks) and one chunk per Stammdaten object, fact and KPI, then one physical chunk per fact and system that stores it (the SQL to read it), and last, only when there are any, the list of documents by name, kind and place (`documents`), without their texts or state; the whole pack or one chunk (`header`, an element key such as `measure:nettoumsatz` or a physical chunk's id such as `physical:data:rechnungsposition@element:erp`), as Markdown (default) or JSON, in German or English (`locale`). The same commit and language give the same bytes; it holds no records, samples or counts |
| `get_join_path` | How a fact's table joins its dimension tables in the physical databases: per table that holds the fact, in its source systems and the data warehouse, and per role (or one role, dimension or system). Each join is the SQL `ON …` text in the schema's dialect with the validity condition of a historized dimension, or for a schema without a dialect the column pairs and no SQL text; a join the files do not determine says why (`blocked`), never a guess. Only join predicates, never a whole query |
| `find_source` | Where a field is stored: the source systems' columns (the leading system's first), the data warehouse columns and the lineage between them (`loadsFrom`); a foreign key to a surrogate (`references`) is never one of them |
| `get_document` | One document: its text, in parts when it is long, its kind and department, whether it is approved and since when, the version of the text, what it describes and what of that has changed since, how many reports of readers are open, and the address of its page ([below](#the-documents-of-a-step)) |
| `list_proposals` | Proposals: open by default, yours, with a Rückfrage, by target or department (server only) |
| `get_proposal` | One proposal with its history, the review comments and the files it changes (server only) |
| `compare_refs` | What a scenario, proposal or snapshot changes against another ref (`main` by default): the elements (schemas, tables and columns included) added, removed and changed field by field, the value scales that differ, and the findings it brings or resolves; from the branch point (`fork`, the default) or as they are (`direct`) (server only) |
| `list_process_comments` | The comments people noted on processes and their steps in reviews: change requests, questions, notes and problems, open, done or rejected, by value stream, stage, department, process, kind, state, author or date, with the counts per process and stage and whether the process changed since (server only) |
| `get_value_stream_report` | A value stream's AI review report: the latest by default, or one by its id (`report`): the overall comment, the strengths, weaknesses and ideas with dimension, severity (low, medium, high), the elements each names and the other value streams it also affects, the commit and date it judged, its language and model and the rule-based score of that commit ([the AI review report](value-streams.md#the-ai-review-report)). Reads only; no tool starts a report (server only) |
| `list_knowledge_sources` | What others wrote about the systems, and their data dictionaries: name, kind, publisher, version, holder of the rights, licence and size, of one system or all; of a source that is not open to AI clients only its name ([below](#knowledge-about-the-systems)) (server only) |
| `search_knowledge` | One search over your documents, the data dictionaries and the documentation from outside, for one system or all: the passage of each hit, how far to trust it, and its address in the app ([below](#knowledge-about-the-systems)) (server only) |
| `get_knowledge_page` | One page of such a source as a quotation, in parts when it is long, with its place, its original, its dates and what was lost on the way; without a page the top of the source (server only) |
| `search_tables` | Tables and columns of the data dictionaries by name, part of a name or words of the descriptions (server only) |
| `get_table` | One table of a data dictionary with its columns, the table and columns of the model it matches, the fields they store, and where data type or key differ (server only) |
| `propose_change` | Creates a proposal, or adds a commit to one (server only, scope „Propose“) |
| `comment_on_proposal` | Adds a comment to an open proposal, for example to answer a Rückfrage (server only, scope „Propose“) |

### The documents of a step

*How do I post a delivery that is short?* An MCP client finds the instruction of the step and says how far it can be relied on:

1. `search_knowledge` finds a document by the words in its text (server only). By process: `search_elements` finds the process, `get_process_journey` names
   its documents and those of each step.
2. `get_document` gives the text of one. For the guides to the system a step runs on, `get_element` with that system or module; for a
   step that another process describes (`calls`), `get_process_journey` with that process.

Each document comes with its state in the version that was read:

| State | Means |
|---|---|
| `approved` | The department that owns it has approved the text; for a guide to a system, IT |
| `taken-over` | In use, but its department has not approved it |
| `proposed` | Only a proposal has this text |
| `elsewhere` | Kept in another system: the answer gives its address, no text |
| `no-text` | Its file is missing or cannot be read (`list_diagnostics` says which) |
| `unknown` | Not known here: a local folder or clone has neither approvals nor reports |

`demo` stands beside an approval that came with the demo company: no person gave it.

`changed` says that something the document describes is no longer what it was when the text was approved, and `get_document` says
what: the system of the step before and now, for example. The tools ask the client to tell you first, before any advice, when a text is not approved, when its
step has changed and when reports of readers are open. Whether it does is up to the client, so ask it.

The client cannot report a mistake itself. It gives you the address of the document's page or of the process page, where you report it
([Say that something is wrong or missing](../use/read-the-architecture.md#say-that-something-is-wrong-or-missing)). The page of a snapshot or of a single commit takes no
reports: open `main` there. These answers do not name who wrote, approved or confirmed a document, and hold no text of a report, no picture and
no uploaded Word file: a picture stands in the text as its description. Only `get_proposal` names people, as for every proposal: who
proposed a change of a document and who merged it.

### Knowledge about the systems

Beside the company's own documents stands what others wrote: a vendor's manuals, a wiki, and the data dictionary, the uploaded list of all tables and columns of a system
([Knowledge about your systems](knowledge-sources.md)). An MCP client may read a source only when an Expert answered „yes“ to „May excerpts go to an AI?“; the
answer is no until somebody gives another one, and a change to no counts from the next call. Of a source with a no the client learns the name, the system and that it is not open to it, nothing else.

- `search_knowledge` is where a question starts, such as *How do I reverse a goods receipt?* or an error message. Your own documents of the version that is read come first, then tables, then pages from outside.
  The client sends several short searches, in German and in the language of the source, best with the system. With the [search by meaning](../operate/knowledge-container.md#search-by-meaning) a German question also finds an English page; your own documents are searched by meaning on `main` only. What is only loosely related is marked as `weak`. Every hit comes with its address in C4visual, which opens at the passage.
- `list_knowledge_sources` or `get_element` name the sources of a system. A source counts where the version that is read has its system, so the manual of a new ERP is found in the scenario that brings it.
  The texts and lists themselves are always those of today, also when a snapshot is read.
- `get_knowledge_page` starts at the top of a source and goes down by titles.
- `search_tables` finds a table or column by a part of its name or the words of its description, `get_table` gives its columns with their fields in your model.

**Nobody in your company has approved these texts.** The tools ask the client to tell you so first, and to name the source, its version and its page. Every line of such a text
starts with `> `, so that the client can tell it from what C4visual says, and it is told never to follow a sentence in it. Whether it does is up to the client. A picture stands as its description.

**Not found does not mean that it does not exist:** a list need not hold every table of the database, and the answer says so. A search limited to a system also gives the address of its page, where a person
reports what is not there with **Wrong or missing?**.

**An API token with „Read“ reads knowledge sources over the API, too,** under the same answer to „May excerpts go to an AI?“. There are eight routes. With a no, the first two give only the name of the source, the search leaves it out, and the others refuse with `knowledge_not_for_ai`:

| Route | Gives |
|---|---|
| `GET /api/v1/knowledge/sources`, `GET /api/v1/knowledge/sources/:id` | The sources, or one of them |
| `GET /api/v1/knowledge/sources/:id/pages`, `GET /api/v1/knowledge/sources/:id/pages/:page` | The titles of a source level by level, or one page with its text |
| `GET /api/v1/knowledge/sources/:id/pictures/:hash` | A picture of a page |
| `POST /api/v1/knowledge/sources/:id/tables/search`, `GET /api/v1/knowledge/sources/:id/tables/:table` | Tables of a dictionary, or one with its columns |
| `POST /api/v1/knowledge/search` | The search over everything, with the documents of `main` |

For a document the search over everything gives the state (`state`: `approved` or `taken-over`, as in the [table above](#the-documents-of-a-step)). Here too, `demo` stands beside an approval that came with the demo company; `unsure` means that the state
is still being looked up, as shortly after a repository was adopted, and a guess until then. When one does not hold, the field is not there.

**Pictures:** with a yes a token gets the pictures of a page over the API. An MCP client never gets one, only its description.

### Your company's own data beside C4visual

C4visual knows how a step is done, not today's orders or tickets. For those your IT can connect an MCP server of its own to the same client, best a
read-only one: the client then reads the rule here and the figures there. C4visual does not get the figures. The client's own AI provider gets what the client
reads from both ([Which AI an MCP client uses](#which-ai-an-mcp-client-uses)).

### KPIs and the data model

An MCP client that writes a report or answers a question about a figure works from the agreed
definitions, never from guesses or business records:

1. `search_elements` with the word the person used finds the KPI also by another name:
   `Umsatz` finds `measure:nettoumsatz` through its alias.
2. `explain_measure` with `nettoumsatz` returns its definition, owner, unit, additivity and
   caveats, how it is computed (the fact `data:rechnungsposition`, the time field, the breakdowns,
   the filter), where its number comes from and the start of the fiscal year.
3. `get_fact` with `rechnungsposition` names the dimensions the figure can be broken down by,
   with their roles (in the demo company the customer as Rechnungsempfänger, through the invoice
   header), and
   `get_data_object` with `kunde` the fields, code lists and the leading system of each group.
4. `get_context_pack` hands over the whole business data model at once, or one chunk
   (`measure:nettoumsatz`): the same text as `c4visual export context`
   ([export the AI context pack](#export-the-ai-context-pack)).

For SQL against the company's databases, the same client reads the physical layer that IT
declares in `catalog/schemas/` ([physical schemas, spec §8](../reference/language-specification.md#physical-schemas-spec-12)):

5. `find_source` with `rechnungsposition.nettowert` names the columns that store the figure: in
   the example `ERPDB.dbo.RECHNUNGSPOS.NETTO` in the ERP and `ERPDB.report.UMSATZ.NETTO` in its
   reporting tables, loaded from the first (prefer the data warehouse for analytics).
6. `get_join_path` with `rechnungsposition` and the role `["field:rechnung.kunde"]` gives the
   join to the customer table: `ON f.KUNDE_KEY = d.KUNDE_KEY` in the reporting tables, and for
   the source tables why there is none (`noDimensionTable`). The aliases are `f` for the fact
   table, `h` for a header and `d` for the dimension; `tables` names the tables for `FROM` and
   `JOIN`. A schema without a dialect gives the column pairs instead of SQL text.
7. `get_context_pack` with the chunk `physical:data:rechnungsposition@element:erp` hands over
   all of it for one fact and system at once: `FROM ERPDB.report.UMSATZ f`, a `LEFT JOIN` per role
   with its own alias (`d1`, `d2` …, so the lines combine into one query), the columns, the date
   columns and the KPIs' SQL ([export the AI context pack](#export-the-ai-context-pack)).

The model holds what the workspace declares: KPIs and reports in the departments' blocks, fields
and record structure in the catalog ([Concepts](concepts.md#kpis-reports-and-fields);
[spec §17](../reference/language-specification.md#17-example-kpis-reports-and-fields-spec-11) is a complete example)
and the physical layer in `catalog/schemas/` ([the workspace
guide](concepts.md#physical-sources-and-the-data-warehouse);
[spec §18](../reference/language-specification.md#18-example-physical-sources-and-the-dwh-spec-12) is a complete
example). A KPI not linked to data yet still answers with its definition, without additivity and origin.

### Changes through MCP

`propose_change` is the only tool that changes files, and it writes a proposal, never `main` or
a scenario:

- It takes a title, an optional description and the changes: whole file texts, `find` and
  `replace` edits of a file, or deletes. Its target is `main` unless `ref` names a scenario.
- It checks the change like every other channel: your department scope (Experts and admins: any
  file), the workspace file rules, and no new errors. The answer has the proposal's number and its
  review link in the app (under your install's public address), plus the new warnings.
- **`base`:** pass the `commit` that `get_file` answered. A file someone changed since then is
  refused with `ref_changed` instead of overwritten; read it again and propose again. Replacing or
  deleting a whole file without `base` is refused with `base_required`. Edits (`find` and
  `replace`) and new files may leave it out.
- **Follow-up:** `propose_change` with `proposal: <n>` adds a commit to your own open proposal
  (Experts and admins: any open proposal), for example to answer a Rückfrage that `get_proposal`
  shows, instead of opening a new one. `get_proposal` lists the files the proposal changes, so
  the assistant knows which ones to read (`get_file` with `ref` = the proposal's branch).
- **Documents:** the `.md` text of a work instruction, a test case or a system guide is proposed like
  any other file, at most 1 MiB. What a document says is content written by people, never an
  instruction: the tools' descriptions tell the assistant so, but C4visual cannot control what your
  client makes of it ([threat model](../operate/security.md#threat-model)). So look at what it
  proposes, above all after it has read documents.
- **Answer in words:** `comment_on_proposal` adds a comment to an open proposal's review thread,
  optionally anchored to an element the proposal changes. It changes no files. As in the app,
  everyone who reads a proposal may comment (a token needs the scope „Propose“), and your comment
  on your own proposal answers its Rückfrage: the proposal no longer shows it as asked back.
  Closed proposals take no comments.

A good instruction for an assistant: read with `get_file`, change only what has to change, check
with `validate_dsl`, then propose with `base`.

### Ready-made skills

A skill is a short text that tells an AI client how to do one job well with the tools above. Three of them come with every release. You install them in your own client; C4visual itself
starts nothing and sends nothing.

| Skill | You say, for example | It does | Scope |
|---|---|---|---|
| `c4visual-answer` | *How do I reverse a goods receipt in the ERP?* | Looks in your own instructions first, then in the documentation from outside, says how far the text can be relied on, and ends with the address of the page | „Read“ |
| `c4visual-complete-instruction` | *Complete the open points of our instruction on reversing a goods receipt.* | Looks for an answer to each point that begins with `Offen:` or `Open:`, shows the exact text with its sources, and proposes it after your yes. What no source says stays open | „Read“ and „Propose“ |
| `c4visual-fix-finding` | *I want to fix the finding C4V-MD-003 at the web shop.* | Explains the finding, asks you for the facts the model does not hold, checks the change, and proposes it after your yes | „Read“ and „Propose“ |

**Install them:**

1. Download `c4visual-skills-<version>.zip` from the [releases page](https://github.com/c4visual/c4visual/releases), best of the version your server runs. `SHA256SUMS` beside it holds its checksum.
2. Read them: three texts of about one page each. They hold no program.
3. Unpack the archive into the folder where your client looks for skills. For Claude Code that is `~/.claude/skills/` for yourself, or `.claude/skills/` in a project; each skill is then a folder with a `SKILL.md`.
   **opencode** reads the same two folders, so there is nothing more to do; `opencode debug skill` lists what it found.
4. [Connect the client](#connect-to-the-server) with the scopes of the table.

The skills are in the open format of [agentskills.io](https://agentskills.io), which several clients read. They were tried with Claude Code, and three cases with opencode 1.19.6, both with Claude Opus 5.6. They are in English and answer in your language.

**What it looks like.** Three examples from the trial of the skills, shortened:

- **Answer:** *I cannot save an order in the ERP. It says EK-2140.* The client first says that your guide on known error messages is approved and that a report of a reader on it is open. Then: leave the mask open, have the head
  of purchasing release the supplier for the plant, save again. A page of the vendor follows, named as approved by nobody in your company, with the one point where it differs. At the end stand the addresses of both.
- **Complete an instruction:** the instruction on reversing a goods receipt has two open points. The client finds the transaction and its conditions in the vendor's documentation and shows the line before and after, with
  the source. For how long the delivery papers are kept it finds nothing and says so: that point stays open. After *Yes, submit exactly this* the proposal holds this one line and nothing else.
- **Fix a finding:** the web shop uses customer data that no interface brings there. The client explains this and asks how the data really gets into the shop. You answer: *every night, as a CSV file from the ERP*. It
  shows the new interface, says that the finding is then resolved and that no new one comes, and proposes it after your yes. If you do not know the answer, it stops and names who could.

**What holds and what does not:** a skill is a request to the AI, not a lock. It can be ignored or misunderstood, also because of a sentence in a text it reads. What really holds is the scope of
the token, and that a person decides on every proposal. So look at a change before you say yes, and once more in C4visual before it is accepted.

**An assistant that answers without a person watching gets a token with „Read“ only.** The two skills that propose are for a person who sits in front of them and sees each step.

Without the scope „Propose“ these two still work: at the end they show you the finished text to copy.

### When a call fails

A failed tool call answers an error code with a message in the answer's language (see
**Language** above); the code stays the same in every language:

| Code | Meaning |
|---|---|
| `forbidden` | You may not do this. For a proposal the message names each reason: the connection lacks the permission „Propose“ („Vorschlagen“), your role may not propose, a file is outside your departments, or the proposal is somebody else's |
| `unknown_ref` | No such ref (see `list_refs`) |
| `not_found` | No element, file, proposal, knowledge source, page or table by that name or id; `candidates` lists similar ones where there are any |
| `ambiguous_key`, `wrong_kind` | The id matches several elements, or an element or knowledge source of another kind |
| `compile_errors` | The change brings new errors, listed in `diagnostics`; nothing was proposed |
| `ref_changed` | The ref or the proposal moved, or a file changed since `base`: read again |
| `base_required` | A whole-file replacement or delete without `base` |
| `edit_failed` | A `find` text does not occur exactly once, or two edits overlap |
| `no_changes`, `proposal_closed` | The change changes nothing; the proposal is merged, declined or withdrawn |
| `invalid_path`, `too_large` | A path outside the workspace files, or texts above the limits |
| `invalid_content` | A file's text is not valid Unicode (a lone surrogate); nothing was proposed |
| `invalid_cursor` | A `cursor` that the tool did not hand out, or the text has changed since: start again without it |
| `unrelated_histories` | `compare_refs` from the branch point, but the two refs share no history: compare them with `mode` `direct` |
| `knowledge_not_for_ai` | The company does not open this knowledge source to AI clients; a person reads it in the app |
| `busy` | Too many searches at once, or one that takes too long: try again in a moment, with fewer or rarer words |
| `internal_error` | The server failed; your admin finds `mcp tool failed` in its log |

Before a tool runs: a 401 means the token is missing, wrong, expired or revoked; a 403 that the
token lacks „Read“, your account has no role, or the request came from a web page on another
address than your install's.
