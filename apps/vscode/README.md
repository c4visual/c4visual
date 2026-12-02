# C4visual for VS Code

Language support for the `.c4v` files of a C4visual workspace: the company architecture that
C4visual merges from the IT catalog and the departments' files.

Open a local clone of your company repository, the folder that holds `c4visual.json`, and the
extension gives you:

- **Highlighting** for `.c4v` files.
- **A language server** with the same findings, codes and messages as the C4visual server and
  `c4visual validate`, in the Problems panel while you type: completion, hover, go to declaration
  (F12), references (Shift+F12), rename across files (F2) and the outline.
- **A preview** of the declaration at the cursor ("C4visual: Open Preview"): a system's context, a
  process journey, a Stammdaten map, a capability map, drawn as in the app and following your
  unsaved edits.

The extension works on the files on disk only. It never connects to the C4visual server, and
nothing reaches the company repository until you commit and push with git. Its texts follow VS
Code's display language (German or English).

## Install

The extension is not on the Visual Studio Marketplace. Install the `.vsix` file you got from your
admin or from the C4visual CI: in VS Code, Extensions view → `…` → "Install from VSIX…", or on the
command line `code --install-extension c4visual-vscode-<version>.vsix`. VS Code does not update it
by itself; install a newer `.vsix` the same way. It needs VS Code 1.91 or newer.

Where to get the file, how to clone the company repository and how to push your changes: the
[Expert tools guide, VS Code](https://github.com/c4visual/c4visual/blob/main/docs/model/expert-tools.md#3-vs-code).

## Commands

- "C4visual: Open Preview" ("C4visual: Vorschau öffnen"), in a `.c4v` editor.
- "C4visual: Restart Language Server" ("C4visual: Sprachserver neu starten"), for example when
  findings look stale. A `c4visual.json` added or deleted starts or stops its language server by
  itself, also when it arrives in a folder copied into the workspace outside VS Code.

C4visual is MIT licensed; the bundled third-party packages are listed in `THIRD-PARTY-NOTICES.txt`.
