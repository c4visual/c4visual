// The section and the note the dialogs' bodies use (components/dialog-parts.tsx): what a caller's
// class replaces and what stays.
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { DialogNote, DialogSection } from "../src/components/dialog-parts";

test("a section is a region named by its label; a wider gap replaces the default one", () => {
  render(
    <>
      <DialogSection title="Dateien">eins</DialogSection>
      <DialogSection title="Vorschlag" className="gap-3">
        zwei
      </DialogSection>
    </>,
  );
  const files = screen.getByRole("region", { name: "Dateien" });
  expect(files.textContent).toBe("Dateieneins");
  expect(files.classList.contains("gap-2")).toBe(true);
  const proposal = screen.getByRole("region", { name: "Vorschlag" });
  expect(proposal.className.split(" ").filter((name) => name.startsWith("gap-"))).toEqual([
    "gap-3",
  ]);
});

test("a note keeps its text size and colour under another line height", () => {
  render(
    <DialogNote role="alert" className="leading-normal">
      Das ging nicht.
    </DialogNote>,
  );
  expect(screen.getByRole("alert").className).toBe(
    "rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-normal",
  );
});
