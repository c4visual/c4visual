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
/** More documents with the word in their names than „Anleitungen“ asks for, and one with it in its text only. */
const MANY = Array.from({ length: 35 }, (_, index) => `w${index}`);
const manyFiles = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  ["catalog/catalog.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {\n${[
      ...MANY.map((id) => [id, `Wareneingang ${id}`]),
      ["ordnung", "Hausordnung"],
    ]
      .map(
        ([id, name]) =>
          `  document ${id} "${name}" { kind work_instruction  url "https://dms.example/${id}" }\n`,
      )
      .join("")}}\n`,
  ],
]);
const many = {
  result: await compile(manyFiles, []),
  files: manyFiles,
  commit: workspace.commit,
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
  answer: object | "error" | ((body: DocumentSearchRequest) => object) = answerOf([
    EINGANG,
    FEHLER,
  ]),
  held = false,
  { states, shown = workspace }: { states?: object[]; shown?: typeof workspace } = {},
) {
  const asked: DocumentSearchRequest[] = [];
  let release = () => {};
  const gate = held ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
  const app = await renderApp({
    url,
    session: session({ role: "viewer" }),
    workspace: shown,
    routes: async ({ method, url: path, body }) => {
      if (states !== undefined && path.endsWith("/documents/states"))
        return json(200, { commit: shown.commit, documents: states });
      if (method !== ROUTES.searchDocuments.method || !path.endsWith("/documents/search"))
        return undefined;
      expect(path).toBe("/api/v1/refs/main/documents/search");
      asked.push(body as DocumentSearchRequest);
      await gate;
      if (answer === "error") return apiErrorResponse(503, "service_unavailable");
      return json(200, typeof answer === "function" ? answer(asked.at(-1) as never) : answer);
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
    expect(asked).toEqual([
      { query: "Wareneingang", limit: 30, without: ["document:lager.eingang"] },
    ]);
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

  test("with a role only what it performs is searched, and the guides to systems", async () => {
    const { user, asked } = await open("/r/main/instructions?role=role%3Alager.lagerist");
    await pasteInto(user, await field(), "Wareneingang");
    await more();
    // Not the instruction of the department Einkauf, which no role performs.
    expect(asked.map(({ documents }) => documents?.toSorted())).toEqual([
      ["document:lager.eingang", "document:lager.probe", "document:stoerungen"],
    ]);
  });

  test("with a state only the texts that stand so are searched, with a department as well only its own", async () => {
    const states = [
      { document: "document:lager.eingang", state: "approved", changed: false },
      { document: "document:lager.probe", state: "approved", changed: true },
      { document: "document:einkauf.ordnung", state: "taken-over", changed: true },
      { document: "document:stoerungen", state: "approved", changed: true },
    ];
    const answer = answerOf([FEHLER]);
    const first = await open("/r/main/instructions?state=changed", answer, false, { states });
    await pasteInto(first.user, await field(), "Wareneingang");
    await more("Treffer");
    expect(first.asked.map(({ documents }) => documents?.toSorted())).toEqual([
      ["document:einkauf.ordnung", "document:lager.probe", "document:stoerungen"],
    ]);
    first.unmount();
    const second = await open(
      "/r/main/instructions?state=changed&department=org%3Alager",
      answer,
      false,
      { states },
    );
    await pasteInto(second.user, await field(), "Wareneingang");
    await more("Treffer");
    expect(second.asked.map(({ documents }) => documents?.toSorted())).toEqual([
      ["document:lager.probe", "document:stoerungen"],
    ]);
  });

  test("an approval that came with the demo company says so wherever a list names a department", async () => {
    const states = [
      { document: "document:lager.eingang", state: "approved", changed: false, demo: true },
      { document: "document:stoerungen", state: "approved", changed: false },
    ];
    const marks = () =>
      [...document.querySelectorAll("[data-approval-mark]")].map(({ textContent }) => textContent);
    const both = answerOf([EINGANG, FEHLER]);
    const demo = "Gilt in Ihrem UnternehmenFreigegeben von Lager (Beispielunternehmen)";
    const { user } = await open("/r/main/instructions", both, false, { states });
    // By its name on the list, and among the hits.
    await pasteInto(user, await field(), "Wareneingang");
    await waitFor(() =>
      expect(new Set(marks())).toEqual(
        new Set([demo, "Gilt in Ihrem UnternehmenFreigegeben von der IT"]),
      ),
    );
    await user.clear(await field());
    await waitFor(() => expect(marks()).toEqual([]));
    // In the palette.
    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("combobox"));
    // A word of the texts: by its name a document stands further up in the palette.
    await user.paste("ORA-00942");
    await waitFor(() => expect(marks()).toContain(demo));
  });

  test("another list asks again, and what was found stays until the answer is there", async () => {
    const { user, asked } = await open("/r/main/instructions", ({ without }) =>
      answerOf(without === undefined ? [EINGANG, FEHLER] : [FEHLER]),
    );
    await pasteInto(user, await field(), "Wareneingang");
    const region = await more();
    await user.click(screen.getByRole("button", { name: /Testfälle/ }));
    // The same element all the time.
    expect(region.isConnected).toBe(true);
    await waitFor(() => expect(asked).toHaveLength(2));
    await waitFor(() =>
      expect([...region.querySelectorAll("li a")].map((link) => link.textContent)).toContain(
        "Wareneingang",
      ),
    );
    // No name on that list has the word, so nothing is left out.
    expect(asked[1]).not.toHaveProperty("without");
  });

  test("more names than the limit take no place from a document that has the word in its text", async () => {
    // As the server: names first, without those shown already, then the cut.
    const ranked: Hit[] = [
      ...MANY.map((id) => ({
        document: `document:lager.${id}` as const,
        name: [{ text: `Wareneingang ${id}`, found: true }],
        inName: true,
        passage: null,
      })),
      {
        document: "document:lager.ordnung",
        name: plain("Hausordnung"),
        inName: false,
        passage: [{ text: "Wareneingang", found: true }],
      },
    ];
    const answer = ({ without, limit }: DocumentSearchRequest) => {
      const hits = ranked.filter(({ document }) => without?.includes(document) !== true);
      return answerOf(hits.slice(0, limit), { total: hits.length });
    };
    const { user } = await open("/r/main/instructions", answer, false, { shown: many });
    await pasteInto(user, await field(), "Wareneingang");
    const region = await more();
    expect(
      within(region)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Hausordnung"]);
    expect(screen.getByRole("status").textContent).toBe("35 Dokumente · 1 weiterer Treffer");
    // Everything found is listed, so nothing is said about the best of them.
    expect(region.textContent).not.toContain("die besten");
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
