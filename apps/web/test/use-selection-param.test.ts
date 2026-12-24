// A page's selection in its address (use-selection-param.ts): the page's own values coming back
// through the router, in order or skipped, are never taken for a link from outside, and a link from
// outside is one, also to a value the page wrote before, but for one case: the page left the value
// shown and came back to it before the router showed anything. While writing is held the address
// waits for the last value.
import { act, renderHook } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { useSelectionParam } from "../src/lib/use-selection-param";

/** The hook on an address the test moves itself (`shows`), as the router does a render later. */
function selection(initial: string | undefined, initialHold = false) {
  const written: (string | undefined)[] = [];
  const outside: (string | undefined)[] = [];
  const onChange = (value: string | undefined) => void written.push(value);
  const { result, rerender } = renderHook(
    (props: { readonly param: string | undefined; readonly hold: boolean }) =>
      useSelectionParam({ ...props, onChange, onOutside: (value) => void outside.push(value) }),
    { initialProps: { param: initial, hold: initialHold } },
  );
  let props = { param: initial, hold: initialHold };
  const render = (next: Partial<typeof props>) => {
    props = { ...props, ...next };
    rerender(props);
  };
  return {
    written,
    outside,
    select: (...values: (string | undefined)[]) =>
      act(() => {
        for (const value of values) result.current(value);
      }),
    shows: (...values: (string | undefined)[]) => {
      for (const param of values) render({ param });
    },
    hold: (hold: boolean) => render({ hold }),
  };
}

describe("the page's own selections", () => {
  test("each is written once and its echo is no link, shown one by one", () => {
    const page = selection("a");
    expect(page.outside).toEqual([]);
    page.select("a");
    expect(page.written).toEqual([]);
    page.select("b", "c", undefined);
    expect(page.written).toEqual(["b", "c", undefined]);
    page.shows("b", "c", undefined);
    expect(page.outside).toEqual([]);
  });

  test("only the last of quick ones shown", () => {
    const page = selection(undefined);
    page.select("a", "b", "c");
    page.shows("c");
    expect(page.outside).toEqual([]);
    // Nothing is pending any more: the earlier ones are links again.
    page.shows("a");
    expect(page.outside).toEqual(["a"]);
  });

  test("there and back (a, b, a), the last shown: a link to b is from outside", () => {
    const page = selection(undefined);
    page.select("a", "b", "a");
    page.shows("a");
    expect(page.outside).toEqual([]);
    page.shows("b");
    expect(page.outside).toEqual(["b"]);
  });

  test("away from the value shown and back (b, a) before the router shows b: the next b counts as its echo", () => {
    const late = selection("a");
    late.select("b", "a");
    expect(late.written).toEqual(["b", "a"]);
    late.shows("b", "a");
    expect(late.outside).toEqual([]);

    // The router skipped b, so the address never changed: a link to b looks like the late echo above
    // and is missed once. The one after it reaches the page.
    const skipped = selection("a");
    skipped.select("b", "a");
    skipped.shows("a", "b");
    expect(skipped.outside).toEqual([]);
    skipped.shows("a", "b");
    expect(skipped.outside).toEqual(["b"]);
  });

  test("the middle one shown: a link to one before it is from outside, the last one still its own", () => {
    const page = selection(undefined);
    page.select("a", "b", "c");
    page.shows("b");
    expect(page.outside).toEqual([]);
    page.shows("c");
    expect(page.outside).toEqual([]);

    const other = selection(undefined);
    other.select("a", "b", "c");
    other.shows("b", "a");
    expect(other.outside).toEqual(["a"]);
  });
});

describe("a link from outside", () => {
  test("reaches the page once, also without a value, and may be left again", () => {
    const page = selection("a");
    page.shows("b", "b", undefined);
    expect(page.outside).toEqual(["b", undefined]);
    page.select("b");
    expect(page.written).toEqual(["b"]);
    page.shows("b");
    expect(page.outside).toEqual(["b", undefined]);
  });
});

describe("while writing is held", () => {
  test("nothing is written; the last value goes to the address once", () => {
    const page = selection("a");
    page.hold(true);
    page.select("b", "c");
    expect(page.written).toEqual([]);
    page.hold(false);
    expect(page.written).toEqual(["c"]);
    page.shows("c");
    page.hold(true);
    page.hold(false);
    expect(page.written).toEqual(["c"]);
    expect(page.outside).toEqual([]);
  });

  test("back at the address's value there is nothing to write", () => {
    const page = selection("a", true);
    page.select("b", "a");
    page.hold(false);
    expect(page.written).toEqual([]);
  });

  test("a link from outside meanwhile replaces the held value", () => {
    const page = selection("a", true);
    page.select("b");
    page.shows("c");
    expect(page.outside).toEqual(["c"]);
    page.hold(false);
    expect(page.written).toEqual([]);
  });
});
