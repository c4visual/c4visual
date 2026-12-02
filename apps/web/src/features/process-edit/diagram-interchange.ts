/**
 * Whether a `.bpmn` text has diagram interchange (a `BPMNDiagram` with a `BPMNPlane`, under any
 * namespace prefix). bpmn-js cannot show a file without it ("no diagram to display", e.g. some
 * Bizagi exports), so the editor shows a notice instead of the canvas (ADR-0025: its links are
 * edited without the canvas, from the task list). A text check: it decides before anything is
 * parsed or imported.
 */
export function hasDiagramInterchange(xml: string): boolean {
  return (
    /<(?:[A-Za-z_][\w.-]*:)?BPMNDiagram[\s/>]/.test(xml) &&
    /<(?:[A-Za-z_][\w.-]*:)?BPMNPlane[\s/>]/.test(xml)
  );
}
