# Manual smoke in a real VS Code

The CI job **VS Code extension smoke test** (`extension` in `ci.yml`) installs the built VSIX into a
temporary profile, opens the example checkout at its ERP declaration, and invokes Open Preview. It
checks the system context canvas and the ERP node inside the webview, and that the status bar counts
the errors, warnings and infos of the example's README, so an empty Problems panel fails. Producing
that graph exercises activation, both language-server requests and the packaged webview bundle. The
job runs on `main`, on a release tag (the release needs it green on its commit) and on a pull
request that changes the extension, a package, the example or the installed packages. CI uses a checksummed Linux
VS Code desktop build under Xvfb. To run locally, build the VSIX and run
`node apps/vscode/smoke/extension-host.mjs "<absolute path to the VS Code executable>"`
from the repository root; a second argument names a folder for a Playwright trace (`trace.zip`)
and a screenshot (`window.png`) of the window when the journey fails, which CI uploads as the
artifact `extension-host-smoke`.

Before F1 the smoke waits until the status bar names the language `C4visual`: Open Preview is in
the palette only while `editorLangId == c4visual`, and the file opened at start is plain text
until VS Code has read the installed extension. It presses F1 once more if the palette does not
open within 5 s, and waits for the entry before clicking. On a palette failure the log prints
whether the palette is open, the input's value, the visible entries' labels and the status bar's
language.

Before a release, the wider manual checks cover the remaining editor interactions.
Record the VS Code version, the operating system and the commit the `.vsix` was built from, then:

1. Get the `.vsix` of the commit under test (CI artifact or `pnpm --filter c4visual-vscode build`);
   if that commit's run has no artifact, build it from source.
2. Install it into a fresh VS Code profile, so no other extension and no earlier build interferes:
   `code --user-data-dir <empty folder> --extensions-dir <empty folder> --install-extension
   <file>`, then start VS Code with the same two options and the folder
   `examples/muster-fertigung`.
3. Highlighting: keywords, strings, numbers (`level 2`) and comments of a `.c4v` file are
   coloured; a `"""` text block is one string up to its closing `"""`.
4. Diagnostics: the Problems panel lists exactly the expected diagnostics of
   [the example's README](../../../examples/muster-fertigung/README.md), with the same messages as
   `c4visual validate examples/muster-fertigung`. An edit that breaks a reference shows its
   finding while typing, before the file is saved; undoing it clears the finding.
5. Navigation: F12 on a reference in a department file opens its declaration in `catalog/`;
   Shift+F12 lists the references across files; the outline shows the file's declarations.
6. Rename: F2 on an id renames it in every file that uses it; undo restores them. Quick fixes:
  on `local system lieferantenbewertung` in `departments/einkauf/einkauf.c4v` the light
   bulb (Ctrl+.) offers „einkauf.lieferantenbewertung in den Katalog übernehmen“, which moves it
   into `catalog/systems.c4v`, after `system erp` (the system with the next smaller id)
   and in front of `system crm`; a typo in a reference (`uses dmx`) offers „Durch dms ersetzen“.
7. Preview: "C4visual: Vorschau öffnen" opens the preview beside the editor; moving the cursor to
   another declaration follows it; an edit (a system's display name) shows in the view without
   saving; "Anheften" keeps the view while the cursor moves on, and its meta line names the
   cursor's file. On a system's context (`system crm`) a group's chevron collapses
   it into one card and expands it again; moving to another declaration and back keeps it
   collapsed. Switching VS Code to a dark theme turns the preview dark, a light one light.
   The webview's developer tools (Help → "Toggle Developer Tools") report no CSP violation.
8. "C4visual: Sprachserver neu starten" restarts the server and the findings come back.
9. Roots that come and go: create `c4visual.json` in a subfolder
   (`{ "dslVersion": "0" }`). A "C4visual (<folder>)" output channel and server start, and a `.c4v`
   there gets its diagnostics from that server. Delete the file, or the whole folder: its server stops and the outer root's
   findings cover the folder again.
10. A checkout folder from outside VS Code: with the operating system's file manager (or
    `cp -r`, `git clone` in a terminal outside VS Code), copy a folder that holds a
    `c4visual.json` (a copy of `examples/tutorial`) into the open folder, then move a second
    copy in from another place on the same drive. Each time a "C4visual (<folder>)" output
    channel and server start within a second or two, without a restart, and a `.c4v` there gets
    its diagnostics from that server. Copying in a folder without a `c4visual.json` starts none.
11. With VS Code's display language set to German (`--locale de`), the commands and the preview
    are in German; with English (`--locale en`), in English.
12. The extension's details page (Extensions view → C4visual) shows `README.md`.

A step that fails is a bug against the story that owns the feature.
