# Connected interface facts

`elementFacts(...).usage` includes `interfaces` for interfaces whose source or target is the
selected element itself. Both directions and a self-loop once, sorted by compareElementKeys;
unconnected elements omit the fact. A part's own interfaces stay on that part. This is a pure
model projection: no layout or request, no mutation, and no change to zone conduit semantics.
The web facts reader's existing element links provide keyboard access to the same interface
objects that a pointer can select as lines. Text labels are explore.element.fact.interfaces in
de/en; authored interface names stay literal. The tiny facts regression checks direction,
self-loop uniqueness, insertion-order independence and omission on an isolated element.
