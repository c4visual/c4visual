// The base panel of `DialogContent` never grows past the window. Radix locks the page's
// scrolling and the panel is fixed, so a panel taller than the window cut off its lower part
// (usually the button row) with no way to reach it. jsdom does no layout: the classes are the
// evidence here.
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../src/components/ui/dialog";

function panel(className?: string): HTMLElement {
  render(
    <Dialog open={true}>
      <DialogContent className={className}>
        <DialogTitle>Gegenänderung vorschlagen</DialogTitle>
        <DialogDescription>Eine lange Liste</DialogDescription>
      </DialogContent>
    </Dialog>,
  );
  return screen.getByRole("dialog", { name: "Gegenänderung vorschlagen" });
}

describe("DialogContent panel", () => {
  test("a caller that passes only a width gets a panel bounded by the window that scrolls", () => {
    const classes = panel("w-[520px]").classList;
    expect(classes).toContain("max-h-[calc(100dvh-108px)]");
    expect(classes).toContain("overflow-y-auto");
    expect(classes).toContain("overflow-x-hidden");
    expect(classes).not.toContain("overflow-hidden");
    expect(classes).toContain("w-[520px]");
    expect(classes).not.toContain("w-[640px]");
  });

  test("a caller's own height and overflow classes replace the base ones", () => {
    const classes = [
      ...panel("flex h-[calc(100dvh-108px)] max-h-[calc(100vh-108px)] flex-col overflow-hidden")
        .classList,
    ];
    expect(classes).toContain("max-h-[calc(100vh-108px)]");
    expect(classes).not.toContain("max-h-[calc(100dvh-108px)]");
    expect(classes).toContain("overflow-hidden");
    expect(classes).not.toContain("overflow-y-auto");
    expect(classes).not.toContain("overflow-x-hidden");
  });
});
