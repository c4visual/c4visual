// Refreshing a stale proposal and resolving its conflicts (web-proposal-conflicts):
// "Aktualisieren" with both heads, the conflict dialog per file (proposal, target or edit, a
// `.bpmn` only a side), the client-side refusal of conflict markers and of text that is not valid
// Unicode, Monaco when it loads and a textarea otherwise, the Key-User author's note and the
// plain notice for Key-User and Management; editing the non-conflicted files new errors point to.
// The rules alone: proposal-refresh-rules.test.ts.
import type {
  ProposalConflict,
  ProposalConflicts,
  ProposalDetail,
  ProposalReview,
  RefreshPreview,
} from "@c4visual/api-contract";
import type { Diagnostic } from "@c4visual/model";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, test, vi } from "vitest";
import type { ConflictCompareEditorProps } from "../src/features/proposals/conflict-compare-editor";
import { saveAudience } from "../src/preferences/audience";
import { type ApiRequest, apiCalls, json } from "./helpers";
import {
  button,
  count,
  EXPERT,
  OTHER_KEYUSER,
  open,
  proposalServer,
  type Refusal,
  SABINE_KEYUSER,
  VIEWER,
} from "./proposal-action-fixtures";
import { HEAD } from "./proposal-fixtures";
import {
  conflictReview,
  MERGE_BASE,
  proposalDetail,
  proposalReview,
  TARGET_HEAD,
} from "./proposal-review-fixtures";
import { REF_ERROR } from "./review-fixtures";
import { queriesSettled } from "./settle";

// Monaco does not run in jsdom: the lazy surface is a stub that either reports Monaco missing (the
// dialog falls back to the textarea) or stands in for the diff editor.
const compare = vi.hoisted(() => ({
  mode: "unavailable" as "unavailable" | "monaco",
  props: undefined as ConflictCompareEditorProps | undefined,
}));

vi.mock("../src/features/proposals/conflict-compare-editor", () => ({
  ConflictCompareEditor: function StubCompareEditor(props: ConflictCompareEditorProps) {
    compare.props = props;
    const first = useRef({ props, mode: compare.mode });
    useEffect(() => {
      const { props: initial, mode } = first.current;
      if (mode === "unavailable") initial.onUnavailable();
      else initial.onReady();
    }, []);
    return first.current.mode === "monaco" ? (
      <div data-testid="monaco-stub">{props.originalLabel}</div>
    ) : null;
  },
}));

const INTERFACES = "catalog/interfaces.c4v";
const SYSTEMS = "catalog/systems.c4v";
const DIAGRAM = "departments/vertrieb/o2c.bpmn";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const NEW_HEAD = "f00dfeed0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e";

/** `proposal_head_missing`: the head commit is gone after a partial restore. */
const HEAD_MISSING: Refusal = { status: 404, code: "proposal_head_missing" };
const HEAD_MISSING_DE =
  "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.";
const HEAD_MISSING_EN =
  "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.";

/** `REF_ERROR` as the list of new errors names it in Expert mode. */
const NAMED_REF_ERROR =
  "Unbekannter Verweis: „erp.vertreib“ wurde nicht gefunden. Meinten Sie „erp.vertrieb“? departments/vertrieb/vertrieb.c4v:11 · C4V-REF-001";

const PROPOSAL_SIDE = 'interface crm_erp {\n  protocol "REST"\n}\n';
const TARGET_SIDE = 'interface crm_erp {\n  protocol "SOAP"\n}\n';
const MARKED =
  'interface crm_erp {\n<<<<<<< proposal/10\n  protocol "REST"\n=======\n  protocol "SOAP"\n>>>>>>> main\n}\n';
const RESOLVED = 'interface crm_erp {\n  protocol "REST"\n}\n';

function textConflict(): ProposalConflict {
  return {
    path: INTERFACES,
    kind: "content",
    wholeFile: false,
    base: 'interface crm_erp {\n  protocol "FTP"\n}\n',
    proposal: PROPOSAL_SIDE,
    target: TARGET_SIDE,
    files: { base: "text", proposal: "text", target: "text" },
    marked: MARKED,
  };
}

function diagramConflict(): ProposalConflict {
  return {
    path: DIAGRAM,
    kind: "content",
    wholeFile: true,
    base: "<definitions/>",
    proposal: "<definitions id='p'/>",
    target: "<definitions id='t'/>",
    files: { base: "text", proposal: "text", target: "text" },
    marked: null,
  };
}

const LOGO = "docs/logo.png";
const LINK = "docs/current.png";

/**
 * Files without a text: an image both sides added (binary on each side), and a symlink
 * the proposal added where main has none.
 */
function noTextConflicts(): ProposalConflict[] {
  const noText = { kind: "add-add" as const, wholeFile: false, base: null, marked: null };
  return [
    {
      ...noText,
      path: LINK,
      proposal: null,
      target: null,
      files: { base: "none", proposal: "symlink", target: "none" },
    },
    {
      ...noText,
      path: LOGO,
      proposal: null,
      target: null,
      files: { base: "none", proposal: "binary", target: "binary" },
    },
  ];
}

/** Each side's other files (`ProposalConflicts`), none by default. */
type FileSides = Partial<Pick<ProposalConflicts, "proposalOnly" | "bothChanged" | "targetOnly">>;

function conflictsOf(conflicts: ProposalConflict[], sides: FileSides = {}): ProposalConflicts {
  return {
    number: 10,
    head: HEAD,
    targetHead: TARGET_HEAD,
    mergeBase: MERGE_BASE,
    conflicts,
    proposalOnly: sides.proposalOnly ?? [],
    bothChanged: sides.bothChanged ?? [],
    targetOnly: sides.targetOnly ?? [],
  };
}

/** Stale, and `main` changed what the proposal changes too. */
function conflicted(paths: string[] = [INTERFACES]): ProposalReview {
  return {
    ...conflictReview(),
    conflicts: paths.map((path) => ({ path, kind: "content" as const })),
  };
}

/** The gate's verdict the preview answers: no new errors, or the given errors. */
function previewOf(errors: readonly Diagnostic[] = []): RefreshPreview {
  return {
    number: 10,
    head: HEAD,
    targetHead: TARGET_HEAD,
    introduced: [...errors],
    resolved: [],
    introducedErrors: [...errors],
    names: { "element:crm": "CRM" },
    parents: {},
    steps: {},
    canRefresh: errors.length === 0,
  };
}

/** Stale, but the merge is clean: the author refreshes without a dialog. */
function staleClean(): ProposalReview {
  return proposalReview({ stale: true });
}

/**
 * The proposal routes of `proposalServer` plus `GET …/conflicts` and `POST …/refresh`, which
 * answers with a refreshed proposal (the review then clean and up to date) unless `refuse` says
 * otherwise. Records every refresh body.
 */
function refreshServer(options: {
  readonly review: ProposalReview;
  /** The proposal itself (`proposalServer`): by default Sabine's form proposal #10. */
  readonly detail?: ProposalDetail;
  readonly conflicts?: ProposalConflict[];
  /** The files only the proposal changed (`ProposalConflicts.proposalOnly`). */
  readonly proposalOnly?: string[];
  /** The files both sides changed that git merges (`ProposalConflicts.bothChanged`). */
  readonly bothChanged?: string[];
  /** The files only `main` changed (`ProposalConflicts.targetOnly`). */
  readonly targetOnly?: string[];
  /** A refusal of every refresh, or per body (`undefined`: refreshed). */
  readonly refuse?: Refusal | ((body: unknown) => Refusal | undefined);
  /** `GET …/conflicts` refuses (the proposal closed, its branch or the target gone). */
  readonly refuseConflicts?: Refusal;
  /** What `POST …/refresh/preview` answers: by default no new errors; or per body. */
  readonly preview?: RefreshPreview | Refusal | "network" | ((body: unknown) => RefreshPreview);
}) {
  const inner = proposalServer({
    review: options.review,
    ...(options.detail === undefined ? {} : { detail: options.detail }),
  });
  const refreshes: unknown[] = [];
  const previews: unknown[] = [];
  let refreshed = false;
  const routes = (request: ApiRequest): Response | undefined => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/api/v1/proposals/10/conflicts") {
      const refusal = options.refuseConflicts;
      if (refusal !== undefined) {
        return json(refusal.status, { code: refusal.code, message: refusal.code });
      }
      return json(200, conflictsOf(options.conflicts ?? [textConflict()], options));
    }
    if (request.method === "POST" && url.pathname === "/api/v1/proposals/10/refresh/preview") {
      previews.push(request.body);
      const answer =
        typeof options.preview === "function"
          ? options.preview(request.body)
          : (options.preview ?? previewOf());
      if (answer === "network") throw new TypeError("Failed to fetch");
      if ("code" in answer) {
        return json(answer.status, { code: answer.code, message: answer.code });
      }
      return json(200, answer);
    }
    if (request.method === "POST" && url.pathname === "/api/v1/proposals/10/refresh") {
      refreshes.push(request.body);
      const refusal =
        typeof options.refuse === "function" ? options.refuse(request.body) : options.refuse;
      if (refusal !== undefined) {
        return json(refusal.status, {
          code: refusal.code,
          message: refusal.code,
          ...(refusal.details === undefined ? {} : { details: refusal.details }),
        });
      }
      refreshed = true;
      return json(200, { proposal: proposalDetail({ head: NEW_HEAD }), commit: NEW_HEAD });
    }
    if (refreshed && request.method === "GET" && url.pathname === "/api/v1/proposals/10/review") {
      return json(200, proposalReview({ head: NEW_HEAD }));
    }
    return inner.routes(request);
  };
  return { routes, writes: inner.writes, refreshes, previews };
}

function mergePanel(): HTMLElement {
  return screen.getByRole("region", { name: "Übernahme" });
}

async function openDialog(user: { click: (element: Element) => Promise<void> }) {
  await user.click(within(mergePanel()).getByRole("button", { name: "Aktualisieren" }));
  const dialog = await screen.findByRole("dialog", { name: "Vorschlag #10 aktualisieren" });
  // The conflicts are there.
  await within(dialog).findByRole("heading", { name: "Dateien" });
  return dialog;
}

/** A head the conflicts answer after someone else's commit (a reconnect, a reload). */
const MOVED_HEAD = "0123456789abcdef0123456789abcdef01234567";

/** The dialog's note that the heads moved while it holds work. */
async function movedNotice(dialog: HTMLElement): Promise<HTMLElement> {
  return waitFor(() => {
    const found = dialog.querySelector("[data-heads-moved]");
    if (!(found instanceof HTMLElement)) throw new Error("no note that the heads moved");
    return found;
  });
}

function updateButton(dialog: HTMLElement): HTMLButtonElement {
  const buttons = within(dialog).getAllByRole("button", { name: "Aktualisieren" });
  return buttons[buttons.length - 1] as HTMLButtonElement;
}

describe("the conflict dialog (Experts)", () => {
  test("'Aktualisieren' opens it: per file the choices, the edit as default, the merged, kept and taken files", async () => {
    compare.mode = "unavailable";
    // The review lists Einkauf and Vertrieb as the proposal's; the answer says main changed
    // Vertrieb too (git merges it).
    const { user, fetchMock } = await open(
      EXPERT,
      refreshServer({
        review: conflicted(),
        proposalOnly: [EINKAUF],
        bothChanged: [VERTRIEB],
        targetOnly: [SYSTEMS, DIAGRAM],
      }),
    );
    const action = within(mergePanel()).getByRole("button", { name: "Aktualisieren" });
    // The primary button of the design's conflict state.
    expect(action.className).toContain("bg-accent-fill");

    const dialog = await openDialog(user);
    expect(apiCalls(fetchMock)).toContain("GET /api/v1/proposals/10/conflicts");
    expect(dialog.textContent).toContain(
      "main wird in den Vorschlag übernommen: ein Merge-Commit auf proposal/10, kein Rebase. Gemeinsamer Stand mit main: a7c90f2; main steht jetzt auf 9b31e07.",
    );
    const box = dialog.querySelector(`[data-conflict-file="${INTERFACES}"]`) as HTMLElement;
    expect(within(box).getByText("auf beiden Seiten geändert").getAttribute("data-tone")).toBe(
      "neutral",
    );
    const group = within(box).getByRole("group", { name: `Fassung für ${INTERFACES}` });
    expect(
      within(group)
        .getAllByRole("button")
        .map((choice) => [choice.textContent, choice.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Fassung des Vorschlags", "false"],
      ["Fassung aus main", "false"],
      ["Im Vergleich bearbeiten", "true"],
    ]);
    expect(box.textContent).toContain(
      "Öffnet beide Fassungen nebeneinander; was Sie dort übernehmen, wird gespeichert. Ein Text mit Konfliktmarkern wird nicht gespeichert.",
    );
    // A file both sides changed without a conflict merges: no choice, a neutral chip.
    const merged = dialog.querySelector(`[data-both-changed="${VERTRIEB}"]`) as HTMLElement;
    expect(merged.textContent).toBe(`${VERTRIEB}auf beiden Seiten geändertwird zusammengeführt`);
    expect(within(merged).queryByRole("group")).toBeNull();
    expect(within(merged).queryByRole("button")).toBeNull();
    expect(within(merged).getByText("auf beiden Seiten geändert").getAttribute("data-tone")).toBe(
      "neutral",
    );
    // The proposal's other files stay: only what the answer says, not the review's files.
    const kept = [...dialog.querySelectorAll("[data-kept]")].map((row) => row.textContent);
    expect(kept).toEqual([`${EINKAUF}nur im Vorschlag geändertbleibt`]);
    expect(within(dialog).getAllByRole("group")).toHaveLength(1);
    // Then what only main changed comes in, after the proposal's files (neutral chips).
    const rows = [...dialog.querySelectorAll("li")];
    expect(rows.map((row) => row.getAttribute("data-conflict-file") ?? row.textContent)).toEqual([
      INTERFACES,
      `${VERTRIEB}auf beiden Seiten geändertwird zusammengeführt`,
      `${EINKAUF}nur im Vorschlag geändertbleibt`,
      `${SYSTEMS}nur in main geändertwird übernommen`,
      `${DIAGRAM}nur in main geändertwird übernommen`,
    ]);
    const taken = rows.filter((row) => row.hasAttribute("data-target-only"));
    expect(taken.map((row) => row.textContent)).toEqual([
      `${SYSTEMS}nur in main geändertwird übernommen`,
      `${DIAGRAM}nur in main geändertwird übernommen`,
    ]);
    expect(rows.indexOf(taken[0] as HTMLLIElement)).toBe(rows.length - 2);
    expect(
      within(taken[0] as HTMLElement)
        .getByText("nur in main geändert")
        .getAttribute("data-tone"),
    ).toBe("neutral");
    expect(dialog.textContent).toContain(
      "Danach zeigt die Prüfung main bis zum Ergebnis der Übernahme. Bisherige Kommentare und Commits bleiben, denn nichts wird umgeschrieben.",
    );
  });

  test("an edited text with markers is refused before sending; without them it is sent", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted() });
    const { user, fetchMock } = await open(EXPERT, server);
    const dialog = await openDialog(user);

    // Monaco is missing: the textarea holds git's merge with its markers.
    const text = (await within(dialog).findByRole("textbox", {
      name: `Zusammengeführte Fassung von ${INTERFACES}`,
    })) as HTMLTextAreaElement;
    expect(text.value).toBe(MARKED);
    expect(updateButton(dialog).disabled).toBe(true);
    expect(within(dialog).getByRole("status").textContent).toBe(
      "In 1 Datei stehen noch Konfliktmarker: Aktualisieren geht erst, wenn sie entfernt sind.",
    );
    expect(dialog.querySelector(`[data-markers="${INTERFACES}"]`)).not.toBeNull();
    await user.click(updateButton(dialog));
    expect(server.refreshes).toEqual([]);

    await user.clear(text);
    await user.type(text, RESOLVED.replaceAll("{", "{{"));
    expect(text.value).toBe(RESOLVED);
    expect(dialog.querySelector(`[data-markers="${INTERFACES}"]`)).toBeNull();
    expect(updateButton(dialog).disabled).toBe(false);
    const before = apiCalls(fetchMock).length;
    await user.click(updateButton(dialog));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.refreshes).toEqual([
      {
        expectedHead: HEAD,
        expectedTargetHead: TARGET_HEAD,
        resolutions: [{ path: INTERFACES, content: RESOLVED }],
      },
    ]);
    // The proposal reloads: its detail and review, the ref list; no longer stale.
    await waitFor(() => {
      const calls = apiCalls(fetchMock).slice(before);
      expect(count(calls, "GET /api/v1/proposals/10/review")).toBe(1);
      expect(count(calls, "GET /api/v1/proposals/10")).toBe(1);
      expect(count(calls, "GET /api/v1/refs")).toBe(1);
    });
    await waitFor(() =>
      expect(within(mergePanel()).queryByRole("button", { name: "Aktualisieren" })).toBeNull(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("an edited text with a lone surrogate is refused before sending; an emoji is sent", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted() });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    const text = (await within(dialog).findByRole("textbox", {
      name: `Zusammengeführte Fassung von ${INTERFACES}`,
    })) as HTMLTextAreaElement;

    // A lone surrogate cannot be typed; a paste or a script can put one into the text.
    fireEvent.change(text, { target: { value: `${RESOLVED}// \ud800\n` } });
    expect(updateButton(dialog).disabled).toBe(true);
    expect(within(dialog).getByRole("status").textContent).toBe(
      "In 1 Datei stehen Zeichen, die kein gültiger Unicode-Text sind: Aktualisieren geht erst, wenn sie entfernt sind.",
    );
    expect(dialog.querySelector(`[data-not-unicode="${INTERFACES}"]`)?.textContent).toBe(
      `${INTERFACES} enthält Zeichen, die kein gültiger Unicode-Text sind, und lässt sich so nicht als UTF-8 speichern.`,
    );
    await user.click(updateButton(dialog));
    expect(server.refreshes).toEqual([]);

    const emoji = `${RESOLVED}// \u{1f680}\n`;
    fireEvent.change(text, { target: { value: emoji } });
    expect(dialog.querySelector(`[data-not-unicode="${INTERFACES}"]`)).toBeNull();
    expect(updateButton(dialog).disabled).toBe(false);
    await user.click(updateButton(dialog));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.refreshes).toEqual([
      {
        expectedHead: HEAD,
        expectedTargetHead: TARGET_HEAD,
        resolutions: [{ path: INTERFACES, content: emoji }],
      },
    ]);
  });

  test("a document waits for one of its two whole texts, and is never called a diagram", async () => {
    const path = "departments/vertrieb/anleitungen/angebot.md";
    const server = refreshServer({
      review: conflicted([path]),
      conflicts: [{ ...diagramConflict(), path, base: "a\n", proposal: "b\n", target: "c\n" }],
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    const box = dialog.querySelector(`[data-conflict-file="${path}"]`) as HTMLElement;
    expect(
      within(box)
        .getAllByRole("button")
        .map((choice) => [choice.textContent, choice.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Fassung des Vorschlags", "false"],
      ["Fassung aus main", "false"],
    ]);
    expect(box.textContent).toContain(
      "Der Text eines Dokuments wird nicht zusammengeführt: Wählen Sie eine Fassung.",
    );
    expect(dialog.textContent).not.toContain("Diagramm");
    expect(updateButton(dialog).disabled).toBe(true);

    await user.click(within(box).getByRole("button", { name: "Fassung aus main" }));
    expect(box.textContent).toContain(
      "Der Text eines Dokuments wird nicht zusammengeführt: Die Fassung aus main wird ganz übernommen, die des Vorschlags entfällt.",
    );
    await within(dialog).findByText("Keine neuen Fehler");
    await user.click(updateButton(dialog));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.refreshes).toEqual([
      {
        expectedHead: HEAD,
        expectedTargetHead: TARGET_HEAD,
        resolutions: [{ path, take: "target" }],
      },
    ]);
  });

  test("taking a side sends `take`; a side without the file says it deletes it", async () => {
    compare.mode = "unavailable";
    const deleted: ProposalConflict = {
      ...textConflict(),
      kind: "modify-delete",
      target: null,
      files: { base: "text", proposal: "text", target: "none" },
    };
    const server = refreshServer({ review: conflicted(), conflicts: [deleted] });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    const box = dialog.querySelector(`[data-conflict-file="${INTERFACES}"]`) as HTMLElement;
    expect(within(box).getByText("auf einer Seite gelöscht")).toBeTruthy();

    await user.click(within(box).getByRole("button", { name: "Fassung aus main" }));
    expect(box.textContent).toContain("In main wurde die Datei gelöscht: Sie wird gelöscht.");
    expect(within(box).queryByRole("textbox")).toBeNull();
    await user.click(within(box).getByRole("button", { name: "Fassung des Vorschlags" }));
    expect(box.textContent).toContain(
      "Die Fassung des Vorschlags bleibt; die Änderungen aus main an dieser Datei entfallen.",
    );
    await user.click(updateButton(dialog));

    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toEqual({
      expectedHead: HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [{ path: INTERFACES, take: "proposal" }],
    });
  });

  test("a successful refresh asks for no conflicts again: no false 'Schon aktuell', no second reload", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted() });
    // After the refresh the server answers the new head: the conflicts are gone, a preview of
    // the new heads is refused as up to date. The review is the slowest to answer.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let lateConflicts = 0;
    let latePreviews = 0;
    const routes = (request: ApiRequest): Response | Promise<Response | undefined> | undefined => {
      const path = new URL(request.url, "http://localhost").pathname;
      if (server.refreshes.length > 0) {
        if (request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
          lateConflicts++;
          return json(200, { ...conflictsOf([]), head: NEW_HEAD, mergeBase: TARGET_HEAD });
        }
        if (request.method === "POST" && path === "/api/v1/proposals/10/refresh/preview") {
          latePreviews++;
          return json(422, {
            code: "invalid_changes",
            message: "up to date",
            details: { reason: "up-to-date" },
          });
        }
        if (request.method === "GET" && path === "/api/v1/proposals/10/review") {
          return held.then(() => server.routes(request));
        }
      }
      return server.routes(request);
    };
    const { user, fetchMock } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    const box = dialog.querySelector(`[data-conflict-file="${INTERFACES}"]`) as HTMLElement;
    await user.click(within(box).getByRole("button", { name: "Fassung des Vorschlags" }));
    const before = apiCalls(fetchMock).length;
    await user.click(updateButton(dialog));

    // The proposal's queries reload; the open dialog's conflicts are not among them.
    await waitFor(() =>
      expect(count(apiCalls(fetchMock).slice(before), "GET /api/v1/proposals/10")).toBe(1),
    );
    expect(lateConflicts).toBe(0);
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(within(mergePanel()).queryByRole("button", { name: "Aktualisieren" })).toBeNull(),
    );
    expect([lateConflicts, latePreviews]).toEqual([0, 0]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(count(apiCalls(fetchMock).slice(before), "GET /api/v1/proposals/10")).toBe(1);
  });

  test("a binary file or a symlink only takes a side, waits for it, and a taken one is kept", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({
      review: conflicted([LINK, LOGO]),
      conflicts: noTextConflicts(),
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    const logo = dialog.querySelector(`[data-conflict-file="${LOGO}"]`) as HTMLElement;
    const link = dialog.querySelector(`[data-conflict-file="${LINK}"]`) as HTMLElement;

    // No text to compare or edit: only the two sides, none chosen, and "Aktualisieren" waits.
    for (const box of [logo, link]) {
      expect(
        within(box)
          .getAllByRole("button")
          .map((choice) => [choice.textContent, choice.getAttribute("aria-pressed")]),
      ).toEqual([
        ["Fassung des Vorschlags", "false"],
        ["Fassung aus main", "false"],
      ]);
      expect(box.textContent).toContain(
        "Eine Fassung hat keinen Text (eine Binärdatei, ein symbolischer Link oder eine Datei, die zu groß zum Anzeigen ist) und wird nicht zusammengeführt: Wählen Sie eine Fassung.",
      );
      expect(within(box).queryByRole("textbox")).toBeNull();
    }
    expect(updateButton(dialog).disabled).toBe(true);
    expect(within(dialog).getByRole("status").textContent).toBe(
      "Wählen Sie für jede Datei, die auf beiden Seiten geändert wurde, eine Fassung.",
    );

    await user.click(within(logo).getByRole("button", { name: "Fassung aus main" }));
    // The link still waits for a side.
    expect(updateButton(dialog).disabled).toBe(true);
    expect(logo.textContent).toContain(
      "Die Fassung aus main wird übernommen, wie sie ist (eine Binärdatei, ohne Text zum Anzeigen); die Änderungen des Vorschlags an dieser Datei entfallen.",
    );
    await user.click(within(logo).getByRole("button", { name: "Fassung des Vorschlags" }));
    expect(logo.textContent).toContain(
      "Die Fassung des Vorschlags bleibt, wie sie ist (eine Binärdatei, ohne Text zum Anzeigen); die Änderungen aus main an dieser Datei entfallen.",
    );
    expect(logo.textContent).not.toContain("gelöscht");
    await user.click(within(link).getByRole("button", { name: "Fassung des Vorschlags" }));
    expect(link.textContent).toContain(
      "Die Fassung des Vorschlags bleibt, wie sie ist (ein symbolischer Link, ohne Text zum Anzeigen); die Änderungen aus main an dieser Datei entfallen.",
    );
    // main has no file there: taking its side still deletes it.
    await user.click(within(link).getByRole("button", { name: "Fassung aus main" }));
    expect(link.textContent).toContain("In main wurde die Datei gelöscht: Sie wird gelöscht.");
    await user.click(within(link).getByRole("button", { name: "Fassung des Vorschlags" }));
    await user.click(updateButton(dialog));

    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    // Sides only, never a `content` that would replace the image or the link with a text.
    expect(server.refreshes[0]).toEqual({
      expectedHead: HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [
        { path: LINK, take: "proposal" },
        { path: LOGO, take: "proposal" },
      ],
    });
  });

  test("Escape in the comparison stays there; with a changed choice Escape and a click outside ask first", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted() });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    const text = (await within(dialog).findByRole("textbox", {
      name: `Zusammengeführte Fassung von ${INTERFACES}`,
    })) as HTMLTextAreaElement;

    // Escape in the textarea (Monaco's find or suggest list in the browser) keeps the dialog.
    await user.click(text);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Vorschlag #10 aktualisieren" })).toBe(dialog);

    await user.clear(text);
    await user.type(text, RESOLVED.replaceAll("{", "{{"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Entscheidungen verwerfen?" })).toBeNull();

    // Elsewhere in the dialog Escape asks: "Weiter bearbeiten" keeps the edit.
    await user.click(within(dialog).getByRole("button", { name: "Fassung aus main" }));
    await user.click(within(dialog).getByRole("button", { name: "Im Vergleich bearbeiten" }));
    const again = within(dialog).getByRole("button", { name: "Fassung des Vorschlags" });
    again.focus();
    await user.keyboard("{Escape}");
    const ask = await screen.findByRole("dialog", { name: "Entscheidungen verwerfen?" });
    expect(document.activeElement).toBe(
      within(ask).getByRole("button", { name: "Weiter bearbeiten" }),
    );
    await user.click(within(ask).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Entscheidungen verwerfen?" })).toBeNull(),
    );
    expect(
      (
        within(dialog).getByRole("textbox", {
          name: `Zusammengeführte Fassung von ${INTERFACES}`,
        }) as HTMLTextAreaElement
      ).value,
    ).toBe(RESOLVED);

    // A click outside asks too.
    const overlay = document.querySelector('[data-slot="dialog-overlay"]') as HTMLElement;
    fireEvent.pointerDown(overlay);
    fireEvent.pointerUp(overlay);
    fireEvent.click(overlay);
    const outside = await screen.findByRole("dialog", { name: "Entscheidungen verwerfen?" });
    await user.click(within(outside).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Entscheidungen verwerfen?" })).toBeNull(),
    );
    expect(screen.getByRole("dialog", { name: "Vorschlag #10 aktualisieren" })).toBe(dialog);

    // "Abbrechen" asks too; "Verwerfen" closes, and nothing was sent.
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    const discard = await screen.findByRole("dialog", { name: "Entscheidungen verwerfen?" });
    await user.click(within(discard).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect([server.refreshes, server.writes]).toEqual([[], []]);
  });

  test("new heads while a text is edited: the text stays, the dialog says so, the choices carry over", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted() });
    // The conflicts answer the heads of `moved`: after a reconnect someone else's commit is there.
    let moved = false;
    const previews: unknown[] = [];
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      if (moved && request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        return json(200, { ...conflictsOf([textConflict()]), head: MOVED_HEAD });
      }
      if (request.method === "POST" && path === "/api/v1/proposals/10/refresh/preview") {
        previews.push(request.body);
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    const field = async () =>
      (await within(dialog).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${INTERFACES}`,
      })) as HTMLTextAreaElement;
    await user.clear(await field());
    await user.type(await field(), RESOLVED.replaceAll("{", "{{"));

    moved = true;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    const notice = await movedNotice(dialog);
    expect(notice.textContent).toContain("Der Stand hat sich geändert.");
    expect(notice.textContent).toContain("proposal/10 oder main geändert");
    // The text stays; nothing is checked or sent on the old heads meanwhile.
    expect((await field()).value).toBe(RESOLVED);
    expect(updateButton(dialog).disabled).toBe(true);
    const asked = previews.length;
    await user.type(await field(), " ");
    await user.type(await field(), "{Backspace}");
    expect(previews).toHaveLength(asked);

    // "Meine Entscheidungen behalten": the text on the new heads, checked and sent with them.
    await user.click(within(notice).getByRole("button", { name: "Meine Entscheidungen behalten" }));
    await waitFor(() => expect(dialog.querySelector("[data-heads-moved]")).toBeNull());
    expect((await field()).value).toBe(RESOLVED);
    await waitFor(() => expect(updateButton(dialog).disabled).toBe(false));
    await user.click(updateButton(dialog));
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toEqual({
      expectedHead: MOVED_HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [{ path: INTERFACES, content: RESOLVED }],
    });
  });

  test("new heads with work: 'Verwerfen und neu laden' asks, then starts on the new heads", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted() });
    let moved = false;
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      if (moved && request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        return json(200, { ...conflictsOf([textConflict()]), head: MOVED_HEAD });
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    const field = async () =>
      (await within(dialog).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${INTERFACES}`,
      })) as HTMLTextAreaElement;
    await user.clear(await field());
    await user.type(await field(), RESOLVED.replaceAll("{", "{{"));
    moved = true;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    const notice = await movedNotice(dialog);

    // "Weiter bearbeiten" keeps everything as it was.
    await user.click(within(notice).getByRole("button", { name: "Verwerfen und neu laden" }));
    let ask = await screen.findByRole("dialog", { name: "Entscheidungen verwerfen?" });
    expect(ask.textContent).toContain("der Dialog lädt die Konflikte des neuen Stands");
    await user.click(within(ask).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Entscheidungen verwerfen?" })).toBeNull(),
    );
    expect((await field()).value).toBe(RESOLVED);
    expect(dialog.querySelector("[data-heads-moved]")).not.toBeNull();

    // "Verwerfen": the new heads' conflicts from the start.
    await user.click(within(notice).getByRole("button", { name: "Verwerfen und neu laden" }));
    ask = await screen.findByRole("dialog", { name: "Entscheidungen verwerfen?" });
    await user.click(within(ask).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(dialog.querySelector("[data-heads-moved]")).toBeNull());
    expect((await field()).value).toBe(MARKED);
    expect(screen.getByRole("dialog", { name: "Vorschlag #10 aktualisieren" })).toBe(dialog);
  });

  test("new heads without work replace the conflicts at once; a preview refused for a moved head keeps the work", async () => {
    compare.mode = "unavailable";
    let moved = false;
    const server = refreshServer({ review: conflicted() });
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      if (moved && request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        return json(200, { ...conflictsOf([textConflict()]), head: MOVED_HEAD });
      }
      if (
        moved &&
        request.method === "POST" &&
        path === "/api/v1/proposals/10/refresh/preview" &&
        (request.body as { expectedHead: string }).expectedHead !== MOVED_HEAD
      ) {
        return json(409, { code: "proposal_changed", message: "moved" });
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    let dialog = await openDialog(user);
    const field = async () =>
      (await within(dialog).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${INTERFACES}`,
      })) as HTMLTextAreaElement;

    // Untouched: the new heads simply take over.
    moved = true;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    await waitFor(() => expect(dialog.textContent).toContain(`Gemeinsamer Stand`));
    expect(dialog.querySelector("[data-heads-moved]")).toBeNull();
    expect((await field()).value).toBe(MARKED);
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Opened on the old heads; the head moves while a text is edited, found by the preview: the
    // dialog stays with the text and loads the new heads beside it.
    moved = false;
    dialog = await openDialog(user);
    await user.clear(await field());
    moved = true;
    await user.type(await field(), RESOLVED.replaceAll("{", "{{"));
    await movedNotice(dialog);
    expect(screen.getByRole("dialog", { name: "Vorschlag #10 aktualisieren" })).toBe(dialog);
    expect((await field()).value).toBe(RESOLVED);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("kept choices undone, then new heads without work: the dialog starts afresh, the old choices stay gone", async () => {
    compare.mode = "unavailable";
    const THIRD_HEAD = "89abcdef0123456789abcdef0123456789abcdef";
    let head: string | undefined;
    const server = refreshServer({ review: conflicted() });
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      if (
        head !== undefined &&
        request.method === "GET" &&
        path === "/api/v1/proposals/10/conflicts"
      ) {
        // The third heads also merge Vertrieb, so their flow is seen to take over.
        const sides = head === THIRD_HEAD ? { bothChanged: [VERTRIEB] } : {};
        return json(200, { ...conflictsOf([textConflict()], sides), head });
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    const choice = (name: string) =>
      within(within(dialog).getByRole("group", { name: `Fassung für ${INTERFACES}` })).getByRole(
        "button",
        { name },
      );
    const PROPOSAL = "Fassung des Vorschlags";
    const EDIT = "Im Vergleich bearbeiten";
    await user.click(choice(PROPOSAL));

    // New heads with work: kept, the choice comes along; then put back to the default.
    head = MOVED_HEAD;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    const notice = await movedNotice(dialog);
    await user.click(within(notice).getByRole("button", { name: "Meine Entscheidungen behalten" }));
    await waitFor(() => expect(dialog.querySelector("[data-heads-moved]")).toBeNull());
    expect(choice(PROPOSAL).getAttribute("aria-pressed")).toBe("true");
    await user.click(choice(EDIT));
    expect(choice(EDIT).getAttribute("aria-pressed")).toBe("true");

    // Heads move again (a reconnect): nothing on screen is work, so they take over at once, and
    // the choice the user undid does not come back.
    head = THIRD_HEAD;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    await waitFor(() =>
      expect(dialog.querySelector(`[data-both-changed="${VERTRIEB}"]`)).not.toBeNull(),
    );
    expect(choice(EDIT).getAttribute("aria-pressed")).toBe("true");
    expect(choice(PROPOSAL).getAttribute("aria-pressed")).toBe("false");
    expect(dialog.querySelector("[data-heads-moved]")).toBeNull();
  });

  test("kept choices send only what was changed: never a file's old text the user left alone", async () => {
    compare.mode = "unavailable";
    // Both sides added the systems file: its edit starts from the proposal's text, no markers.
    const added: ProposalConflict = {
      path: SYSTEMS,
      kind: "add-add",
      wholeFile: false,
      base: null,
      proposal: "system crm\n",
      target: "system erp\n",
      files: { base: "none", proposal: "text", target: "text" },
      marked: null,
    };
    const server = refreshServer({ review: conflicted(), conflicts: [textConflict(), added] });
    let moved = false;
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      // A colleague's commit merged the systems file cleanly: only the interfaces conflict.
      if (moved && request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        return json(200, { ...conflictsOf([textConflict()]), head: MOVED_HEAD });
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    const interfaces = (await within(dialog).findByRole("textbox", {
      name: `Zusammengeführte Fassung von ${INTERFACES}`,
    })) as HTMLTextAreaElement;
    fireEvent.change(interfaces, { target: { value: RESOLVED } });

    moved = true;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    const notice = await movedNotice(dialog);
    await user.click(within(notice).getByRole("button", { name: "Meine Entscheidungen behalten" }));
    await waitFor(() => expect(updateButton(dialog).disabled).toBe(false));
    expect(dialog.querySelector(`[data-merged-file="${SYSTEMS}"]`)).toBeNull();
    await user.click(updateButton(dialog));
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toEqual({
      expectedHead: MOVED_HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [{ path: INTERFACES, content: RESOLVED }],
    });
  });

  test("an edited merged file that now conflicts is sent once, as its conflict's edit", async () => {
    compare.mode = "unavailable";
    const MERGED = 'department vertrieb "Vertrieb" {\n  uses crm\n}\n';
    const FIXED = 'department vertrieb "Vertrieb und Service" {\n  uses erp\n}\n';
    const server = refreshServer({
      review: conflicted(),
      bothChanged: [VERTRIEB],
      // The gate offers Vertrieb to edit, also on the new heads.
      preview: () => ({
        ...previewOf(),
        editable: [{ path: VERTRIEB, merged: MERGED, target: "department vertrieb {}\n" }],
      }),
    });
    let moved = false;
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      if (moved && request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        const vertrieb: ProposalConflict = { ...textConflict(), path: VERTRIEB };
        return json(200, { ...conflictsOf([textConflict(), vertrieb]), head: MOVED_HEAD });
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    fireEvent.change(
      await within(dialog).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${INTERFACES}`,
      }),
      { target: { value: RESOLVED } },
    );
    const box = await waitFor(() => {
      const found = dialog.querySelector(`[data-merged-file="${VERTRIEB}"]`);
      if (!(found instanceof HTMLElement)) throw new Error("no merged file yet");
      return found;
    });
    await user.click(within(box).getByRole("button", { name: "Im Vergleich bearbeiten" }));
    fireEvent.change(
      await within(box).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${VERTRIEB}`,
      }),
      { target: { value: FIXED } },
    );

    moved = true;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    const notice = await movedNotice(dialog);
    await user.click(within(notice).getByRole("button", { name: "Meine Entscheidungen behalten" }));
    // The edit is now the conflict's: one box, one text.
    const conflictBox = await waitFor(() => {
      const found = dialog.querySelector(`[data-conflict-file="${VERTRIEB}"]`);
      if (!(found instanceof HTMLElement)) throw new Error("no conflict box yet");
      return found;
    });
    expect(
      (
        (await within(conflictBox).findByRole("textbox", {
          name: `Zusammengeführte Fassung von ${VERTRIEB}`,
        })) as HTMLTextAreaElement
      ).value,
    ).toBe(FIXED);
    await waitFor(() => expect(updateButton(dialog).disabled).toBe(false));
    await user.click(updateButton(dialog));
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    const sent = server.refreshes[0] as { resolutions: { path: string }[] };
    expect(sent).toEqual({
      expectedHead: MOVED_HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [
        { path: INTERFACES, content: RESOLVED },
        { path: VERTRIEB, content: FIXED },
      ],
    });
    expect(sent.resolutions.filter((each) => each.path === VERTRIEB)).toHaveLength(1);
  });

  test("a failed reload of the conflicts keeps the dialog and the work, with the error and a retry", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted() });
    let failure: Refusal | undefined;
    let moved = false;
    let conflictRequests = 0;
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      if (request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        conflictRequests++;
        if (failure !== undefined) {
          return json(failure.status, { code: failure.code, message: failure.code });
        }
        if (moved) return json(200, { ...conflictsOf([textConflict()]), head: MOVED_HEAD });
      }
      if (
        moved &&
        request.method === "POST" &&
        path === "/api/v1/proposals/10/refresh/preview" &&
        (request.body as { expectedHead: string }).expectedHead !== MOVED_HEAD
      ) {
        return json(409, { code: "proposal_changed", message: "moved" });
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    const field = async () =>
      (await within(dialog).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${INTERFACES}`,
      })) as HTMLTextAreaElement;
    fireEvent.change(await field(), { target: { value: RESOLVED } });

    // A reconnect's reload refused in a way that would reload the page: the dialog stays.
    failure = { status: 409, code: "proposal_not_open" };
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    const failed = await waitFor(() => {
      const found = dialog.querySelector("[data-reload-failed]");
      if (!(found instanceof HTMLElement)) throw new Error("no error yet");
      return found;
    });
    expect(failed.getAttribute("role")).toBe("alert");
    expect(failed.textContent).toContain("Die Konflikte ließen sich nicht neu laden.");
    expect(screen.getByRole("dialog", { name: "Vorschlag #10 aktualisieren" })).toBe(dialog);
    expect((await field()).value).toBe(RESOLVED);

    // The head moved and the reload the preview's refusal starts fails too (no connection).
    failure = { status: 503, code: "internal_error" };
    moved = true;
    const asked = conflictRequests;
    fireEvent.change(await field(), { target: { value: `${RESOLVED}\n` } });
    await waitFor(() => expect(conflictRequests).toBe(asked + 1));
    await queriesSettled(queryClient);
    expect(screen.getByRole("dialog", { name: "Vorschlag #10 aktualisieren" })).toBe(dialog);
    expect((await field()).value).toBe(`${RESOLVED}\n`);

    // "Erneut versuchen" loads the new heads: the work stays beside the note that they moved.
    failure = undefined;
    await user.click(within(dialog).getByRole("button", { name: "Erneut versuchen" }));
    await movedNotice(dialog);
    await waitFor(() => expect(dialog.querySelector("[data-reload-failed]")).toBeNull());
    expect((await field()).value).toBe(`${RESOLVED}\n`);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("an emptied file stays work across head changes: closing asks, a second change keeps it", async () => {
    compare.mode = "unavailable";
    const systems: ProposalConflict = { ...textConflict(), path: SYSTEMS };
    const server = refreshServer({ review: conflicted(), conflicts: [textConflict(), systems] });
    let head = HEAD;
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      // After each colleague's commit the systems file merges cleanly: only the interfaces conflict.
      if (head !== HEAD && request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        return json(200, { ...conflictsOf([textConflict()]), head });
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    const textOf = async (path: string) =>
      (await within(dialog).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${path}`,
      })) as HTMLTextAreaElement;
    // The systems file emptied on purpose; the interfaces stay untouched.
    fireEvent.change(await textOf(SYSTEMS), { target: { value: "" } });

    const moveTo = async (next: string) => {
      head = next;
      await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
      const notice = await movedNotice(dialog);
      await user.click(
        within(notice).getByRole("button", { name: "Meine Entscheidungen behalten" }),
      );
      await waitFor(() => expect(dialog.querySelector("[data-heads-moved]")).toBeNull());
    };
    await moveTo(MOVED_HEAD);
    expect(dialog.querySelector(`[data-merged-file="${SYSTEMS}"]`)).not.toBeNull();
    expect((await textOf(SYSTEMS)).value).toBe("");

    // Still work: "Abbrechen" asks; "Weiter bearbeiten" stays.
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    const ask = await screen.findByRole("dialog", { name: "Entscheidungen verwerfen?" });
    await user.click(within(ask).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Entscheidungen verwerfen?" })).toBeNull(),
    );

    // A second change of heads asks again and keeps the emptied file.
    await moveTo("89abcdef0123456789abcdef0123456789abcdef");
    expect((await textOf(SYSTEMS)).value).toBe("");
    fireEvent.change(await textOf(INTERFACES), { target: { value: RESOLVED } });
    await waitFor(() => expect(updateButton(dialog).disabled).toBe(false));
    await user.click(updateButton(dialog));
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toEqual({
      expectedHead: "89abcdef0123456789abcdef0123456789abcdef",
      expectedTargetHead: TARGET_HEAD,
      resolutions: [
        { path: INTERFACES, content: RESOLVED },
        { path: SYSTEMS, content: "" },
      ],
    });
  });

  test("an edit put back to its start (an undo) never overwrites a colleague's clean merge", async () => {
    compare.mode = "unavailable";
    const systems: ProposalConflict = { ...textConflict(), path: SYSTEMS };
    const server = refreshServer({ review: conflicted(), conflicts: [textConflict(), systems] });
    let moved = false;
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      // A colleague's commit merged the systems file cleanly: only the interfaces conflict.
      if (moved && request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        return json(200, { ...conflictsOf([textConflict()]), head: MOVED_HEAD });
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    const textOf = async (path: string) =>
      (await within(dialog).findByRole("textbox", {
        name: `Zusammengeführte Fassung von ${path}`,
      })) as HTMLTextAreaElement;
    // Systems edited, then put back to its text (an undo); the interfaces really edited.
    fireEvent.change(await textOf(SYSTEMS), { target: { value: "system crm\n" } });
    fireEvent.change(await textOf(SYSTEMS), { target: { value: MARKED } });
    fireEvent.change(await textOf(INTERFACES), { target: { value: RESOLVED } });

    moved = true;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    const notice = await movedNotice(dialog);
    await user.click(within(notice).getByRole("button", { name: "Meine Entscheidungen behalten" }));
    await waitFor(() => expect(updateButton(dialog).disabled).toBe(false));
    expect(dialog.querySelector(`[data-merged-file="${SYSTEMS}"]`)).toBeNull();
    await user.click(updateButton(dialog));
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toEqual({
      expectedHead: MOVED_HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [{ path: INTERFACES, content: RESOLVED }],
    });
  });

  test("an edited conflict that merges cleanly on new heads keeps a target to compare with", async () => {
    compare.mode = "monaco";
    const NEW_TARGET = 'interface crm_erp {\n  protocol "SOAP 1.2"\n}\n';
    let moved = false;
    const preview = Promise.withResolvers<Response>();
    const server = refreshServer({ review: conflicted() });
    const routes = (request: ApiRequest) => {
      const path = new URL(request.url, "http://localhost").pathname;
      // The interfaces merge cleanly on the new heads: no conflict is left.
      if (moved && request.method === "GET" && path === "/api/v1/proposals/10/conflicts") {
        return json(200, { ...conflictsOf([], { bothChanged: [INTERFACES] }), head: MOVED_HEAD });
      }
      if (
        request.method === "POST" &&
        path === "/api/v1/proposals/10/refresh/preview" &&
        (request.body as { expectedHead: string }).expectedHead === MOVED_HEAD
      ) {
        return preview.promise;
      }
      return server.routes(request);
    };
    const { user, queryClient } = await open(EXPERT, { ...server, routes });
    const dialog = await openDialog(user);
    await within(dialog).findByTestId("monaco-stub");
    act(() => compare.props?.onChange(RESOLVED));

    moved = true;
    await queryClient.refetchQueries({ queryKey: ["proposals", 10, "conflicts"] });
    const notice = await movedNotice(dialog);
    await user.click(within(notice).getByRole("button", { name: "Meine Entscheidungen behalten" }));
    const box = await waitFor(() => {
      const found = dialog.querySelector(`[data-merged-file="${INTERFACES}"]`);
      if (!(found instanceof HTMLElement)) throw new Error("no merged file yet");
      return found;
    });
    await within(box).findByTestId("monaco-stub");
    // Until a preview names it, the old conflict's target text; never a blank side.
    expect(compare.props?.path).toBe(INTERFACES);
    expect(compare.props?.value).toBe(RESOLVED);
    expect(compare.props?.original).toBe(TARGET_SIDE);
    // The preview of the new heads names the target head's text: the comparison takes it.
    preview.resolve(
      json(200, {
        ...previewOf(),
        head: MOVED_HEAD,
        editable: [{ path: INTERFACES, merged: PROPOSAL_SIDE, target: NEW_TARGET }],
      }),
    );
    await waitFor(() => expect(compare.props?.original).toBe(NEW_TARGET));
    expect(compare.props?.value).toBe(RESOLVED);
  });

  test("Escape without a changed choice closes at once; inside Monaco it stays", async () => {
    compare.mode = "monaco";
    const { user } = await open(EXPERT, refreshServer({ review: conflicted() }));
    let dialog = await openDialog(user);
    const stub = await within(dialog).findByTestId("monaco-stub");
    fireEvent.keyDown(stub, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Vorschlag #10 aktualisieren" })).toBe(dialog);

    within(dialog).getByRole("button", { name: "Abbrechen" }).focus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Reopened: the same, Escape outside the comparison closes it.
    dialog = await openDialog(user);
    within(dialog).getByRole("button", { name: "Fassung aus main" }).focus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("a `.bpmn` only takes a side and waits for the choice (ADR-0025)", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({
      review: conflicted([DIAGRAM]),
      conflicts: [diagramConflict()],
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    const box = dialog.querySelector(`[data-conflict-file="${DIAGRAM}"]`) as HTMLElement;
    const choices = within(box).getAllByRole("button");
    expect(
      choices.map((choice) => [choice.textContent, choice.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Fassung des Vorschlags", "false"],
      ["Fassung aus main", "false"],
    ]);
    expect(box.textContent).toContain(
      "Diagramme werden nicht zusammengeführt: Wählen Sie eine Fassung.",
    );
    expect(updateButton(dialog).disabled).toBe(true);
    expect(within(dialog).getByRole("status").textContent).toBe(
      "Wählen Sie für jede Datei, die auf beiden Seiten geändert wurde, eine Fassung.",
    );

    await user.click(within(box).getByRole("button", { name: "Fassung aus main" }));
    await user.click(updateButton(dialog));
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toMatchObject({ resolutions: [{ path: DIAGRAM, take: "target" }] });
  });

  test("Monaco when it loads: the diff editor beside the target's version, no textarea", async () => {
    compare.mode = "monaco";
    const server = refreshServer({ review: conflicted() });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);

    const stub = await within(dialog).findByTestId("monaco-stub");
    expect(stub.textContent).toBe(`Fassung aus main von ${INTERFACES}`);
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(compare.props?.original).toBe(TARGET_SIDE);
    expect(compare.props?.value).toBe(MARKED);
    expect(compare.props?.path).toBe(INTERFACES);
    expect(updateButton(dialog).disabled).toBe(true);

    // What the Expert edits in Monaco comes back through `onChange`.
    compare.props?.onChange(RESOLVED);
    await waitFor(() => expect(updateButton(dialog).disabled).toBe(false));
    await user.click(updateButton(dialog));
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toMatchObject({
      resolutions: [{ path: INTERFACES, content: RESOLVED }],
    });
  });

  test("new errors stay in the dialog; a moved head closes it and reloads the page", async () => {
    compare.mode = "unavailable";
    const errors = refreshServer({
      review: conflicted(),
      conflicts: [diagramConflict()],
      refuse: { status: 422, code: "compile_errors", details: { introduced: [REF_ERROR] } },
    });
    const first = await open(EXPERT, errors);
    let dialog = await openDialog(first.user);
    await first.user.click(within(dialog).getByRole("button", { name: "Fassung des Vorschlags" }));
    await first.user.click(updateButton(dialog));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.querySelector("p")?.textContent).toBe(
      "Die Aktualisierung brächte 1 neuen Fehler. Er entsteht erst zusammen mit dem neuen Stand von main; nichts wurde geändert. Ändern Sie den Vorschlag so, dass er dazu passt (zum Beispiel eine Umbenennung oder ein Entfernen zurücknehmen), und aktualisieren Sie dann noch einmal.",
    );
    // The server's list names the error the preview did not see.
    expect(
      [...alert.querySelectorAll("[data-blocking-error]")].map((item) => item.textContent),
    ).toEqual([NAMED_REF_ERROR]);
    expect(within(dialog).getByText("1 neuer Fehler").getAttribute("data-tone")).toBe("error");
    first.unmount();

    const moved = refreshServer({
      review: conflicted(),
      conflicts: [diagramConflict()],
      refuse: { status: 409, code: "proposal_changed" },
    });
    const second = await open(EXPERT, moved);
    dialog = await openDialog(second.user);
    await second.user.click(within(dialog).getByRole("button", { name: "Fassung des Vorschlags" }));
    const before = apiCalls(second.fetchMock).length;
    await second.user.click(updateButton(dialog));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Der Vorschlag hat sich geändert. Seit Sie ihn geöffnet haben, kamen neue Commits dazu. Die Seite zeigt jetzt den neuen Stand; bitte prüfen Sie ihn erneut.",
    );
    await waitFor(() =>
      expect(
        count(apiCalls(second.fetchMock).slice(before), "GET /api/v1/proposals/10/review"),
      ).toBe(1),
    );
  });

  test("the gate's verdict before sending: the preview of the choices, 'Keine neuen Fehler'", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted(), conflicts: [diagramConflict()] });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    // A `.bpmn` waits for a side: nothing to check yet, the result is checked on sending.
    expect(dialog.textContent).toContain(
      "Das Ergebnis wird beim Aktualisieren gegen main, Stand 9b31e07 geprüft; neue Fehler verhindern es.",
    );
    expect(server.previews).toEqual([]);

    await user.click(within(dialog).getByRole("button", { name: "Fassung aus main" }));
    const chip = await within(dialog).findByText("Keine neuen Fehler");
    expect(chip.getAttribute("data-tone")).toBe("ok");
    expect(dialog.textContent).toContain("Ergebnis geprüft gegen main, Stand 9b31e07");
    // The preview asks with exactly what "Aktualisieren" sends.
    expect(server.previews).toEqual([
      {
        expectedHead: HEAD,
        expectedTargetHead: TARGET_HEAD,
        resolutions: [{ path: DIAGRAM, take: "target" }],
      },
    ]);
    expect(server.refreshes).toEqual([]);
    expect(updateButton(dialog).disabled).toBe(false);
    await user.click(updateButton(dialog));
    await waitFor(() => expect(server.refreshes).toEqual(server.previews));
  });

  test("new errors are named before sending, and 'Aktualisieren' waits (no override)", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({
      review: conflicted(),
      conflicts: [diagramConflict()],
      preview: previewOf([REF_ERROR]),
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Fassung des Vorschlags" }));

    const alert = await within(dialog).findByRole("alert");
    // Expert mode: the message, then where it is and its code.
    expect(alert.textContent).toBe(
      `Ein neuer Fehler verhindert das Aktualisieren:${NAMED_REF_ERROR}`,
    );
    expect(alert.querySelector("[data-error-source]")?.className).toContain("font-mono");
    expect(within(dialog).getByText("1 neuer Fehler").getAttribute("data-tone")).toBe("error");
    expect(updateButton(dialog).disabled).toBe(true);
    await user.click(updateButton(dialog));
    expect(server.refreshes).toEqual([]);

    // Another choice is checked again.
    await user.click(within(dialog).getByRole("button", { name: "Fassung aus main" }));
    await waitFor(() => expect(server.previews).toHaveLength(2));
  });

  test("an edit is checked once it settles, not on every key", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({ review: conflicted() });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    const text = (await within(dialog).findByRole("textbox", {
      name: `Zusammengeführte Fassung von ${INTERFACES}`,
    })) as HTMLTextAreaElement;
    // With markers nothing is asked.
    expect(server.previews).toEqual([]);

    await user.clear(text);
    await user.type(text, RESOLVED.replaceAll("{", "{{"));
    await within(dialog).findByText("Keine neuen Fehler");
    expect(server.previews.length).toBeLessThan(RESOLVED.length);
    expect(server.previews.at(-1)).toEqual({
      expectedHead: HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [{ path: INTERFACES, content: RESOLVED }],
    });
  });

  test("a preview refused for a moved head closes the dialog; one that fails leaves it to the refresh", async () => {
    compare.mode = "unavailable";
    const moved = refreshServer({
      review: conflicted(),
      conflicts: [diagramConflict()],
      preview: { status: 409, code: "ref_changed" },
    });
    const first = await open(EXPERT, moved);
    let dialog = await openDialog(first.user);
    await first.user.click(within(dialog).getByRole("button", { name: "Fassung aus main" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.querySelector('[data-action-notice="targetChanged"]')).not.toBeNull(),
    );
    expect(moved.refreshes).toEqual([]);
    first.unmount();

    const failing = refreshServer({
      review: conflicted(),
      conflicts: [diagramConflict()],
      preview: "network",
    });
    const second = await open(EXPERT, failing);
    dialog = await openDialog(second.user);
    await second.user.click(within(dialog).getByRole("button", { name: "Fassung aus main" }));
    await waitFor(() => expect(failing.previews).toHaveLength(1));
    expect(dialog.textContent).toContain(
      "Das Ergebnis wird beim Aktualisieren gegen main, Stand 9b31e07 geprüft; neue Fehler verhindern es.",
    );
    expect(within(dialog).queryByText("Keine neuen Fehler")).toBeNull();
    expect(updateButton(dialog).disabled).toBe(false);
  });

  test("a refused conflicts request closes the dialog and reloads the page with its note", async () => {
    const server = refreshServer({
      review: conflicted(),
      refuseConflicts: { status: 409, code: "proposal_changed" },
    });
    const { user, fetchMock } = await open(EXPERT, server);
    const before = apiCalls(fetchMock).length;
    await user.click(within(mergePanel()).getByRole("button", { name: "Aktualisieren" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const notice = await waitFor(() => {
      const element = document.querySelector('[data-action-notice="proposalChanged"]');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(notice.textContent).toContain("Der Vorschlag hat sich geändert.");
    await waitFor(() =>
      expect(count(apiCalls(fetchMock).slice(before), "GET /api/v1/proposals/10/review")).toBe(1),
    );
    expect(server.refreshes).toHaveLength(0);
  });

  test("conflicts whose head commit is gone: the dialog stays and says an admin must restore", async () => {
    const server = refreshServer({ review: conflicted(), refuseConflicts: HEAD_MISSING });
    const { user, fetchMock } = await open(EXPERT, server);
    const before = apiCalls(fetchMock).length;
    await user.click(within(mergePanel()).getByRole("button", { name: "Aktualisieren" }));
    const dialog = await screen.findByRole("dialog", { name: "Vorschlag #10 aktualisieren" });
    expect((await within(dialog).findByRole("alert")).textContent).toBe(HEAD_MISSING_DE);
    // Not the generic retry, and nothing reloads: only a restore brings the commit back.
    expect(document.querySelector("[data-action-notice]")).toBeNull();
    expect(count(apiCalls(fetchMock).slice(before), "GET /api/v1/proposals/10/review")).toBe(0);
    expect(server.refreshes).toHaveLength(0);
  });

  test("a refresh refused because the head commit is gone says so in the dialog", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({
      review: conflicted(),
      conflicts: [diagramConflict()],
      refuse: HEAD_MISSING,
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Fassung des Vorschlags" }));
    await user.click(updateButton(dialog));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(HEAD_MISSING_DE);
    expect(screen.getByRole("dialog", { name: "Vorschlag #10 aktualisieren" })).toBe(dialog);
    expect(server.refreshes).toHaveLength(1);
  });

  test("the server's marker refusal names the file", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({
      review: conflicted(),
      refuse: {
        status: 422,
        code: "invalid_resolution",
        details: { reason: "conflict-markers", path: INTERFACES },
      },
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Fassung aus main" }));
    await user.click(updateButton(dialog));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      `Noch Konfliktmarker in ${INTERFACES}. Ein Text mit Konfliktmarkern wird nicht gespeichert.`,
    );
  });

  test("the server's refusal of text that is not valid Unicode names the file", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({
      review: conflicted(),
      refuse: {
        status: 422,
        code: "invalid_resolution",
        details: { reason: "not-unicode", path: INTERFACES },
      },
    });
    const { user } = await open(EXPERT, server);
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Fassung aus main" }));
    await user.click(updateButton(dialog));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      `${INTERFACES} enthält Zeichen, die kein gültiger Unicode-Text sind. So lässt sich die Datei nicht als UTF-8 speichern.`,
    );
  });

  test("a Key-User in Expert mode sees the conflict but cannot resolve it", async () => {
    saveAudience("u-sabine", "expert");
    await open(SABINE_KEYUSER, refreshServer({ review: conflicted() }));
    expect(mergePanel().textContent).toContain("Konflikt in 1 Datei");
    expect(within(mergePanel()).queryByRole("button", { name: "Aktualisieren" })).toBeNull();
  });
});

describe("a clean refresh", () => {
  test("the Key-User author's note refreshes at once with both heads, no dialog", async () => {
    const server = refreshServer({ review: staleClean() });
    const { user } = await open(SABINE_KEYUSER, server);
    const note = screen
      .getByText("main hat sich geändert.")
      .closest('[role="status"]') as HTMLElement;
    expect(note.textContent).toBe(
      "main hat sich geändert. Ihr Vorschlag ändert andere Stellen als main. Aktualisieren Sie ihn, damit die IT ihn auf dem neuen Stand prüft.Aktualisieren",
    );
    await user.click(within(note).getByRole("button", { name: "Aktualisieren" }));

    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toEqual({ expectedHead: HEAD, expectedTargetHead: TARGET_HEAD });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.queryByText("main hat sich geändert.")).toBeNull());
  });

  test("Expert mode: a secondary 'Aktualisieren' in Übernahme refreshes directly", async () => {
    const server = refreshServer({ review: staleClean() });
    const { user } = await open(EXPERT, server);
    expect(screen.queryByText("main hat sich geändert.")).toBeNull();
    const action = within(mergePanel()).getByRole("button", { name: "Aktualisieren" });
    expect(action.className).not.toContain("bg-accent-fill");
    await user.click(action);
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toEqual({ expectedHead: HEAD, expectedTargetHead: TARGET_HEAD });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("another Key-User and a viewer get neither note nor button", async () => {
    const other = await open(OTHER_KEYUSER, refreshServer({ review: staleClean() }));
    expect(screen.queryByText("main hat sich geändert.")).toBeNull();
    expect(button("Aktualisieren")).toBeNull();
    other.unmount();

    await open(VIEWER, refreshServer({ review: staleClean() }));
    expect(screen.queryByText("main hat sich geändert.")).toBeNull();
    expect(button("Aktualisieren")).toBeNull();
  });

  test("the self-started KeyUser of an interview proposal gets neither note nor button", async () => {
    // ADR-0017: after the submit its participant reads and comments only; Experts
    // refresh it. Sabine started the interview herself, so she created proposal #10.
    const detail = proposalDetail({ origin: "interview" });
    const server = refreshServer({ review: staleClean(), detail });
    const author = await open(SABINE_KEYUSER, server);
    expect(screen.queryByText("main hat sich geändert.")).toBeNull();
    expect(button("Aktualisieren")).toBeNull();
    author.unmount();

    // Also in Expert mode: no "Aktualisieren" in the Übernahme panel.
    saveAudience("u-sabine", "expert");
    const expertServer = refreshServer({ review: staleClean(), detail });
    await open(SABINE_KEYUSER, expertServer);
    expect(within(mergePanel()).queryByRole("button", { name: "Aktualisieren" })).toBeNull();
    expect(server.refreshes).toEqual([]);
    expect(expertServer.refreshes).toEqual([]);
  });

  test("an Expert still refreshes an interview proposal directly", async () => {
    const server = refreshServer({
      review: staleClean(),
      detail: proposalDetail({ origin: "interview" }),
    });
    const { user } = await open(EXPERT, server);
    await user.click(within(mergePanel()).getByRole("button", { name: "Aktualisieren" }));
    await waitFor(() => expect(server.refreshes).toHaveLength(1));
  });

  test("an Expert in Key-User mode gets no note on someone else's proposal", async () => {
    saveAudience("u-dirk", "keyuser");
    await open(EXPERT, refreshServer({ review: staleClean() }));
    expect(screen.queryByText("main hat sich geändert.")).toBeNull();
  });

  test("a refusal goes under the header: someone refreshed it already", async () => {
    const server = refreshServer({
      review: staleClean(),
      refuse: { status: 422, code: "invalid_changes", details: { reason: "up-to-date" } },
    });
    const { user } = await open(SABINE_KEYUSER, server);
    await user.click(button("Aktualisieren") as HTMLButtonElement);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Schon aktuell. Der Vorschlag enthält den Stand von main bereits; die Seite zeigt jetzt die aktuelle Prüfung.",
    );
  });
});

describe("a clean refresh that would bring new errors", () => {
  const NEW_ERRORS: Refusal = {
    status: 422,
    code: "compile_errors",
    details: { introduced: [REF_ERROR] },
  };

  test("Expert mode: the note under the header lists the error, where it is and its code", async () => {
    const server = refreshServer({ review: staleClean(), refuse: NEW_ERRORS });
    const { user } = await open(EXPERT, server);
    await user.click(within(mergePanel()).getByRole("button", { name: "Aktualisieren" }));

    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-action-notice")).toBe("compileErrors");
    expect(alert.querySelector("p")?.textContent).toBe(
      "Die Aktualisierung brächte 1 neuen Fehler. Er entsteht erst zusammen mit dem neuen Stand von main; nichts wurde geändert. Ändern Sie den Vorschlag so, dass er dazu passt (zum Beispiel eine Umbenennung oder ein Entfernen zurücknehmen), und aktualisieren Sie dann noch einmal.",
    );
    expect(
      [...alert.querySelectorAll("[data-blocking-error]")].map((item) => item.textContent),
    ).toEqual([NAMED_REF_ERROR]);
    // Nothing reloaded: the proposal is still stale and can be updated again.
    expect(within(mergePanel()).getByRole("button", { name: "Aktualisieren" })).toBeTruthy();
  });

  test("the Key-User author reads the error in plain words, without file or code", async () => {
    const server = refreshServer({ review: staleClean(), refuse: NEW_ERRORS });
    const { user } = await open(SABINE_KEYUSER, server);
    await user.click(button("Aktualisieren") as HTMLButtonElement);

    const alert = await screen.findByRole("alert");
    expect(
      [...alert.querySelectorAll("[data-blocking-error]")].map((item) => item.textContent),
    ).toEqual([
      "Unbekannter Verweis: „erp.vertreib“ wurde nicht gefunden. Meinten Sie „erp.vertrieb“?",
    ]);
    expect(alert.querySelector("[data-error-source]")).toBeNull();
  });

  test("more than five errors: the first five, the rest counted", async () => {
    const server = refreshServer({
      review: staleClean(),
      refuse: {
        status: 422,
        code: "compile_errors",
        details: { introduced: Array.from({ length: 7 }, () => REF_ERROR) },
      },
    });
    const { user } = await open(EXPERT, server);
    await user.click(within(mergePanel()).getByRole("button", { name: "Aktualisieren" }));

    const alert = await screen.findByRole("alert");
    expect(alert.querySelector("p")?.textContent).toContain(
      "Die Aktualisierung brächte 7 neue Fehler.",
    );
    expect(alert.querySelectorAll("[data-blocking-error]")).toHaveLength(5);
    expect(alert.textContent).toContain("und 2 weitere");
  });
});

describe("edits of the merge result after new errors", () => {
  const PROPOSED = 'department vertrieb "Vertrieb" {\n  uses erp\n  uses crm\n}\n';
  const MAIN_VERTRIEB = 'department vertrieb "Vertrieb" {\n  uses erp\n}\n';
  const FIXED = 'department vertrieb "Vertrieb und Service" {\n  uses erp\n}\n';
  const NEW_ERRORS: Refusal = {
    status: 422,
    code: "compile_errors",
    details: { introduced: [REF_ERROR] },
  };
  /** Whether a refresh body carries resolutions. */
  const resolves = (body: unknown) =>
    typeof body === "object" && body !== null && "resolutions" in body;

  /**
   * A clean merge whose result has a reference error in Vertrieb, which only the proposal
   * changed: the refresh at once is refused, the preview offers Vertrieb to edit until a body
   * edits it.
   */
  function editServer() {
    return refreshServer({
      review: staleClean(),
      conflicts: [],
      proposalOnly: [VERTRIEB],
      targetOnly: [SYSTEMS],
      refuse: (body) => (resolves(body) ? undefined : NEW_ERRORS),
      preview: (body) =>
        resolves(body)
          ? { ...previewOf(), editable: [] }
          : {
              ...previewOf([REF_ERROR]),
              editable: [{ path: VERTRIEB, merged: PROPOSED, target: MAIN_VERTRIEB }],
            },
    });
  }

  test("an Expert's note offers the dialog; the file the error points to is edited and sent as a resolution", async () => {
    compare.mode = "unavailable";
    const server = editServer();
    const { user } = await open(EXPERT, server);
    await user.click(within(mergePanel()).getByRole("button", { name: "Aktualisieren" }));
    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-action-notice")).toBe("compileErrors");
    await user.click(
      within(alert).getByRole("button", { name: "Dateien im Vergleich bearbeiten" }),
    );

    const dialog = await screen.findByRole("dialog", { name: "Vorschlag #10 aktualisieren" });
    // The preview names Vertrieb: the conflict's box, the side's chip, the merged result first.
    const box = (await waitFor(() => {
      const found = dialog.querySelector(`[data-merged-file="${VERTRIEB}"]`);
      expect(found).not.toBeNull();
      return found;
    })) as HTMLElement;
    expect(within(box).getByText("nur im Vorschlag geändert").getAttribute("data-tone")).toBe(
      "neutral",
    );
    const group = within(box).getByRole("group", { name: `Fassung für ${VERTRIEB}` });
    expect(
      within(group)
        .getAllByRole("button")
        .map((choice) => [choice.textContent, choice.getAttribute("aria-pressed")]),
    ).toEqual([
      ["Ergebnis der Zusammenführung", "true"],
      ["Im Vergleich bearbeiten", "false"],
    ]);
    expect(box.textContent).toContain("Die Datei bleibt, wie git sie zusammengeführt hat.");
    // Its row among the proposal's files is gone; main's file stays a row.
    expect(dialog.querySelector(`[data-kept="${VERTRIEB}"]`)).toBeNull();
    expect(dialog.querySelector(`[data-target-only="${SYSTEMS}"]`)).not.toBeNull();
    // The gate refuses: the error note, and "Aktualisieren" waits.
    await within(dialog).findByText("Ein neuer Fehler verhindert das Aktualisieren:");
    expect(updateButton(dialog).disabled).toBe(true);

    // The edit starts from the merge result; the target's text is the comparison's other side.
    await user.click(within(group).getByRole("button", { name: "Im Vergleich bearbeiten" }));
    const text = (await within(dialog).findByRole("textbox", {
      name: `Zusammengeführte Fassung von ${VERTRIEB}`,
    })) as HTMLTextAreaElement;
    expect(text.value).toBe(PROPOSED);
    fireEvent.change(text, { target: { value: FIXED } });

    // The gate checks the edited result again: no new errors, the file stays in the list.
    await within(dialog).findByText("Keine neuen Fehler");
    expect(server.previews.at(-1)).toEqual({
      expectedHead: HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [{ path: VERTRIEB, content: FIXED }],
    });
    expect(dialog.querySelector(`[data-merged-file="${VERTRIEB}"]`)).not.toBeNull();
    await waitFor(() => expect(updateButton(dialog).disabled).toBe(false));
    await user.click(updateButton(dialog));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.refreshes.at(-1)).toEqual({
      expectedHead: HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [{ path: VERTRIEB, content: FIXED }],
    });
  });

  test("an edit with conflict markers waits; the Key-User author's note offers no dialog", async () => {
    compare.mode = "unavailable";
    const server = editServer();
    const expert = await open(EXPERT, server);
    await expert.user.click(within(mergePanel()).getByRole("button", { name: "Aktualisieren" }));
    const alert = await screen.findByRole("alert");
    await expert.user.click(
      within(alert).getByRole("button", { name: "Dateien im Vergleich bearbeiten" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Vorschlag #10 aktualisieren" });
    await expert.user.click(
      await within(dialog).findByRole("button", { name: "Im Vergleich bearbeiten" }),
    );
    const text = (await within(dialog).findByRole("textbox", {
      name: `Zusammengeführte Fassung von ${VERTRIEB}`,
    })) as HTMLTextAreaElement;
    fireEvent.change(text, { target: { value: `<<<<<<< ours\n${FIXED}` } });
    expect(updateButton(dialog).disabled).toBe(true);
    expect(within(dialog).getByRole("status").textContent).toBe(
      "In 1 Datei stehen noch Konfliktmarker: Aktualisieren geht erst, wenn sie entfernt sind.",
    );
    expect(dialog.querySelector(`[data-markers="${VERTRIEB}"]`)).not.toBeNull();
    expect(server.refreshes).toHaveLength(1);
    expert.unmount();

    const author = await open(SABINE_KEYUSER, editServer());
    await author.user.click(button("Aktualisieren") as HTMLButtonElement);
    const note = await screen.findByRole("alert");
    expect(note.getAttribute("data-action-notice")).toBe("compileErrors");
    expect(within(note).queryByRole("button")).toBeNull();
  });
});

describe("a clean refresh whose head commit is gone", () => {
  test("the refusal goes under the header with its own text", async () => {
    const server = refreshServer({ review: staleClean(), refuse: HEAD_MISSING });
    const { user } = await open(SABINE_KEYUSER, server);
    await user.click(button("Aktualisieren") as HTMLButtonElement);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(HEAD_MISSING_DE);
    expect(alert.getAttribute("data-action-notice")).toBe("headMissingRestore");
  });
});

describe("the plain notice for Key-User and Management", () => {
  test("a conflict: the notice, no merge panel and no button", async () => {
    const author = await open(SABINE_KEYUSER, refreshServer({ review: conflicted() }));
    const text =
      "Dieser Vorschlag muss aktualisiert werden. main hat sich inzwischen geändert, auch an einer Stelle, die der Vorschlag ändert. Die IT aktualisiert ihn, bevor sie ihn übernimmt; Sie müssen nichts tun.";
    let notice = screen.getByText("Dieser Vorschlag muss aktualisiert werden.").closest("p");
    expect(notice?.textContent).toBe(text);
    expect(screen.queryByRole("region", { name: "Übernahme" })).toBeNull();
    expect(button("Aktualisieren")).toBeNull();
    author.unmount();

    await open(VIEWER, refreshServer({ review: conflicted() }));
    notice = screen.getByText("Dieser Vorschlag muss aktualisiert werden.").closest("p");
    expect(notice?.textContent).toBe(text);
    expect(button("Aktualisieren")).toBeNull();
  });
});

describe("English", () => {
  test("the dialog, the note and the notice", async () => {
    compare.mode = "unavailable";
    const expert = await open(
      EXPERT,
      refreshServer({
        review: conflicted(),
        proposalOnly: [EINKAUF],
        bothChanged: [VERTRIEB],
        targetOnly: [SYSTEMS],
      }),
      "en",
    );
    await expert.user.click(
      within(screen.getByRole("region", { name: "Merge" })).getByRole("button", { name: "Update" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Update proposal #10" });
    await within(dialog).findByRole("heading", { name: "Files" });
    expect(dialog.textContent).toContain(
      "main is merged into the proposal: one merge commit on proposal/10, no rebase. Last shared state with main: a7c90f2; main is now at 9b31e07.",
    );
    expect(
      within(dialog)
        .getAllByRole("button", { pressed: false })
        .map((choice) => choice.textContent),
    ).toEqual(["Proposal's version", "Version from main"]);
    expect(within(dialog).getByRole("button", { pressed: true }).textContent).toBe(
      "Edit side by side",
    );
    expect(dialog.querySelector(`[data-kept="${EINKAUF}"]`)?.textContent).toBe(
      `${EINKAUF}changed only in the proposalkept`,
    );
    expect(dialog.querySelector(`[data-both-changed="${VERTRIEB}"]`)?.textContent).toBe(
      `${VERTRIEB}changed on both sidesmerged`,
    );
    expect(dialog.querySelector(`[data-target-only="${SYSTEMS}"]`)?.textContent).toBe(
      `${SYSTEMS}changed only in maintaken over`,
    );
    // The textarea replaced the loading comparison (Monaco is missing).
    await within(dialog).findByRole("textbox", { name: `Merged version of ${INTERFACES}` });
    expect(within(dialog).getByRole("status").textContent).toBe(
      "1 file still holds conflict markers: the update waits until they are removed.",
    );
    expert.unmount();

    const author = await open(SABINE_KEYUSER, refreshServer({ review: staleClean() }), "en");
    expect(screen.getByText("main has changed.").closest('[role="status"]')?.textContent).toBe(
      "main has changed. Your proposal changes other places than main. Update it so that IT checks it against the new state.Update",
    );
    author.unmount();

    await open(VIEWER, refreshServer({ review: conflicted() }), "en");
    expect(screen.getByText("This proposal needs an update.").closest("p")?.textContent).toBe(
      "This proposal needs an update. main has changed in the meantime, also where the proposal changes it. IT updates it before merging; you need to do nothing.",
    );
  });

  test("a binary file or a symlink only takes a side, waits for it, and a taken one is kept", async () => {
    compare.mode = "unavailable";
    const server = refreshServer({
      review: conflicted([LINK, LOGO]),
      conflicts: noTextConflicts(),
    });
    const { user } = await open(EXPERT, server, "en");
    await user.click(
      within(screen.getByRole("region", { name: "Merge" })).getByRole("button", { name: "Update" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Update proposal #10" });
    const logo = (await within(dialog).findByText(LOGO)).closest("li") as HTMLElement;
    const link = dialog.querySelector(`[data-conflict-file="${LINK}"]`) as HTMLElement;
    const update = () => {
      const buttons = within(dialog).getAllByRole("button", { name: "Update" });
      return buttons[buttons.length - 1] as HTMLButtonElement;
    };

    for (const box of [logo, link]) {
      expect(
        within(box)
          .getAllByRole("button")
          .map((choice) => choice.textContent),
      ).toEqual(["Proposal's version", "Version from main"]);
      expect(box.textContent).toContain(
        "One version has no text (a binary file, a symbolic link or a file too large to show) and is not merged: choose a version.",
      );
    }
    expect(update().disabled).toBe(true);

    await user.click(within(logo).getByRole("button", { name: "Version from main" }));
    expect(logo.textContent).toContain(
      "The version from main is taken over as it is (a binary file, no text to show); the proposal's changes to this file are dropped.",
    );
    await user.click(within(logo).getByRole("button", { name: "Proposal's version" }));
    expect(logo.textContent).toContain(
      "The proposal's version stays as it is (a binary file, no text to show); the changes from main to this file are dropped.",
    );
    expect(logo.textContent).not.toContain("deleted");
    await user.click(within(link).getByRole("button", { name: "Proposal's version" }));
    expect(link.textContent).toContain(
      "The proposal's version stays as it is (a symbolic link, no text to show); the changes from main to this file are dropped.",
    );
    await user.click(within(link).getByRole("button", { name: "Version from main" }));
    expect(link.textContent).toContain("main deleted the file: it is deleted.");
    await user.click(update());

    await waitFor(() => expect(server.refreshes).toHaveLength(1));
    expect(server.refreshes[0]).toEqual({
      expectedHead: HEAD,
      expectedTargetHead: TARGET_HEAD,
      resolutions: [
        { path: LINK, take: "target" },
        { path: LOGO, take: "proposal" },
      ],
    });
  });

  test("a head commit that is gone, in the dialog and under the header", async () => {
    const gone = await open(
      EXPERT,
      refreshServer({ review: conflicted(), refuseConflicts: HEAD_MISSING }),
      "en",
    );
    await gone.user.click(
      within(screen.getByRole("region", { name: "Merge" })).getByRole("button", { name: "Update" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Update proposal #10" });
    expect((await within(dialog).findByRole("alert")).textContent).toBe(HEAD_MISSING_EN);
    gone.unmount();

    const direct = await open(
      SABINE_KEYUSER,
      refreshServer({ review: staleClean(), refuse: HEAD_MISSING }),
      "en",
    );
    await direct.user.click(button("Update") as HTMLButtonElement);
    expect((await screen.findByRole("alert")).textContent).toBe(HEAD_MISSING_EN);
  });
});
