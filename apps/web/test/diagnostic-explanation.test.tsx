// The explanation of a finding outside of „Diagnosen“ (#739): in every place that shows a finding its name opens
// the same explanation below it.
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { renderApp, session } from "./helpers";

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
    const explanation = await screen.findByRole("complementary", { name: NAME });
    expect(within(explanation).getByText("So beheben Sie es")).toBeTruthy();
    // Only Experts read codes.
    expect(/C4V-PR-003/.test(explanation.textContent ?? "")).toBe(role === "expert");
    // Its severity says once what it means for saving.
    expect(explanation.textContent).toContain("Hält nichts auf");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("complementary", { name: NAME })).toBeNull());
    expect(document.activeElement).toBe(button);
  });
});
