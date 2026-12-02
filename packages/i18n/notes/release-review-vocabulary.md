# Release-review vocabulary

Key-User finding tooltips use the existing full diagnostic messages through the shared ADR-0029
renderer, with real element/step names, rather than a second short-name dictionary. Existing
code/count labels remain and their measured boxes do not change.
Built-in heatmap property values reuse existing enums via a ViewLabel ns param, without nested
translations or copied vocabulary. The interview open-point captions use plain questions; authored
statements remain literal. Rückfrage submission has its own action caption, and the editor role is
Betrachter, as in account administration. English Manual handover was already consistent on main.
The extra English changes belong to these explicit polish findings; the Sie-only commit left
English resources unchanged. Gender wording and approved design sources remain untouched.
