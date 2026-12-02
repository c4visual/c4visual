// The admin's audit page (`/admin/audit`) shows a run's events with their origin
// chips. The local admin (the project's state) makes three events of its own over the API, all on
// one proposal named after the run id, so main stays as it is: the proposal's create (origin
// `form`), a commit onto it (`editor`) and its decline (`review`, the branch deleted). The page
// lists them by the proposal's title, each with its chip under HERKUNFT, and the HERKUNFT filter
// keeps only the create. The write specs run one at a time, so the run's events are the newest of
// their kind; they are found by the run id, never counted among the others.
import type { ProposalSummary } from "@c4visual/api-contract";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { auditFor, runId, workspace } from "../support/writes";

const id = runId();
const FILE = `departments/einkauf/${id}.c4v`;
const TITLE = `E2E ${id}: Protokoll`;

/** A contribution to Einkauf with one local system named `name`. */
function contribution(name: string): string {
  return `department einkauf {\n  local system ${id} "${name}" { category spreadsheet }\n}\n`;
}

/** A `POST` of an API route; fails unless it answers `status`. */
async function postJson<T>(
  request: APIRequestContext,
  path: string,
  data: unknown,
  status: number,
): Promise<T> {
  const response = await request.post(path, { data });
  expect(response.status(), await response.text()).toBe(status);
  return (await response.json()) as T;
}

/** The rows of the audit table that name the run's proposal (its title is in WAS). */
function runRows(page: Page): Locator {
  return page.getByRole("row").filter({ hasText: TITLE });
}

type ProposalWhat =
  | "admin.audit.what.proposalCreated"
  | "admin.audit.what.proposalChanged"
  | "admin.audit.what.proposalDeleted";

/** The run's row whose WAS reads `key` ("hat Vorschlag #12 „…“ angelegt"). */
function rowOf(page: Page, number: number, key: ProposalWhat): Locator {
  const proposal = t("admin.audit.proposalNamed", { number, title: TITLE });
  return runRows(page).filter({ hasText: t(key, { proposal }) });
}

/** HERKUNFT and STAND: the fourth and fifth column. */
function originCell(row: Locator): Locator {
  return row.getByRole("cell").nth(3);
}

function commitCell(row: Locator): Locator {
  return row.getByRole("cell").nth(4);
}

test("the audit page lists the run's events with their origin chips", async ({ page }) => {
  const admin = page.request;
  // The proposal while it is open: the clean-up declines it after a failure.
  const open = { number: 0 };
  try {
    const proposal =
      await test.step("create a proposal (form), commit onto it (editor), decline it (review)", async () => {
        const { commit } = await workspace(admin, "main");
        const created = await postJson<ProposalSummary>(
          admin,
          "/api/v1/proposals",
          {
            title: TITLE,
            target: "main",
            baseCommit: commit,
            changes: { upsert: [{ path: FILE, content: contribution(`E2E ${id}`) }], delete: [] },
            origin: "form",
          },
          201,
        );
        open.number = created.number;
        const changed = await postJson<ProposalSummary>(
          admin,
          `/api/v1/proposals/${created.number}/commits`,
          {
            expectedHead: created.head,
            changes: {
              upsert: [{ path: FILE, content: contribution(`E2E ${id} geändert`) }],
              delete: [],
            },
            origin: "editor",
          },
          200,
        );
        const declined = await postJson<ProposalSummary>(
          admin,
          `/api/v1/proposals/${changed.number}/decline`,
          { reason: `E2E ${id}: nur für das Protokoll` },
          200,
        );
        open.number = 0;
        expect(declined.status).toBe("declined");
        return declined;
      });
    const { number } = proposal;
    const ref = `proposal/${number}`;

    await test.step("the audit log has one event per origin", async () => {
      for (const [origin, old, next] of [
        ["form", null, "commit"],
        ["editor", "commit", "commit"],
        ["review", "commit", null],
      ] as const) {
        const commit = expect.stringMatching(/^[0-9a-f]{40}$/);
        expect(await auditFor(admin, { runId: id, origin }), origin).toEqual([
          expect.objectContaining({
            type: "ref-update",
            origin,
            transport: "rest",
            ref,
            old: old === null ? null : commit,
            new: next === null ? null : commit,
            paths: origin === "review" ? [] : [FILE],
            proposal: { number, title: TITLE },
          }),
        ]);
      }
    });

    await test.step("Protokoll shows the three rows, each with its origin chip", async () => {
      await page.goto("/admin/audit?kind=proposals");
      await expect(
        page.getByRole("heading", { level: 1, name: t("admin.audit.title") }),
      ).toBeVisible();
      await expect(runRows(page)).toHaveCount(3);

      const created = rowOf(page, number, "admin.audit.what.proposalCreated");
      await expect(originCell(created)).toHaveText(t("proposals.origin.form"));
      await expect(commitCell(created)).toContainText(ref);
      await expect(commitCell(created)).toContainText(t("admin.audit.commitNew"));
      // The disclosure of its changed paths names the run's file.
      await created
        .getByRole("button", { name: t("admin.audit.files", { count: 1 }), exact: true })
        .click();
      await expect(created.getByText(FILE, { exact: true })).toBeVisible();

      const changed = rowOf(page, number, "admin.audit.what.proposalChanged");
      await expect(originCell(changed)).toHaveText(t("proposals.origin.editor"));
      await expect(commitCell(changed)).toContainText(ref);

      const deleted = rowOf(page, number, "admin.audit.what.proposalDeleted");
      await expect(originCell(deleted)).toHaveText(t("proposals.origin.review"));
      await expect(commitCell(deleted)).toContainText(t("admin.audit.commitDeleted"));
    });

    await test.step("the HERKUNFT filter keeps only the create", async () => {
      await page
        .getByRole("combobox", { name: t("admin.audit.origin.label"), exact: true })
        .selectOption("form");
      await expect(page).toHaveURL(/[?&]origin=form(&|$)/);
      await expect(runRows(page)).toHaveCount(1);
      const created = rowOf(page, number, "admin.audit.what.proposalCreated");
      await expect(created).toHaveCount(1);
      await expect(originCell(created)).toHaveText(t("proposals.origin.form"));
    });
  } finally {
    // After a failure before the decline: the run's proposal does not stay open. A failed
    // decline is logged, never asserted, so the error that failed the test stands.
    if (open.number !== 0) {
      const declined = await admin.post(`/api/v1/proposals/${open.number}/decline`, {
        data: { reason: `E2E ${id}: aufräumen nach einem Fehlschlag` },
      });
      if (declined.status() !== 200) {
        console.warn(
          `clean-up: declining proposal #${open.number} answered ${declined.status()}: ${await declined.text()}`,
        );
      }
    }
  }
});
