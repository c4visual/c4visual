import type { Audience, RefInfo, UserRole } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { canFollow, followProblem, followRequest } from "../src/features/scenarios/scenario-follow";
import { ApiRequestError } from "../src/lib/api";
import { saveAudience } from "../src/preferences/audience";
import { type ApiRequest, apiCalls, json, refInfo, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";

// "Vorschlag nachziehen": the scenario note's action that fast-forwards the open proposal
// made from the scenario to the scenario head, and the line when both moved.

const HEAD = "4f2a9c1e0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
const LATER = "77aa9c1e0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
const FIX = "99bb9c1e0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
const SCENARIO = "scenario/erp-2027";
const URL = "/r/scenario%2Ferp-2027/landscape";
const OPEN = "Vorschlag #9 für main ist offen.";

const REFS: RefInfo[] = [refInfo("main", "main"), refInfo(SCENARIO, "scenario")];

type State = "current" | "behind" | "diverged";

function followOf(state: State) {
  return {
    head: state === "diverged" ? FIX : HEAD,
    scenarioHead: state === "current" ? HEAD : LATER,
    state,
  };
}

interface Scene {
  /** The follow states `GET /api/v1/scenarios/:slug/proposal` answers, one per call. */
  readonly states: readonly State[];
  /** What the follow answers; recorded in `posts`. */
  readonly answer?: () => Response;
}

async function renderScene(
  role: UserRole,
  scene: Scene,
  options: { readonly audience?: Audience; readonly locale?: "de" | "en" } = {},
) {
  saveAudience("u-dirk", options.audience ?? "expert");
  const posts: unknown[] = [];
  let reads = 0;
  const routes = (request: ApiRequest): Response | undefined => {
    const { method, url, body } = request;
    if (method === "GET" && url === "/api/v1/scenarios/erp-2027/proposal") {
      const state = scene.states[Math.min(reads, scene.states.length - 1)] as State;
      reads++;
      return json(200, {
        name: SCENARIO,
        proposal: { number: 9, status: "open", follow: followOf(state) },
      });
    }
    if (method === "POST" && url === "/api/v1/scenarios/erp-2027/proposal/follow") {
      posts.push(body);
      return (
        scene.answer?.() ??
        json(
          200,
          proposal(9, {
            origin: "scenario",
            head: LATER,
            source: { ref: SCENARIO, head: LATER },
          }),
        )
      );
    }
    return undefined;
  };
  const rendered = await renderApp({
    url: URL,
    session: session({ role }),
    refs: REFS,
    routes,
    ...(options.locale === undefined ? {} : { locale: options.locale }),
  });
  return { ...rendered, posts, reads: () => reads };
}

function noteOf(text = OPEN): HTMLElement {
  return screen
    .getByText((content) => content.startsWith(text))
    .closest("[role='status']") as HTMLElement;
}

describe("Vorschlag nachziehen on the scenario note", () => {
  test("behind the scenario: the line and 'Vorschlag nachziehen', which sends both heads and reloads the note", async () => {
    const { user, posts, reads } = await renderScene("expert", { states: ["behind", "current"] });

    await screen.findByText((content) => content.startsWith(OPEN));
    const note = noteOf();
    expect(note.textContent).toContain(
      "Das Szenario hat Änderungen, die der Vorschlag noch nicht enthält.",
    );
    const buttons = within(note).getAllByRole("button");
    expect(buttons[0]?.textContent).toBe("Vorschlag nachziehen");
    expect(within(note).getByRole("link", { name: "Vorschlag öffnen" })).toBeTruthy();

    await user.click(within(note).getByRole("button", { name: "Vorschlag nachziehen" }));
    await waitFor(() =>
      expect(posts).toEqual([{ expectedHead: LATER, expectedProposalHead: HEAD }]),
    );
    // The note reloads: the proposal contains the scenario head now, no button.
    await waitFor(() => expect(reads()).toBeGreaterThan(1));
    await waitFor(() =>
      expect(within(noteOf()).queryByRole("button", { name: "Vorschlag nachziehen" })).toBeNull(),
    );
    expect(noteOf().textContent).toBe(`${OPEN}Vorschlag öffnen`);
  });

  test("both moved: the note says why it cannot follow, without a button, in English too", async () => {
    await renderScene("admin", { states: ["diverged"] }, { locale: "en" });

    await screen.findByText((content) => content.startsWith("Proposal #9 for main is open."));
    const note = noteOf("Proposal #9 for main is open.");
    expect(note.textContent).toContain(
      "It cannot be brought up to date: the proposal and the scenario both changed.",
    );
    expect(within(note).queryByRole("button")).toBeNull();
  });

  test("a refusal is a line under the note, and a stale note loads again", async () => {
    const { user, reads } = await renderScene("expert", {
      states: ["behind", "diverged"],
      answer: () =>
        json(409, {
          code: "proposal_diverged",
          message: "both moved",
          details: { proposal: 9, head: FIX, scenarioHead: LATER },
        }),
    });

    await screen.findByText((content) => content.startsWith(OPEN));
    await user.click(within(noteOf()).getByRole("button", { name: "Vorschlag nachziehen" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "Nachziehen geht nicht: Vorschlag und Szenario haben sich beide geändert.",
    );
    expect(alert.className).toContain("bg-surface-subtle");
    await waitFor(() => expect(reads()).toBeGreaterThan(1));
  });

  test.each<[UserRole, Audience]>([
    ["keyuser", "expert"],
    ["viewer", "expert"],
    ["expert", "keyuser"],
    ["expert", "management"],
  ])("a %s in %s mode reads the plain note", async (role, audience) => {
    const { fetchMock } = await renderScene(role, { states: ["behind"] }, { audience });

    await screen.findByText(OPEN);
    expect(within(noteOf()).queryByRole("button")).toBeNull();
    expect(apiCalls(fetchMock)).not.toContain("POST /api/v1/scenarios/erp-2027/proposal/follow");
  });
});

describe("the rules without React", () => {
  test("Experts and admins in Expert mode follow; the body is both heads the note judged", () => {
    expect(canFollow("expert", "expert")).toBe(true);
    expect(canFollow("admin", "expert")).toBe(true);
    expect(canFollow("keyuser", "expert")).toBe(false);
    expect(canFollow("expert", "keyuser")).toBe(false);
    expect(canFollow(undefined, "expert")).toBe(false);
    expect(followRequest(followOf("behind") as never)).toEqual({
      expectedHead: LATER,
      expectedProposalHead: HEAD,
    });
  });

  test("how a refusal reads", () => {
    const error = (code: string, status: number) =>
      new ApiRequestError(code as never, status, code);
    expect(followProblem(error("ref_changed", 409))).toEqual({ key: "moved", reload: true });
    expect(followProblem(error("proposal_changed", 409))).toEqual({ key: "moved", reload: true });
    expect(followProblem(error("proposal_diverged", 409))).toEqual({
      key: "diverged",
      reload: true,
    });
    expect(followProblem(error("invalid_changes", 422))).toEqual({ key: "upToDate", reload: true });
    expect(followProblem(error("proposal_not_found", 404))).toEqual({
      key: "notFound",
      reload: true,
    });
    expect(followProblem(error("forbidden", 403))).toEqual({ key: "forbidden", reload: false });
    expect(followProblem(new Error("offline"))).toEqual({ key: "failed", reload: false });
  });
});
