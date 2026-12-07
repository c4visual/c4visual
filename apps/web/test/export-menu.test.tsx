import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { strFromU8, unzipSync } from "fflate";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { ExportMenu, sheetName } from "../src/features/export/export-menu";
import { createI18n } from "../src/i18n";
import { DEFAULT_BRANDING } from "../src/theme/branding";
import { BrandingValueProvider } from "../src/theme/branding-provider";
import { exampleCompiled } from "./example";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const picture = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"/>',
  width: 100,
  height: 50,
};
async function show(
  locale: "de" | "en",
  source: Parameters<typeof ExportMenu>[0]["source"],
  disabled = false,
) {
  const i18n = createI18n(locale);
  return render(
    <I18nextProvider i18n={i18n}>
      <ExportMenu
        compiled={await exampleCompiled()}
        currentRef="scenario/erp-2027"
        title="Landschaft"
        fileName="landschaft"
        source={source}
        disabled={disabled}
      />
    </I18nextProvider>,
  );
}
async function open(locale: "de" | "en") {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: locale === "de" ? "Exportieren" : "Export" }),
    { button: 0, ctrlKey: false },
  );
  await screen.findByRole("menu");
}

test.each(["de", "en"] as const)(
  "%s offers the existing menu and both themes, and exports the exact current metadata",
  async (locale) => {
    let blob: Blob | undefined;
    const create = vi.fn((value: Blob) => {
      blob = value;
      return "blob:export";
    });
    vi.stubGlobal(
      "URL",
      class extends URL {
        static override createObjectURL = create;
        static override revokeObjectURL = vi.fn();
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const source = { picture: vi.fn(() => picture) };
    await show(locale, source);
    await open(locale);
    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
    expect(
      screen
        .getByRole("menuitemradio", {
          name: locale === "de" ? "Hell (Standard)" : "Light (default)",
        })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: locale === "de" ? "Dunkel" : "Dark" }),
    );
    await open(locale);
    fireEvent.click(screen.getByRole("menuitem", { name: "SVG (.svg)" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(source.picture).toHaveBeenCalledWith(
      expect.objectContaining({
        company: "Muster Fertigung GmbH",
        view: "Landschaft",
        ref: "scenario/erp-2027",
        commit: expect.stringMatching(/^[a-f0-9]{40}$/u),
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u),
      }),
      "dark",
      undefined,
    );
    expect(blob?.type).toBe("image/svg+xml;charset=utf-8");
    vi.unstubAllGlobals();
  },
);

test("table formats are offered only for current table rows; image failure remains visible and retryable", async () => {
  const source = {
    picture: vi.fn(async () => {
      throw new Error("broken");
    }),
    rows: [["Name"], ["Current filtered row"]],
  };
  await show("en", source);
  await open("en");
  expect(screen.getAllByRole("menuitem")).toHaveLength(5);
  fireEvent.click(screen.getByRole("menuitem", { name: "SVG (.svg)" }));
  expect((await screen.findByRole("alert")).textContent).toContain("could not be created");
  expect(screen.getByRole("button", { name: "Export" }).hasAttribute("disabled")).toBe(false);
});

test("unavailable or computing views cannot export a misleading old snapshot", async () => {
  await show("en", { picture: () => picture }, true);
  expect(screen.getByRole("button", { name: "Export" }).hasAttribute("disabled")).toBe(true);
});

test.each(["csv", "xlsx"] as const)(
  "%s uses exactly the supplied filtered cells and never invokes the picture renderer",
  async (format) => {
    let blob: Blob | undefined;
    let fileName = "";
    vi.stubGlobal(
      "URL",
      class extends URL {
        static override createObjectURL = (value: Blob) => {
          blob = value;
          return "blob:table";
        };
        static override revokeObjectURL = vi.fn();
      },
    );
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      fileName = this.download;
    });
    const source = { picture: vi.fn(() => picture), rows: [["Name"], ["=HYPERLINK(unsafe)"]] };
    await show("de", source);
    await open("de");
    fireEvent.click(
      screen.getByRole("menuitem", { name: format === "csv" ? "CSV (.csv)" : "Excel (.xlsx)" }),
    );
    await waitFor(() => expect(blob).toBeDefined());
    expect(source.picture).not.toHaveBeenCalled();
    expect(fileName).toMatch(
      new RegExp(`^landschaft-scenario-erp-2027-\\d{4}-\\d{2}-\\d{2}\\.${format}$`, "u"),
    );
    if (blob === undefined) throw new Error("No table file");
    const tableBlob = blob;
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) resolve(new Uint8Array(reader.result));
        else reject(new Error("Not bytes"));
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(tableBlob);
    });
    if (format === "csv") {
      expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      expect(strFromU8(bytes.slice(3))).toBe("Name\r\n'=HYPERLINK(unsafe)\r\n");
    } else {
      const zip = unzipSync(bytes);
      const sheet = strFromU8(zip["xl/worksheets/sheet1.xml"] ?? new Uint8Array());
      expect(sheet).toContain("=HYPERLINK(unsafe)");
      expect(sheet).not.toMatch(/<f(?:\s|>)/u);
      expect((sheet.match(/<row /gu) ?? []).length).toBe(2);
      expect(Object.keys(zip).some((path) => path.includes("external"))).toBe(false);
      const workbook = strFromU8(zip["xl/workbook.xml"] ?? new Uint8Array());
      expect(workbook).toContain('<sheet name="Landschaft"');
    }
  },
);

test("the sheet name is the localized view title within Excel's rule", () => {
  expect(sheetName("Prozesse × Systeme")).toBe("Prozesse × Systeme");
  expect(sheetName("Auftrag [O2C] · Ablauf: Pfad?")).toBe("Auftrag O2C · Ablauf Pfad");
  expect(sheetName("Stammdaten-Matrix für alle Werke und Bereiche")).toHaveLength(31);
  expect(sheetName("/*?")).toBe("C4visual");
});

test("the sheet name neither begins nor ends with an apostrophe and is never Excel's reserved name", () => {
  expect(sheetName("Stammdaten · Kunden 'A'")).toBe("Stammdaten · Kunden 'A");
  expect(sheetName("'Altlasten' im Lager")).toBe("Altlasten' im Lager");
  expect(sheetName("Müller's Werk")).toBe("Müller's Werk");
  // The cut to 31 characters ends on the apostrophe, and removing it leaves a space at the end.
  expect(sheetName(`Stammdaten · ${"x".repeat(16)} 'A' und B`)).toBe(
    `Stammdaten · ${"x".repeat(16)}`,
  );
  expect(sheetName(`${"x".repeat(30)}'s`)).toBe("x".repeat(30));
  expect(sheetName("' 'a' '")).toBe("a");
  expect(sheetName("'''")).toBe("C4visual");
  expect(sheetName("' '")).toBe("C4visual");
  expect(sheetName("History")).toBe("History_");
  expect(sheetName("'history'")).toBe("history_");
  expect(sheetName("History · Kunde")).toBe("History · Kunde");
});

test("an explicit diagram choice remains available while its selected picture is pending, without silently falling back", async () => {
  const change = vi.fn();
  render(
    <I18nextProvider i18n={createI18n("en")}>
      <ExportMenu
        compiled={await exampleCompiled()}
        currentRef="main"
        title="Flow"
        fileName="flow"
        source={undefined}
        choice={{
          value: "flow",
          onChange: change,
          options: [
            { value: "flow", label: "Flow" },
            { value: "path", label: "System path" },
          ],
        }}
      />
    </I18nextProvider>,
  );
  expect(screen.getByRole("button", { name: "Export" }).hasAttribute("disabled")).toBe(false);
  await open("en");
  expect(screen.getByRole("group", { name: "Diagram" })).toBeDefined();
  for (const label of ["SVG (.svg)", "PNG (2×)", "PDF (Print…)"])
    expect(screen.getByRole("menuitem", { name: label }).hasAttribute("data-disabled")).toBe(true);
  fireEvent.click(screen.getByRole("menuitemradio", { name: "System path" }));
  expect(change).toHaveBeenCalledExactlyOnceWith("path");
});

test("the selected export theme receives only that theme's existing configured accent", async () => {
  const source = { picture: vi.fn(() => picture) };
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => "blob:branded";
      static override revokeObjectURL = vi.fn();
    },
  );
  const accent = { light: { accent: "#71522d" }, dark: { accent: "#e3b485" } };
  render(
    <I18nextProvider i18n={createI18n("en")}>
      <BrandingValueProvider branding={{ ...DEFAULT_BRANDING, accent }}>
        <ExportMenu
          compiled={await exampleCompiled()}
          currentRef="main"
          title="Landscape"
          fileName="landscape"
          source={source}
        />
      </BrandingValueProvider>
    </I18nextProvider>,
  );
  await open("en");
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }));
  await open("en");
  fireEvent.click(screen.getByRole("menuitem", { name: "SVG (.svg)" }));
  await waitFor(() =>
    expect(source.picture).toHaveBeenCalledExactlyOnceWith(expect.any(Object), "dark", accent.dark),
  );
});

test("a keyboard export keeps its return focus during an async picture and refuses duplicate work", async () => {
  let finish: ((value: typeof picture) => void) | undefined;
  const source = {
    picture: vi.fn(
      () =>
        new Promise<typeof picture>((resolve) => {
          finish = resolve;
        }),
    ),
  };
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => "blob:pending";
      static override revokeObjectURL = vi.fn();
    },
  );
  await show("en", source);
  const user = userEvent.setup();
  const button = screen.getByRole("button", { name: "Export" });
  button.focus();
  await user.keyboard("{Enter}");
  const svg = await screen.findByRole("menuitem", { name: "SVG (.svg)" });
  svg.focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("status");
  await waitFor(() => expect(document.activeElement).toBe(button));
  await user.keyboard("{Enter}");
  const pendingSvg = await screen.findByRole("menuitem", { name: "SVG (.svg)" });
  expect(pendingSvg.hasAttribute("data-disabled")).toBe(true);
  expect(source.picture).toHaveBeenCalledTimes(1);
  await act(async () => finish?.(picture));
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});
