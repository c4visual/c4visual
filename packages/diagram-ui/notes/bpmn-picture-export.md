# Read-only BPMN picture export

`BpmnViewProps.ref` exposes `BpmnViewHandle.saveSVG({ metadata, theme, accent? })` only after the
exact imported XML and its badge portals commit. It returns `@c4visual/views/export`'s `SvgExport`;
its returned dimensions equal the serialized outer dimensions. Equivalent task values, callbacks
and parent rerenders retain the same handle. A caller captures that handle and its compiled source,
not a later `ref.current`. XML, task/change/highlight values, UI language, legend/detail mode and
unmount invalidate old handles; an active-plane change during export also rejects the result.

The exporter calls the installed bpmn-js viewer's own `saveSVG` and retains its vectors, DI positions,
labels and definitions. It does not re-import or clone a viewer, move its viewbox, change selection
or write live diagram/overlay attributes. The pinned upstream method synchronously toggles its
outline-hiding class around `getBBox` and restores it in `finally`; this upstream temporary write
is intentional, including the error path. Application decorations are written only to detached SVG.

HTML badge and legend boxes are read after commit and converted to vector text, backgrounds and
original icon paths. Slot-to-DI coordinates cancel camera pan/zoom; actual wrapped legend lines, clipping and visible low-zoom
detail mode are retained, with Plex metrics used for clipped ellipses. The active plane is exported
in full, rather than cropped to the camera. Adjacent `details`, buttons, focus targets and navigation
controls stay outside the picture. The actual bpmn.io logo SVG is copied with its original paths and
link, with the existing dark backdrop; it is never replaced by an imitation. A separate frame carries
the full caller-supplied company/view/ref/commit/date and the existing legend. No clock or network
rendering service is introduced. Existing web export owns font embedding, rasterization and print.

Detached SVG accepts only passive SVG elements and local definition references, plus the bpmn.io
navigation link. The pinned upstream SVG1.1 doctype alone is removed; other DTD/entities, foreign
namespaces, event attributes, unresolved CSS variables and external resources (including presentation
attributes, escaped CSS and styles) are refused. Local IDs are canonicalized with consistent reference
rewrites. Raw SVG is bounded before DOM allocation to 16 MiB and 200,000 opening tags, with the
constructed tree checked against the same element cap; frame/decoration coordinates must be finite
and within 10 million units, and a wrapped text node is bounded to 20,000 UTF-16 units; invalid XML or missing/uncommitted/zero-size badge geometry yields an error, not partial output.
Elements marked `data-export-skip` (the open comments chip and its legend entry, ADR-0044) are left
out as if never drawn (#425): the shown siblings after one on its line move left by its room up to
the next sibling (gap included), the row's clip reaches that much further and a truncated label
among them takes back as much of it as its text needs. The linked-process chip (ADR-0048) is part of
the model and is drawn like the findings, with its legend entry.
Chosen canonical tokens plus only the five validated existing branding accent keys set colors;
severity colors are never branding overrides.

`test/bpmn-export.test.tsx` checks real own-library serialization and logo paths, before/after live DOM
and viewport identity, the upstream error restoration, stable readiness, held-save metadata/plane
races, both themes, deterministic IDs/dimensions, resource refusal and controlled geometry conversion.
Its HTML boxes are explicit jsdom fixtures, not evidence of actual browser typography or printing.
Native SVG/PNG/print artifacts and visual inspection are separate checks;
these unit checks claim no manual PowerPoint/Inkscape or PDF compatibility result.
