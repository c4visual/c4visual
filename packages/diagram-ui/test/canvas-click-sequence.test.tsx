// A double click opens what its first click hit. The first click selects a card; the app
// opens its element panel, which narrows the canvas, so the second click lands somewhere else: on
// another card, the background, or beside the canvas. jsdom moves nothing, so the tests send the
// second click to that other target, with the click count (`detail`) a browser gives it.
import { ViewCanvas } from "@c4visual/diagram-ui";
import { fireEvent } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { GRAPH } from "./canvas-fixture";
import { createI18n, renderWithI18n } from "./i18n";

const i18n = createI18n("de");

function nodeElement(id: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!element) throw new Error(`no node ${id}`);
  return element;
}

function pane(): Element {
  const element = document.querySelector(".react-flow__pane");
  if (!element) throw new Error("no pane");
  return element;
}

/**
 * One click of a click sequence on `target`, as a browser sends it: `count` is its number. Without
 * the mouse down and up, which d3-zoom's drag guard cannot take from jsdom (no `view`).
 */
function press(target: Element, count: number): void {
  fireEvent.click(target, { detail: count });
  if (count === 2) fireEvent.doubleClick(target, { detail: 2 });
}

/** The canvas with a controlled selection and a button beside it (where the panel opens). */
function Page(props: {
  readonly onSelect: (id: string | null) => void;
  readonly onOpen: (id: string) => void;
  readonly onButton: () => void;
  readonly onButtonDown?: () => void;
}): ReactNode {
  const [selection, setSelection] = useState<string | null>(null);
  return (
    <>
      <ViewCanvas
        graph={GRAPH}
        selection={selection}
        onSelect={(id) => {
          props.onSelect(id);
          setSelection(id);
        }}
        onOpen={props.onOpen}
      />
      <button type="button" onClick={props.onButton} onMouseDown={props.onButtonDown}>
        beside
      </button>
    </>
  );
}

function renderPage() {
  const onSelect = vi.fn();
  const onOpen = vi.fn();
  const onButton = vi.fn();
  const onButtonDown = vi.fn();
  const view = renderWithI18n(
    <Page onSelect={onSelect} onOpen={onOpen} onButton={onButton} onButtonDown={onButtonDown} />,
    i18n,
  );
  const button = view.getByRole("button", { name: "beside" });
  return { onSelect, onOpen, onButton, onButtonDown, button };
}

describe("double click", () => {
  test("on one card: selects it and opens it once", () => {
    const { onSelect, onOpen } = renderPage();
    press(nodeElement("element:erp"), 1);
    press(nodeElement("element:erp"), 2);
    expect(onSelect.mock.calls).toEqual([["element:erp"], ["element:erp"]]);
    expect(onOpen.mock.calls).toEqual([["element:erp"]]);
  });

  test("the second click lands on another card: the first card opens, the other is untouched", () => {
    const { onSelect, onOpen } = renderPage();
    press(nodeElement("element:erp"), 1);
    press(nodeElement("element:lieferant"), 2);
    expect(onSelect.mock.calls).toEqual([["element:erp"]]);
    expect(onOpen.mock.calls).toEqual([["element:erp"]]);
  });

  test("the second click lands on the background or beside the canvas: the card opens", () => {
    const { onSelect, onOpen, onButton, onButtonDown, button } = renderPage();
    press(nodeElement("element:erp"), 1);
    press(pane(), 2);
    expect(onSelect.mock.calls).toEqual([["element:erp"]]);
    expect(onOpen.mock.calls).toEqual([["element:erp"]]);

    press(nodeElement("element:lieferant"), 1);
    // Beside the canvas the press is swallowed too, so nothing there takes focus or text.
    expect(fireEvent.mouseDown(button, { detail: 2 })).toBe(false);
    expect(onButtonDown).not.toHaveBeenCalled();
    press(button, 2);
    expect(onButton).not.toHaveBeenCalled();
    expect(onOpen.mock.calls).toEqual([["element:erp"], ["element:lieferant"]]);
  });

  test("a double click that starts on the background or beside the canvas opens no card", () => {
    const { onSelect, onOpen, onButton, button } = renderPage();
    press(nodeElement("element:erp"), 1);
    // The background click clears the selection, the panel closes, a card comes under the pointer.
    press(pane(), 1);
    press(nodeElement("element:lieferant"), 2);
    expect(onSelect.mock.calls).toEqual([["element:erp"], [null]]);
    // The panel's close button, double clicked: the second click lands on a card.
    press(button, 1);
    press(nodeElement("element:lieferant"), 2);
    expect(onButton).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls).toEqual([["element:erp"], [null]]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  test("sequences outside the canvas and events without a click count are left alone", () => {
    const { onSelect, onOpen, onButton, onButtonDown, button } = renderPage();
    press(button, 1);
    fireEvent.mouseDown(button, { detail: 2 });
    press(button, 2);
    expect(onButton).toHaveBeenCalledTimes(2);
    expect(onButtonDown).toHaveBeenCalledTimes(1);
    // Testing Library's plain events carry no click count.
    fireEvent.click(nodeElement("element:erp"));
    fireEvent.doubleClick(nodeElement("element:lieferant"));
    expect(onSelect.mock.calls).toEqual([["element:erp"]]);
    expect(onOpen.mock.calls).toEqual([["element:lieferant"]]);
  });

  test("the document listeners go with the canvas", () => {
    const remove = vi.spyOn(document, "removeEventListener");
    const { unmount } = renderWithI18n(<ViewCanvas graph={GRAPH} />, i18n);
    unmount();
    const removed = remove.mock.calls.filter(([, , capture]) => capture === true);
    expect(removed.map(([type]) => type)).toEqual(
      expect.arrayContaining(["mousedown", "mouseup", "click", "dblclick"]),
    );
  });
});
