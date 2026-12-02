# Release-review legend and labels

The shared legend renders `step:number` with the same circled numeral as a journey edge, labelled
by `views.legend.step.number`. Views emit it only when a live edge has step numbers. Finding
badges keep their existing code/count label, severity icon and box. A host-rendered title supplies
the full Key-User message as a native tooltip; toFlow also puts it on the existing node/group/edge
as aria-description, with no new Tab stop. Expert codes and Management counts remain. All label consumers must honor
`params.ns: "enums"` for built-in heatmap property words, matching portfolio fields. The existing
three graded fills remain unchanged. These are existing-part fixes, recorded in
`docs/design/README.md`.


Title-bearing finding badges explicitly use nodrag/nopan/pointer-events-auto: edge label wrappers
remain pointer-events-none, so the visible label and untitled badges keep existing pan behavior.
There is no new Tab stop or measured box. The CI-only Systemweg regression checks the actual
browser computed style, elementFromPoint and hover; jsdom class tests do not claim native tooltip
visibility.
