# Preview

The preview collapses and expands a landscape's groups from its own state (the
click-through's design item 8: no URL), and passes the canvas no `openable`: no open buttons and
no "Alle aufklappen" / "Alle zuklappen"; the preview follows the cursor, it does not drill down.

Collapsed groups belong to a declaration in one checkout's language-server session. A second
checkout can use the same declaration key independently. Stopping a server clears its choices.

"C4visual: Vorschau öffnen" (`Preview` in `preview.ts`): the Editor design's "Vorschau" in a
webview beside the editor, with one change: the canvas fills the column instead of
the design's 216–360 px; the list under it keeps its height.

- **Following** (`PreviewSession`, no `vscode`, tested on fakes): `DECLARATION_DELAY_MS` (50, the
  web editor's) after a selection change or a newly active `.c4v` editor, the extension asks the
  language server of the document's checkout (`clientFor`: the innermost root, `clientAt`, compared
  as the URI converters compare with `checkoutPath`, so a path in another case on Windows and
  macOS reaches the server that serves the document) `c4v/declarationAt`
  (`DECLARATION_AT_REQUEST`, the dsl's, spelled out; `declarationKey` drops anything that is no
  declaration: a cancelled request's error object can arrive as a result fixes the
  server, the guard stays). Only the newest answer counts. A declaration becomes the followed key;
  outside every declaration or checkout the last one stays. "Anheften" (`togglePin`) pins the
  shown declaration; pressed again, the preview follows the cursor's last declaration. After a
  restart (`forget`) the stopped server's view stays on screen untied from it: "Anheften" pins
  nothing until the new server shows a view. A view still on its way counts only while its
  declaration is still the followed or pinned one: one that arrives after a pin or after its
  server stopped is dropped.
- **The view** (`c4v/view`, `VIEW_REQUEST`, `{ key, collapsed? }` → `PreviewGraph { version, target,
  focusName?, graph, facts }` or `null`): the server answers from its newest compile (`PreviewViews` in
  `preview-views.ts`): `previewTarget(model, key, { audience: "expert", ref: "checkout" })` of
  `@c4visual/views`, then `deriveView` (with the compile's `stepSequences`) and `layoutView` (elkjs
  in the server's Node process). `facts` (`previewFacts`) is the list under the canvas for every
  element the graph draws and the declaration, by key: the first `PREVIEW_FACTS` (6, the design's)
  of `elementDetails` (`@c4visual/views`, the web app's element facts without the usage
  analyses), element values as their `qualifiedName`, enum values as `{ set, value }` for the
  webview's `enums:` labels. The last laid-out graph and its lists are kept per compile version
  and request, so moving between a system and its modules runs ELK once. `collapsed` (group ids,
  `readCollapsed`: distinct and sorted, at most `MAX_COLLAPSED_GROUPS`; anything else is none)
  becomes a landscape request's `collapsed` (other views ignore it), so it is part of the cached
  request and of the answer's `target.request`. `focusName` is the meta line's name
  (`qualifiedName`, the web editor's rule: parts after their system). `null` while the compile
  lacks the key (being typed, renamed, not parsing) or the view does not derive: the preview keeps
  what it shows. After every compile the server sends `c4v/modelChanged { version }`; the session
  then asks again for the followed or pinned declaration of that server, so the view follows
  edits, also while pinned.
- **Collapsed groups**: a group that can collapse (`collapsible`) shows the canvas's
  chevron (`onToggleGroup` of `ViewCanvas`; a click on a collapsed band's card toggles too). The
  webview posts `toggleGroup { key, group }` for the shown declaration; `PreviewSession.toggleGroup`
  takes it only for the shown view and a group it can collapse, computes the new set from the
  declaration's stored set (`toggledGroups`: without ids the shown graph has no group for, with
  that one added or taken out, the rule of the web app's `toggledCollapsed`; not from the shown
  graph, so two presses before the first answer both count), keeps it per declaration key while
  the preview is open and asks for the view again. Every later request of that declaration (a
  compile, the cursor back on it, the pin) takes the set. A declaration without a set is drawn expanded, as,
  for every audience size. Following a "local state" and VS Code's
  webview lifecycle: the set lives on the extension's side (the session), not in the page, since
  VS Code reloads a hidden webview and its page state would be lost; and following the web
  editor's preview (`collapsed` absent: no group collapsed) for the default, not the
  landscape page's `auto`.
- **Messages** (`preview-messages.ts`): extension → webview `state` (`PreviewState { view?,
  pinned, cursorFile? }`) and `theme` (`dark`); webview → extension `ready` (then theme and state
  are sent, also after VS Code reloaded a hidden webview), `togglePin` and `toggleGroup { key,
  group }` (non-empty strings). Both sides drop messages of any other shape (`isWebviewMessage`,
  `isHostMessage`).
- **Page** (`webview/`): `startPreview(container, api)` renders `PreviewApp` with an i18next
  instance of `@c4visual/i18n` in `<html lang>` (`previewI18n`). `PreviewApp` has the look of
  apps/web's `live-preview.tsx`: header h2, the focus key in Plex Mono, the pin button (the web
  app's secondary button classes, pressed `accent-tint`/`accent`, `aria-pressed`, the design's pin
  icon inline), the meta line (`editor.preview.view.*` · `following` / `pinnedHere` /
  `pinnedCursor`), and `ViewCanvas` (from `@c4visual/diagram-ui/canvas`, so no bpmn-js is
  bundled; no minimap, no controls; `wheel="zoom"`: the canvas fills the panel, which does not
  scroll and has no zoom buttons, so the plain wheel zooms here) in the section's
  remaining height, then the design's list
  (`dl`, 104px labels, `shrink-0`): "Auswahl" (`editor.preview.selection`) with the selection's
  DSL path, then its `facts` (`explore.element.fact.*` labels, a property by its key). The
  selection is `drawnItem(graph, target.selection)` of `@c4visual/views` until a click picks
  another; the list is of `itemElement(graph, selection, target.key)` (the declaration, when the
  selected line is drawn for it among other interfaces). Texts are `editor.preview.*` in German
  and English.
- **Theme:** `isDarkTheme(vscode.window.activeColorTheme.kind)`: dark and high contrast take the
  dark tokens (`class="dark"` on `<html>`, in the page and on every `onDidChangeActiveColorTheme`);
  light and high contrast light the light ones. `main.css` is Tailwind CSS 4 with
  `@c4visual/diagram-ui/theme.css`, `@source` on diagram-ui, the `dark` variant on the class, and
  the page's base styles outside the layers (VS Code's default webview styles are unlayered).
