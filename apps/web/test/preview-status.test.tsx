import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { PreviewStatus } from "../src/features/edit/preview-status";
import type { EditPreviewText } from "../src/features/edit/preview-text";
import { SectionSentLine } from "../src/features/edit/section-edit";
import type { EditPreviewState } from "../src/features/edit/use-edit";
import { createI18n } from "../src/i18n";

for (const locale of ["de", "en"] as const) {
  test(`${locale} keeps one brief live region and never moves preview focus`, () => {
    const i18n = createI18n(locale);
    const chip = locale === "de" ? "Keine neuen Fehler" : "No new errors";
    const text: EditPreviewText = {
      base: "main",
      chips: [{ text: chip, tone: "ok" }],
      summaries: ["A long authored description must not be spoken in full"],
      elements: [],
      findings: [],
      introducedErrors: 0,
      resolvedCount: 0,
      title: "Authored title",
    };
    const ui = (state: EditPreviewState["status"], value: EditPreviewText | undefined) => (
      <I18nextProvider i18n={i18n}>
        <input aria-label="Field" />
        <PreviewStatus state={state} text={value} />
      </I18nextProvider>
    );
    const { container, rerender } = render(ui("idle", undefined));
    const region = container.querySelector("[data-preview-announcement]");
    expect(region?.getAttribute("aria-live")).toBe("polite");
    expect(region?.getAttribute("aria-atomic")).toBe("true");
    expect(region?.textContent).toBe("");
    const field = screen.getByRole("textbox", { name: "Field" });
    field.focus();
    rerender(ui("pending", undefined));
    expect(screen.getByRole("status")).toBe(region);
    expect(region?.textContent).toBe(
      locale === "de" ? "Vorschau wird berechnet …" : "Calculating preview …",
    );
    rerender(ui("ready", text));
    expect(screen.getByRole("status")).toBe(region);
    expect(region?.textContent).toBe(
      `${locale === "de" ? "Vorschau bereit" : "Preview ready"}. ${chip}`,
    );
    expect(region?.textContent).not.toContain(text.summaries[0]);
    expect(document.activeElement).toBe(field);
    rerender(ui("idle", undefined));
    expect(container.querySelector("[data-preview-announcement]")).toBe(region);
    expect(screen.queryByRole("status")).toBeNull();
    expect(region?.textContent).toBe("");
    expect(document.activeElement).toBe(field);
  });
}

test("mounting a retained submission note does not steal an explicit focus choice", () => {
  const i18n = createI18n("en");
  const submitted = {
    kind: "commit",
    commit: { ref: "main", commit: "a".repeat(40), parent: "b".repeat(40) },
  } as const;
  const ui = (show: boolean) => (
    <I18nextProvider i18n={i18n}>
      <input aria-label="Chosen field" />
      {show && <SectionSentLine submitted={submitted} currentRef="main" />}
    </I18nextProvider>
  );
  const { rerender } = render(ui(false));
  const field = screen.getByRole("textbox", { name: "Chosen field" });
  field.focus();
  rerender(ui(true));
  expect(document.activeElement).toBe(field);
});
