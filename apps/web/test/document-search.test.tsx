// What the server finds in the texts of documents (#566) on „Anleitungen“ and in the command palette: below what the
// browser finds at once, never listed twice, with the words in the request's body only.
import {
  type DocumentSearchRequest,
  type DocumentSearchResponse,
  ROUTES,
} from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import { apiErrorResponse, json, pasteInto, renderApp, session } from "./helpers";

const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  [
    "catalog/catalog.c4v",
    `company muster "Muster GmbH" {
}
system erp "ERP" {
  category erp
}
document stoerungen "Bekannte Fehler" { kind system_guide  file "fehler.md"  describes erp }
`,
  ],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  role lagerist "Lagerist/in"
  process annehmen "Ware annehmen" {
    step buchen "Wareneingang buchen" { role lagerist  system erp }
  }
  document eingang "Wareneingang" { kind work_instruction  file "eingang.md"  describes annehmen step "buchen" }
  document probe "Probelauf" { kind test_case  file "probe.md"  describes annehmen }
}
department einkauf "Einkauf" {
  document ordnung "Hausordnung" { kind work_instruction  file "../lager/eingang.md" }
}
`,
  ],
]);
const TEXTS = ["catalog/fehler.md", "departments/lager/eingang.md", "departments/lager/probe.md"];
const result = await compile(
  files,
  TEXTS.map((path) => documentFileOf(path, `${path}\n`)),
);
const workspace = { result, files, commit: "1".repeat(40) };

type Hit = DocumentSearchResponse["hits"][number];
const plain = (text: string) => [{ text, found: false }];
const EINGANG: Hit = {
  document: "document:lager.eingang",
  name: [{ text: "Wareneingang", found: true }],
  inName: true,
  passage: plain("Den Wareneingang buchen."),
};
const FEHLER: Hit = {
  document: "document:stoerungen",
  name: plain("Bekannte Fehler"),
  inName: false,
  passage: [
    { text: "Beim ", found: false },
    { text: "Wareneingang", found: true },
    { text: " kommt ORA-00942.", found: false },
  ],
};
const answerOf = (hits: Hit[], more: Partial<DocumentSearchResponse> = {}) => ({
  commit: workspace.commit,
  hits,
  total: hits.length,
  everyWord: true,
  ...more,
});

/** The app with a server that finds `answer`; `asked` holds the bodies it got, `release` lets it answer. */
async function open(
  url: string,
  answer: object | "error" = answerOf([EINGANG, FEHLER]),
  held = false,
) {
  const asked: DocumentSearchRequest[] = [];
  let release = () => {};
  const gate = held ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
  const app = await renderApp({
    url,
    session: session({ role: "viewer" }),
    workspace,
    routes: async ({ method, url: path, body }) => {
      if (method !== ROUTES.searchDocuments.method || !path.endsWith("/documents/search"))
        return undefined;
      expect(path).toBe("/api/v1/refs/main/documents/search");
      asked.push(body as DocumentSearchRequest);
      await gate;
      return answer === "error" ? apiErrorResponse(500, "internal_error") : json(200, answer);
    },
  });
  return { ...app, asked, release };
}

beforeEach(() => localStorage.clear());

describe("„Anleitungen“", () => {
  const field = () => screen.findByRole("searchbox", { name: /Wort im Text/ });
  const more = (name = "Weitere Treffer") => screen.findByRole("region", { name });

  test("lists below the names what only a text or another list has, with passage and place", async () => {
    const { user, asked, router } = await open("/r/main/instructions");
    await pasteInto(user, await field(), "Wareneingang");
    const region = await more();
    const links = within(region).getAllByRole("link");
    // „Wareneingang“ stands above already, by its name.
    expect(links.map((link) => link.textContent)).toEqual(["Bekannte Fehler"]);
    expect(within(region).getByText("Systemanleitung · ERP")).toBeDefined();
    expect(region.querySelector("p mark")?.textContent).toBe("Wareneingang");
    expect(region.textContent).toContain("Beim Wareneingang kommt ORA-00942.");
    expect(screen.getByRole("status").textContent).toBe("1 Dokument · 1 weiterer Treffer");
    expect(asked).toEqual([{ query: "Wareneingang", limit: 30 }]);
    // „Zurück“ from the document finds the words again.
    await user.click(links[0] as HTMLElement);
    await screen.findByRole("heading", { level: 1, name: /Bekannte Fehler/ });
    router.history.back();
    expect(((await field()) as HTMLInputElement).value).toBe("Wareneingang");
  });

  test("with a department only its documents and the guides to systems are searched", async () => {
    const { user, asked } = await open("/r/main/instructions?department=org%3Alager");
    await pasteInto(user, await field(), "Wareneingang");
    await more();
    expect(asked[0]?.documents?.toSorted()).toEqual([
      "document:lager.eingang",
      "document:lager.probe",
      "document:stoerungen",
    ]);
  });

  test("says that it searches, that no text has all words, and that more were found", async () => {
    const answer = answerOf([FEHLER], { everyWord: false, total: 40 });
    const { user, release } = await open("/r/main/instructions", answer, true);
    await pasteInto(user, await field(), "xyz Wareneingang");
    expect(screen.getByRole("status").textContent).toContain("Texte werden durchsucht …");
    expect(screen.queryByText(/Kein Dokument passt/)).toBeNull();
    release();
    const region = await more("Treffer");
    expect(screen.getByRole("status").textContent).toBe("1 Treffer");
    expect(region.textContent).toContain("Kein Dokument enthält alle Wörter.");
    expect(region.textContent).toContain("die besten 1 von 40 Treffern");
  });

  test("a failed search leaves the list, one letter asks nobody", async () => {
    const { user, asked } = await open("/r/main/instructions", "error");
    await pasteInto(user, await field(), "W");
    expect(screen.getByRole("status").textContent).toBe("1 Dokument");
    await pasteInto(user, await field(), "are");
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "1 Dokument · Die Texte konnten nicht durchsucht werden",
      ),
    );
    expect(asked).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Wareneingang" })).toBeDefined();
  });
});

describe("the command palette", () => {
  const options = () =>
    within(screen.getByRole("dialog"))
      .getAllByRole("option")
      .map((option) => option.querySelector("b")?.textContent ?? option.textContent);

  test("shows the other results before the server answers, and the texts below them", async () => {
    const { user, release, router } = await open("/r/main/landscape", undefined, true);
    await user.keyboard("{Control>}k{/Control}");
    await user.paste("wareneingang");
    const before = options();
    const selected = () =>
      screen.getAllByRole("option").find((one) => one.getAttribute("aria-selected") === "true")
        ?.textContent;
    const highlighted = selected();
    expect(before[0]).toBe("Wareneingang");
    release();
    const group = await screen.findByRole("group", { name: "In Anleitungen" });
    expect(options()).toEqual([...before, "Bekannte Fehler"]);
    expect(within(group).getByText("Systemanleitung · ERP")).toBeDefined();
    // The highlight stays where it was, so Enter opens what it did before.
    expect(selected()).toBe(highlighted);
    await user.click(within(group).getByRole("option", { name: /Bekannte Fehler/ }));
    await screen.findByRole("heading", { level: 1, name: /Bekannte Fehler/ });
    expect(router.state.location.href).not.toContain("wareneingang");
  });

  test("a word only a text has: it still searches, then the hit is chosen; many lead to „Anleitungen“", async () => {
    const answer = answerOf([FEHLER], { total: 9 });
    const { user, release, router } = await open("/r/main/landscape", answer, true);
    await user.keyboard("{Control>}k{/Control}");
    await user.paste("ORA-00942");
    expect(await screen.findByText("Texte werden durchsucht …")).toBeDefined();
    expect(screen.queryByText("Keine Treffer")).toBeNull();
    release();
    await screen.findByRole("group", { name: "In Anleitungen" });
    expect(options()).toEqual(["Bekannte Fehler", "Alle Treffer unter „Anleitungen“ zeigen"]);
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");
    await user.click(screen.getByRole("option", { name: /Alle Treffer/ }));
    const field = await screen.findByRole<HTMLInputElement>("searchbox", { name: /Wort im Text/ });
    expect(field.value).toBe("ORA-00942");
    expect(router.state.location.href).toBe("/r/main/instructions");
  });

  test("nothing found reads „Keine Treffer“", async () => {
    const { user } = await open("/r/main/landscape", answerOf([]));
    await user.keyboard("{Control>}k{/Control}");
    await user.paste("quantenphysik");
    expect(await screen.findByText("Keine Treffer")).toBeDefined();
  });
});
