# Rules

- **Imported files stay read-only here.** `generateBpmn` writes only new structured drafts;
  it never accepts or reserializes imported XML. The bpmn-js modeler saves existing files and must
  preserve unknown extension elements and attributes, as
  [ADR-0025](../../../docs/adr/0025-bpmn-modeler-saves.md) records (what a save keeps: ids, names,
  lanes, flows, DI, vendor extensions with their namespaces; what it drops: XML comments,
  formatting, attribute order, attributes equal to their BPMN default). `test/roundtrip.test.ts`
  enforces it: every fixture saved the way the modeler saves (bpmn-moddle `fromXML` →
  `toXML({ format: true })`) keeps what the engine reads and every vendor extension. The imported
  file parser still has no `toXML` API; the new generator uses its own plain-BPMN serializer.
- No custom extension attributes are required or assumed
  ([ADR-0006](../../../docs/adr/0006-bpmn-files-and-bpmn-js.md)). Vendor extensions are opaque.
- Accept real-world ids: Signavio `sid-…`, Camunda/bpmn.io `Activity_…`, Bizagi GUIDs.
- XML parsing must not resolve external entities.
- Output is plain, sorted data typed with `packages/model` types.
