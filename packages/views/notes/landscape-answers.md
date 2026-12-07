# Landscape answers

Landscape neighbourhood: `around`/`steps` selects the finished comparison's undirected
one- or two-edge neighbourhood before group folding. Filters still limit neighbours, while the
selected centre survives; a part represented by its host uses that card. A centre whose parts
are drawn (a zone's assets, a system's modules) starts from the card and all of them: lines end
on the innermost drawn card, so their lines are the centre's, and they stay drawn. Retain
container/group ancestors, never unrelated siblings. Mark the centre as focus so its group stays open; other
collapsed counts see only the retained graph. `graph.neighbourhood.hidden` counts cards removed
from the filtered expanded comparison, before collapse. Empty/unknown centres use the existing
focus-not-found error. Stable node/edge/badge order, findings, ghosts and ordinary default graphs
remain; this is not a permission/filter bypass for neighbours. No layout reuse or extra clock.

Landscape property facets: `colorBy: "property"` requires `property`; absent/standard
returns the ordinary graph unchanged. `propertyFacet` on system/part cards and collapsed groups
is semantic ViewLabel/HeatmapGrade data, never actual colors. Parts inherit their containing
system, and generated data summaries are not systems. Use an authored propertyScale first;
otherwise use a built-in well-known value order. Built-in aliases normalize/translate only
without an authored scale; authored scale words remain literal. `heatmapGrade` is the existing
single grade-position helper. Groups rank distinct live systems in the filtered expanded
neighbourhood, preserving missing/unranked counts; comparison ghosts use earlier model values
but do not change a live group's maximum/count. The legend includes only actual drawn facets.
No risk classification or severity is computed from these ordinal positions. `propertyFacetParts`
is the shared value/count/unranked text source for layout, canvas names and exported output.
Node and compound-header property rows reserve 16px; collapsed groups reserve the same row and
measure its full localized label independently of the ordinary count line. Default cards reserve
no additional room. `landscapeColorProperties(model)` is the one list of keys to colour by (the
four decided fields, then authored scale keys): the web's select and `c4visual export landscape
--color-by` offer exactly these. The web landscape page sets these request fields from its
URL (apps/web/notes/landscape-answers.md); the standalone export (notes/standalone-export.md) draws the same tints, value rows and legend row.
