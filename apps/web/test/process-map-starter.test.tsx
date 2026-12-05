// The empty process map's "Order-to-Cash als Vorlage übernehmen" (#234): an Expert on a workspace
// without a value stream gets the button; its dialog lists the eight stages and previews the one
// `addValueStream` operation on the guided forms' write path. A KeyUser reads the explanation only.
import { compile } from "@c4visual/engine";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { type ApiRequest, renderApp, session } from "./helpers";

const FILES = new Map([
  ["c4visual.json", '{\n  "dslVersion": "0",\n  "defaultLocale": "de"\n}\n'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [
    "departments/vertrieb/vertrieb.c4v",
    'department vertrieb "Vertrieb" {\n  process auftrag "Auftrag erfassen" {\n    step erfassen "Erfassen"\n  }\n}\n',
  ],
]);

async function workspace() {
  return {
    result: await compile(FILES),
    files: FILES,
    commit: "2222222222222222222222222222222222222222",
  };
}

const ACTION = "Order-to-Cash als Vorlage übernehmen";

describe("the empty process map's starter value stream", () => {
  test("an Expert opens it: the stages and the one operation previewed", async () => {
    const previews: unknown[] = [];
    const routes = (request: ApiRequest) => {
      if (request.method === "POST" && request.url.endsWith("/edits/preview"))
        previews.push(request.body);
      return undefined;
    };
    const { user } = await renderApp({
      url: "/r/main/process",
      workspace: await workspace(),
      session: session({ role: "expert" }),
      routes,
    });
    await user.click(await screen.findByRole("button", { name: ACTION }));
    const dialog = screen.getByRole("dialog", { name: "Wertstrom Order-to-Cash übernehmen?" });
    const stages = within(dialog)
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(stages).toEqual([
      "Anfrage",
      "Angebot",
      "Auftrag",
      "Planung",
      "Fertigung",
      "Versand",
      "Faktura",
      "Zahlung",
    ]);
    expect(within(dialog).getByRole("button", { name: "Speichern" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Als Vorschlag speichern" })).toBeTruthy();
    await waitFor(() => expect(previews.length).toBeGreaterThan(0));
    expect(previews.at(-1)).toEqual({
      operations: [
        {
          op: "addValueStream",
          id: "order_to_cash",
          name: "Order-to-Cash",
          stages: [
            { id: "anfrage", name: "Anfrage" },
            { id: "angebot", name: "Angebot" },
            { id: "auftrag", name: "Auftrag" },
            { id: "planung", name: "Planung" },
            { id: "fertigung", name: "Fertigung" },
            { id: "versand", name: "Versand" },
            { id: "faktura", name: "Faktura" },
            { id: "zahlung", name: "Zahlung" },
          ],
        },
      ],
    });
  });

  test("a KeyUser reads the explanation, without the button", async () => {
    await renderApp({
      url: "/r/main/process",
      workspace: await workspace(),
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
    });
    expect(await screen.findByText(/Noch kein Wertstrom/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: ACTION })).toBeNull();
  });
});
