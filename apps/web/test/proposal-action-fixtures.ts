// Fixtures for the actions of a proposal's review page: sessions, a stateful mock of the
// proposal routes (reads, a thread that is empty unless given, merge, decline, withdraw, the edit
// of the texts), the page opened at proposal #10, and "Übernehmen" with its confirmation.
import type {
  ApiErrorCode,
  ProposalComment,
  ProposalDetail,
  ProposalReview,
  Session,
} from "@c4visual/api-contract";
import { screen, within } from "@testing-library/react";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import {
  declinedDetail,
  MERGE_COMMIT,
  mergedDetail,
  mergedReview,
  proposalDetail,
  proposalReview,
} from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

export const EXPERT = session({
  user: { id: "u-dirk", displayName: "Dirk Mertens" },
  role: "expert",
});
export const ADMIN = session({ user: { id: "u-admin", displayName: "Admin" }, role: "admin" });
export const SABINE_KEYUSER = session({
  user: { id: "u-sabine", displayName: "Sabine Krüger" },
  role: "keyuser",
  departments: ["org:vertrieb"],
});
export const SABINE_EXPERT = session({
  user: { id: "u-sabine", displayName: "Sabine Krüger" },
  role: "expert",
});
export const OTHER_KEYUSER = session({
  user: { id: "u-kai", displayName: "Kai Berger" },
  role: "keyuser",
  departments: ["org:vertrieb"],
});
export const VIEWER = session({ user: { id: "u-mia", displayName: "Mia Vogel" }, role: "viewer" });

export type Write = "merge" | "decline" | "withdraw" | "edit";

/** A refusal: the status, the code and its details. */
export interface Refusal {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;
}

/**
 * The proposal routes as the server answers them: `GET` detail and review from the current state,
 * `POST merge|decline|withdraw` closing it and `PATCH` changing its title and description
 * (or refused with `refuse[write]`, after which the state is `after`, e.g. what someone else did
 * meanwhile). Records every write with its body.
 */
export function proposalServer(options: {
  readonly detail?: ProposalDetail;
  readonly review?: ProposalReview;
  /** The Gespräch's comments; none by default. */
  readonly comments?: readonly ProposalComment[];
  readonly refuse?: Partial<Record<Write, Refusal>>;
  readonly after?: { readonly detail: ProposalDetail; readonly review: ProposalReview };
}) {
  let detail = options.detail ?? proposalDetail();
  let review = options.review ?? proposalReview();
  const writes: { readonly write: Write; readonly body: unknown }[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    const url = new URL(request.url, "http://localhost");
    const match = /^\/api\/v1\/proposals\/10(?:\/(review|comments|merge|decline|withdraw))?$/.exec(
      url.pathname,
    );
    if (match === null) return undefined;
    const route = match[1];
    if (request.method === "GET") {
      if (route === "comments") return json(200, { comments: options.comments ?? [] });
      return json(200, route === "review" ? review : detail);
    }
    const write = request.method === "PATCH" ? "edit" : (route as Write);
    writes.push({ write, body: request.body });
    const refusal = options.refuse?.[write];
    if (refusal !== undefined) {
      if (options.after !== undefined) ({ detail, review } = options.after);
      return json(refusal.status, {
        code: refusal.code,
        message: refusal.code,
        ...(refusal.details === undefined ? {} : { details: refusal.details }),
      });
    }
    if (write === "edit") {
      detail = { ...detail, ...(request.body as Partial<ProposalDetail>) };
      return json(200, detail);
    }
    if (write === "merge") {
      ({ detail, review } = { detail: mergedDetail(), review: mergedReview() });
      return json(200, { proposal: detail, commit: MERGE_COMMIT });
    }
    detail = write === "decline" ? declinedDetail() : withdrawnDetail();
    review = proposalReview({ status: detail.status, mergeable: false, canMerge: false });
    return json(200, detail);
  };
  return { routes, writes };
}

export function withdrawnDetail(): ProposalDetail {
  const open = proposalDetail();
  return {
    ...open,
    status: "withdrawn",
    reviewState: undefined,
    events: [
      ...open.events,
      { type: "withdrawn", at: "2025-11-03T10:00:00.000Z", by: open.createdBy },
    ],
  };
}

/** The review page of proposal 10 (on `main`, or on the ref of `url`), once its review is there. */
export async function open(
  user: Session,
  // A test may hold an answer back: its routes then answer with a promise.
  server: Omit<ReturnType<typeof proposalServer>, "routes"> & {
    readonly routes: (request: ApiRequest) => Response | Promise<Response | undefined> | undefined;
  } = proposalServer({}),
  locale: "de" | "en" = "de",
  url = "/r/main/review/proposals/10",
) {
  const refs = reviewRoutes();
  const app = await renderApp({
    url,
    session: user,
    locale,
    routes: (request) => server.routes(request) ?? refs(request),
  });
  await screen.findByRole("heading", { level: 1, name: "Messeleads.xlsx im Außendienst" });
  // The review is there: the header's chips and the merge check are final.
  await screen.findByRole("region", {
    name: /^(Diagnosen|Prüfergebnis|Diagnostics|Check result)$/,
  });
  return { ...app, server };
}

export function button(name: string): HTMLButtonElement | null {
  return screen.queryByRole("button", { name }) as HTMLButtonElement | null;
}

/** A user of `renderApp`, as far as the merge helpers use it. */
interface Clicks {
  readonly click: (element: Element) => Promise<void>;
}

/** The header's "Übernehmen" (`name`), which opens the confirmation: the dialog. */
export async function openMerge(user: Clicks, name = "Übernehmen"): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name }));
  return screen.findByRole("dialog");
}

/** "Übernehmen" in the header, then the confirmation's "Übernehmen": the merge is sent. */
export async function confirmMerge(user: Clicks, name = "Übernehmen"): Promise<HTMLElement> {
  const dialog = await openMerge(user, name);
  await user.click(within(dialog).getByRole("button", { name }));
  return dialog;
}

/** The header's buttons after "In den Ansichten öffnen", in order. */
export function headerButtons(): string[] {
  const link = screen.getByRole("link", { name: "In den Ansichten öffnen" });
  const group = link.parentElement as HTMLElement;
  return within(group)
    .queryAllByRole("button")
    .map((element) => element.textContent ?? "");
}

export function count(calls: string[], call: string): number {
  return calls.filter((entry) => entry === call).length;
}
