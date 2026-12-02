# Control boundary contrast
 the stronger colours are their own token,
`border-input` (#6e737d light, #7d828b dark), for inputs only; `border-control` is the approved
#d9dad5 / #3a3c39 again for cards, the BPMN borders, badges, legend samples, the modeler's
palette, pad and menus. In this package only the modeler's search fields use `border-input`
(`--popup-search-border-color`, `--search-input-border-color` and their `input` rule in
bpmn-modeler.css). The input token's ratios against page/sidebar/surface/active/subtle/track are
checked in apps/web/test/tokens.test.ts, its uses in apps/web/test/input-border.test.ts.
Numeric contrast is not a blanket AA/AT assessment.

The actual focusable Modeler SVG has a localized name and description, updated after import,
prop changes and language replacement. Its role is group, not application: naming a canvas does
not implement missing drawing keys or justify switching an AT into application mode. Existing
default-module shortcuts and overlay selection remain; drawing through palette/context pad is
still pointer-dependent. The description states this limit and the task-link form alternative;
no create/append plugin, moddle extension or additional namespace is introduced.
