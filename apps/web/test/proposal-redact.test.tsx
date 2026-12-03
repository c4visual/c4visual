// "Schwärzen" on a closed proposal's review page: admins redact the title, the description
// and the decline reason with the comment delete's look (a 12px line of links, then the one-line
// question), redacted texts read the app's words in the header, the description, the closing
// note, the timeline and the lists, and the line stays hidden for everyone else and on open
// proposals.
import {
  PROPOSAL_REDACTED_TEXT,
  type ProposalDetail,
  type ProposalRedactableField,
  type Session,
} from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  canRedact,
  isRedacted,
  redactableFields,
  redactErrorKey,
} from "../src/features/proposals/proposal-redact";
import { ApiRequestError } from "../src/lib/api";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import {
  declinedDetail,
  mergedDetail,
  proposalDetail,
  proposalReview,
} from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

const ADMIN = session({ user: { id: "u-admin", displayName: "Admin" }, role: "admin" });
const EXPERT = session({ user: { id: "u-dirk", displayName: "Dirk Mertens" }, role: "expert" });

const REDACT = "/api/v1/proposals/10/redact";

/** Proposal #10 as the server keeps it: a redaction replaces the texts as `redactProposal` does. */
function redactServer(start: ProposalDetail) {
  let detail = start;
  const writes: unknown[] = [];
  let failure: Response | undefined;
  const routes = (request: ApiRequest): Response | undefined => {
    const url = new URL(request.url, "http://localhost").pathname;
    if (request.method === "GET") {
      if (url === "/api/v1/proposals/10") return json(200, detail);
      if (url === "/api/v1/proposals/10/review") {
        return json(200, proposalReview({ status: detail.status, mergeable: false }));
      }
      if (url === "/api/v1/proposals/10/comments") return json(200, { comments: [] });
      return undefined;
    }
    if (request.method !== "POST" || url !== REDACT) return undefined;
    writes.push(request.body);
    if (failure !== undefined) {
      const answer = failure;
      failure = undefined;
      return answer;
    }
    const fields = (request.body as { fields: ProposalRedactableField[] }).fields;
    const redacted = (["title", "description", "reason"] as const).filter(
      (field) => fields.includes(field) || (detail.redacted ?? []).includes(field),
    );
    detail = {
      ...detail,
      ...(fields.includes("title") ? { title: PROPOSAL_REDACTED_TEXT } : {}),
      ...(fields.includes("description") ? { description: PROPOSAL_REDACTED_TEXT } : {}),
      events: detail.events.map((event) =>
        event.type === "declined" && fields.includes("reason")
          ? { ...event, reason: PROPOSAL_REDACTED_TEXT }
          : event,
      ),
      redacted,
    };
    return json(200, detail);
  };
  return {
    routes,
    writes,
    failNext: (response: Response) => {
      failure = response;
    },
  };
}

async function open(options: {
  readonly session: Session;
  readonly detail: ProposalDetail;
  readonly locale?: "de" | "en";
}) {
  const server = redactServer(options.detail);
  const refRoutes = reviewRoutes();
  const app = await renderApp({
    url: "/r/main/review/proposals/10",
    session: options.session,
    locale: options.locale,
    routes: (request) => server.routes(request) ?? refRoutes(request),
  });
  await screen.findByRole("region", {
    name: options.locale === "en" ? "Description" : "Beschreibung",
  });
  return { ...app, server };
}

/** The text of the "Schwärzen" line. */
function line(note: HTMLElement): string | null | undefined {
  return note.querySelector("[data-redact]")?.textContent;
}

/** The closing note's box, with its "Schwärzen" line. */
async function closedNote(text: string): Promise<HTMLElement> {
  const status = (await screen.findByText(text)).closest('[role="status"]');
  const box = status?.parentElement;
  if (!(box instanceof HTMLElement)) throw new Error("no closing note");
  return box;
}

describe("rules", () => {
  test("admins only, closed proposals only; the fields with text, not yet redacted", () => {
    const declined = declinedDetail();
    expect(canRedact(ADMIN, declined)).toBe(true);
    expect(canRedact(ADMIN, proposalDetail())).toBe(false);
    expect(canRedact(EXPERT, declined)).toBe(false);
    expect(canRedact(undefined, declined)).toBe(false);
    expect(redactableFields(declined)).toEqual(["title", "description", "reason"]);
    expect(redactableFields({ ...mergedDetail(), description: "" })).toEqual(["title"]);
    const redacted = { ...declined, redacted: ["title", "reason"] as const };
    expect(redactableFields({ ...redacted, redacted: [...redacted.redacted] })).toEqual([
      "description",
    ]);
    expect(isRedacted({ redacted: ["reason"] }, "reason")).toBe(true);
    expect(isRedacted({}, "title")).toBe(false);
  });

  test("errors say why", () => {
    const error = (
      code: "forbidden" | "session_required" | "proposal_open" | "proposal_not_found",
    ) => new ApiRequestError(code, 409, code);
    expect(redactErrorKey(error("forbidden"))).toBe("proposals.redact.error.forbidden");
    expect(redactErrorKey(error("session_required"))).toBe("proposals.redact.error.forbidden");
    expect(redactErrorKey(error("proposal_open"))).toBe("proposals.redact.error.open");
    expect(redactErrorKey(error("proposal_not_found"))).toBe("proposals.redact.error.gone");
    expect(redactErrorKey(new Error("offline"))).toBe("proposals.redact.error.generic");
  });
});

describe("review page", () => {
  test("an admin redacts the title, then the reason, of a declined proposal", async () => {
    const { user, server } = await open({ session: ADMIN, detail: declinedDetail() });
    const note = await closedNote("Abgelehnt.");
    expect(line(note)).toBe("Personenbezogene Daten schwärzen: Titel · Beschreibung · Begründung");

    // The question in place of the line; "Abbrechen" brings the line back and sends nothing.
    await user.click(within(note).getByRole("button", { name: "Titel schwärzen" }));
    expect(line(note)).toBe(
      "Titel schwärzen? Der Text wird für alle ersetzt und lässt sich nicht zurückholen. Commit-Nachrichten in git bleiben. Schwärzen · Abbrechen",
    );
    await user.click(within(note).getByRole("button", { name: "Abbrechen" }));
    expect(server.writes).toEqual([]);

    await user.click(within(note).getByRole("button", { name: "Titel schwärzen" }));
    await user.click(within(note).getByRole("button", { name: "Schwärzen" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Titel geschwärzt"),
    );
    expect(server.writes).toEqual([{ fields: ["title"] }]);
    expect(line(note)).toBe("Personenbezogene Daten schwärzen: Beschreibung · Begründung");

    await user.click(within(note).getByRole("button", { name: "Begründung schwärzen" }));
    await user.click(within(note).getByRole("button", { name: "Schwärzen" }));
    await waitFor(() =>
      expect(note.querySelector('[role="status"]')?.textContent).toBe(
        "Abgelehnt. Dirk Mertens. Die Begründung ist geschwärzt.",
      ),
    );
    expect(server.writes).toEqual([{ fields: ["title"] }, { fields: ["reason"] }]);
    expect(screen.getByRole("region", { name: "Verlauf" }).textContent).toContain(
      "Dirk Mertens hat den Vorschlag abgelehnt (Begründung geschwärzt)",
    );
    expect(document.body.textContent).not.toContain(PROPOSAL_REDACTED_TEXT);
  });

  test("the focus follows the steps: the question, back to the link, the next text, the note", async () => {
    const { user } = await open({
      session: ADMIN,
      detail: { ...mergedDetail(), redacted: ["description"] },
    });
    const note = await closedNote("Übernommen.");
    const focused = () => document.activeElement;
    const named = (name: string) => within(note).getByRole("button", { name });

    await user.click(named("Titel schwärzen"));
    await waitFor(() => expect(focused()).toBe(named("Schwärzen")));
    await user.click(named("Abbrechen"));
    await waitFor(() => expect(focused()).toBe(named("Titel schwärzen")));

    // The last text: once it is redacted the line goes and the closing note takes the focus.
    await user.click(named("Titel schwärzen"));
    await user.click(named("Schwärzen"));
    await waitFor(() => expect(line(note)).toBeUndefined());
    await waitFor(() => expect(focused()).toBe(note));
  });

  test("a redaction with texts left focuses the first of them", async () => {
    const { user } = await open({ session: ADMIN, detail: declinedDetail() });
    const note = await closedNote("Abgelehnt.");
    await user.click(within(note).getByRole("button", { name: "Beschreibung schwärzen" }));
    await user.click(within(note).getByRole("button", { name: "Schwärzen" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(note).getByRole("button", { name: "Titel schwärzen" }),
      ),
    );
    expect(line(note)).toBe("Personenbezogene Daten schwärzen: Titel · Begründung");
  });

  test("a refused redaction says why and keeps the question", async () => {
    const { user, server } = await open({ session: ADMIN, detail: mergedDetail() });
    const note = await closedNote("Übernommen.");
    // A merged proposal has no reason to redact.
    expect(within(note).queryByRole("button", { name: "Begründung schwärzen" })).toBeNull();
    server.failNext(apiErrorResponse(409, "proposal_open"));
    await user.click(within(note).getByRole("button", { name: "Beschreibung schwärzen" }));
    await user.click(within(note).getByRole("button", { name: "Schwärzen" }));
    expect((await within(note).findByRole("alert")).textContent).toBe(
      "Der Vorschlag ist noch offen. Geschwärzt werden nur geschlossene Vorschläge.",
    );
    expect(within(note).getByRole("button", { name: "Schwärzen" })).toBeTruthy();
  });

  test("redacted texts read the app's words; with nothing left the line is gone (English)", async () => {
    const declined = declinedDetail();
    await open({
      session: ADMIN,
      locale: "en",
      detail: {
        ...declined,
        title: PROPOSAL_REDACTED_TEXT,
        description: PROPOSAL_REDACTED_TEXT,
        events: declined.events.map((event) =>
          event.type === "declined" ? { ...event, reason: PROPOSAL_REDACTED_TEXT } : event,
        ),
        redacted: ["title", "description", "reason"],
      },
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Title redacted");
    expect(screen.getByRole("region", { name: "Description" }).textContent).toContain(
      "Description redacted.",
    );
    const note = await closedNote("Declined.");
    expect(note.textContent).toBe("Declined. Dirk Mertens. The reason is redacted.");
    expect(note.querySelector("[data-redact]")).toBeNull();
    expect(screen.getByRole("region", { name: "History" }).textContent).toContain(
      "Dirk Mertens declined the proposal (reason redacted)",
    );
    expect(document.body.textContent).not.toContain(PROPOSAL_REDACTED_TEXT);
  });

  test("Experts and open proposals get no line", async () => {
    await open({ session: EXPERT, detail: declinedDetail() });
    const note = await closedNote("Abgelehnt.");
    expect(note.querySelector("[data-redact]")).toBeNull();
  });

  test("an open proposal: no line for admins either", async () => {
    await open({ session: ADMIN, detail: proposalDetail() });
    expect(screen.queryByText("Personenbezogene Daten schwärzen:")).toBeNull();
  });
});
