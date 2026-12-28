import type {
  ProposalComment,
  ProposalDetail,
  ProposalReview,
  Session,
} from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance, type i18n as I18n } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import { type ApiRequest, renderApp, session } from "./helpers";
import { CODE_NAMES } from "./marked-i18n";
import { HEAD } from "./proposal-fixtures";
import {
  conflictReview,
  declinedDetail,
  errorReview,
  LOCAL_MESSELEADS,
  MERGE_BASE,
  MERGE_COMMIT,
  mergedDetail,
  mergedReview,
  proposalComments,
  proposalDetail,
  proposalReview,
  proposalReviewRoutes,
  type ReviewProblem,
  TARGET_HEAD,
} from "./proposal-review-fixtures";
import { REF_ERROR, reviewRoutes, SHADOW_IT } from "./review-fixtures";

const EXPERT = session({ user: { id: "u-dirk", displayName: "Dirk Mertens" }, role: "expert" });
const KEYUSER = session({
  user: { id: "u-sabine", displayName: "Sabine Krüger" },
  role: "keyuser",
  departments: ["org:vertrieb"],
});
const VIEWER = session({ user: { id: "u-mia", displayName: "Mia Vogel" }, role: "viewer" });
/** 404 `proposal_head_missing` of the review: the head commit is gone after a partial restore. */
const HEAD_MISSING: ReviewProblem = { problem: { status: 404, code: "proposal_head_missing" } };

async function open(options: {
  readonly session: Session;
  readonly detail?: ProposalDetail | number;
  readonly review?: ProposalReview | number | ReviewProblem;
  readonly comments?: readonly ProposalComment[];
  readonly url?: string;
  readonly locale?: "de" | "en";
  readonly i18n?: I18n;
}) {
  const proposals = proposalReviewRoutes({
    detail: options.detail,
    review: options.review,
    comments: options.comments,
  });
  const refRoutes = reviewRoutes();
  const result = await renderApp({
    url: options.url ?? "/r/main/review/proposals/10",
    session: options.session,
    locale: options.locale,
    i18n: options.i18n,
    routes: (request: ApiRequest) => proposals.routes(request) ?? refRoutes(request),
  });
  return { ...result, proposals };
}

function panel(name: string): HTMLElement {
  return screen.getByRole("region", { name });
}

function queryPanel(name: string): HTMLElement | null {
  return screen.queryByRole("region", { name });
}

/** The text of a field line, by its field path. */
function fieldLine(root: HTMLElement, path: string): string {
  const line = root.querySelector(`[data-field="${path}"]`);
  if (line === null) throw new Error(`no field line ${path}`);
  return line.textContent ?? "";
}

function block(key: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-key="${key}"]`);
  if (found === null) throw new Error(`no diff block ${key}`);
  return found;
}

describe("the review page of a proposal", () => {
  test("Expert mode: header, diff with keys and field paths, delta, files, merge check, timeline", async () => {
    const { proposals } = await open({ session: EXPERT });

    await screen.findByRole("heading", { level: 1, name: "Messeleads.xlsx im Außendienst" });
    await screen.findByRole("region", { name: "Übernahme" });
    expect(proposals.requests).toEqual(
      expect.arrayContaining(["/api/v1/proposals/10", "/api/v1/proposals/10/review"]),
    );
    // Header: status, the meta line, branch and head; the eyebrow; the views link.
    expect(screen.getByText("Prüfung · Vorschläge")).toBeTruthy();
    // The status chip, not the header's "Rückfrage" action.
    expect(
      screen.getByText("Rückfrage", { selector: "[data-tone]" }).getAttribute("data-tone"),
    ).toBe("accent");
    expect(
      screen.getByText(/^#10 · von Sabine Krüger · Formular · Vertrieb · nach main · erstellt /),
    ).toBeTruthy();
    expect(screen.getByText("proposal/10 · e6d4f18")).toBeTruthy();
    expect(screen.getByRole("link", { name: "In den Ansichten öffnen" }).getAttribute("href")).toBe(
      "/r/proposal%2F10/landscape",
    );

    // Änderungen am Modell: counts, what is compared, one block per element.
    const changes = panel("Änderungen am Modell");
    expect(within(changes).getByText("Neu · 1 · Geändert · 2 · Entfernt · 1")).toBeTruthy();
    expect(changes.textContent).toContain("main 9b31e07 → Ergebnis der Übernahme");
    const added = block("element:vertrieb.messeleads");
    expect(added.getAttribute("data-change")).toBe("added");
    expect(added.textContent).toContain("Messeleads.xlsx");
    expect(added.textContent).toContain("element:vertrieb.messeleads");
    expect(added.textContent).toContain("IT-System der Abteilung Vertrieb");
    const role = block("role:vertrieb.aussendienst");
    expect(fieldLine(role, "count")).toBe("Personen count10 →wird zu 12");
    expect(fieldLine(role, "uses")).toBe(
      "Nutzt uses+hinzugefügt element:vertrieb.messeleads−entfernt element:crm (Leads pflegen)",
    );
    expect(fieldLine(block("element:crm"), "category")).toBe(
      "Kategorie categoryCRM crm →wird zu ERP erp",
    );
    expect(block("element:einkauf.lieferantenbewertung").getAttribute("data-change")).toBe(
      "removed",
    );

    // Diagnosen: the delta with code, source and state.
    const diagnostics = panel("Diagnosen");
    expect(within(diagnostics).getByText("0 neue Fehler").getAttribute("data-tone")).toBe("ok");
    expect(within(diagnostics).getByText("1 neu")).toBeTruthy();
    expect(within(diagnostics).getByText("1 behoben")).toBeTruthy();
    const [introduced, resolved] = within(diagnostics).getAllByRole("row").slice(1);
    expect(introduced?.getAttribute("data-state")).toBe("introduced");
    expect(introduced?.textContent).toContain("C4V-LOC-001");
    expect(introduced?.textContent).toContain("departments/vertrieb/vertrieb.c4v:15");
    expect(resolved?.getAttribute("data-state")).toBe("resolved");
    expect(within(resolved as HTMLElement).getByText("behoben")).toBeTruthy();

    // Dateien: the editor at the proposal's branch, not for a deleted file.
    const files = panel("Dateien");
    const links = within(files).getAllByRole("link", { name: "Im Editor öffnen" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/r/proposal%2F10/editor?file=departments%2Fvertrieb%2Fvertrieb.c4v",
    ]);
    expect(within(files).getByText("gelöscht")).toBeTruthy();
    expect(within(files).getAllByRole("button", { name: "Änderungen anzeigen" })).toHaveLength(2);

    // Übernahme: clean and without new errors.
    const merge = panel("Übernahme");
    expect(merge.querySelector("[data-merge-check]")?.getAttribute("data-merge-check")).toBe(
      "ready",
    );
    expect(merge.textContent).toContain("Geprüft gegen main, Stand 9b31e07");
    expect(within(merge).getByText("Ohne Konflikte").getAttribute("data-tone")).toBe("ok");
    expect(within(merge).getByText("Keine neuen Fehler").getAttribute("data-tone")).toBe("ok");
    expect(merge.textContent).toContain(
      "„Übernehmen“ schreibt einen Merge-Commit auf main mit C4visual-Proposal: 10.",
    );

    // Verlauf: oldest first, commits for Experts.
    const timeline = within(panel("Verlauf")).getAllByRole("listitem");
    expect(timeline.map((item) => item.lastElementChild?.textContent)).toEqual([
      "Sabine Krüger hat den Vorschlag erstellt (Formular), Commit e6d4f18",
      "Sabine Krüger hat kommentiert",
      "Dirk Mertens hat eine Rückfrage gestellt",
    ]);
  });

  test("Key-User mode: plain words, names instead of keys, finding cards, no files or merge panel", async () => {
    await open({ session: KEYUSER });

    const changes = await screen.findByRole("region", { name: "Was sich ändert" });
    expect(screen.getByText(/^#10 · von Ihnen · Formular · Vertrieb · nach main/)).toBeTruthy();
    expect(screen.queryByText("proposal/10 · e6d4f18")).toBeNull();
    expect(changes.textContent).not.toContain("element:");
    expect(changes.textContent).not.toContain("→ Ergebnis der Übernahme");
    const role = block("role:vertrieb.aussendienst");
    expect(fieldLine(role, "count")).toBe("Personen10 →wird zu 12");
    expect(fieldLine(role, "uses")).toBe(
      "Nutzt+hinzugefügt Messeleads.xlsx−entfernt CRM (Leads pflegen)",
    );
    expect(fieldLine(block("element:crm"), "category")).toBe("KategorieCRM →wird zu ERP");

    const result = panel("Prüfergebnis");
    expect(within(result).getByText("Keine Fehler").getAttribute("data-tone")).toBe("ok");
    expect(within(result).queryByRole("table")).toBeNull();
    const cards = within(result).getAllByRole("listitem");
    expect(cards.map((card) => card.getAttribute("data-state"))).toEqual([
      "introduced",
      "resolved",
    ]);
    expect(cards[0]?.textContent).toContain(
      diagnosticMessage(
        "de",
        LOCAL_MESSELEADS,
        diagnosticLabels(undefined, "keyuser", proposalReview()),
      ),
    );
    expect(result.textContent).not.toContain("C4V-LOC-001");

    expect(queryPanel("Dateien")).toBeNull();
    expect(queryPanel("Übernahme")).toBeNull();
    expect(panel("Verlauf").textContent).not.toContain("Commit");
  });

  test("Management mode: the diff and the delta in plain words, no files or merge panel", async () => {
    await open({ session: VIEWER });

    const changes = await screen.findByRole("region", { name: "Änderungen am Modell" });
    expect(changes.textContent).not.toContain("role:vertrieb.aussendienst");
    expect(fieldLine(block("role:vertrieb.aussendienst"), "count")).toBe("Personen10 →wird zu 12");
    const diagnostics = panel("Diagnosen");
    expect(within(diagnostics).getByRole("table").textContent).not.toContain("C4V-LOC-001");
    expect(diagnostics.textContent).not.toContain("vertrieb.c4v");
    expect(queryPanel("Dateien")).toBeNull();
    expect(queryPanel("Übernahme")).toBeNull();
    expect(screen.queryByText("proposal/10 · e6d4f18")).toBeNull();
  });

  test("a conflict: the merge check names the files and the comparison, Key-Users get a notice", async () => {
    const expert = await open({ session: EXPERT, review: conflictReview() });
    const merge = await screen.findByRole("region", { name: "Übernahme" });
    expect(merge.querySelector("[data-merge-check]")?.getAttribute("data-merge-check")).toBe(
      "conflict",
    );
    expect(within(merge).getByText("veraltet")).toBeTruthy();
    expect(within(merge).getByText("Konflikt in 1 Datei")).toBeTruthy();
    expect(within(merge).queryByText("Ohne Konflikte")).toBeNull();
    expect(merge.querySelector('[data-conflict="content"]')?.textContent).toBe(
      "catalog/interfaces.c4vauf beiden Seiten geändert",
    );
    expect(merge.textContent).toContain(
      "Diff und Diagnosen zeigen deshalb den Stand vom Abzweig a7c90f2 bis zum Vorschlag.",
    );
    expect(panel("Änderungen am Modell").textContent).toContain("Abzweig a7c90f2 → Vorschlag");
    // The header carries the neutral "Konflikt" chip.
    expect(screen.getByText("Konflikt").getAttribute("data-tone")).toBe("neutral");
    expect(screen.queryByText(/Dieser Vorschlag muss aktualisiert werden/)).toBeNull();
    expert.unmount();

    await open({ session: KEYUSER, review: conflictReview() });
    const notice = await screen.findByText("Dieser Vorschlag muss aktualisiert werden.");
    expect(notice.closest('[role="status"]')?.textContent).toContain(
      "main hat sich inzwischen geändert",
    );
    expect(queryPanel("Übernahme")).toBeNull();
  });

  test("a new error: the merge check and the delta say so", async () => {
    const expert = await open({ session: EXPERT, review: errorReview() });
    const merge = await screen.findByRole("region", { name: "Übernahme" });
    expect(merge.querySelector("[data-merge-check]")?.getAttribute("data-merge-check")).toBe(
      "errors",
    );
    expect(within(merge).getByText("1 neuer Fehler").getAttribute("data-tone")).toBe("error");
    expect(merge.textContent).toContain("Die Übernahme brächte neue Fehler auf main");
    const diagnostics = panel("Diagnosen");
    expect(within(diagnostics).getByText("1 neuer Fehler").getAttribute("data-tone")).toBe("error");
    expect(diagnostics.querySelector('[data-code="C4V-REF-001"]')?.textContent).toContain("Fehler");
    expert.unmount();

    await open({ session: KEYUSER, review: errorReview() });
    const result = await screen.findByRole("region", { name: "Prüfergebnis" });
    expect(within(result).getByText("1 neuer Fehler").getAttribute("data-tone")).toBe("error");
    expect(within(result).queryByText("Keine Fehler")).toBeNull();
    expect(result.textContent).toContain(
      diagnosticMessage("de", REF_ERROR, diagnosticLabels(undefined, "keyuser", errorReview())),
    );
  });

  test("the target is gone: the merge check says so", async () => {
    await open({
      session: EXPERT,
      review: proposalReview({
        targetHead: null,
        mergeBase: null,
        mergeable: false,
        canMerge: false,
        compared: "head",
        from: null,
      }),
    });
    const merge = await screen.findByRole("region", { name: "Übernahme" });
    expect(merge.querySelector("[data-merge-check]")?.getAttribute("data-merge-check")).toBe(
      "targetGone",
    );
    expect(merge.textContent).toContain("Das Ziel main gibt es nicht mehr.");
    expect(panel("Änderungen am Modell").textContent).toContain("Leerer Stand → Vorschlag");
  });

  test("a merged proposal renders from its archived head, with the merge commit", async () => {
    await open({ session: EXPERT, detail: mergedDetail(), review: mergedReview() });

    const merge = await screen.findByRole("region", { name: "Übernahme" });
    expect(screen.getByText("übernommen").getAttribute("data-tone")).toBe("ok");
    expect(screen.getByText("Übernommen.").closest('[role="status"]')?.textContent).toBe(
      "Übernommen. Dirk Mertens hat den Vorschlag in main übernommen.",
    );
    expect(merge.textContent).toBe("ÜbernahmeÜbernommen auf main mit dem Merge-Commit c0ffee0.");
    // Views retain the archived proposal; Files opens the actual compared merge result.
    expect(screen.getByRole("link", { name: "In den Ansichten öffnen" }).getAttribute("href")).toBe(
      `/r/${HEAD}/landscape`,
    );
    expect(
      within(panel("Dateien")).getByRole("link", { name: "Im Editor öffnen" }).getAttribute("href"),
    ).toBe(`/r/${MERGE_COMMIT}/editor?file=departments%2Fvertrieb%2Fvertrieb.c4v`);
    expect(panel("Änderungen am Modell").textContent).toContain("main 9b31e07 → Übernahme");
    expect(panel("Verlauf").textContent).toContain(
      "Dirk Mertens hat den Vorschlag übernommen, Commit c0ffee0",
    );
    expect(screen.queryByText("veraltet")).toBeNull();
  });

  test("finding sources link to the editor at the compared commits, not to a merge result", async () => {
    const sources = () =>
      within(panel("Diagnosen"))
        .getAllByRole("row")
        .slice(1)
        .map((row) => {
          const link = within(row).queryByRole("link");
          return link === null ? row.textContent : link.getAttribute("href");
        });
    const at = (ref: string, file: string, line: number, endColumn: number) =>
      `/r/${ref}/editor?file=${encodeURIComponent(file)}&line=${line}&column=3&endLine=${line}&endColumn=${endColumn}`;

    // A clean proposal: the "to" side is the merge result, which has no ref.
    const clean = await open({ session: EXPERT });
    await screen.findByRole("region", { name: "Diagnosen" });
    expect(within(panel("Diagnosen")).queryAllByRole("link")).toEqual([]);
    expect(panel("Diagnosen").textContent).toContain("departments/vertrieb/vertrieb.c4v:15");
    expect(panel("Diagnosen").textContent).toContain("departments/einkauf/einkauf.c4v:20");
    clean.unmount();

    // A conflict (`head`): new findings at the proposal head, fixed ones at the merge base.
    const conflict = await open({ session: EXPERT, review: conflictReview() });
    await screen.findByRole("region", { name: "Diagnosen" });
    expect(sources()).toEqual([
      at(HEAD, "departments/vertrieb/vertrieb.c4v", 15, 13),
      at(MERGE_BASE, "departments/einkauf/einkauf.c4v", 20, 13),
    ]);
    conflict.unmount();

    // Merged: new findings at the merge commit, fixed ones at the target head it landed on.
    await open({ session: EXPERT, detail: mergedDetail(), review: mergedReview() });
    await screen.findByRole("region", { name: "Diagnosen" });
    expect(sources()).toEqual([
      at(MERGE_COMMIT, "departments/vertrieb/vertrieb.c4v", 15, 13),
      at(TARGET_HEAD, "departments/einkauf/einkauf.c4v", 20, 13),
    ]);
  });

  test("a declined proposal shows the reviewer's reason", async () => {
    await open({
      session: KEYUSER,
      detail: declinedDetail(),
      review: proposalReview({
        status: "declined",
        compared: "head",
        from: proposalDetail().base,
        mergeable: false,
        canMerge: false,
      }),
    });

    const note = (await screen.findByText("Abgelehnt.")).closest('[role="status"]');
    expect(note?.textContent).toBe("Abgelehnt. Dirk Mertens: „Die Liste gibt es nicht mehr.“");
    expect(screen.getByText("abgelehnt").getAttribute("data-tone")).toBe("neutral");
    expect(panel("Verlauf").textContent).toContain(
      "Dirk Mertens hat den Vorschlag abgelehnt: „Die Liste gibt es nicht mehr.“",
    );
    expect(screen.getByRole("link", { name: "In den Ansichten öffnen" }).getAttribute("href")).toBe(
      `/r/${HEAD}/landscape`,
    );
  });

  test("an interview proposal is marked in the header", async () => {
    await open({ session: VIEWER, detail: proposalDetail({ origin: "interview" }) });

    const chip = await screen.findByText("aus dem Interview");
    expect(chip.getAttribute("data-tone")).toBe("accent");
    expect(screen.getByText(/^#10 · von Sabine Krüger · Interview · /)).toBeTruthy();
  });

  test("an AI proposal (#399): origin „KI-Entwurf“, the description as text with the report linked", async () => {
    const report = "6f1c2a3b-0000-4000-8000-000000000002";
    await open({
      session: EXPERT,
      detail: proposalDetail({
        origin: "ai",
        description: [
          "Entwurf der KI aus einer Idee der KI-Bewertung des Wertstroms „Order-to-Cash“:",
          "",
          "> <b>Die Übergabe</b> automatisieren.",
          "",
          `KI-Bewertung: /r/main/process?stream=o2c&report=${report}`,
        ].join("\n"),
      }),
    });
    const link = await screen.findByRole("link", {
      name: `/r/main/process?stream=o2c&report=${report}`,
    });
    expect(link.getAttribute("href")).toBe(`/r/main/process?stream=o2c&report=${report}`);
    expect(link.parentElement?.textContent).toBe(
      `KI-Bewertung: /r/main/process?stream=o2c&report=${report}`,
    );
    // Plain text, never HTML.
    expect(screen.getByText("> <b>Die Übergabe</b> automatisieren.")).toBeTruthy();
    expect(screen.getByText(/^#10 · von Sabine Krüger · KI-Entwurf · /)).toBeTruthy();
  });

  test("an unknown proposal, a broken number and a failed review", async () => {
    const missing = await open({
      session: EXPERT,
      detail: 404,
      url: "/r/main/review/proposals/99",
    });
    expect((await screen.findByRole("alert")).textContent).toBe("Vorschlag #99 gibt es nicht.");
    missing.unmount();

    const broken = await open({ session: EXPERT, url: "/r/main/review/proposals/01" });
    expect(await screen.findByText("Seite nicht gefunden")).toBeTruthy();
    broken.unmount();

    await open({ session: EXPERT, review: 500 });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Die Prüfung konnte nicht geladen werden.",
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Messeleads.xlsx im Außendienst",
    );
    expect(panel("Beschreibung").textContent).toContain("Auf Messen erfassen wir Leads");
    expect(panel("Verlauf")).toBeTruthy();
  });

  test("a review whose head commit is gone after a partial restore: proposal_head_missing", async () => {
    const german = await open({ session: EXPERT, review: HEAD_MISSING });
    const text = (await screen.findByRole("alert")).textContent;
    // The sentence and that an admin must restore the backup, as on every other path.
    expect(text).toBe(
      "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
    );
    expect(text).not.toBe(resources.de.ui.proposals.review.reviewError);
    // The header and the timeline still render from the proposal's detail; no merge panel.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Messeleads.xlsx im Außendienst",
    );
    expect(panel(resources.de.ui.proposals.review.timeline.title)).toBeTruthy();
    expect(queryPanel(resources.de.ui.proposals.review.merge.title)).toBeNull();
    german.unmount();

    await open({ session: EXPERT, locale: "en", review: HEAD_MISSING });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.",
    );
  });

  test("English", async () => {
    await open({ session: EXPERT, locale: "en", review: conflictReview() });

    const merge = await screen.findByRole("region", { name: "Merge" });
    expect(screen.getByText("Review · Proposals")).toBeTruthy();
    expect(
      screen.getByText(/^#10 · by Sabine Krüger · Form · Vertrieb · into main · created /),
    ).toBeTruthy();
    expect(within(merge).getByText("Conflict in 1 file")).toBeTruthy();
    expect(panel("Changes to the model")).toBeTruthy();
    expect(fieldLine(block("role:vertrieb.aussendienst"), "count")).toBe(
      "People count10 →becomes 12",
    );
    expect(panel("History").textContent).toContain("Dirk Mertens requested changes");
  });
});

// --- No hard-coded strings -----------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

function markedI18n() {
  const marked = {
    ...resources.de,
    ui: mark(resources.de.ui) as LocaleResources["ui"],
    enums: mark(resources.de.enums) as LocaleResources["enums"],
  };
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: marked },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** Company data, codes, paths, ids and commits that the page shows as they are. */
const DATA =
  /^(?:main|DM|SK|Dirk Mertens|Sabine Krüger|Die Liste füllt der Außendienst auf jeder Messe\.\nDanach tippt der Innendienst die Leads ins CRM\.|Bitte nehmen Sie die Übergabe ins CRM mit „Daten fließen anders“ auf\.|C4visual|C4V-[A-Z]+-\d{3}|#10|[0-9a-f]{7}|proposal\/10|\d{1,2}\. [A-Z][a-z]{2}\. \d{4}|Messeleads\.xlsx|CRM|Leads pflegen|Außendienst|Lieferantenbewertung\.xlsx|(?:element|role|org):[a-z_.]+|[a-z]+|[\w./-]+\.c4v(?::\d+)?|C4visual-Proposal: 10|Messeleads\.xlsx im Außendienst|Auf Messen erfassen wir Leads in einer Excel-Liste\.)$/;

/** Waits for the Gespräch's thread (the Rückfrage `c2`). */
async function threadShown(): Promise<void> {
  await waitFor(() => {
    if (document.querySelector('[data-comment="c2"]') === null) throw new Error("no thread");
  });
}

function unmarkedTexts(root: HTMLElement, messages: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const known =
      text.includes("⟦") ||
      text.includes("⟧") ||
      DATA.test(text) ||
      messages.has(text) ||
      CODE_NAMES.has(text) ||
      // The bold lead-in of a note (`<b>` of a Trans text): marked around the whole sentence.
      (node.parentElement?.tagName === "B" &&
        (node.parentElement.parentElement?.textContent ?? "").startsWith("⟦"));
    if (/\p{L}/u.test(text) && !known) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (
        value !== null &&
        /\p{L}/u.test(value) &&
        !value.includes("⟦") &&
        !/\d/.test(value) &&
        !DATA.test(value)
      ) {
        found.push(value);
      }
    }
  }
  return found;
}

describe("no hard-coded strings on the review page", () => {
  const messages = new Set(
    (["management", "keyuser", "expert"] as const).flatMap((audience) =>
      [LOCAL_MESSELEADS, SHADOW_IT, REF_ERROR].map((diagnostic) =>
        diagnosticMessage(
          "de",
          diagnostic,
          diagnosticLabels(undefined, audience, proposalReview()),
        ),
      ),
    ),
  );

  test.each([
    ["expert", EXPERT],
    ["keyuser", KEYUSER],
    ["management", VIEWER],
  ] as const)("%s mode, clean and with a conflict", async (_mode, user) => {
    // With the thread of the designs: the Gespräch, its chips and the diff rows' comment buttons.
    const clean = await open({ session: user, i18n: markedI18n(), comments: proposalComments() });
    await screen.findByText("⟦Neu⟧");
    await threadShown();
    // The page itself; the shell has its own test.
    const page = document.querySelector("main") ?? document.body;
    expect(unmarkedTexts(page as HTMLElement, messages)).toEqual([]);
    clean.unmount();

    await open({
      session: user,
      i18n: markedI18n(),
      review: conflictReview(),
      comments: proposalComments(),
    });
    await screen.findByText("⟦Neu⟧");
    await threadShown();
    expect(
      unmarkedTexts((document.querySelector("main") ?? document.body) as HTMLElement, messages),
    ).toEqual([]);
  });

  test("a review whose head commit is gone (proposal_head_missing)", async () => {
    await open({ session: EXPERT, i18n: markedI18n(), review: HEAD_MISSING });
    // `headMissingRestore` nests `headMissing` (`$t(…)`): both come from the resources.
    const { headMissing, headMissingRestore } = resources.de.ui.proposals.review;
    expect((await screen.findByRole("alert")).textContent).toBe(
      `⟦${headMissingRestore.replace("$t(proposals.review.headMissing)", `⟦${headMissing}⟧`)}⟧`,
    );
    expect(
      unmarkedTexts((document.querySelector("main") ?? document.body) as HTMLElement, messages),
    ).toEqual([]);
  });

  test("closed proposals", async () => {
    await open({
      session: EXPERT,
      i18n: markedI18n(),
      detail: mergedDetail(),
      review: mergedReview(),
      comments: proposalComments(),
    });
    await screen.findByText("⟦Neu⟧");
    await threadShown();
    expect(
      unmarkedTexts((document.querySelector("main") ?? document.body) as HTMLElement, messages),
    ).toEqual([]);
  });
});

describe("stored operation summaries", () => {
  test.each([
    [KEYUSER, "de", "Rolle „Disponent“ in Vertrieb anlegen", "Beschreibung von Vertrieb ändern"],
    [EXPERT, "en", "Add the role “Disponent” to vertrieb", "Change the description of vertrieb"],
  ] as const)(
    "renders ordered batches in existing description, localized for the audience",
    async (viewer, locale, first, second) => {
      await open({
        session: viewer,
        locale,
        detail: proposalDetail({
          operations: [
            {
              commit: "a".repeat(40),
              summaries: [
                { op: "addRole", params: { department: "org:vertrieb", name: "Disponent" } },
              ],
              extraPaths: [],
            },
            {
              commit: "b".repeat(40),
              summaries: [{ op: "setDescription", params: { element: "org:vertrieb" } }],
              extraPaths: ["departments/vertrieb/processes/o2c.bpmn"],
            },
          ],
        }),
      });
      const description = await screen.findByRole("region", {
        name: locale === "de" ? "Beschreibung" : "Description",
      });
      await waitFor(() =>
        expect(
          within(description)
            .getAllByRole("listitem")
            .map((item) => item.textContent),
        ).toEqual([first, second]),
      );
      expect(description.textContent).not.toContain("departments/vertrieb");
    },
  );

  test("older file-sourced proposals keep the description without a summary list", async () => {
    await open({ session: KEYUSER, detail: proposalDetail({ origin: "upload" }) });
    const description = await screen.findByRole("region", { name: "Beschreibung" });
    expect(
      within(description).getByText("Auf Messen erfassen wir Leads in einer Excel-Liste."),
    ).toBeTruthy();
    expect(within(description).queryByRole("list")).toBeNull();
  });
});

test.each([
  [KEYUSER, "de", "Freitext neu anlegen (Zeilen: 2)", false],
  [EXPERT, "en", "Create free text in departments/vertrieb/notes.c4v (2 lines)", true],
] as const)(
  "stored fallback marker follows the review audience without exposing source text",
  async (viewer, locale, expected, technical) => {
    await open({
      session: viewer,
      locale,
      detail: proposalDetail({
        operations: [
          {
            commit: "c".repeat(40),
            summaries: [
              {
                op: "writeDepartmentText",
                params: { path: "departments/vertrieb/notes.c4v", mode: "create", lines: 2 },
              },
            ],
            extraPaths: [],
          },
        ],
      }),
    });
    const description = await screen.findByRole("region", {
      name: locale === "de" ? "Beschreibung" : "Description",
    });
    await waitFor(() =>
      expect(within(description).getByRole("listitem").textContent).toBe(expected),
    );
    expect(description.textContent?.includes("departments/vertrieb/notes.c4v")).toBe(technical);
  },
);

describe("a renamed element", () => {
  /** The review of an F2 rename `plm` → `teamcenter`: one changed element under its new key. */
  function renameReview(): ProposalReview {
    return proposalReview({
      diff: {
        added: [],
        removed: [],
        changed: [
          {
            key: "element:teamcenter",
            kind: "system",
            fields: [
              { type: "value", path: ["key"], before: "element:plm", after: "element:teamcenter" },
              { type: "value", path: ["name"], before: "PLM", after: "Teamcenter" },
            ],
          },
        ],
      },
      diagnostics: { introduced: [], resolved: [] },
      names: { "element:plm": "PLM", "element:teamcenter": "Teamcenter" },
    });
  }

  test("Key-User mode: a labelled row with both names, no keys", async () => {
    await open({ session: KEYUSER, review: renameReview() });
    const changes = await screen.findByRole("region", { name: "Was sich ändert" });
    expect(fieldLine(block("element:teamcenter"), "key")).toBe("UmbenanntPLM →wird zu Teamcenter");
    expect(changes.textContent).not.toContain("element:");
  });

  test("Expert mode: the label with its field path, both keys", async () => {
    await open({ session: EXPERT, review: renameReview() });
    await screen.findByRole("region", { name: "Änderungen am Modell" });
    expect(fieldLine(block("element:teamcenter"), "key")).toBe(
      "Umbenannt keyelement:plm →wird zu element:teamcenter",
    );
  });
});

describe("a renamed element that keeps its name", () => {
  /** The review of an F2 rename `plm` → `plm_system` that keeps the name "PLM". */
  function sameNameReview(): ProposalReview {
    return proposalReview({
      diff: {
        added: [],
        removed: [],
        changed: [
          {
            key: "element:plm_system",
            kind: "system",
            fields: [
              { type: "value", path: ["key"], before: "element:plm", after: "element:plm_system" },
            ],
          },
        ],
      },
      diagnostics: { introduced: [], resolved: [] },
      names: { "element:plm": "PLM", "element:plm_system": "PLM" },
    });
  }

  test.each([
    ["de", "Was sich ändert", "UmbenanntKennung geändert"],
    ["en", "What changes", "RenamedIdentifier changed"],
  ] as const)(
    "Key-User mode (%s): the row says the identifier changed, no keys",
    async (locale, region, expected) => {
      await open({ session: KEYUSER, locale, review: sameNameReview() });
      const changes = await screen.findByRole("region", { name: region });
      const line = block("element:plm_system").querySelector('[data-field="key"]');
      expect(line?.textContent).toBe(expected);
      // The value in text-3, no arrow and no key.
      expect(line?.lastElementChild?.firstElementChild?.className).toContain("text-text-3");
      expect(changes.textContent).not.toContain("→");
      expect(changes.textContent).not.toContain("element:");
      expect(changes.textContent).not.toContain("plm_system");
    },
  );

  test("Expert mode keeps both keys", async () => {
    await open({ session: EXPERT, review: sameNameReview() });
    await screen.findByRole("region", { name: "Änderungen am Modell" });
    expect(fieldLine(block("element:plm_system"), "key")).toBe(
      "Umbenannt keyelement:plm →wird zu element:plm_system",
    );
  });
});

test("closed proposal pages read their retained head instead of a deleted branch", async () => {
  const requests: ApiRequest[] = [];
  const detail = mergedDetail();
  const proposals = proposalReviewRoutes({ detail, review: mergedReview() });
  const refs = reviewRoutes();
  await renderApp({
    url: `/r/${encodeURIComponent(detail.ref)}/review/proposals/${detail.number}`,
    session: EXPERT,
    routes: (request) => {
      requests.push(request);
      return proposals.routes(request) ?? refs(request);
    },
  });
  await screen.findByText("Neu");
  await waitFor(() =>
    expect(requests.some((r) => r.url.includes(`/refs/${detail.head}/model`))).toBe(true),
  );
  expect(
    requests.some((r) => r.url.includes(`/refs/${encodeURIComponent(detail.ref)}/model`)),
  ).toBe(false);
});
