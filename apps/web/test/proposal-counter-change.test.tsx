// "Gegenänderung vorschlagen" on a merged proposal's review page (ADR-0023 update
// 2026-11-15): who sees it (Experts and admins in Expert mode), the dialog with the actual change
// from the preview, its refusals, the create and the links between the original and its
// counter-change.
import type {
  CounterChangePreview,
  ProposalDetail,
  ProposalReview,
  ProposalSummary,
} from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { saveAudience } from "../src/preferences/audience";
import { type ApiRequest, json } from "./helpers";
import {
  EXPERT,
  headerButtons,
  open,
  proposalServer,
  type Refusal,
  SABINE_KEYUSER,
} from "./proposal-action-fixtures";
import {
  declinedDetail,
  MERGE_COMMIT,
  mergedDetail,
  mergedReview,
  proposalReview,
  TARGET_HEAD,
} from "./proposal-review-fixtures";

const FILE = "departments/vertrieb/vertrieb.c4v";

function preview(overrides: Partial<CounterChangePreview> = {}): CounterChangePreview {
  return {
    number: 10,
    target: "main",
    targetHead: TARGET_HEAD,
    mergeCommit: MERGE_COMMIT,
    files: [{ path: FILE, change: "modified" }],
    conflicts: [],
    open: null,
    ...overrides,
  };
}

/** The proposal routes of proposal 10 plus its counter-change's preview and create. */
function counterServer(
  options: {
    readonly detail?: ProposalDetail;
    readonly review?: ProposalReview;
    readonly previews?: readonly CounterChangePreview[];
    readonly refuse?: Refusal;
    /** Refuses the preview instead of answering it. */
    readonly refusePreview?: Refusal;
  } = {},
) {
  const base = proposalServer({
    detail: options.detail ?? mergedDetail(),
    review: options.review ?? mergedReview(),
  });
  const previews = [...(options.previews ?? [preview()])];
  const creates: unknown[] = [];
  let reads = 0;
  const routes = (request: ApiRequest): Response | undefined => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname !== "/api/v1/proposals/10/counter-change") return base.routes(request);
    if (request.method === "GET") {
      const refusal = options.refusePreview;
      if (refusal !== undefined) {
        reads += 1;
        return json(refusal.status, { code: refusal.code, message: refusal.code });
      }
      const answer = previews[Math.min(reads, previews.length - 1)] as CounterChangePreview;
      reads += 1;
      return json(200, answer);
    }
    creates.push(request.body);
    if (options.refuse !== undefined) {
      return json(options.refuse.status, {
        code: options.refuse.code,
        message: options.refuse.code,
        ...(options.refuse.details === undefined ? {} : { details: options.refuse.details }),
      });
    }
    const created: ProposalSummary = {
      ...mergedDetail(),
      number: 11,
      ref: "proposal/11",
      title: "Gegenänderung zu #10: Messeleads.xlsx im Außendienst",
      status: "open",
      origin: "review",
      counters: 10,
    };
    return json(201, created);
  };
  return { routes, writes: base.writes, creates, reads: () => reads };
}

async function openDialog(user: { click: (element: Element) => Promise<void> }) {
  await user.click(screen.getByRole("button", { name: "Gegenänderung vorschlagen" }));
  return screen.findByRole("dialog", { name: "Gegenänderung zu #10 vorschlagen" });
}

describe("who proposes a counter-change", () => {
  test("an Expert in Expert mode on a merged proposal; never on a declined one", async () => {
    const merged = await open(EXPERT, counterServer());
    expect(headerButtons()).toEqual(["Gegenänderung vorschlagen"]);
    merged.unmount();

    await open(
      EXPERT,
      counterServer({
        detail: declinedDetail(),
        review: proposalReview({ status: "declined", mergeable: false, canMerge: false }),
      }),
    );
    expect(headerButtons()).toEqual([]);
  });

  test("not in Key-User mode, and never for a Key-User", async () => {
    saveAudience("u-dirk", "keyuser");
    const keyuserMode = await open(EXPERT, counterServer());
    expect(headerButtons()).toEqual([]);
    keyuserMode.unmount();

    await open(SABINE_KEYUSER, counterServer());
    expect(headerButtons()).toEqual([]);
  });

  test("English", async () => {
    await open(EXPERT, counterServer(), "en");
    expect(screen.getByRole("button", { name: "Propose counter-change" })).toBeTruthy();
  });
});

describe("the dialog", () => {
  test("shows the actual change, sends the head it showed and opens the new proposal", async () => {
    const server = counterServer();
    const { user, router } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    expect((within(dialog).getByRole("textbox", { name: "Titel" }) as HTMLInputElement).value).toBe(
      "Gegenänderung zu #10: Messeleads.xlsx im Außendienst",
    );
    await within(dialog).findByText("1 Datei ändert sich:");
    expect(dialog.querySelector(`[data-counter-file="${FILE}"]`)?.textContent).toBe(
      `${FILE}geändert`,
    );
    expect(dialog.textContent).toContain(
      `Nimmt zurück, was Merge-Commit ${MERGE_COMMIT.slice(0, 7)} nach main gebracht hat, auf dem Stand ${TARGET_HEAD.slice(0, 7)}. Spätere Änderungen bleiben.`,
    );

    await user.click(within(dialog).getByRole("button", { name: "Vorschlag anlegen" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/r/main/review/proposals/11"));
    expect(server.creates).toEqual([
      {
        title: "Gegenänderung zu #10: Messeleads.xlsx im Außendienst",
        expectedTargetHead: TARGET_HEAD,
      },
    ]);
  });

  test("while the create runs the dialog stays; afterwards the ref list is read again", async () => {
    const server = counterServer();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const routes = (request: ApiRequest): Response | undefined => {
      const answer = server.routes(request);
      if (request.method !== "POST" || !request.url.endsWith("/counter-change")) return answer;
      // The create answers once the test releases it (`renderApp` awaits a route's promise).
      return held.then(() => answer) as unknown as Response;
    };
    const { user, router, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    await within(dialog).findByText("1 Datei ändert sich:");
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag anlegen" }));
    const cancel = within(dialog).getByRole("button", { name: "Abbrechen" });
    await waitFor(() => expect(cancel).toHaveProperty("disabled", true));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBe(dialog);

    const refsRead = queryClient.getQueryState(["refs"])?.dataUpdatedAt ?? 0;
    release();
    await waitFor(() => expect(router.state.location.pathname).toBe("/r/main/review/proposals/11"));
    const refs = queryClient.getQueryState(["refs"]);
    expect(refs?.isInvalidated === true || (refs?.dataUpdatedAt ?? 0) > refsRead).toBe(true);
  });

  test("a conflict with later changes: the files named, nothing to send", async () => {
    const server = counterServer({
      previews: [preview({ files: [], conflicts: [{ path: FILE, kind: "content" }] })],
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    const note = await waitFor(() => {
      const found = dialog.querySelector("[data-counter-conflict]");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(note.textContent).toBe(
      `Nicht automatisch möglich. Eine spätere Änderung auf main betrifft dieselbe Stelle: ${FILE}. Machen Sie die Gegenänderung von Hand, im Editor oder als neuen Vorschlag.`,
    );
    const confirm = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText("Konflikt mit späteren Änderungen")).toBeTruthy();
  });

  test("texts it cannot bring back are named; the rest is still taken back", async () => {
    const omitted = ["catalog/alt.md", "departments/vertrieb/latin1.md"];
    const { user } = await open(EXPERT, counterServer({ previews: [preview({ omitted })] }));
    const dialog = await openDialog(user);
    await within(dialog).findByText("1 Datei ändert sich:");
    expect(dialog.querySelector("[data-counter-omitted]")?.textContent).toBe(
      "2 Texte werden nicht zurückgenommen: catalog/alt.md, departments/vertrieb/latin1.md. Sie bleiben, wie sie auf main sind, denn die App kann ihre früheren Fassungen nicht speichern: Sie sind kein UTF-8-Text, größer als 1 MB, oder der Dateiname ist nicht erlaubt.",
    );
    const confirm = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
  });

  test("with only such a text left it does not say that there is nothing to take back", async () => {
    const only = counterServer({ previews: [preview({ files: [], omitted: ["catalog/alt.md"] })] });
    const first = await open(EXPERT, only);
    const dialog = await openDialog(first.user);
    await within(dialog).findByText("Nichts, was sich zurückschreiben lässt");
    expect(dialog.querySelector("[data-counter-omitted]")?.textContent).toContain(
      "Ein Text wird nicht zurückgenommen: catalog/alt.md.",
    );
    expect(dialog.textContent).not.toContain("nichts zurückzunehmen");
    expect(dialog.textContent).not.toContain("Nichts zurückzunehmen");
    const confirm = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    first.unmount();

    // Nothing at all left, as before.
    const second = await open(EXPERT, counterServer({ previews: [preview({ files: [] })] }));
    const again = await openDialog(second.user);
    await within(again).findByText("Nichts zurückzunehmen");
    expect(again.querySelector("[data-counter-omitted]")).toBeNull();
  });

  test("an open counter-change is named; a moved target reads the preview again", async () => {
    const openOne = counterServer({ previews: [preview({ open: 12 })] });
    const first = await open(EXPERT, openOne);
    const dialog = await openDialog(first.user);
    await within(dialog).findByText("Gegenänderung #12 ist offen.");
    expect(within(dialog).getByRole("link", { name: "Vorschlag öffnen" })).toBeTruthy();
    expect(within(dialog).getByText("Offene Gegenänderung #12")).toBeTruthy();
    first.unmount();

    const moved = counterServer({
      refuse: { status: 409, code: "ref_changed", details: { expected: TARGET_HEAD } },
    });
    const second = await open(EXPERT, moved);
    const again = await openDialog(second.user);
    await within(again).findByText("1 Datei ändert sich:");
    await second.user.click(within(again).getByRole("button", { name: "Vorschlag anlegen" }));
    await within(again).findByText(
      "main hat sich geändert, seit der Dialog geöffnet wurde. Die Gegenänderung ist neu berechnet: bitte prüfen und erneut anlegen.",
    );
    await waitFor(() => expect(moved.reads()).toBe(2));
  });
});

describe("the dialog on a scenario and a refused preview", () => {
  const SCENARIO = "scenario/erp-2027";

  test("the open counter-change of a scenario proposal opens on the scenario", async () => {
    const server = counterServer({
      detail: { ...mergedDetail(), target: SCENARIO },
      previews: [preview({ target: SCENARIO, open: 12 })],
    });
    const { user } = await open(EXPERT, server, "de", "/r/scenario%2Ferp-2027/review/proposals/10");
    const dialog = await openDialog(user);
    await within(dialog).findByText("Gegenänderung #12 ist offen.");
    const link = within(dialog).getByRole("link", { name: "Vorschlag öffnen" });
    expect(link.getAttribute("href")).toContain("/r/scenario%2Ferp-2027/review/proposals/12");
  });

  test('a target that is gone says so, not "Bitte erneut versuchen"', async () => {
    const server = counterServer({
      detail: { ...mergedDetail(), target: SCENARIO },
      refusePreview: { status: 404, code: "ref_not_found" },
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    await within(dialog).findByText(`Den Stand ${SCENARIO} gibt es nicht mehr.`);
    expect(within(dialog).getByText("Die Gegenänderung lässt sich nicht berechnen.")).toBeTruthy();
    expect(dialog.textContent).not.toContain("Bitte erneut versuchen");
    const confirm = within(dialog).getByRole("button", { name: "Vorschlag anlegen" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the links", () => {
  test("the original names its counter-changes; a counter-change names the original", async () => {
    const original = await open(
      EXPERT,
      counterServer({ detail: { ...mergedDetail(), counterChanges: [11] } }),
    );
    const line = document.querySelector("[data-counter-changes]");
    expect(line?.textContent).toBe("Gegenänderung: #11");
    expect(within(line as HTMLElement).getByRole("link", { name: "#11" })).toBeTruthy();
    original.unmount();

    await open(
      EXPERT,
      counterServer({
        detail: { ...mergedDetail(), origin: "review", counters: 9 },
      }),
    );
    expect(screen.getByRole("link", { name: "#9" }).getAttribute("href")).toContain(
      "/review/proposals/9",
    );
    expect(screen.getByText(/Gegenänderung zu/)).toBeTruthy();
  });
});
