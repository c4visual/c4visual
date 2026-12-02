// The scenario round trip against the Docker stack, the end-to-end part of
// refresh and proposal of a scenario (the rest is in the server tests; ADR-0004, ADR-0021, ADR-0023 update
// 2026-11-12). Before the tests the local admin puts a run file of three catalog systems on main,
// creates the scenario from main and changes the second system's name on it, and adds a file of
// its own there. Then a commit on main changes the same line and adds a file: the scenario's fork
// notice reads "1 Commit". The OIDC `expert` presses "Aus main aktualisieren": the merge conflicts
// on the run file, the dialog lists main's new file and the scenario's own, the expert keeps the
// scenario's version ("Fassung des Szenarios") and sends it: one merge commit on the scenario
// (origin `merge`), the notice is gone and the fork diff holds only the scenario's changes. The
// expert takes "Als Vorschlag für main" from the ref switcher: the prefilled title, the meta line
// with the fork diff's count and the head; the proposal opens at main, "aus scenario/<slug>", and
// the scenario's note says it is open. "Übernehmen" merges it into main (main has the scenario's
// version and both files; the scenario stays), and the scenario's note reads "Mit Vorschlag #n in
// main übernommen." with "Archivieren", which archives the scenario.
// Serial: each test goes on from the state the one before left. Everything is named after one
// `runId()`; afterwards the local admin declines the proposal if it is still open, archives the
// scenario if it is still listed and removes the run's files from main.
import type {
  CompareResponse,
  ProposalDetail,
  RefInfo,
  RefsResponse,
  ScenarioConflicts,
} from "@c4visual/api-contract";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { OIDC_USERS, type OidcUsername, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, auditFor, confirmMerge, runId, workspace } from "../support/writes";

// The expert signs in through the IdP; the local admin's state only sets up and cleans up.
test.use({ storageState: { cookies: [], origins: [] } });
// Each test needs what the one before created; after a failure the rest is skipped.
test.describe.configure({ mode: "serial" });

const id = runId();
/** The run's part of the scenario's slug: the run id as a `RefSlug` (`e2e-3f9a0c1d2b`). */
const SLUG_TOKEN = id.replace(/_/g, "-");
/** `POST /api/v1/scenarios` takes the slug (`RefSlug`), not a display name. */
const SCENARIO = {
  slug: `sync-${SLUG_TOKEN}`,
  ref: `scenario/sync-${SLUG_TOKEN}`,
} as const;

/** On main before the tests; the scenario and main change its second line. */
const FILE = `catalog/${id}.c4v`;
/** Main's own file, added with the commit on main. */
const MAIN_FILE = `catalog/${id}_m.c4v`;
/** The scenario's own file. */
const SCENARIO_FILE = `catalog/${id}_s.c4v`;
const RUN_FILES: readonly string[] = [FILE, MAIN_FILE, SCENARIO_FILE];

/** A catalog system of the run (`<id>_<letter>`); `mark` is appended to its name. */
function system(letter: string, mark = ""): string {
  return `system ${id}_${letter} "E2E ${id} ${letter.toUpperCase()}${mark}" { owner it level 4 }`;
}

function key(letter: string): string {
  return `element:${id}_${letter}`;
}

function lines(...systems: string[]): string {
  return `${systems.join("\n")}\n`;
}

const BASE_TEXT = lines(system("a"), system("b"), system("c"));
/** The scenario renames B; main renames it otherwise: both change the second line. */
const SCENARIO_TEXT = lines(system("a"), system("b", " Szenario"), system("c"));
const MAIN_TEXT = lines(system("a"), system("b", " main"), system("c"));
const MAIN_FILE_TEXT = lines(system("m"));
const SCENARIO_FILE_TEXT = lines(system("s"));

/** The scenario's head before the refresh, and after it (the merge commit). */
let headBefore = "";
let headAfter = "";
/** main's head after its commit: the second parent of the merge. */
let mainHead = "";
/** The number of the proposal made from the scenario, set by the test that creates it. */
let proposalNumber = 0;

/** `ref` as the router writes it in a path (`scenario%2Fsync-…`). */
function inPath(ref: string): string {
  return encodeURIComponent(ref);
}

/** `text` as a literal in a regular expression. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A UI text without its markup (`<b>`, `<mono>`, `<ref>`), as the page draws it. */
function plain(text: string): string {
  return text.replace(/<\/?[a-z]+>/g, "");
}

/**
 * Signs `username` in on main's landscape, then opens `path`: the sign-in returns to a path
 * without an encoded ref, so the ref's `%2F` never travels through the IdP's redirect.
 */
async function openAs(page: Page, username: OidcUsername, path: string): Promise<void> {
  await signIn(page, username);
  await page.goto(path);
}

/** `GET` of an API route; fails unless it answers 200. */
async function getJson<T>(
  request: APIRequestContext,
  path: string,
  params?: Record<string, string>,
): Promise<T> {
  const response = await request.get(path, params === undefined ? undefined : { params });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

async function refs(request: APIRequestContext): Promise<readonly RefInfo[]> {
  return (await getJson<RefsResponse>(request, "/api/v1/refs")).refs;
}

async function refInfo(request: APIRequestContext, name: string): Promise<RefInfo | undefined> {
  return (await refs(request)).find((ref) => ref.name === name);
}

async function headOf(request: APIRequestContext, name: string): Promise<string> {
  const head = (await refInfo(request, name))?.commit;
  if (head === undefined) throw new Error(`${name} is not in the ref list`);
  return head;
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

/** One commit onto `ref` (`main` or the scenario) through the editor's route, from its head. */
async function commitTo(
  request: APIRequestContext,
  ref: string,
  changes: {
    readonly upsert: readonly { path: string; content: string }[];
    readonly delete: readonly string[];
  },
  message: string,
): Promise<void> {
  const { commit } = await workspace(request, ref);
  const response = await request.post(`/api/v1/refs/${inPath(ref)}/commits`, {
    data: { expectedParent: commit, changes, message, origin: "editor" },
  });
  expect(response.status(), await response.text()).toBe(201);
}

/** The scenario compared with main from its fork point (the default `fork` mode). */
function compareScenario(request: APIRequestContext): Promise<CompareResponse> {
  return getJson<CompareResponse>(request, "/api/v1/compare", {
    base: "main",
    head: SCENARIO.ref,
  });
}

/** The ref switcher's trigger in the top bar, for the ref shown and its kind. */
function switcherTrigger(page: Page, ref: string, kind: string): Locator {
  return page.getByRole("button", { name: t("shell.ref.label", { name: ref, kind }), exact: true });
}

/** The fork notice under the page header, by its sentence for `count` commits on main. */
function forkNotice(page: Page, count: number): Locator {
  return page.getByRole("status").filter({ hasText: plain(t("scenarios.forkNotice", { count })) });
}

function refreshButton(page: Page): Locator {
  return page.getByRole("button", { name: t("scenarios.refresh.button"), exact: true });
}

/** The scenario note under the fork notice (`ScenarioProposalNote`) by its sentence. */
function scenarioNote(page: Page, text: string): Locator {
  return page.getByRole("status").filter({ hasText: text });
}

/** The line under the review page's title: the status chips and the meta line. */
function subtitle(page: Page): Locator {
  return page.getByRole("heading", { level: 1 }).locator("xpath=following-sibling::p[1]");
}

/** A system as a change list names it: by its name, or in Expert mode by its id. */
function named(letter: string, mark = ""): RegExp {
  return new RegExp(
    `${literal(`E2E ${id} ${letter.toUpperCase()}${mark}`)}|${literal(`${id}_${letter}`)}`,
  );
}

test.beforeAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    await commitTo(
      admin,
      "main",
      { upsert: [{ path: FILE, content: BASE_TEXT }], delete: [] },
      `E2E ${id}: drei Systeme vor dem Szenario`,
    );
    const created = await admin.post("/api/v1/scenarios", {
      data: { name: SCENARIO.slug, from: "main" },
    });
    expect(created.status(), await created.text()).toBe(201);
    expect(((await created.json()) as RefInfo).name).toBe(SCENARIO.ref);
    await commitTo(
      admin,
      SCENARIO.ref,
      {
        upsert: [
          { path: FILE, content: SCENARIO_TEXT },
          { path: SCENARIO_FILE, content: SCENARIO_FILE_TEXT },
        ],
        delete: [],
      },
      `E2E ${id}: das Szenario benennt B um und bringt S`,
    );
  });
});

// The proposal is declined if it is still open, the scenario archived if it is still listed, and
// the run's files leave main again: the catalog and the ref list look as before on a kept stack.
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
      try {
        if ((await refInfo(admin, SCENARIO.ref)) !== undefined) {
          const archived = await admin.post(`/api/v1/scenarios/${SCENARIO.slug}/archive`);
          expect(archived.status(), await archived.text()).toBe(200);
        }
      } finally {
        const { files } = await workspace(admin, "main");
        const left = RUN_FILES.filter((path) => files.has(path));
        if (left.length > 0) {
          await commitTo(admin, "main", { upsert: [], delete: left }, `E2E ${id}: aufräumen`);
        }
      }
    }
  });
});

test("a commit on main: the scenario's notice shows 1 Commit with Aus main aktualisieren", async ({
  page,
  playwright,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  await expect(switcherTrigger(page, SCENARIO.ref, t("ref.toBe"))).toBeVisible();

  await test.step("before: main has not moved since the fork, no notice", async () => {
    expect((await compareScenario(page.request)).baseCommitsSinceFork).toBe(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(refreshButton(page)).toHaveCount(0);
  });

  await test.step("the admin commits on main: B renamed on the same line, a file of its own", async () => {
    await asAdmin(playwright, (admin) =>
      commitTo(
        admin,
        "main",
        {
          upsert: [
            { path: FILE, content: MAIN_TEXT },
            { path: MAIN_FILE, content: MAIN_FILE_TEXT },
          ],
          delete: [],
        },
        `E2E ${id}: main benennt B um und bringt M`,
      ),
    );
    mainHead = await headOf(page.request, "main");
    headBefore = await headOf(page.request, SCENARIO.ref);
    expect((await compareScenario(page.request)).baseCommitsSinceFork).toBe(1);
  });

  await test.step("the notice: main hat sich seit dem Abzweig geändert (1 Commit)", async () => {
    await page.reload();
    const notice = forkNotice(page, 1);
    await expect(notice).toBeVisible();
    // Expert mode, as an expert: the button, not the line for Key-Users.
    await expect(notice.getByRole("button", { name: t("scenarios.refresh.button") })).toBeEnabled();
    await expect(notice).not.toContainText(t("scenarios.refresh.expertNeeded"));
  });
});

test("Aus main aktualisieren: the conflict resolved with the scenario's version; the notice goes", async ({
  page,
  playwright,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const dialog = page.getByRole("dialog", {
    name: t("scenarios.refresh.dialog.title", { slug: SCENARIO.slug, target: "main" }),
  });
  const send = dialog.getByRole("button", { name: t("proposals.refresh.button"), exact: true });

  await test.step("the conflict opens the dialog: the run file, main's file, the scenario's", async () => {
    const conflicts = await getJson<ScenarioConflicts>(
      page.request,
      `/api/v1/scenarios/${SCENARIO.slug}/refresh`,
    );
    expect(conflicts).toMatchObject({ head: headBefore, targetHead: mainHead });
    expect(conflicts.conflicts.map((conflict) => conflict.path)).toEqual([FILE]);

    await forkNotice(page, 1)
      .getByRole("button", { name: t("scenarios.refresh.button") })
      .click();
    await expect(dialog).toBeVisible();
    const file = dialog.locator(`[data-conflict-file="${FILE}"]`);
    await expect(file).toBeVisible();
    // "Im Vergleich bearbeiten" starts from git's merge with its markers: nothing to send yet.
    await expect(file.locator('[data-choice="edit"]')).toHaveAttribute("aria-pressed", "true");
    await expect(send).toBeDisabled();
    await expect(dialog.locator(`[data-target-only="${MAIN_FILE}"]`)).toContainText(
      t("proposals.refresh.dialog.change.target", { target: "main" }),
    );
    await expect(dialog.locator(`[data-kept="${SCENARIO_FILE}"]`)).toContainText(
      t("scenarios.refresh.dialog.change.proposal"),
    );
  });

  await test.step("Fassung des Szenarios: no new errors; Aktualisieren sends it", async () => {
    const choices = dialog.getByRole("group", {
      name: t("proposals.refresh.dialog.resolutionGroup", { path: FILE }),
      exact: true,
    });
    const keep = choices.getByRole("button", {
      name: t("scenarios.refresh.dialog.resolution.proposal"),
      exact: true,
    });
    await keep.click();
    await expect(keep).toHaveAttribute("aria-pressed", "true");
    await expect(
      dialog.getByText(t("scenarios.refresh.dialog.hint.proposal", { target: "main" }), {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      dialog.getByText(t("proposals.review.merge.noNewErrors"), { exact: true }),
    ).toBeVisible();
    await expect(send).toBeEnabled();
    await send.click();
    await expect(dialog).toBeHidden();
  });

  await test.step("the notice is gone: main has nothing the scenario lacks", async () => {
    await expect(refreshButton(page)).toHaveCount(0);
    await expect(forkNotice(page, 1)).toHaveCount(0);
    headAfter = await headOf(page.request, SCENARIO.ref);
    expect(headAfter).not.toBe(headBefore);
  });

  await test.step("the scenario: its own version, main's file and its own; the fork diff", async () => {
    expect(await fileOn(page.request, SCENARIO.ref, FILE)).toBe(SCENARIO_TEXT);
    expect(await fileOn(page.request, SCENARIO.ref, MAIN_FILE)).toBe(MAIN_FILE_TEXT);
    expect(await fileOn(page.request, SCENARIO.ref, SCENARIO_FILE)).toBe(SCENARIO_FILE_TEXT);
    // main's head is now the branch point: the diff holds only the scenario's changes.
    const compared = await compareScenario(page.request);
    expect(compared).toMatchObject({
      mode: "fork",
      mergeBase: mainHead,
      from: mainHead,
      baseCommitsSinceFork: 0,
      head: { ref: SCENARIO.ref, commit: headAfter },
    });
    expect(compared.diff.added.map((entry) => entry.key)).toEqual([key("s")]);
    expect(compared.diff.removed).toEqual([]);
    const changed = compared.diff.changed.map((entry) => entry.key);
    expect(changed).toContain(key("b"));
    // main's own system and the untouched ones are no change of the scenario's.
    for (const letter of ["a", "c", "m"]) expect(changed).not.toContain(key(letter));
  });

  await test.step("the audit log: one merge commit on the scenario, by the expert", async () => {
    await asAdmin(playwright, async (admin) => {
      const updates = (await auditFor(admin, { runId: SLUG_TOKEN, origin: "merge" })).filter(
        (event) => event.type === "ref-update" && event.ref === SCENARIO.ref,
      );
      expect(updates).toEqual([
        expect.objectContaining({
          old: headBefore,
          new: headAfter,
          actor: expect.objectContaining({ displayName: OIDC_USERS.expert.name }),
        }),
      ]);
    });
  });
});

test("Als Vorschlag für main: the dialog's meta line; the proposal opens, from the scenario", async ({
  page,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const compared = await compareScenario(page.request);
  expect(compared.head.commit).toBe(headAfter);
  const title = t("scenarios.propose.prefill", { slug: SCENARIO.slug });

  await test.step("the switcher's scenario row: Als Vorschlag für main opens the dialog", async () => {
    await switcherTrigger(page, SCENARIO.ref, t("ref.toBe")).click();
    const switcher = page.getByRole("dialog", { name: t("scenarios.switcher.label"), exact: true });
    await expect(switcher).toBeVisible();
    await switcher
      .locator(`[data-ref=${JSON.stringify(SCENARIO.ref)}]`)
      .getByRole("button", { name: t("scenarios.switcher.propose"), exact: true })
      .click();
  });

  const dialog = page.getByRole("dialog", { name: t("scenarios.propose.title"), exact: true });

  await test.step("the prefilled title, the meta line with the count and the head", async () => {
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("textbox", { name: t("scenarios.propose.titleLabel"), exact: true }),
    ).toHaveValue(title);
    await expect(
      dialog.getByText(
        plain(
          t("scenarios.propose.meta", {
            count: compared.changeCount,
            ref: SCENARIO.ref,
            commit: headAfter.slice(0, 7),
          }),
        ),
        { exact: true },
      ),
    ).toBeVisible();
    // No proposal targets the scenario, none came from it.
    await expect(dialog.getByRole("note")).toHaveCount(0);
    await dialog
      .getByRole("textbox", { name: t("scenarios.propose.descriptionLabel"), exact: true })
      .fill(`E2E ${id}: das Szenario für main`);
  });

  await test.step("Vorschlag anlegen: the review page at main, aus scenario/<slug>", async () => {
    await dialog.getByRole("button", { name: t("scenarios.propose.confirm"), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/r\/main\/review\/proposals\/\d+$/);
    proposalNumber = Number(/\/proposals\/(\d+)$/.exec(page.url())?.[1]);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(subtitle(page)).toContainText(
      plain(t("proposals.review.meta.fromScenario", { ref: SCENARIO.ref })),
    );
    expect(await proposal(page.request, proposalNumber)).toMatchObject({
      number: proposalNumber,
      ref: `proposal/${proposalNumber}`,
      title,
      status: "open",
      origin: "scenario",
      target: "main",
      source: { ref: SCENARIO.ref, head: headAfter },
    });
    // A copy of the scenario at that moment: the branch starts at its head.
    expect((await workspace(page, `proposal/${proposalNumber}`)).commit).toBe(headAfter);
  });

  await test.step("the scenario's note: Vorschlag #n für main ist offen", async () => {
    await page.goto(`/r/${inPath(SCENARIO.ref)}/landscape`);
    const note = scenarioNote(page, t("scenarios.proposalNote.open", { number: proposalNumber }));
    await expect(note).toBeVisible();
    await expect(
      note.getByRole("link", { name: t("scenarios.proposalNote.openProposal"), exact: true }),
    ).toHaveAttribute("href", new RegExp(`/r/main/review/proposals/${proposalNumber}(\\?|$)`));
  });
});

test("Übernehmen merges the proposal into main; the scenario stays", async ({
  page,
  playwright,
}) => {
  await openAs(page, "expert", `/r/main/review/proposals/${proposalNumber}`);

  await test.step("the changes: B renamed, S added; Übernehmen", async () => {
    const changes = page.getByRole("region", {
      name: t("proposals.review.changes.title"),
      exact: true,
    });
    await expect(changes).toContainText(named("b", " Szenario"));
    await expect(changes).toContainText(named("s"));
    await confirmMerge(page);
    const merged = plain(
      t("proposals.review.closed.merged", { name: OIDC_USERS.expert.name, target: "main" }),
    );
    await expect(page.getByRole("status").filter({ hasText: merged })).toBeVisible();
  });

  await test.step("main has the scenario's version and both files; the scenario is unchanged", async () => {
    expect(await proposal(page.request, proposalNumber)).toMatchObject({
      status: "merged",
      target: "main",
    });
    expect(await fileOn(page.request, "main", FILE)).toBe(SCENARIO_TEXT);
    expect(await fileOn(page.request, "main", MAIN_FILE)).toBe(MAIN_FILE_TEXT);
    expect(await fileOn(page.request, "main", SCENARIO_FILE)).toBe(SCENARIO_FILE_TEXT);
    expect(await headOf(page.request, SCENARIO.ref)).toBe(headAfter);
  });

  await test.step("the audit log: one merge into main of this proposal, by the expert", async () => {
    await asAdmin(playwright, async (admin) => {
      const merges = (await auditFor(admin, { runId: id, origin: "merge" })).filter(
        (event) => event.type === "ref-update" && event.ref === "main",
      );
      expect(merges).toEqual([
        expect.objectContaining({
          new: expect.stringMatching(/^[0-9a-f]{40}$/),
          actor: expect.objectContaining({ displayName: OIDC_USERS.expert.name }),
          proposal: expect.objectContaining({ number: proposalNumber }),
        }),
      ]);
    });
  });
});

test("the scenario's note: in main übernommen, and Archivieren archives the scenario", async ({
  page,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const note = scenarioNote(page, t("scenarios.proposalNote.merged", { number: proposalNumber }));

  await test.step("Mit Vorschlag #n in main übernommen, with Archivieren", async () => {
    await expect(note).toBeVisible();
    await expect(
      scenarioNote(page, t("scenarios.proposalNote.open", { number: proposalNumber })),
    ).toHaveCount(0);
  });

  await test.step("Archivieren: nothing blocks it; the page switches to main", async () => {
    await note
      .getByRole("button", { name: t("scenarios.proposalNote.archive"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: t("scenarios.archive.title"), exact: true });
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole("button", {
      name: t("scenarios.archive.confirm"),
      exact: true,
    });
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/r\/main\/landscape$/);
    expect((await refs(page.request)).map((ref) => ref.name)).not.toContain(SCENARIO.ref);
  });
});
