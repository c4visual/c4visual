// „Prozess daraus entwerfen“ (#579): the choice on the page „Anleitungen“, a KeyUser's way into the own interview, an
// Expert's into the invitation, and how the interview names its documents and their places.
import type { InterviewDraftPreview, Session } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { interviewPreviewNames } from "../src/features/interviews/draft-names";
import { InterviewDocumentPlaces } from "../src/features/interviews/interview-documents";
import {
  type InterviewEvidencePoint,
  interviewEvidenceLabels,
  interviewOperationText,
  interviewPointText,
} from "../src/features/interviews/interview-evidence-text";
import { parseInviteSearch } from "../src/features/interviews/invite-link";
import { createI18n } from "../src/i18n";
import { type ApiFixture, type ApiRequest, currentPath, json, renderApp, session } from "./helpers";
import { CHAT_PREVIEW } from "./interview-chat-fixture";

const text = (id: string, name: string, body: string) =>
  `  document ${id} "${name}" { kind work_instruction ${body} }\n`;
const IDS = ["a", "b", ...Array.from({ length: 10 }, (_, n) => `c${n}`)];
const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  process annehmen "Ware annehmen" { step scannen "Scannen" { manual } }
${IDS.map((id) => text(id, `Text ${id}`, `file "${id}.md"`)).join("")}${text("fern", "Fern", 'url "https://dms.example/1"')}${text("fertig", "Fertig", 'file "a.md" describes annehmen')}  document pruefung "Prüfung" { kind test_case file "a.md" }
}
`,
  ],
  [
    "departments/zoll/zoll.c4v",
    `department zoll "Zoll" {\n${text("papiere", "Zollpapiere", 'file "p.md"')}}\n`,
  ],
]);
const texts = new Map([
  ...IDS.map((id): [string, string] => [`departments/lager/${id}.md`, `# ${id}\n`]),
  ["departments/zoll/p.md", "# P\n"],
]);
const result = await compile(
  files,
  [...texts].map(([path, body]) => documentFileOf(path, body)),
);
const workspace = { result, files, commit: "1".repeat(40), documents: texts };
const KEYUSER = session({
  role: "keyuser",
  departments: ["org:lager"],
  aiAvailable: true,
  aiUses: { documentDrafts: false, processDrafts: true },
});
const EXPERT = session({ ...KEYUSER, role: "expert", departments: [] });
const ID = "00000000-0000-4000-8000-000000000010";
const SIZES: Readonly<Record<string, number>> = { a: 60_000, b: 40_001, pruefung: 1_500 };

async function open(
  person: Session,
  options: {
    readonly start?: () => Response;
    readonly url?: string;
    readonly sizes?: Readonly<Record<string, number>>;
  } = {},
) {
  const calls: ApiRequest[] = [];
  const routes: ApiFixture["routes"] = (request) => {
    const { pathname, searchParams } = new URL(request.url, "http://test.local");
    if (!pathname.startsWith("/api/v1/interview")) return undefined;
    calls.push(request);
    if (pathname === "/api/v1/interviews/documents") {
      const department = searchParams.get("department")?.slice(4) ?? "";
      const ids = department === "lager" ? [...IDS, "pruefung"] : ["papiere"];
      return json(200, {
        documents: ids.map((id) => ({
          document: `document:${department}.${id}`,
          bytes: (options.sizes ?? SIZES)[id] ?? 2_000,
        })),
      });
    }
    if (pathname === "/api/v1/interviews" && request.method === "POST")
      return options.start?.() ?? json(500, { code: "internal_error", message: "x" });
    if (pathname.endsWith("/users")) return json(200, { users: [], nextCursor: null });
    return json(200, { items: [], nextCursor: null });
  };
  const app = await renderApp({
    url: options.url ?? "/r/main/instructions",
    session: person,
    locale: "de",
    workspace,
    routes,
  });
  return { ...app, calls };
}
const button = () => screen.findByRole("button", { name: "Prozess daraus entwerfen" });
const dialog = () => screen.findByRole("dialog", { name: "Prozess aus Anleitungen entwerfen" });
const box = (within_: HTMLElement, name: string) =>
  within(within_).findByRole("checkbox", { name: new RegExp(`^${name}`) });

test("a KeyUser chooses documents of the own department and goes on to the own interview", async () => {
  const app = await open(KEYUSER, {
    start: () =>
      json(409, {
        code: "conflict",
        message: "internal detail must not be shown",
        details: { reason: "open_interview", interviewId: ID },
      }),
  });
  await app.user.click(await button());
  const shown = await dialog();
  // One department only: no choice of departments, and nothing of another one or with a process.
  expect(within(shown).queryByLabelText("Abteilung")).toBeNull();
  expect(shown.textContent).not.toMatch(/Zollpapiere|Fertig/);
  await waitFor(async () => expect(await box(shown, "Text a")).toHaveProperty("disabled", false));
  // Kept elsewhere: shown with the reason, not to be chosen.
  expect(await box(shown, "Fern")).toHaveProperty("disabled", true);
  expect(shown.textContent).toContain("Liegt in einem anderen System, der Text fehlt hier.");
  expect((await box(shown, "Prüfung")).closest("li")?.textContent).toContain("Testfall");
  const next = within(shown).getByRole("button", { name: "Weiter zum Interview" });
  expect(next).toHaveProperty("disabled", true);
  await app.user.click(await box(shown, "Text a"));
  expect(within(shown).getByRole("status").textContent).toBe(
    "1 von höchstens 10 ausgewählt · 60 von 100 KB Text",
  );
  await app.user.click(await box(shown, "Text b"));
  // One byte too much is refused, never cut.
  expect(within(shown).getByRole("alert").textContent).toBe(
    "Die Texte sind zusammen zu lang. Wählen Sie weniger aus, gekürzt wird nichts.",
  );
  expect(next).toHaveProperty("disabled", true);
  await app.user.click(await box(shown, "Text b"));
  await app.user.click(await box(shown, "Prüfung"));
  await app.user.click(next);
  await waitFor(() =>
    expect(app.calls.find(({ method }) => method === "POST")?.body).toEqual({
      department: "org:lager",
      documents: ["document:lager.pruefung", "document:lager.a"],
    }),
  );
  // An open interview about something else is named, with the way to it.
  const alert = await within(shown).findByRole("alert");
  expect(alert.textContent).toContain("Sie haben in dieser Abteilung schon ein offenes Interview.");
  expect(alert.textContent).not.toContain("internal detail");
  expect(
    within(alert).getByRole("link", { name: "Zum offenen Interview" }).getAttribute("href"),
  ).toBe(`/interviews/${ID}`);
});

test("small sizes and their sum agree", async () => {
  const app = await open(KEYUSER, { sizes: { a: 400, b: 400, pruefung: 1_400 } });
  await app.user.click(await button());
  const shown = await dialog();
  await waitFor(async () => expect(await box(shown, "Text a")).toHaveProperty("disabled", false));
  expect((await box(shown, "Text a")).closest("li")?.textContent).toContain("unter 1 KB");
  expect((await box(shown, "Prüfung")).closest("li")?.textContent).toContain("1,4 KB");
  const status = within(shown).getByRole("status");
  expect(status.textContent).toBe("0 von höchstens 10 ausgewählt · 0 von 100 KB Text");
  await app.user.click(await box(shown, "Text a"));
  await app.user.click(await box(shown, "Text b"));
  expect(status.textContent).toBe("2 von höchstens 10 ausgewählt · unter 1 von 100 KB Text");
  await app.user.click(await box(shown, "Prüfung"));
  expect(status.textContent).toBe("3 von höchstens 10 ausgewählt · 2,2 von 100 KB Text");
});

test("more than ten documents are too many", async () => {
  const app = await open(KEYUSER);
  await app.user.click(await button());
  const shown = await dialog();
  await waitFor(async () => expect(await box(shown, "Text c0")).toHaveProperty("disabled", false));
  for (const id of IDS.filter((item) => item !== "a"))
    await app.user.click(await box(shown, `Text ${id}`));
  expect(within(shown).getByRole("alert").textContent).toBe("Wählen Sie höchstens 10 aus.");
});

test("an Expert comes to the invitation with the department and the documents filled in", async () => {
  const app = await open(EXPERT);
  await app.user.click(await button());
  const shown = await dialog();
  await app.user.selectOptions(within(shown).getByLabelText("Abteilung"), "org:zoll");
  await waitFor(async () =>
    expect(await box(shown, "Zollpapiere")).toHaveProperty("disabled", false),
  );
  await app.user.click(await box(shown, "Zollpapiere"));
  await app.user.click(within(shown).getByRole("button", { name: "Weiter zur Einladung" }));
  const invite = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
  expect(currentPath(app.router)).toBe("/r/main/review/interviews");
  expect((within(invite).getByLabelText("Abteilung") as HTMLSelectElement).value).toBe("org:zoll");
  expect(invite.querySelector("[data-invite-documents]")?.textContent).toBe("Zollpapiere");
  // Documents or a process, never both.
  expect(within(invite).queryByLabelText("Prozess (optional)")).toBeNull();
  // Another department's documents never go along.
  await app.user.selectOptions(within(invite).getByLabelText("Abteilung"), "org:lager");
  expect(invite.querySelector("[data-invite-documents]")).toBeNull();
  expect(within(invite).getByLabelText("Prozess (optional)")).toBeTruthy();
});

test.each([
  [
    "the switch is off",
    { ...KEYUSER, aiUses: { documentDrafts: true, processDrafts: false } },
    "main",
  ],
  ["an older server says nothing of it", { ...KEYUSER, aiUses: undefined }, "main"],
  ["the person only reads", { ...KEYUSER, role: "viewer", departments: [] }, "main"],
  ["the department is another's", { ...KEYUSER, departments: ["org:einkauf"] }, "main"],
] as const)("no page offers it when %s", async (_why, person, ref) => {
  await open(person as Session, { url: `/r/${ref}/instructions` });
  expect(await screen.findByRole("link", { name: "Text a" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Prozess daraus entwerfen" })).toBeNull();
});

test("an invite link whose instructions main lost says so and leads back to the choice", async () => {
  const link = (ids: readonly string[]) =>
    `/r/main/review/interviews?inviteDepartment=org%3Alager&inviteDocuments=${encodeURIComponent(JSON.stringify(ids.map((id) => `document:lager.${id}`)))}`;
  const noteOf = async () => {
    const invite = await screen.findByRole("dialog", { name: "Zum Interview einladen" });
    return invite.querySelector<HTMLElement>("[data-invite-documents-gone]");
  };
  await open(EXPERT, { url: link(["a", "weg"]) });
  const some = await noteOf();
  expect(some?.textContent).toContain("Die Einladung gilt den genannten.");
  expect(some?.querySelector("a")?.getAttribute("href")).toBe("/r/main/instructions");
  cleanup();
  await open(EXPERT, { url: link(["weg"]) });
  expect((await noteOf())?.textContent).toContain("Die Einladung gilt der ganzen Abteilung");
  cleanup();
  await open(EXPERT, { url: link(["a"]) });
  expect(await noteOf()).toBeNull();
});

test("the invite link takes a list of document keys, and nothing else", () => {
  const link = { inviteDepartment: "org:lager" };
  expect(
    parseInviteSearch({ ...link, inviteDocuments: ["document:lager.b", "document:lager.a"] }),
  ).toMatchObject({ inviteDocuments: ["document:lager.a", "document:lager.b"] });
  for (const inviteDocuments of [undefined, "document:lager.a", ["process:x"], [], [1]])
    expect(parseInviteSearch({ ...link, inviteDocuments }).inviteDocuments).toBeUndefined();
});

const PLACED: InterviewDraftPreview = {
  ...CHAT_PREVIEW,
  documents: [
    {
      document: "document:sales.a",
      name: "Doc A",
      describes: [{ process: "process:fulfil" }],
    },
    { document: "document:sales.b", name: "Doc B", describes: [] },
  ],
};
test.each([
  ["de", "„Doc A“ gehört zum Prozess „Fulfil order“", "„Doc B“ bleibt ohne Prozess"],
  ["en", "“Doc A” belongs to the process “Fulfil order”", "“Doc B” stays without a process"],
] as const)("the draft lists every document with its place (%s)", (locale, first, second) => {
  const i18n = createI18n(locale);
  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <InterviewDocumentPlaces preview={PLACED} />
    </I18nextProvider>,
  );
  expect([...container.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
    first,
    second,
  ]);
  // The summary's operation and the open points name the documents too, never a key.
  const names = interviewPreviewNames(PLACED);
  expect(
    interviewOperationText(
      {
        op: "setDocumentField",
        params: { document: "document:sales.a", describes: ["process:fulfil"] },
      },
      names,
      "keyuser",
      i18n.t,
      locale,
    ),
  ).toMatch(/Doc A.*Fulfil order/);
  const point = { kind: "document", document: "document:sales.a", documentName: "Doc A" } as const;
  const labels = interviewEvidenceLabels(names, "keyuser", i18n.t);
  for (const more of [
    { reason: "step_gone", process: "P", step: "S" },
    { reason: "process_gone", process: "P" },
    { reason: "text_changed" },
    { reason: "document_gone" },
  ] as const) {
    const said = interviewPointText(
      { ...point, ...more } as InterviewEvidencePoint,
      labels,
      i18n.t,
    );
    expect(said).toContain("Doc A");
    expect(said).not.toMatch(/\{\{|document:|interview\./);
  }
});
