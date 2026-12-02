// The AI context pack in the „Exportieren“ menu: Expert mode only, built in the browser
// from the compiled model, byte for byte `packages/context-pack`'s text for the open commit.
import type { Session } from "@c4visual/api-contract";
import { contextPack, contextPackJson, contextPackMarkdown } from "@c4visual/context-pack";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { ExportMenu } from "../src/features/export/export-menu";
import { createI18n } from "../src/i18n";
import { userPreferencesQuery } from "../src/preferences/audience";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { exampleCompiled } from "./example";
import { session } from "./helpers";

const compiled = await exampleCompiled();
const picture = { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', width: 1, height: 1 };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The menu for a user of `role`, whose audience is that role's default (Expert for an expert). */
function show(role: Session["role"], locale: "de" | "en") {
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
            compiled={compiled}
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

/** Captures the next download: the file name and the blob. */
function captureDownloads(): { readonly files: { name: string; blob: Blob }[] } {
  const files: { name: string; blob: Blob }[] = [];
  let pending: Blob | undefined;
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = (blob: Blob) => {
        pending = blob;
        return "blob:pack";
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

test.each([
  ["de", "KI-Kontextpaket", "kontextpaket"],
  ["en", "AI context pack", "context-pack"],
] as const)(
  "%s: Expert mode downloads the pack in both formats, the package's bytes for the open commit",
  async (locale, label, stem) => {
    const { files } = captureDownloads();
    show("expert", locale);
    await open(locale);
    expect(screen.getByText(label)).toBeDefined();
    fireEvent.click(screen.getByRole("menuitem", { name: "Markdown (.md)" }));
    await waitFor(() => expect(files).toHaveLength(1));
    await open(locale);
    fireEvent.click(screen.getByRole("menuitem", { name: "JSON (.json)" }));
    await waitFor(() => expect(files).toHaveLength(2));
    const pack = contextPack(compiled.model, { locale, commit: compiled.commit });
    const [markdown, json] = files;
    expect(markdown?.name).toMatch(
      new RegExp(`^${stem}-scenario-erp-2027-\\d{4}-\\d{2}-\\d{2}\\.md$`, "u"),
    );
    expect(markdown?.blob.type).toBe("text/markdown;charset=utf-8");
    expect(await text(markdown?.blob ?? new Blob())).toBe(contextPackMarkdown(pack));
    expect(json?.name).toMatch(
      new RegExp(`^${stem}-scenario-erp-2027-\\d{4}-\\d{2}-\\d{2}\\.json$`, "u"),
    );
    expect(json?.blob.type).toBe("application/json;charset=utf-8");
    expect(await text(json?.blob ?? new Blob())).toBe(contextPackJson(pack));
  },
);

test.each(["viewer", "keyuser"] as const)("%s's mode offers no context pack", async (role) => {
  show(role, "en");
  await open("en");
  expect(screen.queryByText("AI context pack")).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Markdown (.md)" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "JSON (.json)" })).toBeNull();
  expect(screen.getAllByRole("menuitem")).toHaveLength(3);
});

test("a failed pack download shows the pack's own error, not the picture advice", async () => {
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
  fireEvent.click(screen.getByRole("menuitem", { name: "Markdown (.md)" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("The AI context pack could not be created. Please try again.");
  expect(alert.textContent).not.toContain("SVG");
});
