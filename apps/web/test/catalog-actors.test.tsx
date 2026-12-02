// "Architektur" on the demo company: external actors stand in their own catalog group
// „Externe Akteure“, right after „Systeme“, not among the systems.
import { compile } from "@c4visual/engine";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { renderApp } from "./helpers";

const PREFIX = "../../../examples/demo-company/";

const raw = import.meta.glob<string>(
  [
    "../../../examples/demo-company/**/*.c4v",
    "../../../examples/demo-company/**/*.bpmn",
    "../../../examples/demo-company/c4visual.json",
  ],
  { query: "?raw", import: "default", eager: true },
);

const DEMO_FILES: ReadonlyMap<string, string> = new Map(
  Object.entries(raw)
    .map(([path, content]) => [path.slice(PREFIX.length), content] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
);

// Compiled once while this file loads, so no test spends its timeout on it.
const demo = await compile(DEMO_FILES);

describe("the demo company's catalog tree", () => {
  test("„Systeme 39“ and „Externe Akteure 8“, Bewerber/in among the actors", async () => {
    const { user } = await renderApp({
      url: "/r/main/e",
      workspace: { result: demo, files: DEMO_FILES, commit: "2".repeat(40) },
    });
    const tree = await screen.findByRole("complementary", { name: "Katalog" });
    const buttons = within(tree)
      .getAllByRole("button")
      .map((button) => button.textContent);
    // Right after „Systeme“, in the tree's order.
    expect(buttons.slice(1, 3)).toEqual(["▾Systeme 39", "▸Externe Akteure 8"]);
    const systems = within(tree).getByRole("button", { name: "Systeme 39" });
    const systemList = document.getElementById(systems.getAttribute("aria-controls") ?? "");
    if (systemList === null) throw new Error("no list of Systeme");
    expect(within(systemList).queryByRole("link", { name: "Bewerber/in" })).toBeNull();
    expect(within(systemList).getByRole("link", { name: "Bewerbermanagement" })).toBeTruthy();

    const actors = within(tree).getByRole("button", { name: "Externe Akteure 8" });
    await user.click(actors);
    expect(actors.getAttribute("aria-expanded")).toBe("true");
    const actorList = document.getElementById(actors.getAttribute("aria-controls") ?? "");
    if (actorList === null) throw new Error("no list of Externe Akteure");
    expect(within(actorList).getAllByRole("link")).toHaveLength(8);
    expect(within(actorList).getByRole("link", { name: "Bewerber/in" }).getAttribute("href")).toBe(
      "/r/main/e/element%3Abewerber",
    );
  });
});
