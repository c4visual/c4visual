import { expect, test } from "vitest";
import { describeEditorInputs } from "../src/features/editor/monaco/editor-description";

test("describes plain and both diff input implementations without changing find widgets", () => {
  const host = document.createElement("div");
  host.innerHTML = `<div class="monaco-editor">
    <textarea class="inputarea" role="textbox" aria-describedby="existing"></textarea>
    <div class="native-edit-context" role="textbox"></div>
    <input class="find-input" role="textbox">
    <textarea class="ime-text-area" aria-hidden="true"></textarea>
  </div><textarea class="inputarea" role="textbox"></textarea>`;
  const [plain, native, find, ime, outside] = host.querySelectorAll<HTMLElement>(
    "textarea, [role=textbox]",
  );
  const stop = describeEditorInputs(host, "tab-hint");
  expect(plain?.getAttribute("aria-describedby")).toBe("existing tab-hint");
  expect(native?.getAttribute("aria-describedby")).toBe("tab-hint");
  for (const other of [find, ime, outside])
    expect(other?.hasAttribute("aria-describedby")).toBe(false);
  // An overlapping update does not duplicate or later remove a descriptor it did not add.
  const stopDuplicate = describeEditorInputs(host, "tab-hint");
  stopDuplicate();
  expect(native?.getAttribute("aria-describedby")).toBe("tab-hint");
  plain?.setAttribute("aria-describedby", "existing tab-hint another");
  stop();
  expect(plain?.getAttribute("aria-describedby")).toBe("existing another");
  expect(native?.hasAttribute("aria-describedby")).toBe(false);
  const stopNext = describeEditorInputs(host, "next-hint");
  expect(native?.getAttribute("aria-describedby")).toBe("next-hint");
  stopNext();
});
