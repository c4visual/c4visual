// The actions of a proposal's review page (web-proposal-actions): Übernehmen, Ablehnen and
// Zurückziehen per role, author and mode; the merge confirmation and the line that says
// why a mode shows no actions; refusals with their notes and reloads; the invalidation after a
// close. The Rückfrage action and the comment box: proposal-actions-comment-box.test.tsx.
import { QueryObserver } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, onTestFinished, test } from "vitest";
import { compiledQuery } from "../src/features/views/compiled";
import { refQueryKey } from "../src/lib/api";
import { saveAudience } from "../src/preferences/audience";
import { apiCalls, apiErrorResponse } from "./helpers";
import {
  ADMIN,
  button,
  confirmMerge,
  count,
  EXPERT,
  headerButtons,
  OTHER_KEYUSER,
  open,
  openMerge,
  proposalServer,
  type Refusal,
  SABINE_EXPERT,
  SABINE_KEYUSER,
  VIEWER,
} from "./proposal-action-fixtures";
import { HEAD } from "./proposal-fixtures";
import {
  conflictReview,
  errorReview,
  mergedDetail,
  mergedReview,
  proposalComments,
  proposalDetail,
  TARGET_HEAD,
} from "./proposal-review-fixtures";
import { REF_ERROR } from "./review-fixtures";

describe("visibility by role, author and mode", () => {
  test("an Expert reviewer: Titel bearbeiten, Ablehnen, Rückfrage and Übernehmen", async () => {
    await open(EXPERT);
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Ablehnen", "Rückfrage", "Übernehmen"]);
  });

  test("an admin reviews like an Expert in Expert mode; Management mode, the admin's default, has none", async () => {
    const management = await open(ADMIN);
    expect(headerButtons()).toEqual([]);
    management.unmount();

    saveAudience("u-admin", "expert");
    await open(ADMIN);
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Ablehnen", "Rückfrage", "Übernehmen"]);
  });

  test("an Expert author withdraws and keeps the reviewer's actions, without a Rückfrage", async () => {
    await open(SABINE_EXPERT);
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Zurückziehen", "Ablehnen", "Übernehmen"]);
  });

  test("a Key-User author edits the texts and withdraws; another Key-User and a viewer get no actions", async () => {
    const author = await open(SABINE_KEYUSER);
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Zurückziehen"]);
    author.unmount();

    const other = await open(OTHER_KEYUSER);
    expect(headerButtons()).toEqual([]);
    other.unmount();

    await open(VIEWER);
    expect(headerButtons()).toEqual([]);
  });

  test("the author of an interview proposal sees no Zurückziehen and no Titel bearbeiten; an Expert still declines it", async () => {
    const interview = () => proposalServer({ detail: proposalDetail({ origin: "interview" }) });
    const keyuser = await open(SABINE_KEYUSER, interview());
    expect(headerButtons()).toEqual([]);
    expect(button("Zurückziehen")).toBeNull();
    keyuser.unmount();

    const expertAuthor = await open(SABINE_EXPERT, interview());
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Ablehnen", "Übernehmen"]);
    expertAuthor.unmount();

    await open(EXPERT, interview());
    expect(headerButtons()).toEqual(["Titel bearbeiten", "Ablehnen", "Rückfrage", "Übernehmen"]);
  });

  test("a closed proposal has no actions; a merged one offers only its counter-change", async () => {
    await open(EXPERT, proposalServer({ detail: mergedDetail(), review: mergedReview() }));
    expect(headerButtons()).toEqual(["Gegenänderung vorschlagen"]);
  });
});

describe("why a mode shows no Übernehmen", () => {
  const HINT = "Zum Übernehmen oder Ablehnen wechseln Sie oben in den Modus Expert.";
  const hint = () => document.querySelector('[data-notice="switch-mode"]');

  test("an admin in Management mode, the admin's default, reads where the actions are", async () => {
    const management = await open(ADMIN);
    expect(hint()?.textContent).toBe(HINT);
    // The bordered neutral note of the page's other notices; no button.
    expect(hint()?.className).toContain("border-border bg-surface-subtle");
    expect(hint()?.querySelector("button, a")).toBeNull();
    management.unmount();

    saveAudience("u-admin", "expert");
    await open(ADMIN);
    expect(hint()).toBeNull();
  });

  test("an Expert in Key-User mode reads it too; in Expert mode it is gone", async () => {
    saveAudience("u-dirk", "keyuser");
    const keyuser = await open(EXPERT);
    expect(hint()?.textContent).toBe(HINT);
    keyuser.unmount();

    saveAudience("u-dirk", "expert");
    await open(EXPERT);
    expect(hint()).toBeNull();
  });

  test("a Key-User and a viewer, who may not merge, and a closed proposal get no line", async () => {
    const keyuser = await open(SABINE_KEYUSER);
    expect(hint()).toBeNull();
    keyuser.unmount();

    const viewer = await open(VIEWER);
    expect(hint()).toBeNull();
    viewer.unmount();

    await open(ADMIN, proposalServer({ detail: mergedDetail(), review: mergedReview() }));
    expect(hint()).toBeNull();
  });

  test("English", async () => {
    await open(ADMIN, proposalServer({}), "en");
    expect(hint()?.textContent).toBe("To merge or decline, switch to Expert mode at the top.");
  });
});

describe("Übernehmen", () => {
  test("asks once, then merges both reviewed heads and reloads the proposal, the refs and the target", async () => {
    const { server, fetchMock, user, queryClient } = await open(
      EXPERT,
      proposalServer({ detail: proposalDetail({ reviewState: undefined }) }),
    );
    // A separate active target consumer must refresh after merge. The review itself reads
    // immutable proposal.head, so it no longer subscribes to main merely for names.
    const target = new QueryObserver(queryClient, compiledQuery("main"));
    onTestFinished(target.subscribe(() => {}));
    await waitFor(() => expect(target.getCurrentResult().data).toBeDefined());
    const before = apiCalls(fetchMock);

    const merge = button("Übernehmen") as HTMLButtonElement;
    expect(merge.disabled).toBe(false);
    await user.click(merge);

    // The confirmation names the target and that the app cannot take the merge back.
    const dialog = await screen.findByRole("dialog", { name: "Vorschlag #10 in main übernehmen?" });
    expect(dialog.className).toContain("w-[520px]");
    expect(dialog.textContent).toContain(
      "Das schreibt einen Merge-Commit auf main. Es lässt sich in der App nicht rückgängig machen.",
    );
    // No Rückfrage is open: nothing between the header and the buttons.
    expect(dialog.querySelector("[data-merge-note]")).toBeNull();
    const confirm = within(dialog).getByRole("button", { name: "Übernehmen" });
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    expect(confirm.parentElement?.className).toContain("border-t");
    expect(server.writes).toEqual([]);
    await user.click(confirm);

    await screen.findByText("Übernommen.");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual([
      { write: "merge", body: { expectedHead: HEAD, expectedTargetHead: TARGET_HEAD } },
    ]);
    const after = apiCalls(fetchMock).slice(before.length);
    expect(after[0]).toBe("POST /api/v1/proposals/10/merge");
    // The invalidation: the proposal (detail and review), the ref list, the target's model.
    await waitFor(() => {
      const calls = apiCalls(fetchMock).slice(before.length);
      expect(count(calls, "GET /api/v1/proposals/10")).toBe(1);
      expect(count(calls, "GET /api/v1/proposals/10/review")).toBe(1);
      expect(count(calls, "GET /api/v1/refs")).toBe(1);
      expect(count(calls, "GET /api/v1/refs/main/model")).toBe(1);
    });
    // Merged: only the counter-change is left.
    expect(headerButtons()).toEqual(["Gegenänderung vorschlagen"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("Enter on the header's button only opens the question: the focus is on Abbrechen", async () => {
    const { server, user } = await open(EXPERT);
    (button("Übernehmen") as HTMLButtonElement).focus();
    await user.keyboard("{Enter}");

    const dialog = await screen.findByRole("dialog");
    const cancel = within(dialog).getByRole("button", { name: "Abbrechen" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    // A second Enter cancels; nothing was sent.
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual([]);
    expect(headerButtons()).toContain("Übernehmen");
  });

  test("Abbrechen and Esc send nothing", async () => {
    const { server, user } = await open(EXPERT);
    let dialog = await openMerge(user);
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    dialog = await openMerge(user);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual([]);
  });

  test("an open Rückfrage is named in the question, with who asked", async () => {
    // Proposal #10 waits for its author: Dirk Mertens asked (the thread's `c2`). Its author, an
    // Expert herself, merges it.
    const thread = proposalComments();
    const named = await open(SABINE_EXPERT, proposalServer({ comments: thread }));
    let dialog = await openMerge(named.user);
    const note = await waitFor(() => {
      const element = dialog.querySelector('[data-merge-note="changes-requested"]');
      expect(element?.textContent).toBe(
        "Die Rückfrage von Dirk Mertens ist noch nicht beantwortet. Mit dem Übernehmen wird der Vorschlag trotzdem geschlossen.",
      );
      return element as HTMLElement;
    });
    // The confirming button is described by the note.
    const confirm = within(dialog).getByRole("button", { name: "Übernehmen" });
    expect(confirm.getAttribute("aria-describedby")).toBe(note.id);
    named.unmount();

    // The Rückfrage's comment was deleted: the state is still open, without a name.
    const unnamed = await open(SABINE_EXPERT, proposalServer({}));
    dialog = await openMerge(unnamed.user);
    expect(dialog.querySelector("[data-merge-note]")?.textContent).toBe(
      "Eine Rückfrage ist noch nicht beantwortet. Mit dem Übernehmen wird der Vorschlag trotzdem geschlossen.",
    );
    unnamed.unmount();

    const english = await open(SABINE_EXPERT, proposalServer({ comments: thread }), "en");
    dialog = await openMerge(english.user, "Merge");
    await waitFor(() =>
      expect(dialog.querySelector("[data-merge-note]")?.textContent).toBe(
        "Changes requested by Dirk Mertens are not answered yet. Merging closes the proposal anyway.",
      ),
    );
  });

  test("the question names a scenario target", async () => {
    const { user } = await open(
      EXPERT,
      proposalServer({ detail: proposalDetail({ target: "scenario/soll-2027" }) }),
    );
    const dialog = await openMerge(user);
    expect(
      within(dialog).getByRole("heading", {
        name: "Vorschlag #10 in scenario/soll-2027 übernehmen?",
      }),
    ).toBeTruthy();
    expect(dialog.textContent).toContain("Das schreibt einen Merge-Commit auf scenario/soll-2027.");
  });

  test("disabled with its reason while the review says it cannot merge", async () => {
    const conflict = await open(EXPERT, proposalServer({ review: conflictReview() }));
    let merge = button("Übernehmen") as HTMLButtonElement;
    expect(merge.disabled).toBe(true);
    const reason = document.getElementById(merge.getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toBe("Erst aktualisieren: Konflikt mit main");
    conflict.unmount();

    await open(EXPERT, proposalServer({ review: errorReview() }));
    merge = button("Übernehmen") as HTMLButtonElement;
    expect(merge.disabled).toBe(true);
    expect(document.getElementById(merge.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Erst beheben: 1 neuer Fehler auf main",
    );
  });

  test("a moved proposal head (409): the note, and the page reloads", async () => {
    const server = proposalServer({
      refuse: { merge: { status: 409, code: "proposal_changed" } },
      after: { detail: proposalDetail(), review: conflictReview() },
    });
    const { user, queryClient } = await open(EXPERT, server);
    // Compiled models of both heads, as the ref switcher or the views may hold them.
    const branch = [...refQueryKey("proposal/10"), "model"];
    const target = [...refQueryKey("main"), "probe"];
    queryClient.setQueryData(branch, "old head");
    queryClient.setQueryData(target, "old target");

    await confirmMerge(user);

    // A refusal that reloads closes the question; its note goes under the header.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const notice = await screen.findByRole("alert");
    expect(notice.getAttribute("data-action-notice")).toBe("proposalChanged");
    // Either head may have moved: both compiles are stale.
    await waitFor(() => {
      expect(queryClient.getQueryState(branch)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(target)?.isInvalidated).toBe(true);
    });
    expect(notice.textContent).toBe(
      "Der Vorschlag hat sich geändert. Seit Sie ihn geöffnet haben, kamen neue Commits dazu. Die Seite zeigt jetzt den neuen Stand; bitte prüfen Sie ihn erneut.",
    );
    // The reloaded review conflicts now: "Übernehmen" is disabled with the new reason.
    await waitFor(() => expect((button("Übernehmen") as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByText("Erst aktualisieren: Konflikt mit main")).toBeTruthy();
  });

  test("conflict and error texts of the other refusals", async () => {
    const cases: readonly [Refusal, string][] = [
      [
        { status: 409, code: "ref_changed" },
        "main hat sich geändert. Die Seite zeigt jetzt die Prüfung gegen den neuen Stand; bitte prüfen Sie erneut.",
      ],
      [
        {
          status: 409,
          code: "merge_conflict",
          details: { conflicts: [{ path: "catalog/interfaces.c4v", kind: "content" }] },
        },
        "Konflikt mit main. main hat sich bewegt, und 1 Datei wurde auf beiden Seiten geändert. Erst aktualisieren; die Seite zeigt jetzt die aktuelle Prüfung.",
      ],
      [
        { status: 422, code: "compile_errors", details: { introduced: [REF_ERROR] } },
        "Neue Fehler auf main. Die Übernahme brächte inzwischen 1 neuen Fehler; die Seite zeigt jetzt die aktuelle Prüfung.",
      ],
      [
        { status: 409, code: "proposal_not_open" },
        "Der Vorschlag ist schon geschlossen. Jemand hat ihn inzwischen übernommen, abgelehnt oder zurückgezogen; die Seite zeigt jetzt seinen Stand.",
      ],
      [
        { status: 403, code: "forbidden" },
        "Dafür fehlen Ihnen die Rechte. Der Server hat die Aktion abgelehnt.",
      ],
    ];
    for (const [refusal, text] of cases) {
      const { user, unmount } = await open(EXPERT, proposalServer({ refuse: { merge: refusal } }));
      const dialog = await confirmMerge(user);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(text);
      // Only the refusal that does not reload (no rights) stays in the question.
      expect(dialog.contains(alert)).toBe(refusal.code === "forbidden");
      unmount();
    }
  });

  test("a gone head commit (404 proposal_head_missing): the restore note in de and en, no reload", async () => {
    // The Übernahme says why and that an admin must restore the backup, as the refresh does.
    const texts = {
      de: "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
      en: "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.",
    };
    const names = { de: "Übernehmen", en: "Merge" };
    for (const locale of ["de", "en"] as const) {
      const server = proposalServer({
        refuse: { merge: { status: 404, code: "proposal_head_missing" } },
      });
      const { user, fetchMock, unmount } = await open(EXPERT, server, locale);
      const before = apiCalls(fetchMock).length;
      const dialog = await confirmMerge(user, names[locale]);
      // It stays in the question, as in the decline and withdraw dialogs.
      const notice = await within(dialog).findByRole("alert");
      expect(notice.textContent).toBe(texts[locale]);
      // Reloading cannot bring the head back: the page stays as it is.
      expect(apiCalls(fetchMock).slice(before)).toEqual(["POST /api/v1/proposals/10/merge"]);
      unmount();
    }
  });

  test("English: the button, the question, its reason and a note", async () => {
    const { user, unmount } = await open(
      EXPERT,
      proposalServer({ refuse: { merge: { status: 409, code: "ref_changed" } } }),
      "en",
    );
    const dialog = await openMerge(user, "Merge");
    expect(
      within(dialog).getByRole("heading", { name: "Merge proposal #10 into main?" }),
    ).toBeTruthy();
    expect(dialog.textContent).toContain(
      "This writes one merge commit to main. It cannot be undone in the app.",
    );
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "main has changed. The page now shows the check against the new state; please review again.",
    );
    unmount();

    await open(EXPERT, proposalServer({ review: conflictReview() }), "en");
    expect(screen.getByText("Update first: conflict with main")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
  });
});

describe("Ablehnen", () => {
  test("asks for a reason, declines, and the page shows the closed proposal", async () => {
    const { server, user } = await open(EXPERT);

    await user.click(button("Ablehnen") as HTMLButtonElement);
    const dialog = await screen.findByRole("dialog", { name: "Vorschlag #10 ablehnen" });
    const confirm = within(dialog).getByRole("button", { name: "Ablehnen" }) as HTMLButtonElement;
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    expect(confirm.parentElement?.className).toContain("border-t");
    expect(confirm.disabled).toBe(true);
    await user.type(within(dialog).getByLabelText("Grund"), "  Die Liste gibt es nicht mehr. ");
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual([
      { write: "decline", body: { reason: "Die Liste gibt es nicht mehr." } },
    ]);
    expect((await screen.findByText("Abgelehnt.")).closest('[role="status"]')?.textContent).toBe(
      "Abgelehnt. Dirk Mertens: „Die Liste gibt es nicht mehr.“",
    );
    expect(headerButtons()).toEqual([]);
  });

  test("cancel sends nothing", async () => {
    const { server, user } = await open(EXPERT);
    await user.click(button("Ablehnen") as HTMLButtonElement);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual([]);
  });

  test("Escape and Abbrechen while the decline is sent keep the dialog and its reason", async () => {
    const server = proposalServer({});
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = await open(EXPERT, {
      ...server,
      routes: (request) =>
        request.method === "POST" && request.url.endsWith("/decline")
          ? held.then(() => server.routes(request))
          : server.routes(request),
    });

    await user.click(button("Ablehnen") as HTMLButtonElement);
    const dialog = await screen.findByRole("dialog");
    const reason = within(dialog).getByLabelText("Grund") as HTMLTextAreaElement;
    await user.type(reason, "Doppelt");
    await user.click(within(dialog).getByRole("button", { name: "Ablehnen" }));
    await within(dialog).findByRole("button", { name: "Wird abgelehnt …" });

    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(reason.value).toBe("Doppelt");

    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("closed meanwhile (409): the dialog closes, the note shows, the page reloads", async () => {
    const server = proposalServer({
      refuse: { decline: { status: 409, code: "proposal_not_open" } },
      after: { detail: mergedDetail(), review: mergedReview() },
    });
    const { user } = await open(EXPERT, server);

    await user.click(button("Ablehnen") as HTMLButtonElement);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Grund"), "Doppelt");
    await user.click(within(dialog).getByRole("button", { name: "Ablehnen" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Der Vorschlag ist schon geschlossen.",
    );
    await screen.findByText("Übernommen.");
  });

  test("forbidden stays in the open dialog", async () => {
    const server = proposalServer({ refuse: { decline: { status: 403, code: "forbidden" } } });
    const { user } = await open(EXPERT, server);

    await user.click(button("Ablehnen") as HTMLButtonElement);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Grund"), "Doppelt");
    await user.click(within(dialog).getByRole("button", { name: "Ablehnen" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Dafür fehlen Ihnen die Rechte. Der Server hat die Aktion abgelehnt.",
    );
    expect(screen.getByRole("dialog")).toBe(dialog);
  });
});

describe("Zurückziehen", () => {
  test("the author confirms, and the page shows the withdrawn proposal", async () => {
    const { server, user } = await open(SABINE_KEYUSER);

    await user.click(button("Zurückziehen") as HTMLButtonElement);
    const dialog = await screen.findByRole("dialog", { name: "Vorschlag #10 zurückziehen?" });
    const confirm = within(dialog).getByRole("button", { name: "Zurückziehen" });
    // A short confirm dialog's footer: the 1px top border of the leave dialogs.
    expect(confirm.parentElement?.className).toContain("border-t");
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.writes).toEqual([{ write: "withdraw", body: undefined }]);
    expect(
      (await screen.findByText("Zurückgezogen.")).closest('[role="status"]')?.textContent,
    ).toBe("Zurückgezogen. Sabine Krüger hat den Vorschlag zurückgezogen.");
    expect(headerButtons()).toEqual([]);
  });

  test("nobody knows whether a decline came in: it says so, and the typed reason stays (#979)", async () => {
    const { user, fetchMock } = await open(EXPERT);
    const original = fetchMock.getMockImplementation() as NonNullable<
      ReturnType<typeof fetchMock.getMockImplementation>
    >;
    let sent = 0;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).startsWith("/api/v1/requests/")) return apiErrorResponse(404, "not_found");
      if (init?.method !== "POST") return original(input, init);
      sent++;
      throw new TypeError("offline");
    });

    await user.click(button("Ablehnen") as HTMLButtonElement);
    const dialog = await screen.findByRole("dialog");
    const reason = within(dialog).getByRole<HTMLTextAreaElement>("textbox");
    await user.click(reason);
    await user.paste("Passt nicht zum Einkauf");
    await user.click(within(dialog).getByRole("button", { name: "Ablehnen" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Ob das angekommen ist, ist nicht bekannt. Die Verbindung zum Server ist abgebrochen. Laden Sie die Seite neu und sehen Sie nach, wie der Vorschlag steht, bevor Sie es noch einmal versuchen.",
    );
    expect(reason.value).toBe("Passt nicht zum Einkauf");
    expect(sent).toBe(1);
  });
});
