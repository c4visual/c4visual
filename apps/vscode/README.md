# C4visual for VS Code

Language support for the `.c4v` files of a C4visual workspace: the company architecture that
C4visual merges from the IT catalog and the departments' files.

Open a local clone of your company repository, the folder that holds `c4visual.json`, and the
extension gives you:

- **Highlighting** for `.c4v` files.
- **A language server** with the same findings, codes and messages as the C4visual server and
  `c4visual validate`, except the two hints that depend on today's date (C4V-VAL-008,
  C4V-VAL-009), in the Problems panel while you type: completion, hover, go to declaration
  (F12), references (Shift+F12), rename across files (F2), quick fixes (the light bulb) and the outline. A file that is not
  UTF-8 gets an error there and a notification; the other files are checked without it. The
  Markdown texts of documents (`.md`) are part of the check as they are saved on disk.
- **A preview** of the declaration at the cursor ("C4visual: Open Preview"): a system's context, a
  process journey, a Stammdaten map, a capability map, drawn as in the app and following your
  unsaved edits.

The extension works on the files on disk only. It never connects to the C4visual server, and
nothing reaches the company repository until you commit and push with git. Its texts follow VS
Code's display language (German or English).

## Install

Search for "C4visual" in VS Code's Extensions view, or on the command line:

```sh
code --install-extension c4visual.c4visual-vscode
```

The extension is on the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=c4visual.c4visual-vscode).
It needs VS Code 1.91 or newer.

Its version is the C4visual release it comes with, and VS Code updates it by itself. The `.c4v`
language only adds within a major version, so a newer extension reads every file your company's
server accepts; it may also offer a construct that an older server does not know yet, which the
server then refuses at the push. To keep the extension at your server's version, turn off its
"Auto Update" (the gear in the Extensions view) and pick the version with "Install Specific
Version…".

Without access to the Marketplace (VSCodium and other editors built on VS Code, or a blocked
network), install the `.vsix` file of a
[C4visual release](https://github.com/c4visual/c4visual/releases) or the one your admin gives you:
Extensions view → `…` → "Install from VSIX…", or
`code --install-extension c4visual-vscode-<version>.vsix`.

Where to get the file, how to clone the company repository and how to push your changes: the
[Expert tools guide, VS Code](https://github.com/c4visual/c4visual/blob/main/docs/model/expert-tools.md#3-vs-code).

## Commands

- "C4visual: Open Preview" ("C4visual: Vorschau öffnen"), in a `.c4v` editor.
- "C4visual: Restart Language Server" ("C4visual: Sprachserver neu starten"), for example when
  findings look stale. A `c4visual.json` added or deleted starts or stops its language server by
  itself, also when it arrives in a folder copied into the workspace outside VS Code.

Questions and bugs: [GitHub issues](https://github.com/c4visual/c4visual/issues). C4visual is
[MIT licensed](https://github.com/c4visual/c4visual/blob/main/LICENSE); the bundled third-party
packages are listed in `THIRD-PARTY-NOTICES.txt`.
