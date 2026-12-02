// The dbt download in the „Exportieren“ menu: Expert mode only, the
// open ref's DWH systems as radio items and „dbt-Datei (_c4visual.yml)“, built in the browser from
// the compiled model, byte for byte `packages/context-pack`'s `exportDbt` for the open commit, the
// chosen system and the UI language: the bytes `c4visual export dbt --system <id>` writes for that
// ref and language (apps/cli/test/export-dbt.test.ts).
import type { Session } from "@c4visual/api-contract";
import { exportDbt } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { dbtTargets } from "../src/features/export/dbt-targets";
import { ExportMenu } from "../src/features/export/export-menu";
import type { Compiled } from "../src/features/views/compiled";
import { createI18n } from "../src/i18n";
import { userPreferencesQuery } from "../src/preferences/audience";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { session } from "./helpers";

const compiled = await exampleCompiled();
const picture = { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', width: 1, height: 1 };

// The example with a second DWH system of its own (no container), loading from the ERP.
const SECOND_DWH = `system lager_bi "Lager-Auswertung" {
}

schema lager_mart "mart" {
  system lager_bi
  dialect tsql
  table umsatz "UMSATZ" {
    holds rechnung
    loadsFrom erp_dbo.rechnungskopf
    dbt "lager_umsatz"
  }
}
`;
const twoTargets: Compiled = await compile(
  new Map([...EXAMPLE_FILES, ["catalog/schemas/lager.c4v", SECOND_DWH]]),
).then((result) => ({ ...compiled, model: result.model, diagnostics: result.diagnostics }));

// The example without its schemas: no table, so no DWH system.
const withoutDwh: Compiled = await compile(
  new Map([...EXAMPLE_FILES].filter(([path]) => !path.startsWith("catalog/schemas/"))),
).then((result) => ({ ...compiled, model: result.model, diagnostics: result.diagnostics }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The menu for a user of `role`, whose audience is that role's default (Expert for an expert). */
function show(role: Session["role"], locale: "de" | "en", shown: Compiled = compiled) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  const user = session({ role, user: { id: `u-${role}-${locale}`, displayName: "Dana" } });
  client.setQueryData(["session"], user);
  client.setQueryData(userPreferencesQuery(user.user.id).queryKey, {});
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={createI18n(locale)}>
        <AudienceProvider>
          <ExportMenu
            compiled={shown}
            currentRef="scenario/erp-2027"
            title="Landschaft"
            fileName="landschaft"
            source={{ picture: () => picture }}
          />
        </AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

async function open(locale: "de" | "en") {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: locale === "de" ? "Exportieren" : "Export" }),
    { button: 0, ctrlKey: false },
  );
  await screen.findByRole("menu");
}

function text(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/** Captures the downloads: the file name and the blob. */
function captureDownloads(): { readonly files: { name: string; blob: Blob }[] } {
  const files: { name: string; blob: Blob }[] = [];
  let pending: Blob | undefined;
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = (blob: Blob) => {
        pending = blob;
        return "blob:dbt";
      };
      static override revokeObjectURL = vi.fn();
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    if (pending !== undefined) files.push({ name: this.download, blob: pending });
    pending = undefined;
  });
  return { files };
}

describe("the targets", () => {
  test("the DWH systems by key, named „System › Container“ when their tables share one", () => {
    expect(dbtTargets(compiled.model)).toEqual([
      { key: "element:erp", label: "ERP › ERP-Datenbank" },
    ]);
    expect(dbtTargets(twoTargets.model)).toEqual([
      { key: "element:erp", label: "ERP › ERP-Datenbank" },
      { key: "element:lager_bi", label: "Lager-Auswertung" },
    ]);
  });
});

test.each([
  ["de", "dbt für das DWH-System", "dbt-Datei (_c4visual.yml)"],
  ["en", "dbt for the DWH system", "dbt file (_c4visual.yml)"],
] as const)(
  "%s: Expert mode downloads the dbt file of the chosen system, the package's bytes for the open commit",
  async (locale, label, item) => {
    const { files } = captureDownloads();
    show("expert", locale, twoTargets);
    await open(locale);
    expect(screen.getByText(label)).toBeDefined();
    const group = screen.getByRole("group", { name: label });
    const choices = screen.getAllByRole("menuitemradio").filter((choice) => group.contains(choice));
    expect(choices.map((choice) => choice.textContent)).toEqual([
      "ERP › ERP-Datenbank",
      "Lager-Auswertung",
    ]);
    expect(choices.map((choice) => choice.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    // The first system by default.
    fireEvent.click(screen.getByRole("menuitem", { name: item }));
    await waitFor(() => expect(files).toHaveLength(1));
    // Another system, then its file.
    await open(locale);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Lager-Auswertung" }));
    await open(locale);
    expect(
      screen.getByRole("menuitemradio", { name: "Lager-Auswertung" }).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: item }));
    await waitFor(() => expect(files).toHaveLength(2));
    const [erp, lager] = files;
    for (const [file, system] of [
      [erp, "element:erp"],
      [lager, "element:lager_bi"],
    ] as const) {
      expect(file?.name).toBe("_c4visual.yml");
      expect(file?.blob.type).toBe("application/yaml;charset=utf-8");
      expect(await text(file?.blob ?? new Blob())).toBe(
        exportDbt(twoTargets.model, { system, locale, commit: EXAMPLE_COMMIT }),
      );
    }
  },
);

test.each(["viewer", "keyuser"] as const)("%s's mode offers no dbt file", async (role) => {
  show(role, "en");
  await open("en");
  expect(screen.queryByText("dbt for the DWH system")).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "dbt file (_c4visual.yml)" })).toBeNull();
});

test("a ref without a DWH system shows no dbt section", async () => {
  show("expert", "en", withoutDwh);
  await open("en");
  expect(screen.getByText("AI context pack")).toBeDefined();
  expect(screen.queryByText("dbt for the DWH system")).toBeNull();
});

test("a failed dbt download shows the file's own error", async () => {
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => {
        throw new Error("no blob");
      };
      static override revokeObjectURL = vi.fn();
    },
  );
  show("expert", "en");
  await open("en");
  fireEvent.click(screen.getByRole("menuitem", { name: "dbt file (_c4visual.yml)" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("The dbt file could not be created. Please try again.");
});
