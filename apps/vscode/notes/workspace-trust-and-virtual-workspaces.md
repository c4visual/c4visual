# Workspace trust and virtual workspaces

`capabilities` in `package.json` (`test/manifest.test.ts` pins it). Following
the extension's design (no ADR or plan entry settles it):

- `untrustedWorkspaces: { supported: true }`: the extension runs fully in Restricted Mode, the
  mode a freshly cloned folder opens in. The language server only reads and parses `.c4v`,
  `.bpmn` and `c4visual.json` and takes the content ids of the documents' `.md` texts
  (`FolderWorkspace`, the engine); it runs no code, task, executable or script from the
  workspace, has no setting that names a program or path,
  and the preview's webview loads only the extension's own files (`previewCsp`). Nothing it does
  needs trust, so `"limited"` would have nothing to limit. A feature that runs workspace code or
  reads a workspace setting that names a program changes this to `"limited"` with
  `restrictedConfigurations` or a trust check, in the same change.
- `virtualWorkspaces: { supported: false, description }`: the server reads the checkout through
  the file system and the client maps `file:` URIs only (`uriConverters`, the selector's
  `scheme: "file"`), so a virtual workspace (Remote Repositories, vscode.dev) would get no
  findings and no preview. The description (`%capabilities.virtualWorkspaces%`, `ui:vscode.manifest`
  in both languages) tells the user to open a local clone.
