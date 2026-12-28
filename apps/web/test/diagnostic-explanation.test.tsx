// The explanation of a finding outside of „Diagnosen“ (#739): in every place that shows a finding its name opens
// the same explanation below it.
import type { Diagnostic } from "@c4visual/model";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import { DeltaTable } from "../src/features/diagnostics/delta-table";
import { diagnosticLabels } from "../src/features/diagnostics/render";
import { createI18n } from "../src/i18n";
import { createQueryClient } from "../src/lib/query-client";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { mockApi, renderApp, session } from "./helpers";
import { MEDIENBRUCH, MODEL, REF_ERROR } from "./review-fixtures";

const NAME = "Medienbruch: Daten von Hand übergeben";

async function open(url: string, role: "keyuser" | "expert") {
  return renderApp({
    url,
    session: session({ role, departments: role === "keyuser" ? ["org:vertrieb"] : [] }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
  });
}

describe("a finding's name opens its explanation", () => {
  test.each([
    ["Mein Bereich", "/r/main/my-area?department=org%3Avertrieb", "keyuser"],
    ["the page of an element", "/r/main/e/process%3Ao2c", "expert"],
    ["a step of the process page", "/r/main/process/o2c?step=Task_Auftrag", "expert"],
    ["linking a step", "/r/main/process/o2c/edit?task=Task_Auftrag", "expert"],
  ] as const)("in %s", async (_place, url, role) => {
    const { user } = await open(url, role);
    const [button] = await screen.findAllByRole("button", { name: `${NAME} Erklärung` });
    await user.click(button as HTMLElement);
    const explanation = await screen.findByRole("region", { name: NAME });
    expect(within(explanation).getByText("So beheben Sie es")).toBeTruthy();
    // Only Experts read codes.
    expect(/C4V-PR-003/.test(explanation.textContent ?? "")).toBe(role === "expert");
    // Its severity says once what it means for saving.
    expect(explanation.textContent).toContain("Hält nichts auf");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("region", { name: NAME })).toBeNull());
    expect(document.activeElement).toBe(button);
  });
});

test("another step closes it for good, and Management mode shows none", async () => {
  const { user, router } = await open("/r/main/process/o2c?step=Task_Auftrag", "expert");
  const name = `${NAME} Erklärung`;
  const openIt = async () => {
    const [button] = await screen.findAllByRole("button", { name });
    await user.click(button as HTMLElement);
    await screen.findByRole("region", { name: NAME });
  };
  await openIt();
  const go = (step: string) => router.navigate({ to: ".", search: { step } } as never);
  await go("Task_Angebot");
  await waitFor(() => expect(screen.queryByRole("region", { name: NAME })).toBeNull());
  await go("Task_Auftrag");
  await screen.findAllByRole("button", { name });
  expect(screen.queryByRole("region", { name: NAME })).toBeNull();

  await openIt();
  await user.click(screen.getByRole("button", { name: "Management" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: NAME })).toBeNull());
});

// The editor compiles while one types: a finding comes, moves and goes under an open explanation.
test("a list that changes takes no focus and no typed text; the explanation moves with its finding", async () => {
  mockApi({ session: session({ role: "expert" }) });
  const client = createQueryClient();
  const i18n = createI18n("de");
  const labels = diagnosticLabels(MODEL, "expert");
  const page = (findings: readonly Diagnostic[]) => (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <AudienceProvider>
          <textarea aria-label="Editor" />
          <DeltaTable
            rows={findings.map((diagnostic) => ({ diagnostic, state: "introduced" }))}
            labels={{ before: labels, after: labels }}
          />
        </AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>
  );
  const view = render(page([MEDIENBRUCH]));
  const show = (findings: readonly Diagnostic[]) => act(async () => view.rerender(page(findings)));
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: `${NAME} Erklärung` }));
  const text = screen.getByLabelText<HTMLTextAreaElement>("Editor");
  await user.click(text);
  await user.keyboard("abc");

  await show([REF_ERROR, MEDIENBRUCH]);
  const explanation = screen.getByRole("region", { name: NAME });
  expect(explanation.closest("tr")?.previousElementSibling?.getAttribute("data-code")).toBe(
    MEDIENBRUCH.code,
  );
  await show([REF_ERROR]);
  expect(screen.queryByRole("region", { name: NAME })).toBeNull();
  // Back again: it stays closed.
  await show([MEDIENBRUCH]);
  expect(screen.queryByRole("region", { name: NAME })).toBeNull();
  await user.keyboard("def");
  expect(text.value).toBe("abcdef");
});
