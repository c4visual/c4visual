// Real immutable proposal text, real lazy Monaco, under the server CSP.
// This writes only run-unique comment files on the disposable CI stack and cleans up.
import { ProposalReview, ProposalSummary } from "@c4visual/api-contract";
import { viewLine, workerErrors } from "../support/editor";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { runId, workspace } from "../support/writes";

test("an Expert reviews a comment-only proposal in a lazy read-only side-by-side diff after a target rename under CSP", async ({
  page,
}) => {
  const id = runId("text_diff");
  const path = `catalog/${id}.c4v`;
  const movedPath = `catalog/${id}_moved.c4v`;
  const before = `// Original explanation ${id}\n// Keep this second line\n`;
  const after = `// Reviewed explanation ${id}\n// Keep this second line\n`;
  const workers = workerErrors(page);
  let number: number | undefined;
  try {
    const initial = await workspace(page, "main");
    const seeded = await page.request.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: initial.commit,
        origin: "editor",
        changes: { upsert: [{ path, content: before }], delete: [] },
      },
    });
    expect(seeded.status(), await seeded.text()).toBe(201);
    const base = await workspace(page, "main");
    const made = await page.request.post("/api/v1/proposals", {
      data: {
        title: `Text review ${id}`,
        target: "main",
        baseCommit: base.commit,
        origin: "editor",
        changes: { upsert: [{ path, content: after }], delete: [] },
      },
    });
    expect(made.status(), await made.text()).toBe(201);
    const proposal = ProposalSummary.parse(await made.json());
    number = proposal.number;
    const renamed = await page.request.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: base.commit,
        origin: "editor",
        changes: { upsert: [{ path: movedPath, content: before }], delete: [path] },
      },
    });
    expect(renamed.status(), await renamed.text()).toBe(201);
    const reviewed = await page.request.get(`/api/v1/proposals/${number}/review`);
    expect(reviewed.status()).toBe(200);
    const review = ProposalReview.parse(await reviewed.json());
    expect(review.diff).toMatchObject({ added: [], changed: [], removed: [] });
    expect(review.files).toEqual([{ path: movedPath, change: "modified" }]);
    expect(review.textFiles).toEqual([{ path, change: "modified" }]);
    expect(review.mergeBase).toBe(base.commit);

    await page.goto(`/r/main/review/proposals/${number}`);
    await page
      .getByRole("group", { name: t("shell.mode.label") })
      .getByRole("button", { name: t("audience.expert.label"), exact: true })
      .click();
    const files = page.getByRole("region", {
      name: t("proposals.review.files.title"),
      exact: true,
    });
    await expect(files).toBeVisible();
    await expect(page.locator(".monaco-diff-editor")).toHaveCount(0);
    const opener = files
      .locator(`[data-file="${path}"]`)
      .getByRole("button", { name: t("proposals.review.files.compare"), exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog", {
      name: t("proposals.review.files.compareTitle"),
      exact: true,
    });
    const diff = dialog.locator(".monaco-diff-editor");
    await expect(diff).toBeVisible();
    const left = diff.locator(".editor.original");
    const right = diff.locator(".editor.modified");
    await expect(viewLine(page, /Original\s+explanation/, left)).toHaveCount(1);
    await expect(viewLine(page, /Reviewed\s+explanation/, right)).toHaveCount(1);
    await expect.poll(() => diff.locator(".line-insert, .char-insert").count()).toBeGreaterThan(0);
    await expect.poll(() => diff.locator(".line-delete, .char-delete").count()).toBeGreaterThan(0);
    const a = await left.boundingBox();
    const b = await right.boundingBox();
    if (!a || !b) throw new Error("The real comparison has no side-by-side bounds");
    expect(a.width).toBeGreaterThan(150);
    expect(b.width).toBeGreaterThan(150);
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(a.height).toBeGreaterThan(250);
    for (const commit of [base.commit, proposal.head]) {
      const side = commit === base.commit ? left : right;
      const label = t(
        commit === base.commit ? "proposals.review.files.before" : "proposals.review.files.after",
        { commit: commit.slice(0, 7) },
      );
      const input = side.getByRole("textbox", { name: label, exact: true });
      await expect(input).toBeAttached();
      const descriptionId = await input.getAttribute("aria-describedby");
      expect(descriptionId).toBeTruthy();
      await expect(
        dialog.locator("span[id]").filter({ hasText: "Control+Shift+M" }),
      ).toHaveAttribute("id", descriptionId ?? "");

      await input.focus();
      await page.keyboard.insertText("MUST_NOT_EDIT");
      // Monaco renders on animation frames; flush that render before rejecting a transient edit.
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      );
      await expect(side).not.toContainText("MUST_NOT_EDIT");
    }
    expect((await workspace(page, `proposal/${number}`)).file(path)).toBe(after);
    expect((await workspace(page, "main")).file(movedPath)).toBe(before);
    await dialog
      .getByRole("button", { name: t("proposals.review.files.closeCompare"), exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    expect(workers).toEqual([]);
  } finally {
    if (number !== undefined) {
      const detail = await page.request.get(`/api/v1/proposals/${number}`);
      if (detail.ok() && ProposalSummary.parse(await detail.json()).status === "open") {
        const declined = await page.request.post(`/api/v1/proposals/${number}/decline`, {
          data: { reason: `Clean up ${id}` },
        });
        expect(declined.status(), await declined.text()).toBe(200);
      }
    }
    const current = await workspace(page, "main");
    const remaining = [path, movedPath].filter((owned) => current.files.has(owned));
    if (remaining.length > 0) {
      const cleaned = await page.request.post("/api/v1/refs/main/commits", {
        data: {
          expectedParent: current.commit,
          origin: "editor",
          changes: { upsert: [], delete: remaining },
        },
      });
      expect(cleaned.status(), await cleaned.text()).toBe(201);
    }
  }
});
