// A proposal about documents (#570, ADR-0051): who sees „Freigeben“ and who „Übernehmen“, what the page says about who approves
// it, and the changed text on the review page.
import type {
  DocumentTextResponse,
  ProposalApproval,
  ProposalDetail,
  ProposalReview,
  Session,
} from "@c4visual/api-contract";
import type { ModelDiff } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  approverLine,
  approvesAsKeyUser,
  changesOnlyDocuments,
  mergeWord,
  takenOverFrom,
  textPlaces,
} from "../src/features/proposals/document-review";
import { myStatusChip } from "../src/features/proposals/my-proposals";
import { proposalActions, showsSwitchModeHint } from "../src/features/proposals/proposal-actions";
import { canRequestChanges } from "../src/features/proposals/proposal-conversation";
import { answersOf, whileChecking, whileConflictPending } from "../src/features/proposals/queries";
import { type ApiRequest, json } from "./helpers";
import {
  EXPERT,
  OTHER_KEYUSER,
  open,
  proposalServer,
  SABINE_KEYUSER,
} from "./proposal-action-fixtures";
import { HEAD } from "./proposal-fixtures";
import {
  MERGE_COMMIT,
  proposalDetail,
  proposalReview,
  TARGET_HEAD,
} from "./proposal-review-fixtures";

const [OLD, NEW] = ["a", "b"].map((letter) => letter.repeat(64)) as [string, string];
const KEY = "document:vertrieb.auftrag";
const VERTRIEB = "org:vertrieb" as const;
const byDepartment: ProposalApproval = { by: "department", department: VERTRIEB, allowed: true };
const asksExperts: ProposalApproval = { ...byDepartment, asksExperts: true };
/** The answer as the server gives it to somebody whose merge records as approved what is named here (`approves`). */
const approvedBy = (
  approval: ProposalApproval,
  departments: (typeof VERTRIEB)[],
  catalog = false,
): ProposalApproval => ({ ...approval, approves: { departments, catalog } });
const onlyExperts = (reason: "content" | "catalog", allowed = false): ProposalApproval => ({
  by: "experts",
  reason,
  allowed,
});

const textDiff: ModelDiff = {
  added: [],
  removed: [],
  changed: [
    {
      key: KEY,
      kind: "document",
      department: VERTRIEB,
      fields: [
        { type: "value", path: ["content"], before: "1", after: "2" },
        { type: "value", path: ["name"], before: "Auftrag", after: "Auftrag erfassen" },
      ],
    },
  ],
};
const guideDiff: ModelDiff = {
  added: [{ key: "document:neustart", kind: "document" }],
  removed: [],
  changed: [],
};
const BY_EXPERT = {
  origin: "form",
  approval: approvedBy(onlyExperts("content", true), [], true),
} as const;
const BY_BOTH = {
  origin: "form",
  approval: approvedBy(onlyExperts("content", true), [VERTRIEB], true),
} as const;
const mixedDiff: ModelDiff = { ...textDiff, added: [{ key: "process:x", kind: "process" }] };
const lineOf = (element: Element) => element.textContent?.trim();
const detail = (approval: ProposalApproval | undefined, more: Partial<ProposalDetail> = {}) =>
  proposalDetail({
    departments: [VERTRIEB],
    touchesCatalog: false,
    ...(approval === undefined ? {} : { approval }),
    ...more,
  });
const reviewOf = (diff: ModelDiff, more: Partial<ProposalReview> = {}) =>
  proposalReview({ diff, names: { [KEY]: "Auftrag erfassen", [VERTRIEB]: "Vertrieb" }, ...more });

describe("the rules", () => {
  const keyuser = { role: "keyuser", departments: [VERTRIEB], audience: "keyuser" } as const;
  const expert = { role: "expert", departments: [], audience: "expert" } as const;
  const both = { role: "expert", departments: [VERTRIEB], audience: "expert" } as const;

  test("only a KeyUser of the one department approves in Key-User mode", () => {
    expect(approvesAsKeyUser(byDepartment, keyuser)).toBe(true);
    expect(approvesAsKeyUser(byDepartment, { ...both, audience: "keyuser" })).toBe(true);
    expect(approvesAsKeyUser(byDepartment, { ...keyuser, audience: "management" })).toBe(false);
    expect(approvesAsKeyUser(byDepartment, { ...expert, audience: "keyuser" })).toBe(false);
    expect(approvesAsKeyUser({ ...byDepartment, allowed: false }, keyuser)).toBe(false);
    expect(approvesAsKeyUser(onlyExperts("content"), keyuser)).toBe(false);
    expect(approvesAsKeyUser({ by: "checking", allowed: false }, keyuser)).toBe(false);
    expect(approvesAsKeyUser(undefined, keyuser)).toBe(false);
  });

  test("the header's actions follow it; editing the title stays with author and reviewers", () => {
    const viewer = { ...keyuser, userId: "u-kai" };
    expect(proposalActions(detail(byDepartment), viewer)).toEqual({
      merge: true,
      decline: true,
      requestChanges: true,
      withdraw: false,
      editTexts: false,
    });
    // Nobody asks themself.
    expect(proposalActions(detail(byDepartment), { ...viewer, userId: "u-sabine" })).toMatchObject({
      merge: true,
      requestChanges: false,
      withdraw: true,
    });
    expect(proposalActions(detail(onlyExperts("content")), viewer).merge).toBe(false);
    expect(proposalActions(detail(byDepartment, { status: "merged" }), viewer).merge).toBe(false);
    const inKeyUserMode = { ...both, audience: "keyuser" } as const;
    expect(showsSwitchModeHint(detail(byDepartment), inKeyUserMode)).toBe(false);
    expect(showsSwitchModeHint(detail(onlyExperts("content", true)), inKeyUserMode)).toBe(true);
    expect(canRequestChanges(OTHER_KEYUSER, detail(byDepartment))).toBe(true);
    expect(canRequestChanges(OTHER_KEYUSER, detail(onlyExperts("content")))).toBe(false);
    expect(canRequestChanges(SABINE_KEYUSER, detail(byDepartment))).toBe(false);
  });

  test("„Freigeben“ is what the record will say", () => {
    const word = (approval: ProposalApproval, diff?: ModelDiff) =>
      mergeWord({ approval }, diff && { diff });
    const asExpert = (approval: ProposalApproval) => approvedBy(approval, [], true);
    const asBoth = (approval: ProposalApproval) => approvedBy(approval, [VERTRIEB], true);
    expect(word(approvedBy(byDepartment, [VERTRIEB]))).toBe("approve");
    expect(word(asExpert(byDepartment), textDiff)).toBe("merge");
    expect(word(asBoth(byDepartment), textDiff)).toBe("approve");
    // A guide about a system is IT's own.
    expect(word(asExpert(onlyExperts("catalog", true)), guideDiff)).toBe("approve");
    expect(word(asBoth(onlyExperts("catalog", true)), mixedDiff)).toBe("merge");
    // Something the model does not show changes along.
    expect(word(asBoth(onlyExperts("content", true)), textDiff)).toBe("merge");
    // An older server does not say what it records: nothing is promised.
    expect(word(byDepartment, textDiff)).toBe("merge");
    expect(mergeWord({}, { diff: guideDiff })).toBe("merge");
    expect(changesOnlyDocuments({ ...textDiff, propertyScales: [] })).toBe(false);
    expect(changesOnlyDocuments({ added: [], removed: [], changed: [] })).toBe(false);
  });

  test("whose texts read „Übernommen“: only those with a new text", () => {
    expect(takenOverFrom(BY_EXPERT, { diff: mixedDiff })).toEqual([VERTRIEB]);
    expect(takenOverFrom(BY_BOTH, { diff: textDiff })).toEqual([]);
    expect(takenOverFrom(BY_EXPERT, { diff: guideDiff })).toEqual([]);
    const renamed = { ...textDiff.changed[0], fields: [textDiff.changed[0]?.fields[1]] };
    expect(
      takenOverFrom(BY_EXPERT, { diff: { ...textDiff, changed: [renamed as never] } }),
    ).toEqual([]);
    // An older server does not say it.
    expect(takenOverFrom({ origin: "form" }, { diff: textDiff })).toEqual([]);
  });

  test("nothing is said to be taken over where the server records nothing", () => {
    // What a department approved in a scenario stays approved on its way to main.
    expect(takenOverFrom({ ...BY_EXPERT, origin: "scenario" }, { diff: textDiff })).toEqual([]);
    const added = {
      added: [{ key: KEY, kind: "document", department: VERTRIEB }],
      removed: [],
      changed: [],
    } as never;
    const snapshot = (path: string) => ({
      truncated: false,
      items: [{ key: KEY, truncated: false, fields: [{ path: [path], value: "x" }] }],
    });
    const of = (path: string) =>
      takenOverFrom(BY_EXPERT, { diff: added, addedElements: snapshot(path) as never });
    expect(of("url")).toEqual([]);
    expect(of("file")).toEqual([VERTRIEB]);
    // The file moved, the text did not change.
    const moved = {
      ...textDiff.changed[0],
      fields: [{ type: "value", path: ["file"], before: "a.md", after: "b.md" }],
    } as never;
    expect(takenOverFrom(BY_EXPERT, { diff: { ...textDiff, changed: [moved] } })).toEqual([]);
  });

  test("who approves is said to everyone who does not", () => {
    const line = (
      approval: ProposalApproval,
      diff: ModelDiff | undefined,
      who = keyuser as never,
    ) => approverLine(detail(approval), diff && { diff }, who)?.key;
    expect(line(byDepartment, textDiff)).toBeUndefined();
    expect(line(byDepartment, textDiff, expert as never)).toBe("department");
    expect(line(byDepartment, undefined, { ...keyuser, departments: [] } as never)).toBe(
      "department",
    );
    expect(line(onlyExperts("content"), textDiff)).toBe("content");
    expect(line(onlyExperts("content"), textDiff, expert as never)).toBeUndefined();
    expect(line({ by: "experts", reason: "conflict", allowed: false }, textDiff)).toBeUndefined();
    expect(line({ by: "checking", allowed: false }, textDiff)).toBe("checking");
    // The way on for a KeyUser who looks at it in Management mode.
    expect(line(byDepartment, textDiff, { ...keyuser, audience: "management" } as never)).toBe(
      "switchMode",
    );
    // A proposal about a process is IT's, as ever.
    const process: ModelDiff = {
      added: [{ key: "process:x", kind: "process" }],
      removed: [],
      changed: [],
    };
    expect(line({ by: "checking", allowed: false }, process)).toBeUndefined();
    expect(line(onlyExperts("content"), process)).toBeUndefined();
  });

  test("the texts are read where they are, under the name they had", () => {
    const renamed = {
      change: "changed",
      entry: {
        ...textDiff.changed[0],
        fields: [{ type: "value", path: ["key"], before: "document:vertrieb.alt", after: KEY }],
      },
    } as never;
    expect(textPlaces(renamed, reviewOf(textDiff), detail(byDepartment))).toEqual({
      before: { commit: TARGET_HEAD, key: "document:vertrieb.alt" },
      after: { commit: HEAD, key: KEY },
    });
    // main renamed the document since: the proposal's own head knows it under the old name.
    const own = {
      elements: {
        "document:vertrieb.alt": { key: "document:vertrieb.alt", kind: "document", content: "2" },
      },
    } as never;
    const change = { change: "changed", entry: textDiff.changed[0] } as never;
    expect(textPlaces(change, reviewOf(textDiff), detail(byDepartment), own).after).toEqual({
      commit: HEAD,
      key: "document:vertrieb.alt",
    });
    const merged = detail(undefined, {
      status: "merged",
      events: [{ type: "merged", at: "2026-12-01T09:00:00.000Z", by: null, commit: MERGE_COMMIT }],
    });
    const review = reviewOf(textDiff, { compared: "merged" });
    expect(textPlaces(renamed, review, merged).after?.commit).toBe(MERGE_COMMIT);
    // Merged by the app, found again after a restore: the text is there too, not „entfernt“ (#635).
    const found = detail(undefined, {
      status: "merged",
      events: [
        {
          type: "reconciled",
          at: "2026-12-01T09:00:00.000Z",
          by: null,
          status: "merged",
          commit: MERGE_COMMIT,
        },
      ],
    });
    expect(textPlaces(renamed, review, found).after).toEqual({ commit: MERGE_COMMIT, key: KEY });
  });

  test("„Meine Vorschläge“ names the department, and nobody while it is not known", () => {
    const label = (approval?: ProposalApproval) =>
      myStatusChip(detail(approval, { reviewState: undefined })).label;
    expect(label(byDepartment)).toBe("proposals.mine.status.department");
    // Its author is the only KeyUser there: it does not wait for them (#573).
    expect(label(asksExperts)).toBe("proposals.mine.status.open");
    expect(label({ by: "checking", allowed: false })).toBe("proposals.status.open");
    expect(label(onlyExperts("content"))).toBe("proposals.mine.status.open");
    expect(label()).toBe("proposals.mine.status.open");
  });

  test("an answer that is still worked out is asked for again, less and less often", () => {
    const checking = [{ approval: { by: "checking", allowed: false } as const }];
    expect([1, 2, 3, 20].map((answers) => whileChecking(checking, answers))).toEqual([
      1500, 3000, 6000, 10_000,
    ]);
    expect(whileChecking([{ approval: byDepartment }, {}], 1)).toBe(false);
    expect(whileChecking(undefined, 0)).toBe(false);
    // The list's „Konflikt“: the same rule, and each query waits only for what its page shows.
    const pending = [{ conflictPending: true as const }];
    expect([1, 2, 3, 20].map((answers) => whileConflictPending(pending, answers))).toEqual([
      1500, 3000, 6000, 10_000,
    ]);
    expect(whileConflictPending([{}], 1)).toBe(false);
    expect(whileConflictPending(undefined, 0)).toBe(false);
    // A request that fails counts too, so the wait grows while the server is in trouble.
    expect(
      whileConflictPending(pending, answersOf({ dataUpdateCount: 1, errorUpdateCount: 2 })),
    ).toBe(6000);
  });
});

describe("the review page", () => {
  const picture = (hash: string) => ({
    hash,
    state: "stored" as const,
    url: `/api/v1/pictures/${hash}`,
    type: "image/png" as const,
    width: 640,
    height: 320,
  });
  const answer = (text: string, hash: string, more: Partial<DocumentTextResponse> = {}) => ({
    document: KEY,
    commit: HEAD,
    text: `# Schritte\n\n1. Maske öffnen\n2. ${text}\n\n![Maske](picture:${hash})\n`,
    pictures: [picture(hash)],
    approval: null,
    target: null,
    basis: [],
    standing: {
      changes: [],
      confirmation: null,
      comparable: true,
      noKeyUser: false,
      confirm: null,
    },
    ...more,
  });
  const documentServer = (
    given: Parameters<typeof proposalServer>[0],
    after: Partial<DocumentTextResponse> = {},
  ) => {
    const server = proposalServer(given);
    const routes = (request: ApiRequest) => {
      const at = /^\/api\/v1\/refs\/([^/]+)\/documents\//.exec(request.url)?.[1];
      if (at === undefined) return server.routes(request);
      return json(
        200,
        at === TARGET_HEAD
          ? answer("Menge prüfen", OLD)
          : answer("Menge und Preis prüfen", NEW, after),
      );
    };
    return { ...server, routes };
  };
  const show = (who: Session, given: Parameters<typeof proposalServer>[0], after = {}) =>
    open(who, documentServer(given, after));

  test("the text with what is new and gone, the pictures beside each other, the new name in words", async () => {
    const { user } = await show(OTHER_KEYUSER, {
      detail: detail(byDepartment),
      review: reviewOf(textDiff),
    });
    const panel = within(await screen.findByRole("region", { name: "Geänderte Dokumente" }));
    expect((await panel.findByText("und Preis")).closest("ins")?.textContent).toBe(
      "Neu: und Preis ",
    );
    const pictures = panel
      .getAllByRole("figure")
      .map((figure) => [
        figure.querySelector("figcaption")?.textContent,
        figure.querySelector("img")?.getAttribute("src"),
      ]);
    expect(pictures).toEqual([
      ["Bisher", `/api/v1/pictures/${OLD}`],
      ["Neu", `/api/v1/pictures/${NEW}`],
    ]);
    expect(panel.getByText("Name").closest("div")?.textContent).toContain("Auftrag erfassen");
    // The file's content id is no news for a reader, and nothing stands on the page twice.
    expect(panel.queryByText("content")).toBeNull();
    expect(screen.queryByRole("region", { name: "Was sich ändert" })).toBeNull();
    await user.click(panel.getByRole("button", { name: "Ganzer Text" }));
    expect(panel.getByRole("heading", { name: "Schritte" })).toBeDefined();
  });

  test("seven documents: five texts at once, the others on demand, a link without a text, a text that fails", async () => {
    const key = (name: string) => `document:vertrieb.${name}` as const;
    const entry = (name: string) => ({
      key: key(name),
      kind: "document" as const,
      department: VERTRIEB,
    });
    const text = { type: "value" as const, path: ["content"], before: "1", after: "2" };
    const url = { type: "value" as const, path: ["url"], before: "https://a", after: "https://b" };
    const names = ["neu1", "neu2", "link", "text", "kaputt", "spaet", "weg"];
    const diff: ModelDiff = {
      added: [entry("neu1"), entry("neu2")],
      changed: [
        { ...entry("link"), fields: [url] },
        ...["text", "kaputt", "spaet"].map((name) => ({ ...entry(name), fields: [text] })),
      ],
      removed: [entry("weg")],
    };
    const server = proposalServer({
      detail: detail(byDepartment),
      review: reviewOf(diff, {
        names: { ...Object.fromEntries(names.map((name) => [key(name), name])), [VERTRIEB]: "V" },
      }),
    });
    const read: string[] = [];
    const routes = (request: ApiRequest) => {
      const at = /^\/api\/v1\/refs\/([^/]+)\/documents\/([^/?]+)/.exec(request.url);
      if (at === null) return server.routes(request);
      const [commit, name] = [
        at[1],
        decodeURIComponent(at[2] ?? "")
          .split(".")
          .at(-1),
      ];
      read.push(`${commit === TARGET_HEAD ? "alt" : "neu"} ${name}`);
      return name === "kaputt" && commit === HEAD
        ? json(500, { code: "internal_error", message: "kaputt" })
        : json(200, answer(`${commit === TARGET_HEAD ? "Alter" : "Neuer"} Text von ${name}`, OLD));
    };
    const { user } = await open(OTHER_KEYUSER, { ...server, routes });
    const panel = within(await screen.findByRole("region", { name: "Geänderte Dokumente" }));
    const part = (name: string) =>
      document.querySelector(`[data-document-change="${key(name)}"]`) as HTMLElement;
    // Added: the text alone.
    expect((await panel.findByText("Neuer Text von neu1")).closest("ins")).toBeNull();
    expect((await within(part("text")).findByText("Neuer")).closest("ins")).not.toBeNull();
    expect((await within(part("kaputt")).findByRole("alert")).textContent).toBe(
      "Der Text konnte nicht geladen werden.",
    );
    // A link to another system has no text here, and what lies behind the fifth document waits.
    expect(lineOf(part("link"))).toBe("Ganzes Dokument öffnen");
    const atOnce = ["alt kaputt", "alt text", "neu kaputt", "neu neu1", "neu neu2", "neu text"];
    expect([...new Set(read)].sort()).toEqual(atOnce);
    await user.click(panel.getByRole("button", { name: "Text zeigen: spaet" }));
    expect((await within(part("spaet")).findByText("Neuer")).closest("ins")).not.toBeNull();
    await user.click(panel.getByRole("button", { name: "Text zeigen: weg" }));
    expect(await within(part("weg")).findByText("Dieser Text entfällt:")).toBeDefined();
    expect(within(part("weg")).getByText("Alter Text von weg")).toBeDefined();
    expect(within(part("weg")).queryByRole("link", { name: /Ganzes Dokument/ })).toBeNull();
    expect([...new Set(read)].sort()).toEqual(
      [...atOnce, "alt spaet", "alt weg", "neu spaet"].sort(),
    );
  });

  test("a Key-User of the department approves in Key-User mode", async () => {
    const { user, writes } = await (async () => {
      const server = documentServer({
        detail: detail(approvedBy(byDepartment, [VERTRIEB])),
        review: reviewOf(textDiff),
      });
      return { ...(await open(OTHER_KEYUSER, server)), writes: server.writes };
    })();
    expect(screen.queryByText(/kann Vertrieb freigeben/)).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Freigeben" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Vorschlag #10 freigeben?" }));
    expect(dialog.queryByText(/steht danach/)).toBeNull();
    // Somebody else wrote it.
    expect(dialog.queryByText(/haben Sie selbst angelegt/)).toBeNull();
    await user.click(dialog.getByRole("button", { name: "Freigeben" }));
    await waitFor(() =>
      expect(writes).toEqual([
        { write: "merge", body: { expectedHead: HEAD, expectedTargetHead: TARGET_HEAD } },
      ]),
    );
  });

  test("the only Key-User of the department reads that IT looks at it, and may approve it all the same", async () => {
    await show(SABINE_KEYUSER, {
      detail: detail(approvedBy(asksExperts, [VERTRIEB])),
      review: reviewOf(textDiff),
    });
    expect(await screen.findByRole("button", { name: "Freigeben" })).toBeDefined();
    expect(document.querySelector('[data-notice="approver"]')?.textContent).toBe(
      "in Prüfung bei der IT",
    );
    expect(screen.queryByText(/kann Vertrieb freigeben/)).toBeNull();
  });

  test("an Expert takes over, and reads what that means for the text", async () => {
    const { user } = await show(EXPERT, {
      detail: detail(approvedBy(byDepartment, [], true)),
      review: reviewOf(textDiff),
    });
    expect((await screen.findByText("Diesen Vorschlag kann Vertrieb freigeben.")).isConnected).toBe(
      true,
    );
    await user.click(screen.getByRole("button", { name: "Übernehmen" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByText(
        "Über neuen Texten von Vertrieb steht danach „Übernommen von Dirk Mertens“, bis die Abteilung sie bestätigt.",
      ),
    ).toBeDefined();
  });

  test("after the merge it says that text and approval are by one person", async () => {
    const merged = detail(undefined, {
      status: "merged",
      reviewState: undefined,
      events: [
        { type: "created", at: "2026-12-01T08:00:00.000Z", by: SABINE_KEYUSER.user, commit: HEAD },
        {
          type: "merged",
          at: "2026-12-01T09:00:00.000Z",
          by: SABINE_KEYUSER.user,
          commit: MERGE_COMMIT,
        },
      ],
    });
    await show(
      OTHER_KEYUSER,
      {
        detail: merged,
        review: reviewOf(textDiff, { status: "merged", compared: "merged", canMerge: false }),
      },
      {
        approval: {
          state: "approved",
          person: "Sabine Krüger",
          at: "2026-12-01T09:00:00.000Z",
          commit: MERGE_COMMIT,
          channel: "rest",
          writer: "Sabine Krüger",
          sameAsWriter: true,
        },
      },
    );
    expect((await screen.findByText(/^Freigegeben von Sabine Krüger am /)).textContent).toContain(
      "Text und Freigabe sind von derselben Person.",
    );
  });

  test("somebody added more than documents meanwhile: the page says so and loads again", async () => {
    const { user } = await show(OTHER_KEYUSER, {
      detail: detail(approvedBy(byDepartment, [VERTRIEB])),
      review: reviewOf(textDiff),
      refuse: {
        merge: {
          status: 403,
          code: "forbidden",
          details: { reason: "role", expertsOnly: "content" },
        },
      },
      after: { detail: detail(onlyExperts("content")), review: reviewOf(mixedDiff) },
    });
    await user.click(await screen.findByRole("button", { name: "Freigeben" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Freigeben" }),
    );
    await screen.findByText(/Diesen Vorschlag kann nur die IT annehmen oder ablehnen/);
    await screen.findByText(/denn er ändert auch anderes als Dokumente/);
    expect(screen.queryByRole("button", { name: "Freigeben" })).toBeNull();
  });
});
