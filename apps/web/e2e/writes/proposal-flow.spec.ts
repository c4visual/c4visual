// The proposal workflow end to end (ADR-0023), as KeyUser and Expert
// in the browser. A run file of Einkauf with one local system (A) is on main (the local admin
// commits it before the tests). The OIDC `keyuser-einkauf` uploads that file with a second
// system (B) and sends it as a proposal, which is "in Prüfung" on its page and in "Meine
// Vorschläge"; then two more: the same file with another system on the same line (D), and a new
// file (C). The `expert` comments on B and merges the first proposal: "übernommen". Now the second
// conflicts with main and the third is only stale: the keyuser leaves the second to IT and
// refreshes the third from its note; the expert resolves the second's conflict in the comparison
// and merges it, then the third. No committed file holds a conflict marker. The audit log has the
// three uploads (origin `upload`) and the merges and refreshes (origin `merge`). Serial: each test
// goes on from the state the one before left. Everything is named after one `runId()` and checked
// by it; the local admin removes the run's files from main afterwards (and, after a failure,
// declines the run's proposals that are still open).
import type { ProposalDetail, ProposalReview } from "@c4visual/api-contract";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, auditFor, confirmMerge, runId, workspace } from "../support/writes";

// The keyuser and the expert sign in through the IdP; the local admin's state only sets up.
test.use({ storageState: { cookies: [], origins: [] } });
// Each test needs what the one before created; after a failure the rest is skipped.
test.describe.configure({ mode: "serial" });

const id = runId();
const FOLDER = "departments/einkauf";
/** On main before the tests; the first and the second proposal change the same line of it. */
const SHARED = { name: `${id}.c4v`, path: `${FOLDER}/${id}.c4v` } as const;
/** The third proposal adds it. */
const OWN = { name: `${id}_c.c4v`, path: `${FOLDER}/${id}_c.c4v` } as const;

interface LocalSystem {
  readonly id: string;
  readonly key: string;
  readonly name: string;
}

function localSystem(letter: string): LocalSystem {
  const system = `${id}_${letter}`;
  return {
    id: system,
    key: `element:einkauf.${system}`,
    name: `E2E ${letter.toUpperCase()} ${id}`,
  };
}

/** A: on main; B: the first proposal; D: the second, where B goes; C: the third. */
const A = localSystem("a");
const B = localSystem("b");
const C = localSystem("c");
const D = localSystem("d");

/** A contribution to Einkauf (spec §3: no name, einkauf.c4v declares it), one line per system. */
function contribution(systems: readonly LocalSystem[], indent = "  "): string {
  const lines = systems.map(
    (system) => `${indent}local system ${system.id} "${system.name}" { category spreadsheet }\n`,
  );
  return `department einkauf {\n${lines.join("")}}\n`;
}

/** The numbers of the run's proposals, set by the tests that send them. */
const proposals = { first: 0, second: 0, third: 0 };

/** A line git's merge writes around a conflict (the contract's rule, `hasConflictMarkers`). */
const CONFLICT_MARKER = /^(<<<<<<<|\|\|\|\|\|\|\||=======|>>>>>>>)/m;

function reviewPath(number: number): string {
  return `/r/main/review/proposals/${number}`;
}

/** A UI text without its `<b>` markup, as the page draws it (`Trans` turns it into an element). */
function plain(text: string): string {
  return text.replace(/<\/?b>/g, "");
}

/** The line under the review page's title: the status chips and the meta line. */
function subtitle(page: Page): Locator {
  return page.getByRole("heading", { level: 1 }).locator("xpath=following-sibling::p[1]");
}

function chip(page: Page, text: string): Locator {
  return subtitle(page).getByText(text, { exact: true });
}

function mergeButton(page: Page): Locator {
  return page.getByRole("button", { name: t("proposals.actions.merge.button"), exact: true });
}

function mergePanel(page: Page): Locator {
  return page.getByRole("region", { name: t("proposals.review.merge.title"), exact: true });
}

function conversation(page: Page): Locator {
  return page.getByRole("region", { name: t("proposals.review.conversation.title"), exact: true });
}

/** The closed note of a proposal the expert merged into main. */
function mergedNote(page: Page): Locator {
  const text = plain(
    t("proposals.review.closed.merged", { name: OIDC_USERS.expert.name, target: "main" }),
  );
  return page.getByRole("status").filter({ hasText: text });
}

/** "Übernehmen" once the review's merge check is ready, its confirmation, then the closed note. */
async function merge(page: Page): Promise<void> {
  await confirmMerge(page);
  await expect(mergedNote(page)).toBeVisible();
  await expect(mergeButton(page)).toHaveCount(0);
  await expect(chip(page, t("proposals.status.merged"))).toBeVisible();
}

/** `GET` of an API route; fails unless it answers 200. */
async function getJson<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

function proposal(request: APIRequestContext, number: number): Promise<ProposalDetail> {
  return getJson<ProposalDetail>(request, `/api/v1/proposals/${number}`);
}

/** The text of `path` on `ref`, `undefined` when the ref has no such file. */
async function fileOn(
  request: APIRequestContext,
  ref: string,
  path: string,
): Promise<string | undefined> {
  return (await workspace(request, ref)).files.get(path);
}

/** Each system once, on its own line, and no conflict marker. */
function expectSystems(text: string | undefined, systems: readonly LocalSystem[]): void {
  expect(text).toBeDefined();
  for (const system of systems) {
    expect(text).toMatch(new RegExp(`^ *local system ${system.id} "${system.name}"`, "m"));
  }
  expect(text?.match(/^ *local system /gm)).toHaveLength(systems.length);
  expect(text).not.toMatch(CONFLICT_MARKER);
}

/** A commit onto main (`commitChanges`) on the head it reads first; fails unless it is 201. */
async function commitToMain(
  request: APIRequestContext,
  changes: { readonly upsert: { path: string; content: string }[]; readonly delete: string[] },
  message: string,
): Promise<void> {
  const { commit } = await workspace(request, "main");
  const response = await request.post("/api/v1/refs/main/commits", {
    data: {
      expectedParent: commit,
      changes,
      message,
      origin: "editor",
    },
  });
  expect(response.status(), await response.text()).toBe(201);
}

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, (admin) =>
    commitToMain(
      admin,
      { upsert: [{ path: SHARED.path, content: contribution([A]) }], delete: [] },
      `E2E ${id}: eine Datei für die Vorschläge`,
    ),
  );
});

// After a failed test the run's proposals that are still open are declined, and the run's files
// leave main again: Einkauf, its review queue and the keyuser's "Meine Vorschläge" look as before
// on a kept stack.
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    try {
      for (const number of Object.values(proposals)) {
        if (number === 0) continue;
        if ((await proposal(admin, number)).status !== "open") continue;
        const declined = await admin.post(`/api/v1/proposals/${number}/decline`, {
          data: { reason: `E2E ${id}: aufräumen nach einem Fehlschlag` },
        });
        expect(declined.status(), await declined.text()).toBe(200);
      }
    } finally {
      const { files } = await workspace(admin, "main");
      const left = [SHARED.path, OWN.path].filter((path) => files.has(path));
      if (left.length > 0) {
        await commitToMain(admin, { upsert: [], delete: left }, `E2E ${id}: aufräumen`);
      }
    }
  });
});

/**
 * The keyuser's upload from "Prüfung" ("Hochladen"): one `.c4v` file placed into Einkauf's
 * folder, checked against main, sent as a proposal with `title`. Checks the preview (the file's
 * change, the new system, no commit message and no "Übernehmen" for a keyuser) and the sent
 * state; returns the proposal's number, from the link "Vorschlag öffnen". The dialog stays open.
 */
async function proposeUpload(
  page: Page,
  upload: {
    readonly file: { readonly name: string; readonly path: string };
    readonly content: string;
    readonly change: "added" | "modified";
    readonly adds: LocalSystem;
    readonly title: string;
  },
): Promise<number> {
  await page.goto("/r/main/review");
  await page.getByRole("button", { name: t("review.upload.action"), exact: true }).click();
  const dialog = page.getByRole("dialog", { name: t("review.upload.title") });
  await expect(
    dialog.getByText(t("review.upload.descriptionKeyUser", { ref: "main" }), { exact: true }),
  ).toBeVisible();

  await dialog.locator('input[type="file"]').setInputFiles({
    name: upload.file.name,
    mimeType: "text/plain",
    buffer: Buffer.from(upload.content, "utf8"),
  });
  await dialog.getByLabel(t("review.upload.folder.label"), { exact: true }).fill(FOLDER);
  await expect(dialog.getByText(upload.file.path, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: t("review.upload.validate"), exact: true }).click();

  const files = dialog.getByRole("region", { name: t("review.upload.preview.files"), exact: true });
  await expect(files.getByRole("listitem").filter({ hasText: upload.file.path })).toContainText(
    t(`review.upload.preview.change.${upload.change}`),
  );
  await expect(dialog.locator('[data-changes="added"]')).toContainText(upload.adds.name);
  // A keyuser proposes: no commit message, no "Übernehmen".
  await expect(dialog.getByLabel(t("review.upload.message.label"), { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: t("review.upload.commit"), exact: true }),
  ).toHaveCount(0);

  const send = dialog.getByRole("button", { name: t("review.upload.propose"), exact: true });
  await expect(send).toBeDisabled();
  await dialog.getByLabel(t("review.upload.proposal.title"), { exact: true }).fill(upload.title);
  await dialog
    .getByLabel(t("review.upload.proposal.description"), { exact: true })
    .fill(`E2E ${id}: ${upload.adds.name}`);
  await expect(send).toBeEnabled();
  await send.click();

  const sent = dialog.getByRole("status").filter({ hasText: t("review.upload.sent.title") });
  await expect(sent).toBeVisible();
  const open = dialog.getByRole("link", { name: t("review.upload.sent.open"), exact: true });
  const href = (await open.getAttribute("href")) ?? "";
  const match = /\/r\/main\/review\/proposals\/(\d+)$/.exec(href);
  if (match?.[1] === undefined) throw new Error(`"Vorschlag öffnen" leads to ${href}`);
  const number = Number(match[1]);
  await expect(sent).toContainText(
    t("review.upload.sent.descriptionKeyUser", { number, title: upload.title }),
  );
  return number;
}

test("a keyuser uploads a file of Einkauf, sends it as a proposal and sees it in Prüfung", async ({
  page,
}) => {
  const title = `Einkauf: Lieferantenliste ${id}`;
  await signIn(page, "keyuser-einkauf", "/r/main/review");

  await test.step("upload and propose: the proposal's page says in Prüfung", async () => {
    proposals.first = await proposeUpload(page, {
      file: SHARED,
      content: contribution([A, B]),
      change: "modified",
      adds: B,
      title,
    });
    await page
      .getByRole("dialog", { name: t("review.upload.title") })
      .getByRole("link", { name: t("review.upload.sent.open"), exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`${reviewPath(proposals.first)}$`));
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(chip(page, t("proposals.status.open"))).toBeVisible();
    await expect(subtitle(page)).toContainText(t("proposals.review.meta.byYou"));
    await expect(subtitle(page)).toContainText(t("proposals.origin.upload"));
    await expect(
      page.getByRole("region", { name: t("proposals.review.changes.titleKeyUser") }),
    ).toContainText(B.name);
  });

  await test.step("the proposal is open on its branch; main is unchanged", async () => {
    const detail = await proposal(page.request, proposals.first);
    expect(detail).toMatchObject({
      number: proposals.first,
      ref: `proposal/${proposals.first}`,
      title,
      status: "open",
      origin: "upload",
      target: "main",
      departments: ["org:einkauf"],
      touchesCatalog: false,
      stale: false,
    });
    expect(await fileOn(page.request, detail.ref, SHARED.path)).toBe(contribution([A, B]));
    expect(await fileOn(page.request, "main", SHARED.path)).toBe(contribution([A]));
  });

  await test.step("Meine Vorschläge on Mein Bereich: in Prüfung bei der IT", async () => {
    await page.goto("/r/main/my-area");
    const mine = page.getByRole("region", { name: t("proposals.mine.title"), exact: true });
    const row = mine.locator(`[data-proposal="${proposals.first}"]`);
    await expect(row).toContainText(title);
    await expect(row.getByText(t("proposals.mine.status.open"), { exact: true })).toBeVisible();
  });
});

test("the keyuser sends two more: the same line of that file, and a file of its own", async ({
  page,
}) => {
  await signIn(page, "keyuser-einkauf", "/r/main/review");
  proposals.second = await proposeUpload(page, {
    file: SHARED,
    content: contribution([A, D]),
    change: "modified",
    adds: D,
    title: `Einkauf: zweite Liste ${id}`,
  });
  proposals.third = await proposeUpload(page, {
    file: OWN,
    content: contribution([C]),
    change: "added",
    adds: C,
    title: `Einkauf: eigene Datei ${id}`,
  });
  expect(new Set(Object.values(proposals)).size).toBe(3);
  // Before the first merges, both are up to date and merge cleanly.
  for (const number of [proposals.second, proposals.third]) {
    const review = await getJson<ProposalReview>(
      page.request,
      `/api/v1/proposals/${number}/review`,
    );
    expect(review).toMatchObject({ status: "open", stale: false, mergeable: true, conflicts: [] });
  }
});

test("an expert comments on the first proposal and merges it; the second now conflicts, the third is stale", async ({
  page,
}) => {
  const comment = `E2E ${id}: Bitte mit dem Lieferantenstamm im ERP abgleichen.`;
  await signIn(page, "expert", reviewPath(proposals.first));

  await test.step("the review: the new system, no conflict, no new error", async () => {
    await expect(chip(page, t("proposals.status.open"))).toBeVisible();
    await expect(
      page.getByRole("region", { name: t("proposals.review.changes.title") }),
    ).toContainText(B.name);
    const panel = mergePanel(page);
    await expect(
      panel.getByText(t("proposals.review.merge.noConflicts"), { exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByText(t("proposals.review.merge.noNewErrors"), { exact: true }),
    ).toBeVisible();
  });

  await test.step("a comment on the new system", async () => {
    // The diff row's button picks the system and focuses the box.
    await page
      .getByRole("button", {
        name: t("proposals.review.conversation.commentOn", { name: B.name }),
        exact: true,
      })
      .click();
    const box = conversation(page).getByRole("form", {
      name: t("proposals.review.conversation.label"),
    });
    await expect(box.getByRole("textbox")).toBeFocused();
    await expect(box.getByRole("combobox")).toHaveValue(B.key);
    await box.getByRole("textbox").fill(comment);
    await box
      .getByRole("button", { name: t("proposals.review.conversation.submit"), exact: true })
      .click();

    const entry = conversation(page).locator("article[data-comment]").filter({ hasText: comment });
    await expect(entry).toContainText(OIDC_USERS.expert.name);
    await expect(entry.locator(`[data-anchor="${B.key}"]`)).toContainText(
      t("proposals.review.conversation.anchor", { name: B.name }),
    );
    // The box starts over; the row counts the comment.
    await expect(box.getByRole("textbox")).toHaveValue("");
    await expect(
      page.getByRole("button", {
        name: t("proposals.review.conversation.commentOnCount", { name: B.name, count: 1 }),
        exact: true,
      }),
    ).toBeVisible();
  });

  await test.step("Übernehmen: übernommen, and main has the system", async () => {
    await merge(page);
    await expect(
      conversation(page).getByText(t("proposals.review.conversation.closed"), { exact: true }),
    ).toBeVisible();
    expect((await proposal(page.request, proposals.first)).status).toBe("merged");
    expect(await fileOn(page.request, "main", SHARED.path)).toBe(contribution([A, B]));
    await page.goto(`/r/main/e/${encodeURIComponent(B.key)}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(B.name);
  });

  await test.step("the second conflicts: Übernehmen waits for a refresh", async () => {
    const review = await getJson<ProposalReview>(
      page.request,
      `/api/v1/proposals/${proposals.second}/review`,
    );
    expect(review).toMatchObject({ status: "open", stale: true, mergeable: false });
    expect(review.conflicts).toEqual([
      expect.objectContaining({ path: SHARED.path, kind: "content" }),
    ]);

    await page.goto(reviewPath(proposals.second));
    await expect(chip(page, t("proposals.chip.stale"))).toBeVisible();
    await expect(chip(page, t("proposals.review.conflictChip"))).toBeVisible();
    const conflict = mergePanel(page).locator('[data-conflict="content"]');
    await expect(conflict).toContainText(SHARED.path);
    await expect(conflict).toContainText(t("proposals.review.conflict.content"));
    await expect(mergeButton(page)).toBeDisabled();
    await expect(mergeButton(page)).toHaveAccessibleDescription(
      t("proposals.review.mergeReason.conflict", { target: "main" }),
    );
  });

  await test.step("the third is stale, without a conflict", async () => {
    const review = await getJson<ProposalReview>(
      page.request,
      `/api/v1/proposals/${proposals.third}/review`,
    );
    expect(review).toMatchObject({ status: "open", stale: true, mergeable: true, conflicts: [] });

    await page.goto(reviewPath(proposals.third));
    await expect(chip(page, t("proposals.chip.stale"))).toBeVisible();
    await expect(
      mergePanel(page).getByText(t("proposals.review.merge.noConflicts"), { exact: true }),
    ).toBeVisible();
    await expect(mergeButton(page)).toBeEnabled();
  });
});

test("the keyuser sees the first übernommen, leaves the conflict to IT and refreshes the stale one", async ({
  page,
}) => {
  await signIn(page, "keyuser-einkauf", "/r/main/my-area");

  await test.step("Meine Vorschläge: the first is übernommen, with the expert's comment", async () => {
    const mine = page.getByRole("region", { name: t("proposals.mine.title"), exact: true });
    const row = mine.locator(`[data-proposal="${proposals.first}"]`);
    await expect(row.getByText(t("proposals.status.merged"), { exact: true })).toBeVisible();
    await expect(row).toContainText(t("proposals.line.merged", { target: "main" }));
    await row.click();
    await expect(page).toHaveURL(new RegExp(`${reviewPath(proposals.first)}$`));
    await expect(mergedNote(page)).toBeVisible();
    const entry = conversation(page).locator("article[data-comment]").filter({ hasText: id });
    await expect(entry).toContainText(OIDC_USERS.expert.name);
    await expect(entry.locator(`[data-anchor="${B.key}"]`)).toContainText(
      t("proposals.review.conversation.anchor", { name: B.name }),
    );
  });

  await test.step("the second: IT refreshes it, the keyuser has nothing to do", async () => {
    await page.goto(reviewPath(proposals.second));
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: plain(t("proposals.review.conflictNotice", { target: "main" })) }),
    ).toBeVisible();
    await expect(chip(page, t("proposals.review.conflictChip"))).toBeVisible();
    await expect(
      page.getByRole("button", { name: t("proposals.refresh.button"), exact: true }),
    ).toHaveCount(0);
    await expect(mergePanel(page)).toHaveCount(0);
  });

  await test.step("the third: Aktualisieren in the note brings main in", async () => {
    await page.goto(reviewPath(proposals.third));
    const notice = page
      .getByRole("status")
      .filter({ hasText: plain(t("proposals.refresh.staleNotice", { target: "main" })) });
    await expect(notice).toBeVisible();
    await expect(chip(page, t("proposals.chip.stale"))).toBeVisible();
    await notice.getByRole("button", { name: t("proposals.refresh.button"), exact: true }).click();
    await expect(notice).toHaveCount(0);
    await expect(chip(page, t("proposals.chip.stale"))).toHaveCount(0);
    await expect(page.locator('li[data-event="refreshed"]')).toContainText(
      t("proposals.review.timeline.refreshed", { name: OIDC_USERS["keyuser-einkauf"].name }),
    );

    const detail = await proposal(page.request, proposals.third);
    expect(detail).toMatchObject({ status: "open", stale: false });
    // The branch has main's file as the first proposal left it, and its own.
    expect(await fileOn(page.request, detail.ref, SHARED.path)).toBe(contribution([A, B]));
    expect(await fileOn(page.request, detail.ref, OWN.path)).toBe(contribution([C]));
  });
});

test("the expert resolves the conflict file by file in the comparison and merges the second", async ({
  page,
}) => {
  await signIn(page, "expert", reviewPath(proposals.second));
  const dialog = page.getByRole("dialog", {
    name: t("proposals.refresh.dialog.title", { number: proposals.second }),
  });
  const send = dialog.getByRole("button", { name: t("proposals.refresh.button"), exact: true });
  const markers = dialog.locator(`[data-markers="${SHARED.path}"]`);
  // Monaco's diff editor (an EditContext, drawn with no size) or, when Monaco cannot load, the
  // textarea: both carry this name.
  const edit = dialog.getByRole("textbox", {
    name: t("proposals.refresh.dialog.editLabel", { path: SHARED.path }),
    exact: true,
  });

  await test.step("Aktualisieren opens the file with git's merge and its markers", async () => {
    // Primary with a conflict: it opens the dialog.
    await mergePanel(page)
      .getByRole("button", { name: t("proposals.refresh.button"), exact: true })
      .click();
    const file = dialog.locator(`[data-conflict-file="${SHARED.path}"]`);
    await expect(file).toContainText(t("proposals.review.conflict.content"));
    // "Im Vergleich bearbeiten" is the default, starting from the text with conflict markers.
    await expect(file.locator('[data-choice="edit"]')).toHaveAttribute("aria-pressed", "true");
    await expect(markers).toBeVisible();
    await expect(edit).toBeAttached();
    await expect(
      dialog.getByText(t("proposals.refresh.dialog.loadingEditor"), { exact: true }),
    ).toHaveCount(0);
    await expect(send).toBeDisabled();
  });

  await test.step("side by side, as its hint says, with Monaco's revert arrows", async () => {
    await expect(
      dialog.getByText(t("proposals.refresh.dialog.hint.edit", { target: "main" }), {
        exact: true,
      }),
    ).toBeVisible();
    // The conflict dialog uses the available desktop width; the diff stays side by
    // side with main on the left, keeping its explicit inline-fallback setting.
    const box = dialog.locator('[data-surface="monaco"]');
    const diff = box.locator(".monaco-diff-editor");
    const original = diff.locator(".editor.original");
    const modified = diff.locator(".editor.modified");
    await expect(diff).toBeVisible();
    await expect(original).toBeVisible();
    await expect(modified).toBeVisible();
    await expect(original.locator(".view-line").filter({ hasText: D.id })).toHaveCount(0);
    await expect(modified.locator(".view-line").filter({ hasText: D.id })).toHaveCount(1);
    const host = await box.boundingBox();
    const left = await original.boundingBox();
    const right = await modified.boundingBox();
    if (host === null || left === null || right === null) {
      throw new Error("the comparison is not drawn");
    }
    expect(host.width).toBeGreaterThan(1000);
    expect(host.height).toBeGreaterThanOrEqual(538);
    expect(left.width).toBeGreaterThan(450);
    expect(right.width).toBeGreaterThan(450);
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    expect(right.x + right.width).toBeLessThanOrEqual(host.x + host.width + 1);
    const actual = test.info().outputPath("editor-conflict-dialog.png");
    await page.screenshot({ path: actual, animations: "disabled", caret: "hide" });
    await test
      .info()
      .attach("editor-conflict-dialog.png", { path: actual, contentType: "image/png" });
    // The hunk toolbar between both sides (Monaco's DOM; its button texts are Monaco's): each
    // revert arrow takes main's version of its hunk. Taking every hunk leaves main's text, so no
    // marker is left; the next step writes the text that keeps both systems. The hunks stay off
    // line 1 (the department's line and A come first; B and D conflict on line 3): there Monaco
    // folds a small hunk's toolbar into a "…" menu.
    const arrows = diff.locator(".gutter .gutterItem .codicon-arrow-right");
    await expect(arrows.first()).toBeVisible();
    const hunks = await arrows.count();
    expect(hunks).toBeGreaterThan(0);
    for (let remaining = hunks - 1; remaining >= 0; remaining -= 1) {
      await arrows.first().click();
      await expect(arrows).toHaveCount(remaining);
    }
    await expect(markers).toHaveCount(0);
    await expect(modified.locator(".view-line").filter({ hasText: B.id })).toHaveCount(1);
    await expect(modified.locator(".view-line").filter({ hasText: D.id })).toHaveCount(0);
  });

  await test.step("the merged text keeps the system main has and the proposal's", async () => {
    // Monaco types an input event character by character: it closes a `{` or `"` typed at the
    // end and overtypes the closing one when it comes next. So the department's braces come
    // first, as `{}` (Monaco: `{` closed, `}` overtyped), and the lines go between them: Monaco
    // indents them itself and keeps the `}` below, so they come without indentation (whitespace
    // does not matter to the DSL). The textarea fallback ends up with the same text.
    const [opening, ...rest] = contribution([A, B, D], "").trimEnd().split("\n");
    const lines = rest.slice(0, -1);
    await edit.focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.insertText(`${opening}}`);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.insertText(`\n${lines.join("\n")}\n`);
    await expect(markers).toHaveCount(0);
    await expect(send).toBeEnabled();
    await send.click();
    await expect(dialog).toBeHidden();
  });

  await test.step("refreshed without a marker; Übernehmen merges it", async () => {
    await expect(chip(page, t("proposals.review.conflictChip"))).toHaveCount(0);
    await expect(page.locator('li[data-event="refreshed"]')).toContainText(
      t("proposals.review.timeline.refreshedResolved", { name: OIDC_USERS.expert.name }),
    );
    expectSystems(await fileOn(page.request, `proposal/${proposals.second}`, SHARED.path), [
      A,
      B,
      D,
    ]);
    await merge(page);
    expectSystems(await fileOn(page.request, "main", SHARED.path), [A, B, D]);
    await page.goto(`/r/main/e/${encodeURIComponent(D.key)}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(D.name);
  });
});

test("the expert merges the refreshed third proposal; main has every change", async ({ page }) => {
  await signIn(page, "expert", reviewPath(proposals.third));
  // main moved again with the second: stale once more, still clean.
  await expect(chip(page, t("proposals.chip.stale"))).toBeVisible();
  await expect(
    mergePanel(page).getByText(t("proposals.review.merge.noConflicts"), { exact: true }),
  ).toBeVisible();
  await merge(page);

  expect(await fileOn(page.request, "main", OWN.path)).toBe(contribution([C]));
  expectSystems(await fileOn(page.request, "main", SHARED.path), [A, B, D]);
  for (const number of Object.values(proposals)) {
    expect((await proposal(page.request, number)).status).toBe("merged");
  }
  await page.goto(`/r/main/e/${encodeURIComponent(C.key)}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(C.name);
});

test("the audit log has the three uploads (upload) and every merge and refresh (merge)", async ({
  playwright,
}) => {
  const keyuser = expect.objectContaining({ displayName: OIDC_USERS["keyuser-einkauf"].name });
  const expert = expect.objectContaining({ displayName: OIDC_USERS.expert.name });
  const of = (number: number) => expect.objectContaining({ number });
  await asAdmin(playwright, async (admin) => {
    // Each upload created its proposal's branch, one commit with the one file it brought.
    const uploads = await auditFor(admin, { runId: id, origin: "upload" });
    expect(uploads).toHaveLength(3);
    expect(uploads).toEqual(
      expect.arrayContaining(
        (
          [
            [proposals.first, SHARED.path],
            [proposals.second, SHARED.path],
            [proposals.third, OWN.path],
          ] as const
        ).map(([number, path]) =>
          expect.objectContaining({
            type: "ref-update",
            transport: "rest",
            actor: keyuser,
            ref: `proposal/${number}`,
            old: null,
            new: expect.stringMatching(/^[0-9a-f]{40}$/),
            paths: [path],
            proposal: of(number),
          }),
        ),
      ),
    );

    // Three merges into main, each with its branch deleted after it, and the two refreshes:
    // the keyuser's of the third, the expert's of the second (with the resolved conflict).
    const merges = await auditFor(admin, { runId: id, origin: "merge" });
    expect(merges).toHaveLength(8);
    const all = [proposals.first, proposals.second, proposals.third];
    expect(merges).toEqual(
      expect.arrayContaining([
        ...all.map((number) =>
          expect.objectContaining({
            type: "ref-update",
            transport: "rest",
            actor: expert,
            ref: "main",
            new: expect.stringMatching(/^[0-9a-f]{40}$/),
            proposal: of(number),
          }),
        ),
        ...all.map((number) =>
          expect.objectContaining({
            type: "ref-update",
            actor: expert,
            ref: `proposal/${number}`,
            new: null,
            paths: [],
            proposal: of(number),
          }),
        ),
        expect.objectContaining({
          type: "ref-update",
          actor: keyuser,
          ref: `proposal/${proposals.third}`,
          new: expect.stringMatching(/^[0-9a-f]{40}$/),
          paths: [SHARED.path],
        }),
        expect.objectContaining({
          type: "ref-update",
          actor: expert,
          ref: `proposal/${proposals.second}`,
          new: expect.stringMatching(/^[0-9a-f]{40}$/),
          paths: [SHARED.path],
        }),
      ]),
    );
  });
});
