# Interface detail facts

`ui.explore.element.fact.interfaces` labels the direct incoming/outgoing interface links in
element details in both languages. Model-owned interface names remain literal; the locale is
not evidence of their authored language.

`ui.bpmn.keyboardHint` describes the existing Modeler focus path and pointer-dependent drawing
limit. It stays outside `bpmn.modeler`, whose keys map one-to-one to pinned library templates.

`ui.editor.status.tabFocus` is the visible/described exit hint: actual pinned Ctrl+M for Windows/
Linux and Control+Shift+M for macOS, not a generic primary-modifier mapping. `edit.preview.ready`
introduces the brief ready-state announcement; existing localized delta chip strings follow it.

`ui.scenarios.archived.*` names the private collapsed archive list, generation, unknown
legacy date, immutable-open/restore actions and name-conflict/loading/failure states. DE/EN keys
are paired and sorted; the archive dialog now describes the Notes-authorized read-only/restore
lifecycle. Missing-version pages reuse `editor.state.notFound` and `editor.readOnly.toMain`.
