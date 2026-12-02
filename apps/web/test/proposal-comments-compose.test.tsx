// The comment box as other slots of the review page open it: `useProposalConversation()`
// gives `compose`, the header's "Rückfrage" of web-proposal-actions calls it with
// `requestsChanges`. A stand-in `actions` slot plays that button against the real Gespräch.
// Mocks a module, so it runs in the web-mocking project.
import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { useProposalConversation } from "../src/features/proposals/proposal-conversation-panel";
import type { ProposalReviewSlots } from "../src/features/proposals/proposal-review-page";
import { renderApp, session } from "./helpers";
import { proposalComments, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

vi.mock("../src/features/proposals/review-slots", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/features/proposals/review-slots")>();
  const { createElement } = await import("react");
  const panel = await import("../src/features/proposals/proposal-conversation-panel");
  function AskButton() {
    const conversation = panel.useProposalConversation();
    if (conversation === undefined) return null;
    return createElement(
      "button",
      { type: "button", onClick: () => conversation.compose({ requestsChanges: true }) },
      "Rückfrage",
    );
  }
  const slots: ProposalReviewSlots = {
    ...original.PROPOSAL_REVIEW_SLOTS,
    actions: () => createElement(AskButton),
  };
  return { ...original, PROPOSAL_REVIEW_SLOTS: slots };
});

/** Shows whether `useProposalConversation` has a box to open. */
function Probe() {
  const conversation = useProposalConversation();
  return <p data-testid="probe">{conversation === undefined ? "none" : "box"}</p>;
}

const EXPERT = session({ user: { id: "u-dirk", displayName: "Dirk Mertens" }, role: "expert" });

describe("compose: the comment box for other slots", () => {
  test("the header's Rückfrage focuses the real box with the marking checked", async () => {
    const proposals = proposalReviewRoutes({ comments: proposalComments() });
    const refRoutes = reviewRoutes();
    const { user } = await renderApp({
      url: "/r/main/review/proposals/10",
      session: EXPERT,
      routes: (request) => proposals.routes(request) ?? refRoutes(request),
    });
    const panel = await screen.findByRole("region", { name: "Gespräch" });
    const box = within(panel).getByRole("form", { name: "Kommentar" });
    const mark = within(box).getByRole("checkbox", {
      name: /Als Rückfrage markieren/,
    }) as HTMLInputElement;
    expect(mark.checked).toBe(false);

    await user.click(await screen.findByRole("button", { name: "Rückfrage" }));
    await waitFor(() => expect(mark.checked).toBe(true));
    expect(document.activeElement).toBe(within(box).getByLabelText("Kommentar"));
    expect((within(box).getByLabelText("Bezieht sich auf") as HTMLSelectElement).value).toBe("");
  });

  test("without the provider there is no box to open", () => {
    render(<Probe />);
    expect(screen.getByTestId("probe").textContent).toBe("none");
  });
});
