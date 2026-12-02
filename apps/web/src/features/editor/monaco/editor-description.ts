/**
 * Describe the actual Monaco 0.57 text input, including both sides of a comparison. The pinned
 * editor exposes no public aria-describedby option. Find/replace inputs are separate widgets;
 * do not attach indentation advice to them. Apply after sync/open/compare, when inputs exist.
 */
export function describeEditorInputs(host: HTMLElement, descriptionId: string): () => void {
  const added: HTMLElement[] = [];
  for (const input of host.querySelectorAll<HTMLElement>(
    '.monaco-editor :is(textarea.inputarea, .native-edit-context)[role="textbox"]',
  )) {
    const ids = (input.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    if (ids.includes(descriptionId)) continue;
    input.setAttribute("aria-describedby", [...ids, descriptionId].join(" "));
    added.push(input);
  }
  return () => {
    for (const input of added) {
      const ids = (input.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((id) => id !== "" && id !== descriptionId);
      if (ids.length > 0) input.setAttribute("aria-describedby", ids.join(" "));
      else input.removeAttribute("aria-describedby");
    }
  };
}
