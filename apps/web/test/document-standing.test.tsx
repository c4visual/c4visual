// The mark „Schritt seit der Freigabe geändert“ and the click „Gilt weiterhin“ (#571) on the document's page, on its
// printed sheet, in „Anleitungen“ with its filter, among the documents found and in the palette.
import type {
  Audience,
  DocumentApproval,
  DocumentChangeOriginsResponse,
  DocumentStanding,
  DocumentStatesResponse,
} from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { DOCUMENT_SEARCH_DELAY_MS } from "../src/features/documents/document-search";
import { seenStanding } from "../src/features/documents/seen-standing";
import { type ApiRequest, json, pasteInto, renderApp, session } from "./helpers";
import { macrotask } from "./settle";

const COMMIT = "4d2882ba4f8cc7f7c056a168adf69de1b942039c";
const KEY = "document:einkauf.bestellen";
const GUIDE = "document:stoerungen";
const texts = new Map([
  ["departments/einkauf/bestellen.md", "Maske öffnen.\n"],
  ["departments/einkauf/pruefen.md", "Prüfen.\n"],
  ["catalog/stoerungen.md", "Neu starten.\n"],
]);
const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  category erp\n}\n'],
  [
    "catalog/documents.c4v",
    'document stoerungen "Störungen" {\n  kind system_guide\n  file "stoerungen.md"\n  describes erp\n}\n',
  ],
  [
    "departments/einkauf/einkauf.c4v",
    `department einkauf "Einkauf" {
  process p2p "Purchase-to-Pay" {
    step bestellen "Bestellung anlegen" { system erp }
    step pruefen "Bestellung prüfen" { manual }
  }
  document bestellen "Bestellen im ERP" {
    kind work_instruction
    file "bestellen.md"
    describes p2p step "bestellen"
  }
  document pruefen "Bestellung prüfen" {
    kind work_instruction
    file "pruefen.md"
    describes p2p step "pruefen"
  }
  document extern "Einkaufsbedingungen" {
    kind work_instruction
    url "https://dms.example/a/1"
  }
}
`,
  ],
]);
const result = await compile(
  files,
  [...texts].map(([path, text]) => documentFileOf(path, text)),
);

const approval = (more: Partial<DocumentApproval> = {}): DocumentApproval => ({
  state: "approved",
  person: "Kai Keyuser",
  at: "2026-12-12T09:00:00.000Z",
  commit: COMMIT,
  channel: "rest",
  ...more,
});
type Changes = DocumentStanding["changes"];
const part = (more: Partial<Changes[number]["parts"][number]>) => ({
  step: "bestellen",
  name: "Bestellung anlegen",
  state: "changed" as const,
  facts: [],
  ...more,
});
const SYSTEM: Changes = [
  {
    target: "process:p2p",
    step: "bestellen",
    gone: false,
    parts: [
      part({
        facts: [
          {
            fact: "system",
            before: [{ fact: "system", key: "element:alt", name: "Altes ERP" }],
            after: [{ fact: "system", key: "element:erp", name: "ERP" }],
          },
          { fact: "manual", before: [{ fact: "manual" }], after: [] },
          {
            fact: "reads",
            before: [],
            after: [{ fact: "reads", key: "data:l", name: "Lieferant" }],
          },
        ],
      }),
    ],
  },
];

async function open(
  options: {
    url?: string;
    role?: "viewer" | "keyuser" | "expert";
    audience?: Audience;
    standing?: Partial<DocumentStanding>;
    approval?: DocumentApproval;
    origins?: DocumentChangeOriginsResponse["origins"];
    /** `"failed"`: the server cannot tell them; `"pending"`: not yet. */
    states?: DocumentStatesResponse["documents"] | "failed" | "pending";
    /** The answer to the click; the page then reads what `after` says. */
    confirm?: () => Response;
    after?: Partial<DocumentStanding>;
  } = {},
) {
  let clicked: unknown;
  const searched: unknown[] = [];
  const rendered = await renderApp({
    url: options.url ?? `/r/main/e/documents/${encodeURIComponent(KEY)}`,
    session: session({ role: options.role ?? "keyuser", departments: ["org:einkauf"] }),
    ...(options.audience === undefined ? {} : { preferences: { audience: options.audience } }),
    workspace: { result, files, commit: COMMIT, documents: texts },
    routes: async ({ url, body }: ApiRequest) => {
      const path = decodeURIComponent(url);
      if (path.endsWith("/documents/states")) {
        if (options.states === "pending") return new Promise<Response>(() => {});
        return options.states === "failed"
          ? json(500, { code: "internal_error", message: "" })
          : json(200, { commit: COMMIT, documents: options.states ?? [] });
      }
      if (path.endsWith("/documents/search")) {
        searched.push(body);
        const hit = { document: GUIDE, inName: false, passage: [{ text: "Neu", found: true }] };
        return json(200, {
          commit: COMMIT,
          total: 1,
          everyWord: true,
          hits: [{ ...hit, name: [{ text: "Störungen", found: false }] }],
        });
      }
      if (!path.includes("/documents/")) return undefined;
      if (path.endsWith("/versions")) {
        return json(200, { document: KEY, versions: [], complete: true });
      }
      if (path.endsWith("/changes")) {
        return json(200, { document: KEY, commit: COMMIT, origins: options.origins ?? [] });
      }
      if (path.endsWith("/confirmation")) {
        clicked = body;
        return options.confirm?.() ?? json(500, { code: "internal_error", message: "" });
      }
      return json(200, {
        document: KEY,
        commit: COMMIT,
        text: "Maske öffnen.\n",
        pictures: [],
        approval: options.approval ?? approval(),
        target: null,
        basis: [],
        standing: {
          changes: [],
          confirmation: null,
          comparable: true,
          noKeyUser: false,
          confirm: null,
          ...options.standing,
          ...(clicked === undefined ? {} : options.after),
        },
      });
    },
  });
  return { ...rendered, clicked: () => clicked, searched };
}
const standing = () => document.querySelector("[data-document-standing]") as HTMLElement;
/** Text of the page itself: the printed sheet has the same lines. */
const said = async (text: string | RegExp) => {
  await waitFor(() => expect(standing()).not.toBeNull());
  return within(standing()).findByText(text);
};
const note = () => said(/seit der (Freigabe|Übernahme) geändert/);
const lines = () => [...standing().querySelectorAll("li")].map((line) => line.textContent);

test("the mark names each change in plain words, and since when with the way there", async () => {
  await open({
    standing: { changes: SYSTEM },
    origins: [
      {
        target: "process:p2p",
        step: "bestellen",
        part: "bestellen",
        fact: "system",
        origin: { commit: "a".repeat(40), at: "2027-01-08T09:00:00.000Z", proposal: 12 },
      },
      {
        target: "process:p2p",
        step: "bestellen",
        part: "bestellen",
        fact: "manual",
        origin: { commit: "b".repeat(40), at: "2027-01-09T09:00:00.000Z", proposal: null },
      },
      { target: "process:p2p", step: "bestellen", part: "bestellen", fact: "reads", origin: null },
    ],
  });
  expect((await note()).textContent).toBe("Schritt seit der Freigabe geändert");
  await waitFor(() => expect(document.querySelectorAll("[data-since]")).toHaveLength(3));
  expect(lines()).toEqual([
    "Bestellung anlegen – System: vorher Altes ERP, jetzt ERP · seit 08.01.2027 · Vorschlag 12",
    "Bestellung anlegen – Von Hand: vorher ja, jetzt nein · seit 09.01.2027 · Version ansehen",
    "Bestellung anlegen – Liest: vorher nichts, jetzt Lieferant · seit der Freigabe am 12.12.2026",
  ]);
  expect(screen.getByRole("link", { name: "Vorschlag 12" }).getAttribute("href")).toBe(
    "/r/main/review/proposals/12",
  );
  expect(screen.queryByText(/bbbbbbb/)).toBeNull();
  // Nobody who may not confirm is offered it.
  expect(screen.queryByRole("button", { name: "Gilt weiterhin" })).toBeNull();
  // The sheet says it as well.
  const head = document.querySelector("[data-print-head]")?.textContent;
  expect(head).toContain("Schritt seit der Freigabe geändert");
  expect(head).toContain("Bestellung anlegen – System: vorher Altes ERP, jetzt ERP");
});

/** The mark beside the title; the sheet that is printed has none, since it hangs there for longer. */
const applies = () => screen.queryByText("Gilt in Ihrem Unternehmen");

test("an approved text says beside its title that it applies, for its step as it is now", async () => {
  await open({ standing: {} });
  await waitFor(() => expect(applies()).not.toBeNull());
  expect(document.querySelector("[data-print-head]")?.textContent).not.toContain("Gilt in Ihrem");
});

test("an approval that came with the demo company says so on the page and on the printed sheet", async () => {
  await open({ approval: approval({ person: "Einkauf (Beispielunternehmen)" }) });
  const line = "Freigegeben von Einkauf (Beispielunternehmen) am 12.12.2026";
  await waitFor(() => expect(document.querySelector("[data-approval]")?.textContent).toBe(line));
  expect(document.querySelector("[data-print-head]")?.textContent).toContain(line);
});

test.each([
  ["taken over", { approval: approval({ state: "taken-over" }) }],
  ["approved for another step", { standing: { changes: SYSTEM } }],
] as const)("a text that is only %s does not say that it applies", async (_, options) => {
  await open(options);
  await waitFor(() => expect(standing()).not.toBeNull());
  expect(applies()).toBeNull();
});

test("a step that is new or gone, a process and a system that are gone", async () => {
  await open({
    approval: approval({ state: "taken-over" }),
    standing: {
      changes: [
        {
          target: "process:p2p",
          gone: false,
          parts: [
            part({ name: "Ablegen", step: "ablegen", state: "added" }),
            part({ name: "Drucken", step: "drucken", state: "gone" }),
          ],
        },
        {
          target: "process:alt",
          step: "x",
          gone: true,
          parts: [part({ name: "Faxen", step: "x", state: "gone" })],
        },
      ],
    },
  });
  expect((await note()).textContent).toBe("Schritt seit der Übernahme geändert");
  await waitFor(() => expect(document.querySelectorAll("[data-since]")).toHaveLength(3));
  expect(lines()).toEqual([
    "Ablegen – Dieser Schritt ist neu · seit der Übernahme am 12.12.2026",
    "Drucken – Dieser Schritt ist weggefallen · seit der Übernahme am 12.12.2026",
    "Faxen – Der Prozess mit diesem Schritt ist weggefallen · seit der Übernahme am 12.12.2026",
  ]);
});

test("„Gilt weiterhin“ sends what the page was given, clears the mark and names who confirmed", async () => {
  const { clicked, user } = await open({
    standing: { changes: SYSTEM, confirm: "seal" },
    confirm: () =>
      json(200, { document: KEY, commit: COMMIT, approval: approval(), confirmation: null }),
    after: {
      changes: [],
      confirm: null,
      confirmation: approval({ person: "Lea Einkauf", at: "2027-01-10T09:00:00.000Z" }),
    },
  });
  await user.click(await screen.findByRole("button", { name: "Gilt weiterhin" }));
  expect(await said("Zuletzt bestätigt von Lea Einkauf am 10.01.2027")).toBeTruthy();
  expect(clicked()).toEqual({ confirm: "seal" });
  expect(screen.queryByRole("button", { name: "Gilt weiterhin" })).toBeNull();
  expect(standing().dataset.documentStanding).toBe("holds");
  expect(within(standing()).getByText("Der Text ist bestätigt.").role).toBe("status");
  expect(document.activeElement).toBe(standing());
});

test("Management mode reads the mark and is offered no click", async () => {
  const standing = { changes: SYSTEM, confirm: "seal" };
  await open({ standing, audience: "management" });
  expect((await note()).textContent).toBe("Schritt seit der Freigabe geändert");
  expect(screen.queryByRole("button", { name: "Gilt weiterhin" })).toBeNull();
});

test("a refusal says that something changed, and the page shows it", async () => {
  const { user } = await open({
    standing: { changes: SYSTEM, confirm: "seal" },
    confirm: () => json(409, { code: "conflict", message: "", details: { reason: "changed" } }),
    after: { confirm: "other" },
  });
  await user.click(await screen.findByRole("button", { name: "Gilt weiterhin" }));
  expect(await screen.findByText(/haben sich geändert, während die Seite offen war/)).toBeTruthy();
});

describe("the page is loaded again with another text (#1046)", () => {
  const OTHER = /^Text oder Schritt haben sich geändert, während die Seite offen war/;
  const holds = () => screen.queryByRole("button", { name: "Gilt weiterhin" });
  async function page(confirm: string | null, answer?: () => Response) {
    const given = { changes: SYSTEM, confirm };
    const app = await open({ standing: given, ...(answer && { confirm: answer }) });
    await note();
    return {
      ...app,
      seen: () => seenStanding(app.queryClient, "main", KEY),
      load: async (next: string) => {
        given.confirm = next;
        await act(() => app.queryClient.invalidateQueries());
      },
      read: () => app.user.click(screen.getByRole("button", { name: "Neuen Stand gelesen" })),
    };
  }

  test("it says so, and is confirmed only once somebody has said that they read it", async () => {
    const { clicked, load, read, seen, user } = await page("seal");
    await waitFor(() => expect(seen()).toBe("seal"));
    // Loaded again, and nothing is different.
    await load("seal");
    expect(screen.queryByText(OTHER)).toBeNull();
    await load("other");
    expect((await screen.findByText(OTHER)).getAttribute("role")).toBe("status");
    expect(holds()).toBeNull();
    // Nor is anybody told to confirm it yet.
    expect(screen.queryByText(/Stimmt er noch, bestätigen Sie ihn/)).toBeNull();
    // „Zu erledigen“ is not told that it was seen.
    expect(seen()).toBe("seal");
    // And once more, before it was read.
    await load("third");
    expect(await screen.findByText(/haben sich noch einmal geändert/)).toBeTruthy();
    // A double click is one: its second half does not confirm.
    await user.dblClick(screen.getByRole("button", { name: "Neuen Stand gelesen" }));
    await waitFor(() => expect(seen()).toBe("third"));
    expect(clicked()).toBeUndefined();
    expect(screen.queryByText(/haben sich/)).toBeNull();
    // Another one after that is news again.
    await load("fourth");
    await screen.findByText(OTHER);
    await read();
    await user.click(await screen.findByRole("button", { name: "Gilt weiterhin" }));
    await waitFor(() => expect(clicked()).toEqual({ confirm: "fourth" }));
  });

  test("also after a click that failed, and where there was nothing to confirm before", async () => {
    const failed = await page("seal");
    await failed.user.click(holds() as HTMLElement);
    await screen.findByText(/wurde nicht gespeichert/);
    await failed.load("other");
    await screen.findByText(OTHER);
    await failed.read();
    // The failure was of the other text.
    expect(screen.queryByText(/wurde nicht gespeichert/)).toBeNull();
    expect(holds()).not.toBeNull();
    failed.unmount();
    const nothing = await page(null);
    await nothing.load("seal");
    await screen.findByText(OTHER);
    expect(holds()).toBeNull();
  });

  test("a page that opens with the text of an earlier visit: that one was seen, not the one that takes its place", async () => {
    const { load, router, seen, read } = await page("seal");
    const leave = async () => {
      await router.navigate({ to: "/r/$ref/instructions", params: { ref: "main" } });
      await waitFor(() => expect(standing()).toBeNull());
    };
    const back = () =>
      router.navigate({ to: "/r/$ref/e/documents/$key", params: { ref: "main", key: KEY } });
    // The same one is no news.
    await leave();
    await back();
    await waitFor(() => expect((holds() as HTMLButtonElement | null)?.disabled).toBe(false));
    expect(screen.queryByText(OTHER)).toBeNull();
    await leave();
    await load("other");
    await back();
    await screen.findByText(OTHER);
    expect(holds()).toBeNull();
    expect(seen()).toBe("seal");
    await read();
    expect(seen()).toBe("other");
    expect((holds() as HTMLButtonElement).disabled).toBe(false);
  });
});

test("a text taken over can be confirmed without a change; a department without a Key-User says so", async () => {
  const first = await open({
    approval: approval({ state: "taken-over" }),
    standing: { confirm: "seal" },
  });
  expect(await screen.findByRole("button", { name: "Gilt weiterhin" })).toBeTruthy();
  expect(screen.getByText(/Stimmt der Text\?/)).toBeTruthy();
  first.unmount();
  await open({ approval: approval({ state: "taken-over" }), standing: { noKeyUser: true } });
  expect(await screen.findByText(/Diese Abteilung hat keinen Key-User/)).toBeTruthy();
});

test("a text that never belonged to anything says that there is nothing to compare", async () => {
  await open({ standing: { comparable: false } });
  expect(await screen.findByText(/gehört zu keinem Schritt, Prozess oder System/)).toBeTruthy();
});

const STATES: DocumentStatesResponse["documents"] = [
  { document: KEY, state: "approved", changed: true },
  { document: "document:einkauf.pruefen", state: "taken-over", changed: false },
  { document: GUIDE, state: "taken-over", changed: true },
];
const listed = () =>
  [...document.querySelectorAll("section [data-document]")].map((one) => [
    one.getAttribute("data-document"),
    one.querySelector("[data-standing-mark]")?.textContent ?? null,
  ]);

test("„Anleitungen“ marks them and filters by how a text stands; the address keeps the choice", async () => {
  const { router, user } = await open({ url: "/r/main/instructions", states: STATES });
  await waitFor(() =>
    expect(listed()).toEqual([
      [KEY, "Schritt seit der Freigabe geändert"],
      ["document:einkauf.pruefen", null],
      ["document:einkauf.extern", null],
    ]),
  );
  const filter = screen.getByRole("combobox", { name: "Stand" });
  await user.selectOptions(filter, "Schritt geändert");
  await waitFor(() => expect(listed().map(([key]) => key)).toEqual([KEY]));
  expect(router.state.location.search).toMatchObject({ state: "changed" });
  await user.selectOptions(filter, "Übernommen");
  await waitFor(() => expect(listed().map(([key]) => key)).toEqual(["document:einkauf.pruefen"]));
  // Approved, but for another step: it stands under „Schritt geändert“ only.
  await user.selectOptions(filter, "Freigegeben");
  await waitFor(() => expect(listed()).toEqual([]));
});

test("a text that is still looked up says so, in its place and above the list, and never as if it were settled (#823)", async () => {
  const states: typeof STATES = [
    { document: KEY, state: "approved", changed: true },
    { document: "document:einkauf.pruefen", state: "taken-over", changed: false, unsure: true },
    { document: GUIDE, state: "taken-over", changed: false, unsure: true },
  ];
  await open({ url: "/r/main/instructions", states });
  expect(
    await screen.findByText(/Bei 2 Texten sieht C4visual noch in der Versionsgeschichte nach/),
  ).toBeTruthy();
  const place = document.querySelector('section [data-document="document:einkauf.pruefen"]');
  expect(place?.querySelector("[data-standing-unsure]")?.textContent).toBe(
    "Stand wird noch nachgesehen",
  );
  expect(document.querySelectorAll("section [data-standing-mark]")).toHaveLength(1);
});

test("without such a text nothing is said of it", async () => {
  await open({ url: "/r/main/instructions", states: STATES });
  await waitFor(() => expect(listed()).toHaveLength(3));
  expect(document.querySelector("[data-unsure], [data-standing-unsure]")).toBeNull();
});

test("a document found by its text is marked, on the page and in the palette", async () => {
  const { user } = await open({ url: "/r/main/instructions", states: STATES });
  await pasteInto(user, await screen.findByRole("searchbox"), "starten");
  const found = await screen.findByRole("region", { name: "Treffer" });
  await waitFor(() =>
    expect(found.querySelector("[data-standing-mark]")?.textContent).toBe(
      "System seit der Übernahme geändert",
    ),
  );
  await user.keyboard("{Control>}k{/Control}");
  const dialog = await screen.findByRole("dialog");
  await pasteInto(user, within(dialog).getByRole("combobox"), "starten");
  await waitFor(() =>
    expect(dialog.querySelector("[data-standing-mark]")?.textContent).toBe(
      "System seit der Übernahme geändert",
    ),
  );
});

test("an Expert sees the version's id at the link", async () => {
  await open({
    role: "expert",
    standing: { changes: SYSTEM },
    origins: [
      {
        target: "process:p2p",
        step: "bestellen",
        part: "bestellen",
        fact: "manual",
        origin: { commit: "b".repeat(40), at: "2027-01-09T09:00:00.000Z", proposal: null },
      },
    ],
  });
  expect(await screen.findByRole("link", { name: "Version bbbbbbb" })).toBeTruthy();
});

test("two gone steps of one name on the sheet, and a process without steps that is gone", async () => {
  await open({
    standing: {
      changes: [
        {
          target: "process:p2p",
          gone: false,
          parts: ["a", "b"].map((step) => part({ step, name: "Prüfen", state: "gone" })),
        },
        {
          target: "process:leer",
          gone: true,
          parts: [{ name: "leer", state: "gone", facts: [] }],
        },
      ],
    },
  });
  await waitFor(() => expect(document.querySelectorAll("[data-since]")).toHaveLength(3));
  const since = " · seit der Freigabe am 12.12.2026";
  expect(lines()).toEqual([
    `Prüfen – Dieser Schritt ist weggefallen${since}`,
    `Prüfen – Dieser Schritt ist weggefallen${since}`,
    `leer – gibt es nicht mehr${since}`,
  ]);
});

test("a filter by state says when the state cannot be read, not that nothing is to be checked", async () => {
  await open({ url: "/r/main/instructions?state=changed", states: "failed" });
  expect(await screen.findByText(/konnte nicht ermittelt werden/)).toBeTruthy();
  expect(screen.queryByText(/Kein Dokument passt/)).toBeNull();
  expect(screen.queryByText(/0 Dokumente/)).toBeNull();
});

test("no text is searched as long as nobody knows which ones have the state", async () => {
  const { user, searched } = await open({
    url: "/r/main/instructions?state=changed",
    states: "pending",
  });
  await pasteInto(user, await screen.findByRole("searchbox"), "starten");
  expect(await screen.findByText(/Der Stand der Texte wird ermittelt/)).toBeTruthy();
  // Nor how many they are.
  expect(screen.queryByText(/0 Dokumente/)).toBeNull();
  // The input has come to rest once its timer has run, and one set after it as well.
  await new Promise((resolve) => setTimeout(resolve, DOCUMENT_SEARCH_DELAY_MS));
  await macrotask();
  expect(searched).toEqual([]);
});
