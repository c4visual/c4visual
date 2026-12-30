// The guided-form path and the review queue's promote against the Docker stack (ADR-0007,
// ADR-0021, ADR-0022, ADR-0023). The OIDC `keyuser-vertrieb` records a
// tool of Vertrieb with "Wir nutzen ein Werkzeug, das fehlt" on Mein Bereich (`addLocalSystem`,
// used by the Außendienst) and sends it as a proposal: the preview has exactly one new finding,
// C4V-LOC-001, and the proposal is in "Meine Vorschläge". The `expert` reviews it (the semantic
// diff names the tool, the only new finding is C4V-LOC-001), comments on it and merges it; main
// has the local system. Then the expert promotes it from "Prüfung", tab Lokale Elemente ("In den
// Katalog übernehmen", into a new catalog file named after the run): its key changes, the finding
// is resolved, and C4V-LOC-001 is gone from main. The audit log has the run's three ref updates
// with their origins (`form`, `merge`, `review`). Serial: each test goes on
// from the state the one before left. Everything is named after one `runId()`; the local admin
// restores main's files that mention it afterwards (and declines the proposal if it is still
// open), so Vertrieb, its review queue and "Meine Vorschläge" look as before on a kept stack.
import type {
  DiagnosticsResponse,
  ElementResponse,
  ProposalDetail,
  ProposalReview,
} from "@c4visual/api-contract";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { waitingAnswered } from "../support/my-area";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, auditFor, confirmMerge, runId, workspace } from "../support/writes";

// The keyuser and the expert sign in through the IdP; the local admin's state only cleans up.
test.use({ storageState: { cookies: [], origins: [] } });
// Each test needs what the one before created; after a failure the rest is skipped.
test.describe.configure({ mode: "serial" });

const id = runId();
/** The department of the keyuser, as the example declares it. */
const DEPARTMENT = { key: "org:vertrieb", name: "Vertrieb" } as const;
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
/** The role that uses the tool ("Wer nutzt es?"). */
const ROLE = "role:vertrieb.aussendienst";
/** The run's catalog file, which the promote creates. */
const CATALOG_FILE = `catalog/${id}.c4v`;
const LOC_001 = "C4V-LOC-001";

/** The tool: the form derives its id from the name (`suggestId`), Key-Users never see it. */
const TOOL = {
  name: `Werkzeug ${id}`,
  id: `werkzeug_${id}`,
  local: `element:vertrieb.werkzeug_${id}`,
  catalog: `element:werkzeug_${id}`,
} as const;

const TITLE = `Vertrieb: Werkzeug ${id}`;
const COMMENT = `E2E ${id}: Bitte als Werkzeug des Vertriebs in den Katalog übernehmen.`;

/** The number of the run's proposal, set by the test that sends it. */
let proposalNumber = 0;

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

function mergePanel(page: Page): Locator {
  return page.getByRole("region", { name: t("proposals.review.merge.title"), exact: true });
}

function conversation(page: Page): Locator {
  return page.getByRole("region", { name: t("proposals.review.conversation.title"), exact: true });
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

/** The files of `ref` by path. */
async function filesOn(
  request: APIRequestContext,
  ref: string,
): Promise<ReadonlyMap<string, string>> {
  return (await workspace(request, ref)).files;
}

/** main's C4V-LOC-001 findings about the tool, under its local or its catalog key. */
async function toolFindings(
  request: APIRequestContext,
): Promise<DiagnosticsResponse["diagnostics"]> {
  const { diagnostics } = await getJson<DiagnosticsResponse>(
    request,
    `/api/v1/refs/main/diagnostics?code=${LOC_001}`,
  );
  const keys: readonly unknown[] = [TOOL.local, TOOL.catalog];
  return diagnostics.filter((diagnostic) => keys.includes(diagnostic.params.element));
}

/** The tool's local declaration in Vertrieb's file, as `addLocalSystem` writes it. */
const DECLARATION = `local system ${TOOL.id} "${TOOL.name}" {\n    category spreadsheet\n  }`;

/** The Außendienst's `uses` names the tool. */
const USED_BY_ROLE = new RegExp(
  `role aussendienst "[^"]*" \\{[^}]*\\buses [^\\n]*\\b${TOOL.id}\\b`,
);

/** main's files before the run: what the clean-up restores. */
let before: ReadonlyMap<string, string> = new Map();

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    before = await filesOn(admin, "main");
  });
});

// The proposal is declined if it is still open, and every file of main that mentions the run goes
// back to its text before the run (the tool's `uses` and declaration in Vertrieb's file) or, new
// with the run, away (the catalog file of the promote), in one commit.
test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    try {
      if (proposalNumber !== 0 && (await proposal(admin, proposalNumber)).status === "open") {
        const declined = await admin.post(`/api/v1/proposals/${proposalNumber}/decline`, {
          data: { reason: `E2E ${id}: aufräumen nach einem Fehlschlag` },
        });
        expect(declined.status(), await declined.text()).toBe(200);
      }
    } finally {
      const { commit, files } = await workspace(admin, "main");
      const touched = [...files]
        .map(([path, content]) => ({ path, content }))
        .filter((file) => file.content.includes(id));
      if (touched.length > 0) {
        const upsert = touched.flatMap((file) => {
          const content = before.get(file.path);
          return content === undefined ? [] : [{ path: file.path, content }];
        });
        const remove = touched.filter((file) => !before.has(file.path)).map((file) => file.path);
        const response = await admin.post("/api/v1/refs/main/commits", {
          data: {
            expectedParent: commit,
            changes: { upsert, delete: remove },
            message: `E2E ${id}: aufräumen`,
            origin: "editor",
          },
        });
        expect(response.status(), await response.text()).toBe(201);
      }
    }
  });
});

test("the Vertrieb keyuser adds a local tool with the form; the proposal is in Meine Vorschläge", async ({
  page,
}) => {
  await signIn(page, "keyuser-vertrieb", "/r/main/my-area");
  const panel = page.getByRole("region", { name: t("edit.panel.title"), exact: true });

  await test.step("the form: its fields, no id for a keyuser, the LOC-001 note", async () => {
    await expect(page.getByRole("heading", { level: 1 })).toContainText(DEPARTMENT.name);
    // No form until one is opened; the header's button opens it at the top of the
    // rail, beside the content grid, and the grid's cards keep their places and sizes.
    await expect(panel).toHaveCount(0);
    const cards = page.locator("[data-content-column] > section");
    await expect(cards).toHaveCount(5);
    const boxes = () =>
      cards.evaluateAll((sections) =>
        sections.map((section) => {
          const box = section.getBoundingClientRect();
          return [box.x, box.y + window.scrollY, box.width, box.height];
        }),
      );
    await waitingAnswered(page);
    const before = await boxes();
    await page.getByRole("button", { name: t("edit.panel.open"), exact: true }).click();
    await expect(panel).toBeVisible();
    expect(await boxes()).toEqual(before);
    const grid = await page.locator("[data-content-grid]").boundingBox();
    const form = await panel.boundingBox();
    expect(form !== null && grid !== null && form.x >= grid.x + grid.width).toBe(true);
    // The design's first form is open when the panel starts.
    await expect(
      panel.getByRole("radio", { name: t("edit.forms.localTool.label"), exact: true }),
    ).toBeChecked();
    await expect(
      panel.getByRole("textbox", { name: t("edit.forms.localTool.id"), exact: true }),
    ).toHaveCount(0);
    await expect(
      panel.locator("p").filter({
        hasText: plain(t("edit.forms.localTool.note", { department: DEPARTMENT.name })),
      }),
    ).toBeVisible();
    await panel
      .getByRole("textbox", { name: t("edit.forms.localTool.name"), exact: true })
      .fill(TOOL.name);
    await panel
      .getByRole("combobox", { name: t("edit.forms.localTool.kind"), exact: true })
      .selectOption("spreadsheet");
    await panel
      .getByRole("combobox", { name: t("edit.forms.localTool.user"), exact: true })
      .selectOption(ROLE);
  });

  await test.step("the preview: the new tool, C4V-LOC-001 the only new finding", async () => {
    const announcement = panel.locator("[data-preview-announcement]");
    await expect(announcement).toHaveAttribute("role", "status");
    await expect(announcement).toHaveAttribute("aria-live", "polite");
    await expect(announcement).toContainText(t("edit.preview.ready"));

    await expect(
      panel.getByRole("region", { name: t("edit.preview.changes"), exact: true }),
    ).toContainText(TOOL.name);
    const findings = panel.getByRole("region", { name: t("edit.preview.findings"), exact: true });
    const introduced = findings.locator('[data-state="introduced"]');
    await expect(introduced).toHaveCount(1);
    await expect(introduced).toHaveAttribute("data-code", LOC_001);
    await expect(introduced).toContainText(TOOL.name);
    await expect(panel.getByText(t("edit.preview.noNewErrors"), { exact: true })).toBeVisible();
    // Key-User mode: neither the id nor the file.
    await expect(panel).not.toContainText(TOOL.id);
    await expect(panel).not.toContainText(VERTRIEB_FILE);
  });

  await test.step("Vorschlag senden: sent, with the link to the proposal", async () => {
    await panel.getByRole("textbox", { name: t("edit.proposal.title"), exact: true }).fill(TITLE);
    const send = panel.getByRole("button", { name: t("edit.submit.propose"), exact: true });
    await expect(send).toBeEnabled();
    await send.click();
    const sent = panel.getByRole("status").filter({ hasText: t("edit.sent.proposal") });
    await expect(sent).toBeVisible();
    await expect(sent).toBeFocused();
    const open = panel.getByRole("link", { name: t("edit.panel.openProposal"), exact: true });
    const href = (await open.getAttribute("href")) ?? "";
    const match = /\/r\/main\/review\/proposals\/(\d+)$/.exec(href);
    if (match?.[1] === undefined) throw new Error(`"Vorschlag öffnen" leads to ${href}`);
    proposalNumber = Number(match[1]);
    await expect(sent).toContainText(
      t("edit.sent.proposalDescription", { number: proposalNumber, title: TITLE, ref: "main" }),
    );
  });

  await test.step("the proposal is open on its branch, of origin form; main is unchanged", async () => {
    const detail = await proposal(page.request, proposalNumber);
    expect(detail).toMatchObject({
      number: proposalNumber,
      ref: `proposal/${proposalNumber}`,
      title: TITLE,
      status: "open",
      origin: "form",
      target: "main",
      departments: [DEPARTMENT.key],
      touchesCatalog: false,
    });
    const branch = (await filesOn(page.request, detail.ref)).get(VERTRIEB_FILE);
    expect(branch).toContain(DECLARATION);
    expect(branch).toMatch(USED_BY_ROLE);
    expect((await filesOn(page.request, "main")).get(VERTRIEB_FILE)).not.toContain(id);
  });

  await test.step("Meine Vorschläge on Mein Bereich: in Prüfung bei der IT", async () => {
    const mine = page.getByRole("region", { name: t("proposals.mine.title"), exact: true });
    const row = mine.locator(`[data-proposal="${proposalNumber}"]`);
    await expect(row).toContainText(TITLE);
    await expect(row.getByText(t("proposals.mine.status.open"), { exact: true })).toBeVisible();
  });
});

test("an expert reviews the proposal, only C4V-LOC-001 introduced, comments and merges it", async ({
  page,
}) => {
  await signIn(page, "expert", reviewPath(proposalNumber));
  await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await expect(chip(page, t("proposals.status.open"))).toBeVisible();

  await test.step("the semantic diff names the tool; the only new finding is C4V-LOC-001", async () => {
    await expect(
      page.getByRole("region", { name: t("proposals.review.changes.title"), exact: true }),
    ).toContainText(TOOL.name);
    const rows = page
      .getByRole("region", { name: t("proposals.review.diagnostics.title"), exact: true })
      .locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveAttribute("data-code", LOC_001);
    await expect(rows).toHaveAttribute("data-state", "introduced");
    // Expert mode names a diagnostic's element by its DSL path, not its display name.
    await expect(rows).toContainText(`vertrieb.${TOOL.id}`);

    const review = await getJson<ProposalReview>(
      page.request,
      `/api/v1/proposals/${proposalNumber}/review`,
    );
    expect(review).toMatchObject({ status: "open", mergeable: true, canMerge: true });
    expect(review.diagnostics.introduced).toEqual([
      expect.objectContaining({
        code: LOC_001,
        params: expect.objectContaining({ element: TOOL.local }),
      }),
    ]);
    expect(review.diagnostics.resolved).toEqual([]);

    const panel = mergePanel(page);
    await expect(
      panel.getByText(t("proposals.review.merge.noConflicts"), { exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByText(t("proposals.review.merge.noNewErrors"), { exact: true }),
    ).toBeVisible();
  });

  await test.step("a comment on the tool", async () => {
    // The diff row's button picks the tool and focuses the box.
    await page
      .getByRole("button", {
        name: t("proposals.review.conversation.commentOn", { name: TOOL.name }),
        exact: true,
      })
      .click();
    const box = conversation(page).getByRole("form", {
      name: t("proposals.review.conversation.label"),
    });
    await expect(box.getByRole("textbox")).toBeFocused();
    await expect(box.getByRole("combobox")).toHaveValue(TOOL.local);
    await box.getByRole("textbox").fill(COMMENT);
    await box
      .getByRole("button", { name: t("proposals.review.conversation.submit"), exact: true })
      .click();
    const entry = conversation(page).locator("article[data-comment]").filter({ hasText: COMMENT });
    await expect(entry).toContainText(OIDC_USERS.expert.name);
    await expect(entry.locator(`[data-anchor="${TOOL.local}"]`)).toContainText(
      t("proposals.review.conversation.anchor", { name: TOOL.name }),
    );
  });

  await test.step("Übernehmen: übernommen; main has the local system and its C4V-LOC-001", async () => {
    await confirmMerge(page);
    const merged = plain(
      t("proposals.review.closed.merged", { name: OIDC_USERS.expert.name, target: "main" }),
    );
    await expect(page.getByRole("status").filter({ hasText: merged })).toBeVisible();
    await expect(chip(page, t("proposals.status.merged"))).toBeVisible();
    expect((await proposal(page.request, proposalNumber)).status).toBe("merged");

    const main = (await filesOn(page.request, "main")).get(VERTRIEB_FILE);
    expect(main).toContain(DECLARATION);
    expect(main).toMatch(USED_BY_ROLE);
    expect(await toolFindings(page.request)).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ element: TOOL.local }) }),
    ]);
    await page.goto(`/r/main/e/${encodeURIComponent(TOOL.local)}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(TOOL.name);
  });
});

test("the expert promotes the tool from the review queue; C4V-LOC-001 disappears", async ({
  page,
  playwright,
}) => {
  await signIn(page, "expert", "/r/main/review/local");
  const row = page.locator(`article[data-element="${TOOL.local}"]`);
  const dialog = page.getByRole("dialog", { name: t("proposals.local.action.promote") });

  await test.step("Lokale Elemente: the tool, with its C4V-LOC-001", async () => {
    await expect(row).toContainText(TOOL.name);
    await expect(row.locator(`[data-finding="${LOC_001}"]`)).toBeVisible();
    await row
      .getByRole("button", { name: t("proposals.local.action.promote"), exact: true })
      .click();
    await expect(dialog).toBeVisible();
  });

  await test.step("In den Katalog übernehmen: a new catalog file, the key change, LOC-001 resolved", async () => {
    await dialog
      .getByRole("combobox", { name: t("proposals.local.promote.file.label"), exact: true })
      .selectOption({ label: t("proposals.local.promote.file.new") });
    await dialog
      .getByRole("textbox", { name: t("proposals.local.promote.file.newLabel"), exact: true })
      .fill(CATALOG_FILE);
    await expect(
      dialog.getByRole("textbox", { name: t("proposals.local.promote.id.label"), exact: true }),
    ).toHaveValue(TOOL.id);

    await expect(dialog.getByText(t("edit.preview.noNewErrors"), { exact: true })).toBeVisible();
    await expect(
      dialog
        .getByRole("region", { name: t("proposals.local.promote.keys.heading"), exact: true })
        .locator(`[data-renamed="${TOOL.local}"]`),
    ).toHaveText(`${TOOL.local} → ${TOOL.catalog}`);
    const files = dialog.getByRole("region", {
      name: t("proposals.review.files.title"),
      exact: true,
    });
    await expect(files.locator(`[data-file="${CATALOG_FILE}"]`)).toContainText(
      t("proposals.review.files.change.added"),
    );
    await expect(files.locator(`[data-file="${VERTRIEB_FILE}"]`)).toContainText(
      t("proposals.review.files.change.modified"),
    );
    const findings = dialog
      .getByRole("region", {
        name: `${t("proposals.local.promote.findings.heading")} · ${t("edit.preview.resolved", { number: 1 })}`,
        exact: true,
      })
      .locator("tbody tr");
    await expect(findings).toHaveCount(1);
    await expect(findings).toHaveAttribute("data-code", LOC_001);
    await expect(findings).toHaveAttribute("data-state", "resolved");
  });

  await test.step("Übernehmen commits it; the tool leaves the review queue", async () => {
    const submit = dialog.getByRole("button", {
      name: t("proposals.local.promote.submit"),
      exact: true,
    });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(dialog.getByRole("status")).toContainText(t("edit.sent.committed"));
    await dialog
      .getByRole("button", { name: t("proposals.local.promote.close"), exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);
  });

  await test.step("main: the tool in the run's catalog file, no C4V-LOC-001 left", async () => {
    expect(await toolFindings(page.request)).toEqual([]);
    const { element, diagnostics } = await getJson<ElementResponse>(
      page.request,
      `/api/v1/refs/main/elements/${encodeURIComponent(TOOL.catalog)}`,
    );
    expect(element).toMatchObject({
      key: TOOL.catalog,
      name: TOOL.name,
      provenance: expect.objectContaining({ file: CATALOG_FILE, local: false }),
    });
    expect(diagnostics.map((diagnostic) => diagnostic.code)).not.toContain(LOC_001);
    const main = await filesOn(page.request, "main");
    expect(main.get(VERTRIEB_FILE)).not.toContain(`local system ${TOOL.id}`);
    expect(main.get(CATALOG_FILE)).toContain(`system ${TOOL.id} "${TOOL.name}"`);
    await page.goto(`/r/main/e/${encodeURIComponent(TOOL.catalog)}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(TOOL.name);
  });

  await test.step("the audit log: the proposal (form), its merge and the promote (review)", async () => {
    await asAdmin(playwright, async (admin) => {
      const keyuser = expect.objectContaining({
        displayName: OIDC_USERS["keyuser-vertrieb"].name,
      });
      const expert = expect.objectContaining({ displayName: OIDC_USERS.expert.name });
      const ofProposal = expect.objectContaining({ number: proposalNumber });
      expect(await auditFor(admin, { runId: id, origin: "form" })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "ref-update",
            ref: `proposal/${proposalNumber}`,
            old: null,
            actor: keyuser,
            proposal: ofProposal,
          }),
        ]),
      );
      expect(await auditFor(admin, { runId: id, origin: "merge" })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "ref-update",
            ref: "main",
            actor: expert,
            proposal: ofProposal,
          }),
        ]),
      );
      expect(await auditFor(admin, { runId: id, origin: "review" })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "ref-update",
            ref: "main",
            actor: expert,
            paths: expect.arrayContaining([CATALOG_FILE, VERTRIEB_FILE]),
          }),
        ]),
      );
    });
  });
});
