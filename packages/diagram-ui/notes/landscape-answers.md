# Landscape answers

Landscape property rendering uses `propertyFacetParts` from views for visible values,
collapsed-group counts and accessible names. `canvas/property.ts` resolves these labels and maps
only an existing heatmap grade to the existing tile surface. The optional property legend uses
the same swatches and property label. New/local change styling, finding borders, focus and ghost
treatment retain their existing priority; property coloring does not infer risk severity. The
shared view sizes reserve a 16px row so labels do not overlap measured card content. No palette
decision is implied.

The optional `ViewCanvas.edgesFocusable` includes lines at their routed midpoint in the
same spatial reading order, retaining the old default for other hosts. There is still one roving
Tab stop. Arrow/Home/End can focus the actual SVG edge; Enter/Space select it, Escape clears it,
and repeated Enter or double-click never drills through a line. Keyboard focus reveals a small
box at the route midpoint without fitting or changing the zoom; the focused line draws a
focus ring and its label on demand (notes/viewcanvas.md, Keyboard). Hosts must opt in and provide
the corresponding interface sheet; native keyboard/visibility checks remain separate from DOM
tests. The landscape page opts in through `DiagramPanel` (apps/web `EdgeSheet`).
