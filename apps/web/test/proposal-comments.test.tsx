// The Gespräch of a proposal's review page (Proposal and ProposalKeyUser designs): the
// thread with plain text, own edits and deletes, anchors to changed elements from the diff rows,
// the Rückfrage marking for Experts and admins, the author's notice while a Rückfrage is open,
// viewers commenting, closed proposals, and the texts in both languages.
import type {
  CreateCommentRequest,
  ProposalComment,
  ProposalDetail,
  ProposalReview,
  Session,
} from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { avatarColour } from "../src/components/ui/avatar";
import { saveAudience } from "../src/preferences/audience";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import {
  mergedDetail,
  mergedReview,
  proposalComments,
  proposalDetail,
  proposalReview,
} from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";
import { holds } from "./settle";

const SABINE = { id: "u-sabine", displayName: "Sabine Krüger" };
const DIRK = { id: "u-dirk", displayName: "Dirk Mertens" };
const EXPERT = session({ user: DIRK, role: "expert" });
const KEYUSER = session({ user: SABINE, role: "keyuser", departments: ["org:vertrieb"] });
const VIEWER = session({ user: { id: "u-mia", displayName: "Mia Vogel" }, role: "viewer" });
const ADMIN = session({ user: { id: "u-admin", displayName: "Admin" }, role: "admin" });

const COMMENTS = "/api/v1/proposals/10/comments";

/**
 * A server for proposal #10 that keeps its thread: comments are added, edited and soft-deleted
 * as the server does, and a Rückfrage sets the review state that the author's comment resets.
 * `failNext` answers the next write with that error instead, `holdNext` answers it only once the
 * returned function is called.
 */
function proposalServer(options: {
  readonly user: Session["user"];
  readonly detail?: ProposalDetail;
  readonly comments?: readonly ProposalComment[];
}) {
  let detail = options.detail ?? proposalDetail();
  let comments = [...(options.comments ?? proposalComments())];
  const writes: { readonly method: string; readonly url: string; readonly body: unknown }[] = [];
  let failure: Response | undefined;
  let held: Promise<void> | undefined;
  let next = comments.length + 1;
  const now = () => new Date().toISOString();
  const routes = (request: ApiRequest): Response | Promise<Response | undefined> | undefined => {
    if (request.method === "GET" || held === undefined) return answer(request);
    const release = held;
    held = undefined;
    // Received at once, answered late.
    record(request);
    return release.then(() => answer(request, true));
  };
  const record = (request: ApiRequest) => {
    const url = new URL(request.url, "http://localhost").pathname;
    writes.push({ method: request.method, url, body: request.body });
  };
  const answer = (request: ApiRequest, recorded = false): Response | undefined => {
    const url = new URL(request.url, "http://localhost").pathname;
    if (request.method === "GET") {
      if (url === "/api/v1/proposals/10") return json(200, detail);
      if (url === "/api/v1/proposals/10/review") {
        return json(200, detail.status === "merged" ? mergedReview() : proposalReview());
      }
      if (url === COMMENTS) return json(200, { comments });
      return undefined;
    }
    if (!url.startsWith(COMMENTS)) return undefined;
    if (!recorded) record(request);
    if (failure !== undefined) {
      const answer = failure;
      failure = undefined;
      return answer;
    }
    const id = url.slice(COMMENTS.length + 1);
    if (request.method === "POST") {
      const body = request.body as CreateCommentRequest;
      const comment: ProposalComment = {
        id: `c${next++}`,
        proposal: 10,
        author: options.user,
        body: body.body,
        ...(body.elementKey === undefined ? {} : { elementKey: body.elementKey }),
        requestsChanges: body.requestsChanges === true,
        createdAt: now(),
        editedAt: null,
        deletedAt: null,
      };
      comments = [...comments, comment];
      const creator = detail.createdBy.id === options.user.id;
      detail = {
        ...detail,
        commentCount: detail.commentCount + 1,
        reviewState: comment.requestsChanges
          ? "changes_requested"
          : creator
            ? undefined
            : detail.reviewState,
      };
      return json(201, comment);
    }
    if (request.method === "PATCH") {
      const body = (request.body as { body: string }).body;
      comments = comments.map((comment) =>
        comment.id === id ? { ...comment, body, editedAt: now() } : comment,
      );
      return json(
        200,
        comments.find((comment) => comment.id === id),
      );
    }
    if (request.method === "DELETE") {
      comments = comments.map((comment) =>
        comment.id === id ? { ...comment, body: "", deletedAt: now() } : comment,
      );
      detail = { ...detail, commentCount: detail.commentCount - 1 };
      return new Response(null, { status: 204 });
    }
    return undefined;
  };
  return {
    routes,
    writes,
    failNext: (response: Response) => {
      failure = response;
    },
    holdNext: (): (() => void) => {
      let release: () => void = () => {};
      held = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
}

async function open(options: {
  readonly session: Session;
  readonly detail?: ProposalDetail;
  readonly comments?: readonly ProposalComment[];
  readonly locale?: "de" | "en";
  /** Answers the review instead of the server's. */
  readonly review?: ProposalReview;
}) {
  const server = proposalServer({
    user: options.session.user,
    detail: options.detail,
    comments: options.comments,
  });
  const refRoutes = reviewRoutes();
  const app = await renderApp({
    url: "/r/main/review/proposals/10",
    session: options.session,
    locale: options.locale,
    routes: (request) =>
      options.review !== undefined && request.url === "/api/v1/proposals/10/review"
        ? json(200, options.review)
        : (server.routes(request) ?? refRoutes(request)),
  });
  await screen.findByRole("region", {
    name: options.locale === "en" ? "Conversation" : "Gespräch",
  });
  return { ...app, server };
}

function conversation(name = "Gespräch"): HTMLElement {
  return screen.getByRole("region", { name });
}

/** The comment `id` of the thread, once it shows. */
async function entry(id: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[data-comment="${id}"]`);
    if (found === null) throw new Error(`no comment ${id}`);
    return found;
  });
}

/** The author's Rückfrage notice, once it names who asked. */
async function changesRequestedNotice(): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-notice="changes-requested"]');
    if (found === null || !found.textContent?.includes("Dirk Mertens")) {
      throw new Error("no notice");
    }
    return found;
  });
}

function diffRow(key: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-key="${key}"]`);
  if (found === null) throw new Error(`no diff block ${key}`);
  return found;
}

describe("the Gespräch of a proposal", () => {
  test("a person's avatar has the colour of their name, the same as in the top bar", async () => {
    const [first, second] = proposalComments();
    if (first === undefined || second === undefined) throw new Error("two comments");
    const unnamed = { ...first, id: "c3", author: { id: "u-x", displayName: null } };
    await open({ session: EXPERT, comments: [first, second, unnamed] });
    const avatar = (within: Element) => {
      const found = within.querySelector<HTMLElement>("[data-avatar]");
      return [found?.textContent, found?.dataset.avatar, found?.title];
    };
    expect(avatar(await entry("c1"))).toEqual([
      "SK",
      avatarColour("Sabine Krüger"),
      "Sabine Krüger",
    ]);
    const dirk = avatarColour("Dirk Mertens");
    expect(avatar(await entry("c2"))).toEqual(["DM", dirk, "Dirk Mertens"]);
    expect(avatar(screen.getByRole("button", { name: /^DM – / })).slice(0, 2)).toEqual([
      "DM",
      dirk,
    ]);
    // Without a display name the id stands in, in the neutral look.
    expect(avatar(await entry("c3"))).toEqual(["UX", "neutral", "u-x"]);
  });

  test("Expert: the thread with Rückfrage and anchor chips, the box with the Rückfrage marking", async () => {
    await open({ session: EXPERT });
    const panel = conversation();
    expect(await within(panel).findByText("· 2")).toBeTruthy();

    // Sabine's comment: plain text with its line break, no actions for Dirk.
    const first = await entry("c1");
    expect(first.textContent).toContain("Sabine Krüger");
    expect(within(first).getByText(/^Die Liste füllt/).textContent).toBe(
      "Die Liste füllt der Außendienst auf jeder Messe.\nDanach tippt der Innendienst die Leads ins CRM.",
    );
    expect(within(first).queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    expect(within(first).queryByRole("button", { name: "Löschen" })).toBeNull();

    // Dirk's Rückfrage: the chip, the anchor with the key (Expert), his own actions.
    const second = await entry("c2");
    expect(within(second).getByText("Rückfrage").getAttribute("data-tone")).toBe("accent");
    const anchor = second.querySelector("[data-anchor]");
    expect(anchor?.textContent).toBe("zu Messeleads.xlsx element:vertrieb.messeleads");
    expect(within(second).getByRole("button", { name: "Bearbeiten" })).toBeTruthy();
    expect(within(second).getByRole("button", { name: "Löschen" })).toBeTruthy();

    // The box: text, "Bezieht sich auf" with the whole proposal and every changed element, the
    // Rückfrage marking with whom it reaches, "Kommentieren".
    const box = within(panel).getByRole("form", { name: "Kommentar" });
    expect(within(box).getByPlaceholderText("Kommentar schreiben …")).toBeTruthy();
    const select = within(box).getByLabelText("Bezieht sich auf") as HTMLSelectElement;
    expect([...select.options].map((option) => option.text)).toEqual([
      "Den ganzen Vorschlag",
      "Messeleads.xlsx",
      "CRM",
      "Außendienst",
      "Lieferantenbewertung.xlsx",
    ]);
    expect(select.value).toBe("");
    const mark = within(box).getByRole("checkbox", { name: /Als Rückfrage markieren/ });
    expect(mark.getAttribute("aria-describedby")).toBeTruthy();
    expect(box.textContent).toContain(
      "Sabine Krüger sieht die Rückfrage, bis eine Antwort oder eine Änderung am Vorschlag kommt.",
    );
    expect(
      (within(box).getByRole("button", { name: "Kommentieren" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  test("post: a comment on the whole proposal, then an anchored Rückfrage from a diff row", async () => {
    const { user, server } = await open({ session: EXPERT });
    const panel = conversation();
    const box = within(panel).getByRole("form", { name: "Kommentar" });
    const text = within(box).getByLabelText("Kommentar") as HTMLTextAreaElement;

    // Only whitespace is no comment.
    await user.type(text, "   ");
    expect(
      (within(box).getByRole("button", { name: "Kommentieren" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.clear(text);
    await user.type(text, "Danke, <b>sieht gut aus</b>.");
    await user.click(within(box).getByRole("button", { name: "Kommentieren" }));

    const posted = await entry("c3");
    // Plain text: the markup stays text.
    expect(within(posted).getByText("Danke, <b>sieht gut aus</b>.")).toBeTruthy();
    expect(posted.querySelector("b:not(.font-semibold)")).toBeNull();
    expect(server.writes[0]).toEqual({
      method: "POST",
      url: COMMENTS,
      body: { body: "Danke, <b>sieht gut aus</b>." },
    });
    await waitFor(() => expect(text.value).toBe(""));
    expect(await within(panel).findByText("· 3")).toBeTruthy();

    // The diff row's button preselects its element and focuses the box.
    await user.click(
      within(diffRow("role:vertrieb.aussendienst")).getByRole("button", {
        name: "Außendienst kommentieren",
      }),
    );
    const select = within(box).getByLabelText("Bezieht sich auf") as HTMLSelectElement;
    expect(select.value).toBe("role:vertrieb.aussendienst");
    expect(document.activeElement).toBe(text);
    await user.type(text, "Wie viele davon sind auf Messen?");
    await user.click(within(box).getByRole("checkbox", { name: /Als Rückfrage markieren/ }));
    await user.click(within(box).getByRole("button", { name: "Rückfrage senden" }));

    const request = await entry("c4");
    expect(server.writes[1]?.body).toEqual({
      body: "Wie viele davon sind auf Messen?",
      elementKey: "role:vertrieb.aussendienst",
      requestsChanges: true,
    });
    expect(within(request).getByText("Rückfrage")).toBeTruthy();
    expect(request.querySelector("[data-anchor]")?.textContent).toBe(
      "zu Außendienst role:vertrieb.aussendienst",
    );
    // The box starts over: the whole proposal, unmarked.
    await waitFor(() => expect(select.value).toBe(""));
    expect(
      (within(box).getByRole("checkbox", { name: /Als Rückfrage markieren/ }) as HTMLInputElement)
        .checked,
    ).toBe(false);
  });

  test("what changes while a comment is on its way stays in the box", async () => {
    const { user, server } = await open({ session: EXPERT });
    const panel = conversation();
    const box = within(panel).getByRole("form", { name: "Kommentar" });
    const text = within(box).getByLabelText("Kommentar") as HTMLTextAreaElement;
    const select = within(box).getByLabelText("Bezieht sich auf") as HTMLSelectElement;
    const mark = within(box).getByRole("checkbox", {
      name: /Als Rückfrage markieren/,
    }) as HTMLInputElement;

    // The answer to the post is late: the reviewer goes on writing, picks an element and marks
    // the next comment as a Rückfrage.
    const answerPost = server.holdNext();
    await user.type(text, "Erster Satz.");
    await user.click(within(box).getByRole("button", { name: "Kommentieren" }));
    await holds(() => server.writes.length === 1);
    await user.type(text, " Und ein zweiter.");
    await user.selectOptions(select, "role:vertrieb.aussendienst");
    await user.click(mark);
    answerPost();

    // The posted comment is what was sent; nothing typed or chosen since is lost.
    const posted = await entry("c3");
    expect(within(posted).getByText("Erster Satz.")).toBeTruthy();
    expect(server.writes).toEqual([
      { method: "POST", url: COMMENTS, body: { body: "Erster Satz." } },
    ]);
    expect(text.value).toBe("Erster Satz. Und ein zweiter.");
    expect(select.value).toBe("role:vertrieb.aussendienst");
    expect(mark.checked).toBe(true);

    // An unchanged box starts over, also after a late answer.
    await user.clear(text);
    await user.type(text, "Wie viele davon sind auf Messen?");
    const answerRequest = server.holdNext();
    await user.click(within(box).getByRole("button", { name: "Rückfrage senden" }));
    await holds(() => server.writes.length === 2);
    answerRequest();
    await entry("c4");
    expect(server.writes[1]?.body).toEqual({
      body: "Wie viele davon sind auf Messen?",
      elementKey: "role:vertrieb.aussendienst",
      requestsChanges: true,
    });
    expect(text.value).toBe("");
    expect(select.value).toBe("");
    expect(mark.checked).toBe(false);
  });

  test("edit and delete one's own comment; a deleted one keeps its place", async () => {
    const { user, server } = await open({ session: EXPERT });
    const panel = conversation();
    let own = await entry("c2");

    await user.click(within(own).getByRole("button", { name: "Bearbeiten" }));
    const edit = within(own).getByLabelText("Kommentar bearbeiten") as HTMLTextAreaElement;
    expect(edit.value).toBe(
      "Bitte nehmen Sie die Übergabe ins CRM mit „Daten fließen anders“ auf.",
    );
    // "Abbrechen" keeps the text.
    await user.click(within(own).getByRole("button", { name: "Abbrechen" }));
    expect(within(own).queryByLabelText("Kommentar bearbeiten")).toBeNull();

    await user.click(within(own).getByRole("button", { name: "Bearbeiten" }));
    const again = within(own).getByLabelText("Kommentar bearbeiten");
    await user.clear(again);
    await user.type(again, "Bitte mit „Daten fließen anders“ aufnehmen.");
    await user.click(within(own).getByRole("button", { name: "Speichern" }));
    await waitFor(() =>
      expect(within(own).getByText("Bitte mit „Daten fließen anders“ aufnehmen.")).toBeTruthy(),
    );
    expect(within(own).getByText("bearbeitet")).toBeTruthy();
    expect(server.writes[0]).toEqual({
      method: "PATCH",
      url: `${COMMENTS}/c2`,
      body: { body: "Bitte mit „Daten fließen anders“ aufnehmen." },
    });

    own = await entry("c2");
    await user.click(within(own).getByRole("button", { name: "Löschen" }));
    expect(within(own).getByText(/Kommentar löschen\?/)).toBeTruthy();
    await user.click(within(own).getByRole("button", { name: "Löschen" }));
    await waitFor(() =>
      expect(within(own).getByText("Dieser Kommentar wurde gelöscht.")).toBeTruthy(),
    );
    expect(server.writes[1]).toEqual({ method: "DELETE", url: `${COMMENTS}/c2`, body: undefined });
    // No chips, no text, no actions; the header counts the live ones.
    expect(within(own).queryByText("Rückfrage")).toBeNull();
    expect(own.querySelector("[data-anchor]")).toBeNull();
    expect(within(own).queryByRole("button")).toBeNull();
    expect(await within(panel).findByText("· 1")).toBeTruthy();
  });

  test("the focus follows the inline edit and delete steps, never falling to the page", async () => {
    const { user } = await open({ session: EXPERT });
    const own = await entry("c2");
    const focused = () => document.activeElement;
    const named = (name: string) => within(own).getByRole("button", { name });

    await user.click(named("Bearbeiten"));
    await waitFor(() => expect(focused()).toBe(within(own).getByLabelText("Kommentar bearbeiten")));
    await user.click(named("Abbrechen"));
    await waitFor(() => expect(focused()).toBe(named("Bearbeiten")));

    await user.click(named("Bearbeiten"));
    await user.click(named("Speichern"));
    await waitFor(() => expect(focused()).toBe(named("Bearbeiten")));

    await user.click(named("Löschen"));
    // The question's "Abbrechen": deleting takes a deliberate move to "Löschen".
    await waitFor(() => expect(focused()).toBe(named("Abbrechen")));
    expect(within(own).getByText(/Kommentar löschen\?/)).toBeTruthy();
    await user.click(named("Abbrechen"));
    await waitFor(() => expect(focused()).toBe(named("Löschen")));
    expect(within(own).queryByText(/Kommentar löschen\?/)).toBeNull();

    await user.click(named("Löschen"));
    await user.click(named("Löschen"));
    await waitFor(() =>
      expect(within(own).getByText("Dieser Kommentar wurde gelöscht.")).toBeTruthy(),
    );
    // The comment itself: its buttons are gone.
    expect(focused()).toBe(own);
  });

  test("an admin deletes anyone's comment but edits only their own", async () => {
    const { user, server } = await open({ session: ADMIN });
    const foreign = await entry("c1");
    expect(within(foreign).queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    await user.click(within(foreign).getByRole("button", { name: "Löschen" }));
    await user.click(within(foreign).getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0]?.url).toBe(`${COMMENTS}/c1`);
  });

  test("anchor: the diff rows count their comments; reopening preselects; a failed write says why", async () => {
    const { user, server } = await open({ session: EXPERT });
    await entry("c2");
    const messeleads = within(diffRow("element:vertrieb.messeleads")).getByRole("button", {
      name: "Messeleads.xlsx kommentieren, 1 Kommentar",
    });
    expect(messeleads.textContent).toBe("1");
    expect(
      within(diffRow("element:crm")).getByRole("button", { name: "CRM kommentieren" }).textContent,
    ).toBe("Kommentieren");

    await user.click(messeleads);
    const box = within(conversation()).getByRole("form", { name: "Kommentar" });
    const select = within(box).getByLabelText("Bezieht sich auf") as HTMLSelectElement;
    expect(select.value).toBe("element:vertrieb.messeleads");
    // Choosing another element by hand.
    await user.selectOptions(select, "element:crm");
    expect(select.value).toBe("element:crm");

    server.failNext(apiErrorResponse(404, "element_not_found"));
    await user.type(within(box).getByLabelText("Kommentar"), "Warum ERP?");
    await user.click(within(box).getByRole("button", { name: "Kommentieren" }));
    expect((await within(box).findByRole("alert")).textContent).toBe(
      "Der Vorschlag ändert dieses Element nicht mehr. Wählen Sie bei „Bezieht sich auf“ etwas anderes.",
    );
    // The text stays for another try.
    expect((within(box).getByLabelText("Kommentar") as HTMLTextAreaElement).value).toBe(
      "Warum ERP?",
    );
    expect(server.writes[0]?.body).toEqual({ body: "Warum ERP?", elementKey: "element:crm" });
  });

  test("an anchored comment whose head commit is gone: an admin must restore the backup", async () => {
    const texts = {
      de: "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
      en: "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.",
    };
    const words = {
      de: { panel: "Gespräch", form: "Kommentar", row: "CRM kommentieren", send: "Kommentieren" },
      en: { panel: "Conversation", form: "Comment", row: "Comment on CRM", send: "Comment" },
    };
    for (const locale of ["de", "en"] as const) {
      const said = words[locale];
      const { user, server, unmount } = await open({ session: ADMIN, locale });
      await user.click(within(diffRow("element:crm")).getByRole("button", { name: said.row }));
      const box = within(conversation(said.panel)).getByRole("form", { name: said.form });
      server.failNext(apiErrorResponse(404, "proposal_head_missing"));
      await user.type(within(box).getByRole("textbox", { name: said.form }), "Warum ERP?");
      await user.click(within(box).getByRole("button", { name: said.send }));
      expect((await within(box).findByRole("alert")).textContent).toBe(texts[locale]);
      expect(server.writes[0]?.body).toEqual({ body: "Warum ERP?", elementKey: "element:crm" });
      unmount();
    }
  });

  test("the author with an open Rückfrage: the notice, the reply box, and the notice ends with the reply", async () => {
    const { user, server } = await open({ session: KEYUSER });
    const notice = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-notice="changes-requested"]');
      if (found === null || !found.textContent?.includes("Dirk Mertens")) {
        throw new Error("no notice");
      }
      return found;
    });
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toBe(
      "Rückfrage von Dirk Mertens (IT). Antworten Sie im Gespräch oder ändern Sie den Vorschlag; danach prüft die IT weiter.Vorschlag ändernAntworten",
    );
    // Key-User mode: Mein Bereich of the proposal's department on its branch, with "Änderung
    // vorschlagen" open; its forms add to the proposal (edit-panel.test.tsx).
    expect(
      within(notice).getByRole("link", { name: "Vorschlag ändern" }).getAttribute("href"),
    ).toBe("/r/proposal%2F10/my-area?department=org%3Avertrieb&edit=true");

    // The box answers: "Antwort", anchored like the Rückfrage, no marking, "Senden".
    const panel = conversation();
    const box = within(panel).getByRole("form", { name: "Antwort" });
    const text = within(box).getByLabelText("Antwort") as HTMLTextAreaElement;
    expect(text.placeholder).toBe("Antwort schreiben …");
    expect((within(box).getByLabelText("Bezieht sich auf") as HTMLSelectElement).value).toBe(
      "element:vertrieb.messeleads",
    );
    expect(within(box).queryByRole("checkbox")).toBeNull();
    // Sabine edits her own comment only; the anchor chip without the key (Key-User mode).
    expect(within(await entry("c1")).getByRole("button", { name: "Bearbeiten" })).toBeTruthy();
    const request = await entry("c2");
    expect(within(request).queryByRole("button")).toBeNull();
    expect(request.querySelector("[data-anchor]")?.textContent).toBe("zu Messeleads.xlsx");

    await user.click(within(notice).getByRole("button", { name: "Antworten" }));
    expect(document.activeElement).toBe(text);
    await user.type(text, "Ist ergänzt: die Übergabe läuft per Hand.");
    await user.click(within(box).getByRole("button", { name: "Senden" }));

    await entry("c3");
    expect(server.writes[0]?.body).toEqual({
      body: "Ist ergänzt: die Übergabe läuft per Hand.",
      elementKey: "element:vertrieb.messeleads",
    });
    // The server reset the review state: no notice, a plain comment box again.
    await waitFor(() =>
      expect(document.querySelector('[data-notice="changes-requested"]')).toBeNull(),
    );
    expect(within(panel).getByRole("form", { name: "Kommentar" })).toBeTruthy();
    expect(screen.getByText("in Prüfung")).toBeTruthy();
  });

  test("a proposal about one document: 'Vorschlag ändern' opens its writing page (#568)", async () => {
    const key = "document:vertrieb.messe" as const;
    const diff = {
      added: [{ key, kind: "document" as const, name: "Messe" }],
      removed: [],
      changed: [],
    };
    await open({ session: KEYUSER, review: { ...proposalReview(), diff } });
    const notice = await changesRequestedNotice();
    await waitFor(() =>
      expect(
        within(notice).getByRole("link", { name: "Vorschlag ändern" }).getAttribute("href"),
      ).toBe("/r/proposal%2F10/e/documents/document%3Avertrieb.messe/edit"),
    );
  });

  test("the author in Expert mode: 'Vorschlag ändern' opens the editor on the proposal's branch", async () => {
    await open({ session: session({ user: SABINE, role: "expert" }) });
    const notice = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-notice="changes-requested"]');
      if (found === null) throw new Error("no notice");
      return found;
    });
    expect(
      within(notice).getByRole("link", { name: "Vorschlag ändern" }).getAttribute("href"),
    ).toBe("/r/proposal%2F10/editor");
  });

  test("the creator of an interview proposal only replies: no 'Vorschlag ändern'", async () => {
    // Experts amend an interview proposal and the server refuses every commit from its creator
    // (docs/design/interview.md "After submit and Rückfrage"), also in Expert mode. A
    // form proposal keeps both actions (the tests above).
    for (const mode of ["keyuser", "expert"] as const) {
      saveAudience(SABINE.id, mode);
      const { unmount } = await open({
        session: KEYUSER,
        detail: proposalDetail({ origin: "interview" }),
      });
      const notice = await changesRequestedNotice();
      expect(within(notice).getByRole("button", { name: "Antworten" })).toBeTruthy();
      expect(within(notice).queryByRole("link", { name: "Vorschlag ändern" })).toBeNull();
      unmount();
    }
  });

  test("the creator of an interview proposal reads the reply-only notice in both languages", async () => {
    // The InterviewLifecycle design's notice after the bold lead: the interview is read-only, the
    // creator replies, an Expert amends. An ordinary proposal's author keeps the text that offers
    // "Vorschlag ändern" (the tests above and "strings: the conversation in English").
    const texts = {
      de: "Rückfrage von Dirk Mertens (IT). Das Interview ist nur noch lesbar. Sie können auf diesen einen offenen Vorschlag antworten; eine Expertin oder ein Experte passt dessen Dateien an.Antworten",
      en: "Changes requested by Dirk Mertens (IT). The interview is read-only. You can reply on this one open proposal; an Expert amends its files.Reply",
    };
    for (const locale of ["de", "en"] as const) {
      const { unmount } = await open({
        session: KEYUSER,
        detail: proposalDetail({ origin: "interview" }),
        locale,
      });
      const notice = await changesRequestedNotice();
      expect(notice.textContent).toBe(texts[locale]);
      expect(notice.querySelector("b")?.textContent).toBe(
        locale === "de"
          ? "Rückfrage von Dirk Mertens (IT)."
          : "Changes requested by Dirk Mertens (IT).",
      );
      expect(within(notice).queryByRole("link")).toBeNull();
      unmount();
    }
  });

  test("without a named Rückfrage the interview creator reads the reply-only notice of IT", async () => {
    await open({
      session: KEYUSER,
      detail: proposalDetail({ origin: "interview" }),
      comments: proposalComments().filter((comment) => !comment.requestsChanges),
    });
    await waitFor(() =>
      expect(document.querySelector('[data-notice="changes-requested"]')?.textContent).toBe(
        "Rückfrage der IT. Das Interview ist nur noch lesbar. Sie können auf diesen einen offenen Vorschlag antworten; eine Expertin oder ein Experte passt dessen Dateien an.Antworten",
      ),
    );
  });

  test("an Expert who created an interview proposal still gets 'Vorschlag ändern'", async () => {
    await open({
      session: session({ user: SABINE, role: "expert" }),
      detail: proposalDetail({ origin: "interview" }),
    });
    const notice = await changesRequestedNotice();
    expect(
      within(notice).getByRole("link", { name: "Vorschlag ändern" }).getAttribute("href"),
    ).toBe("/r/proposal%2F10/editor");
    expect(within(notice).getByRole("button", { name: "Antworten" })).toBeTruthy();
  });

  test("no notice for anyone but the author", async () => {
    await open({ session: EXPERT });
    await entry("c2");
    expect(document.querySelector('[data-notice="changes-requested"]')).toBeNull();
  });

  test("viewer: comments through the box without the Rückfrage marking", async () => {
    const { user, server } = await open({ session: VIEWER });
    const panel = conversation();
    await entry("c2");
    const box = within(panel).getByRole("form", { name: "Kommentar" });
    expect(within(box).queryByRole("checkbox")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Löschen" })).toBeNull();
    // Management mode: the anchor chip by name.
    expect((await entry("c2")).querySelector("[data-anchor]")?.textContent).toBe(
      "zu Messeleads.xlsx",
    );

    await user.type(within(box).getByLabelText("Kommentar"), "Gilt das auch für Werk 2?");
    await user.click(within(box).getByRole("button", { name: "Kommentieren" }));
    await entry("c3");
    expect(server.writes[0]?.body).toEqual({ body: "Gilt das auch für Werk 2?" });
    // An own comment is the viewer's to edit.
    expect(within(await entry("c3")).getByRole("button", { name: "Bearbeiten" })).toBeTruthy();
  });

  test("an Expert author gets no Rückfrage marking on their own proposal", async () => {
    await open({
      session: EXPERT,
      detail: proposalDetail({ createdBy: DIRK, reviewState: undefined }),
      comments: [],
    });
    const panel = conversation();
    expect(await within(panel).findByText("Noch keine Kommentare.")).toBeTruthy();
    const box = within(panel).getByRole("form", { name: "Kommentar" });
    expect(within(box).queryByRole("checkbox")).toBeNull();
  });

  test("a closed proposal: the thread stays, no box, no actions, counts on the diff rows", async () => {
    await open({ session: EXPERT, detail: mergedDetail() });
    const panel = conversation();
    const own = await entry("c2");
    expect(within(own).queryByRole("button")).toBeNull();
    expect(within(panel).queryByRole("form")).toBeNull();
    expect(
      within(panel).getByText(
        "Der Vorschlag ist geschlossen; neue Kommentare sind nicht mehr möglich.",
      ),
    ).toBeTruthy();
    const row = diffRow("element:vertrieb.messeleads");
    expect(within(row).queryByRole("button")).toBeNull();
    expect(within(row).getByText("1 Kommentar zu Messeleads.xlsx")).toBeTruthy();
    expect(within(diffRow("element:crm")).queryByText(/Kommentar/)).toBeNull();
  });

  test("a closed proposal: an admin deletes any comment with the confirmation, no box, no edit", async () => {
    // The server lets only an admin delete on a closed proposal, for a data-protection request;
    // the thread offers it there and nothing else.
    const { user, server } = await open({ session: ADMIN, detail: mergedDetail() });
    const panel = conversation();
    const foreign = await entry("c1");
    expect(within(panel).queryByRole("form")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    expect(within(await entry("c2")).getByRole("button", { name: "Löschen" })).toBeTruthy();
    expect(
      within(panel).getByText(
        "Der Vorschlag ist geschlossen; neue Kommentare sind nicht mehr möglich.",
      ),
    ).toBeTruthy();
    expect(within(diffRow("element:vertrieb.messeleads")).queryByRole("button")).toBeNull();

    await user.click(within(foreign).getByRole("button", { name: "Löschen" }));
    expect(within(foreign).getByText(/Kommentar löschen\?/)).toBeTruthy();
    await user.click(within(foreign).getByRole("button", { name: "Löschen" }));
    await waitFor(() =>
      expect(within(foreign).getByText("Dieser Kommentar wurde gelöscht.")).toBeTruthy(),
    );
    expect(server.writes).toEqual([{ method: "DELETE", url: `${COMMENTS}/c1`, body: undefined }]);
    expect(within(foreign).queryByRole("button")).toBeNull();
  });

  test("strings: the conversation in English", async () => {
    await open({ session: KEYUSER, locale: "en" });
    const panel = conversation("Conversation");
    await entry("c2");
    expect(within(panel).getByText("Changes requested")).toBeTruthy();
    expect((await entry("c2")).querySelector("[data-anchor]")?.textContent).toBe(
      "on Messeleads.xlsx",
    );
    const box = within(panel).getByRole("form", { name: "Reply" });
    expect(within(box).getByPlaceholderText("Write a reply …")).toBeTruthy();
    expect(within(box).getByLabelText("Refers to")).toBeTruthy();
    expect(within(box).getByRole("option", { name: "The whole proposal" })).toBeTruthy();
    expect(within(box).getByRole("button", { name: "Send" })).toBeTruthy();
    expect(within(await entry("c1")).getByRole("button", { name: "Edit" })).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelector('[data-notice="changes-requested"]')?.textContent).toBe(
        "Changes requested by Dirk Mertens (IT). Reply in the conversation or change the proposal; IT then continues the review.Change proposalReply",
      ),
    );
    expect(
      within(diffRow("element:crm")).getByRole("button", { name: "Comment on CRM" }).textContent,
    ).toBe("Comment");
  });

  test("strings: the Expert's box in English", async () => {
    await open({ session: EXPERT, locale: "en" });
    const box = within(conversation("Conversation")).getByRole("form", { name: "Comment" });
    expect(within(box).getByPlaceholderText("Write a comment …")).toBeTruthy();
    expect(box.textContent).toContain("Mark as changes requested");
    expect(box.textContent).toContain(
      "Sabine Krüger sees it until they reply or change the proposal.",
    );
    expect(within(box).getByRole("button", { name: "Comment" })).toBeTruthy();
  });
});
