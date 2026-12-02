import type { RefInfo, UserRole } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  nothingToPropose,
  proposeProblem,
  scenarioNoteOf,
} from "../src/features/scenarios/propose-scenario";
import { ApiRequestError } from "../src/lib/api";
import {
  type ApiRequest,
  apiCalls,
  currentPath,
  json,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { proposalDetail, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

// "Als Vorschlag für main" (docs/design/README.md "Szenario-Abgleich"): the
// ref switcher's action and its 520px dialog, the scenario note under the fork notice, and the
// review header's "aus scenario/<slug>".

const HEAD = "4f2a9c1e0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
const MOVED = "77aa9c1e0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
const FORK = "1a2b3c4d0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";
const SCENARIO = "scenario/erp-2027";

const REFS: RefInfo[] = [
  refInfo("main", "main"),
  refInfo(SCENARIO, "scenario"),
  refInfo("snapshot/ist-2026-q3", "snapshot"),
];

/** `GET /api/v1/compare` main → the scenario: `changes` from the branch point, at `head`. */
function compareAnswer(changes: number, head = HEAD, mergeBase = FORK) {
  return {
    mode: "fork",
    base: { ref: "main", commit: FORK },
    head: { ref: SCENARIO, commit: head },
    mergeBase,
    from: mergeBase,
    fromCommittedAt: "2026-11-02T09:30:00.000Z",
    diff: { added: [], removed: [], changed: [] },
    diagrams: [],
    changeCount: changes,
    diagnosticsDelta: { introduced: [], resolved: [] },
    baseCommitsSinceFork: 0,
    names: {},
    parents: {},
    steps: {},
  };
}

interface Scene {
  /** What `POST /api/v1/scenarios/:slug/proposals` answers; recorded in `posts`. */
  readonly answer?: (body: unknown) => Response;
  /** The proposals that target the scenario (`GET /api/v1/proposals?…target=…`). */
  readonly targeting?: readonly number[];
  /** `GET /api/v1/scenarios/:slug/proposal`'s proposal. */
  readonly fromScenario?: { readonly number: number; readonly status: string } | null;
  /** The compare answers, one per call (the last repeats). */
  readonly compares?: readonly ReturnType<typeof compareAnswer>[];
}

function sceneRoutes(scene: Scene, posts: unknown[], compares: string[]) {
  const answers = scene.compares ?? [compareAnswer(3)];
  return (request: ApiRequest): Response | undefined => {
    const { method, url, body } = request;
    if (method === "GET" && url.startsWith("/api/v1/compare?")) {
      const answer = answers[Math.min(compares.length, answers.length - 1)];
      compares.push(url);
      return json(200, answer);
    }
    if (method === "GET" && url.startsWith("/api/v1/proposals?")) {
      const proposals = (scene.targeting ?? []).map((number) =>
        proposal(number, { target: SCENARIO }),
      );
      return json(200, page(proposals));
    }
    if (method === "GET" && url === "/api/v1/scenarios/erp-2027/proposal") {
      return json(200, { name: SCENARIO, proposal: scene.fromScenario ?? null });
    }
    if (method === "POST" && url === "/api/v1/scenarios/erp-2027/proposals") {
      posts.push(body);
      return (
        scene.answer?.(body) ??
        json(
          201,
          proposal(14, {
            title: "Szenario erp-2027",
            origin: "scenario",
            source: { ref: SCENARIO, head: HEAD },
          }),
        )
      );
    }
    return undefined;
  };
}

async function renderScene(
  role: UserRole,
  scene: Scene = {},
  options: { readonly url?: string; readonly locale?: "de" | "en" } = {},
) {
  const posts: unknown[] = [];
  const compares: string[] = [];
  const rendered = await renderApp({
    url: options.url ?? "/r/main/landscape",
    session: session({ role }),
    refs: REFS,
    ...(options.locale === undefined ? {} : { locale: options.locale }),
    routes: sceneRoutes(scene, posts, compares),
  });
  return { ...rendered, posts, compares };
}

async function openSwitcher(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
  await user.click(screen.getByRole("button", { name: /^(Stand|Version): / }));
  const popover = await screen.findByRole("dialog", { name: /^(Stand wählen|Choose a ref)$/ });
  await within(popover).findAllByText(/^snapshot\//);
  return popover;
}

/** Opens "Als Vorschlag für main" from the scenario's row of the ref switcher. */
async function openDialog(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  names: { readonly action: string; readonly title: string } = {
    action: "Als Vorschlag für main",
    title: "Als Vorschlag für main",
  },
) {
  const popover = await openSwitcher(user);
  const row = within(popover).getByRole("button", { name: new RegExp(`^${SCENARIO} · `) });
  await user.click(
    within(row.parentElement as HTMLElement).getByRole("button", { name: names.action }),
  );
  return screen.findByRole("dialog", { name: names.title });
}

describe("the ref switcher's action", () => {
  test.each<UserRole>(["expert", "admin"])(
    "an %s sees 'Als Vorschlag für main' beside 'Archivieren' on scenario rows",
    async (role) => {
      const { user } = await renderScene(role);

      const popover = await openSwitcher(user);
      const row = within(popover).getByRole("button", { name: `${SCENARIO} · Soll` });
      const buttons = within(row.parentElement as HTMLElement)
        .getAllByRole("button")
        .map((button) => button.textContent);
      expect(buttons).toEqual([
        `${SCENARIO} · Soll`,
        "Aktualisieren aus …",
        "Als Vorschlag für main",
        "Archivieren",
      ]);
      // 36px, as the row's other buttons.
      expect(
        within(popover).getByRole("button", { name: "Als Vorschlag für main" }).className,
      ).toContain("min-h-9");
      expect(
        within(popover).getAllByRole("button", { name: "Als Vorschlag für main" }),
      ).toHaveLength(1);
    },
  );

  test.each<UserRole>(["viewer", "keyuser"])("a %s sees no such action", async (role) => {
    const { user } = await renderScene(role);

    const popover = await openSwitcher(user);

    expect(within(popover).queryByRole("button", { name: "Als Vorschlag für main" })).toBeNull();
  });
});

describe("the dialog 'Als Vorschlag für main'", () => {
  test("prefilled title, the meta line and the targeting note; 'Vorschlag anlegen' opens the new proposal", async () => {
    const { user, router, posts, fetchMock } = await renderScene("expert", { targeting: [13, 8] });

    const dialog = await openDialog(user);
    expect(within(dialog).getByLabelText("Titel")).toHaveProperty("value", "Szenario erp-2027");
    await user.type(within(dialog).getByLabelText("Beschreibung"), "ERP-Ablösung 2027");
    const meta = await within(dialog).findByText(/Änderungen aus/);
    expect(meta.textContent).toBe(
      "3 Änderungen aus scenario/erp-2027, Stand 4f2a9c1. Das Szenario bleibt bestehen.",
    );
    expect(within(meta).getByText(SCENARIO).className).toContain("font-mono");
    expect(within(meta).getByText("4f2a9c1").className).toContain("font-mono");
    expect(
      (await within(dialog).findByText(/für dieses Szenario sind nicht enthalten/)).textContent,
    ).toBe("Offene Vorschläge #8, #13 für dieses Szenario sind nicht enthalten.");

    const create = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    await user.click(create);

    await waitFor(() => expect(currentPath(router)).toBe("/r/main/review/proposals/14"));
    expect(posts).toEqual([
      { title: "Szenario erp-2027", description: "ERP-Ablösung 2027", expectedHead: HEAD },
    ]);
    expect(apiCalls(fetchMock)).toContain(
      "GET /api/v1/proposals?limit=100&status=open&target=scenario%2Ferp-2027",
    );
  });

  test("one change, in English, without a description", async () => {
    const { user, posts } = await renderScene(
      "admin",
      { compares: [compareAnswer(1)], targeting: [8] },
      { locale: "en" },
    );

    const dialog = await openDialog(user, {
      action: "Propose for main",
      title: "Propose for main",
    });
    expect(within(dialog).getByLabelText("Title")).toHaveProperty("value", "Scenario erp-2027");
    expect((await within(dialog).findByText(/change from/)).textContent).toBe(
      "1 change from scenario/erp-2027, commit 4f2a9c1. The scenario stays.",
    );
    expect(within(dialog).getByText(/not included/).textContent).toBe(
      "Open proposal #8 for this scenario is not included.",
    );
    const create = within(dialog).getByRole("button", { name: "Create proposal" });
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    await user.click(create);

    await waitFor(() =>
      expect(posts).toEqual([{ title: "Scenario erp-2027", expectedHead: HEAD }]),
    );
  });

  test("an empty title is the field's error; nothing is sent", async () => {
    const { user, posts } = await renderScene("expert");

    const dialog = await openDialog(user);
    await user.clear(within(dialog).getByLabelText("Titel"));
    const create = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    await user.click(create);

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Bitte einen Titel angeben.",
    );
    expect(within(dialog).getByLabelText("Titel").getAttribute("aria-invalid")).toBe("true");
    expect(posts).toEqual([]);
  });

  test("a 409 ref_changed is the dialog's refusal and reloads the count and the head", async () => {
    let sent = 0;
    const { user, posts, compares } = await renderScene("expert", {
      compares: [compareAnswer(3), compareAnswer(4, MOVED)],
      answer: () => {
        sent++;
        return sent === 1
          ? json(409, {
              code: "ref_changed",
              message: "moved",
              details: { expected: HEAD, actual: MOVED },
            })
          : json(201, proposal(15, { origin: "scenario" }));
      },
    });

    const dialog = await openDialog(user);
    const create = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    await user.click(create);

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Das Szenario hat sich geändert, seit der Dialog geöffnet wurde. Anzahl und Stand sind neu geladen: bitte prüfen und erneut anlegen.",
    );
    expect((await within(dialog).findByText(/4 Änderungen aus/)).textContent).toBe(
      "4 Änderungen aus scenario/erp-2027, Stand 77aa9c1. Das Szenario bleibt bestehen.",
    );
    expect(compares.length).toBeGreaterThanOrEqual(2);
    await user.click(create);
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts.map((body) => (body as { expectedHead: string }).expectedHead)).toEqual([
      HEAD,
      MOVED,
    ]);
  });

  test("an open proposal from the scenario: the note with 'Vorschlag öffnen', the button disabled with its reason", async () => {
    const { user, posts } = await renderScene("expert", {
      fromScenario: { number: 9, status: "open" },
    });

    const dialog = await openDialog(user);

    const note = await within(dialog).findByText("Vorschlag #9 aus diesem Szenario ist offen.");
    const link = within(note.parentElement as HTMLElement).getByRole("link", {
      name: "Vorschlag öffnen",
    });
    expect(link.getAttribute("href")).toBe("/r/main/review/proposals/9");
    const create = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    expect(create).toHaveProperty("disabled", true);
    expect(within(dialog).getByText("Offener Vorschlag #9")).toBeTruthy();
    expect(create.getAttribute("aria-describedby")).toBe(
      within(dialog).getByText("Offener Vorschlag #9").id,
    );
    expect(posts).toEqual([]);
  });

  test("a 409 proposal_open (one opened meanwhile) names it and disables the button", async () => {
    const { user } = await renderScene("expert", {
      answer: () =>
        json(409, {
          code: "proposal_open",
          message: "open",
          details: { source: SCENARIO, proposal: 12 },
        }),
    });

    const dialog = await openDialog(user);
    const create = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    await user.click(create);

    expect(
      await within(dialog).findByText("Vorschlag #12 aus diesem Szenario ist offen."),
    ).toBeTruthy();
    expect(within(dialog).getByText("Offener Vorschlag #12")).toBeTruthy();
    expect(create).toHaveProperty("disabled", true);
  });

  test("a 422 no-changes disables the button with 'Keine Änderungen gegenüber main'", async () => {
    const { user } = await renderScene("expert", {
      answer: () =>
        json(422, {
          code: "invalid_changes",
          message: "nothing",
          details: { reason: "no-changes" },
        }),
    });

    const dialog = await openDialog(user);
    const create = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    await user.click(create);

    expect(await within(dialog).findByText("Keine Änderungen gegenüber main")).toBeTruthy();
    expect(create).toHaveProperty("disabled", true);
  });

  test("a scenario at its merge base with main has nothing to propose", async () => {
    const { user, posts } = await renderScene("expert", {
      compares: [compareAnswer(0, HEAD, HEAD)],
    });

    const dialog = await openDialog(user);

    expect(await within(dialog).findByText("Keine Änderungen gegenüber main")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Vorschlag anlegen" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(posts).toEqual([]);
  });

  test("a 422 unrelated_histories is a neutral note", async () => {
    const { user } = await renderScene("expert", {
      answer: () => json(422, { code: "unrelated_histories", message: "unrelated" }),
    });

    const dialog = await openDialog(user);
    const create = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    await user.click(create);

    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe("Das Szenario hat keine gemeinsame Geschichte mit main.");
    expect(alert.className).toContain("bg-surface-subtle");
  });
});

describe("the scenario note", () => {
  const url = "/r/scenario%2Ferp-2027/landscape";

  test("an open proposal: 'Vorschlag #n für main ist offen.' with 'Vorschlag öffnen', for every reader", async () => {
    const { router } = await renderScene(
      "viewer",
      { fromScenario: { number: 9, status: "open" } },
      { url },
    );

    const text = await screen.findByText("Vorschlag #9 für main ist offen.");
    const note = text.closest("[role='status']") as HTMLElement;
    expect(note.className).toContain("bg-surface-subtle");
    const link = within(note).getByRole("link", { name: "Vorschlag öffnen" });
    expect(link.getAttribute("href")).toBe("/r/main/review/proposals/9");

    // On every page of the scenario.
    await router.navigate({ to: "/r/$ref/process", params: { ref: SCENARIO } });
    expect(await screen.findByText("Vorschlag #9 für main ist offen.")).toBeTruthy();
  });

  test("after the merge: 'Mit Vorschlag #n in main übernommen.' with 'Archivieren' for Experts", async () => {
    const { user } = await renderScene(
      "expert",
      { fromScenario: { number: 9, status: "merged" } },
      { url },
    );

    const text = await screen.findByText("Mit Vorschlag #9 in main übernommen.");
    const note = text.closest("[role='status']") as HTMLElement;
    await user.click(within(note).getByRole("button", { name: "Archivieren" }));
    expect(await screen.findByRole("dialog", { name: "Szenario archivieren?" })).toBeTruthy();
  });

  test("after the merge a KeyUser sees the line without 'Archivieren', in English too", async () => {
    await renderScene(
      "keyuser",
      { fromScenario: { number: 9, status: "merged" } },
      { url, locale: "en" },
    );

    const text = await screen.findByText("Merged into main with proposal #9.");
    const note = text.closest("[role='status']") as HTMLElement;
    expect(within(note).queryByRole("button")).toBeNull();
  });

  test.each(["declined", "withdrawn"])("nothing after a %s proposal", async (status) => {
    const { fetchMock } = await renderScene(
      "expert",
      { fromScenario: { number: 9, status } },
      { url },
    );

    await waitFor(() =>
      expect(apiCalls(fetchMock)).toContain("GET /api/v1/scenarios/erp-2027/proposal"),
    );
    expect(screen.queryByText(/Vorschlag #9/)).toBeNull();
  });

  test("main asks for no scenario proposal", async () => {
    const { fetchMock } = await renderScene("expert", {
      fromScenario: { number: 9, status: "open" },
    });

    await screen.findByRole("button", { name: /^Stand: main/ });
    expect(apiCalls(fetchMock).filter((call) => call.includes("/api/v1/scenarios/"))).toEqual([]);
  });
});

describe("the review header of a proposal from a scenario", () => {
  test("names its scenario: 'aus scenario/<slug>' with the ref in Plex Mono", async () => {
    const proposals = proposalReviewRoutes({
      detail: proposalDetail({ origin: "scenario", source: { ref: SCENARIO, head: HEAD } }),
    });
    const refRoutes = reviewRoutes();
    await renderApp({
      url: "/r/main/review/proposals/10",
      session: session({ role: "expert" }),
      routes: (request: ApiRequest) => proposals.routes(request) ?? refRoutes(request),
    });

    const ref = await screen.findByText(SCENARIO, { selector: "span.font-mono" });
    expect(ref.parentElement?.textContent).toMatch(/ · aus scenario\/erp-2027 · /);
    expect(screen.queryByText(/ · Szenario · /)).toBeNull();
  });

  test("in English: 'from scenario/<slug>'", async () => {
    const proposals = proposalReviewRoutes({
      detail: proposalDetail({ origin: "scenario", source: { ref: SCENARIO, head: HEAD } }),
    });
    const refRoutes = reviewRoutes();
    await renderApp({
      url: "/r/main/review/proposals/10",
      session: session({ role: "expert" }),
      locale: "en",
      routes: (request: ApiRequest) => proposals.routes(request) ?? refRoutes(request),
    });

    const ref = await screen.findByText(SCENARIO, { selector: "span.font-mono" });
    expect(ref.parentElement?.textContent).toMatch(/ · from scenario\/erp-2027 · /);
  });
});

describe("the rules", () => {
  test("proposeProblem maps the refusals", () => {
    const error = (code: string, status: number, details?: unknown) =>
      new ApiRequestError(code as never, status, code, details);
    expect(proposeProblem(error("proposal_open", 409, { source: SCENARIO, proposal: 7 }))).toEqual({
      kind: "open",
      proposal: 7,
    });
    expect(proposeProblem(error("invalid_changes", 422, { reason: "no-changes" }))).toEqual({
      kind: "noChanges",
    });
    expect(proposeProblem(error("ref_changed", 409))).toEqual({ kind: "note", key: "moved" });
    expect(proposeProblem(error("ref_not_found", 404))).toEqual({ kind: "note", key: "notFound" });
    expect(proposeProblem(error("unrelated_histories", 422))).toEqual({
      kind: "note",
      key: "unrelated",
    });
    expect(proposeProblem(error("forbidden", 403))).toEqual({ kind: "note", key: "forbidden" });
    expect(proposeProblem(error("bad_request", 400))).toEqual({ kind: "note", key: "failed" });
    expect(proposeProblem(new Error("x"))).toEqual({ kind: "note", key: "failed" });
  });

  test("nothingToPropose: the head is the merge base", () => {
    expect(nothingToPropose({ mergeBase: HEAD, head: { ref: SCENARIO, commit: HEAD } })).toBe(true);
    expect(nothingToPropose({ mergeBase: FORK, head: { ref: SCENARIO, commit: HEAD } })).toBe(
      false,
    );
    expect(nothingToPropose({ mergeBase: null, head: { ref: SCENARIO, commit: HEAD } })).toBe(
      false,
    );
  });

  test("scenarioNoteOf: open and merged only", () => {
    const of = (status: "open" | "merged" | "declined" | "withdrawn") =>
      scenarioNoteOf({ name: SCENARIO, proposal: { number: 3, status } });
    expect(of("open")).toEqual({ state: "open", number: 3 });
    expect(of("merged")).toEqual({ state: "merged", number: 3 });
    expect(of("declined")).toBeUndefined();
    expect(of("withdrawn")).toBeUndefined();
    expect(scenarioNoteOf({ name: SCENARIO, proposal: null })).toBeUndefined();
    expect(scenarioNoteOf(undefined)).toBeUndefined();
  });
});
