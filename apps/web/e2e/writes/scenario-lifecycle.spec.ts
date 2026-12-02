// The scenario and snapshot lifecycle against the Docker stack (the
// end-to-end part; the rest is in the server and views tests; ADR-0004, ADR-0008, ADR-0021,
// ADR-0023: the scenario compares from its fork point). The OIDC `expert` snapshots `main` from
// the ref switcher and creates a scenario from
// that snapshot ("Szenario daraus anlegen"), both audited with the origin `ref`. On the scenario
// the expert records a local tool of Vertrieb with the guided form and saves it: one commit on the
// scenario (origin `form`), main unchanged. The `keyuser-vertrieb` sees no create or archive
// action in the switcher (and gets 403 from the routes), and proposes a second tool into the
// scenario. While that proposal is open, archiving the scenario is refused (the dialog names it,
// the route answers `proposal_open`); the expert merges it into the scenario. On the scenario's
// landscape "Änderungen zeigen" marks both tools as added, and the chip's count is the
// `ModelDiff` count of `GET /api/v1/compare` from the fork point, as the side list's. The expert
// then snapshots the scenario: listed with author and note, its model has both tools, and it
// opens read-only (the editor's note, no edit panel on Mein Bereich, a commit onto it refused).
// Last the expert archives the scenario, now without an open proposal: it leaves the ref list.
// Serial: each test goes on from the state the one before left. Everything is named after one
// `runId()`; main is never written. Snapshots cannot be deleted (ADR-0004), so a kept stack keeps
// the run's two; afterwards the local admin declines the proposal if it is still open and archives
// the scenario if it is still listed.
import type {
  CompareResponse,
  ElementResponse,
  ProposalDetail,
  RefInfo,
  RefsResponse,
} from "@c4visual/api-contract";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { OIDC_USERS, type OidcUsername, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, auditFor, confirmMerge, runId, workspace } from "../support/writes";

// The expert and the keyuser sign in through the IdP; the local admin's state only cleans up.
test.use({ storageState: { cookies: [], origins: [] } });
// Each test needs what the one before created; after a failure the rest is skipped.
test.describe.configure({ mode: "serial" });

const id = runId();
/** The run's part of every ref name: the slug of a name with the run id (`e2e-3f9a0c1d2b`). */
const SLUG_TOKEN = id.replace(/_/g, "-");

/** The snapshot of main, the scenario created from it and the snapshot of the scenario. */
const MAIN_SNAPSHOT = { name: `Ist ${id}`, ref: `snapshot/ist-${SLUG_TOKEN}` } as const;
const SCENARIO = {
  name: `Soll ${id}`,
  slug: `soll-${SLUG_TOKEN}`,
  ref: `scenario/soll-${SLUG_TOKEN}`,
} as const;
const SCENARIO_SNAPSHOT = {
  name: `Soll fertig ${id}`,
  ref: `snapshot/soll-fertig-${SLUG_TOKEN}`,
} as const;
const MAIN_NOTE = `E2E ${id}: Ist-Stand vor dem Szenario`;
const SCENARIO_NOTE = `E2E ${id}: Soll-Stand nach dem Vorschlag`;

const DEPARTMENT = { key: "org:vertrieb", name: "Vertrieb" } as const;
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
/** The role that uses both tools ("Wer nutzt es?"). */
const ROLE = "role:vertrieb.aussendienst";

/** The expert's tool, with the id the expert types. */
const EXPERT_TOOL = {
  name: `Planung ${id}`,
  id: `planung_${id}`,
  key: `element:vertrieb.planung_${id}`,
} as const;
/** The keyuser's tool: the form derives its id from the name (`suggestId`). */
const KEYUSER_TOOL = {
  name: `Angebot ${id}`,
  id: `angebot_${id}`,
  key: `element:vertrieb.angebot_${id}`,
} as const;
const TITLE = `Vertrieb: Angebot ${id} im Szenario`;

/** A React Flow node by its view-graph id (the element key for element nodes). */
const NODE = (key: string) => `.react-flow__node[data-id="${key}"]`;

/** The commit of the snapshot of main: the scenario's start and its fork point. */
let forkCommit = "";
/** The scenario's head after the expert's form edit. */
let editCommit = "";
/** The number of the keyuser's proposal, set by the test that sends it. */
let proposalNumber = 0;

/** `ref` as the router writes it in a path (`scenario%2Fsoll-…`). */
function inPath(ref: string): string {
  return encodeURIComponent(ref);
}

/**
 * Signs `username` in on main's landscape, then opens `path`: the sign-in returns to a path
 * without an encoded ref, so the ref's `%2F` never travels through the IdP's redirect.
 */
async function openAs(page: Page, username: OidcUsername, path: string): Promise<void> {
  await signIn(page, username);
  await page.goto(path);
}

/** `text` as a literal in a regular expression. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A UI text without its markup (`<b>`, `<ref>`, `<name>`), as the page draws it. */
function plain(text: string): string {
  return text.replace(/<\/?[a-z]+>/g, "");
}

/** A tool as a change list names it: by its name, or in Expert mode by its DSL path. */
function named(tool: { readonly name: string; readonly id: string }): RegExp {
  return new RegExp(`${literal(tool.name)}|${literal(`vertrieb.${tool.id}`)}`);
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

function proposal(request: APIRequestContext, number: number): Promise<ProposalDetail> {
  return getJson<ProposalDetail>(request, `/api/v1/proposals/${number}`);
}

/** The file of `ref` at `path`, or `undefined`. */
async function fileOn(
  request: APIRequestContext,
  ref: string,
  path: string,
): Promise<string | undefined> {
  return (await workspace(request, ref)).files.get(path);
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

/** Opens the switcher's popover ("Stand wählen") from the trigger of `ref`. */
async function openSwitcher(page: Page, ref: string, kind: string): Promise<Locator> {
  await switcherTrigger(page, ref, kind).click();
  const switcher = page.getByRole("dialog", { name: t("scenarios.switcher.label"), exact: true });
  await expect(switcher).toBeVisible();
  return switcher;
}

/**
 * A row of the switcher by its ref name (`data-ref`); a snapshot row holds its date,
 * author, note and buttons.
 */
function switcherRow(switcher: Locator, ref: string): Locator {
  return switcher.locator(`[data-ref=${JSON.stringify(ref)}]`);
}

function editPanel(page: Page): Locator {
  return page.getByRole("region", { name: t("edit.panel.title"), exact: true });
}

/** The header's "Änderung vorschlagen": the panel at the top of the rail. */
async function openEditPanel(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: t("edit.panel.open"), exact: true }).click();
  const panel = editPanel(page);
  await expect(panel).toBeVisible();
  return panel;
}

/** Fills "Wir nutzen ein Werkzeug, das fehlt" (open when the panel starts) with `tool`. */
async function fillLocalTool(
  panel: Locator,
  tool: { readonly name: string; readonly id: string },
  options: { readonly typeId: boolean },
): Promise<void> {
  await expect(
    panel.getByRole("radio", { name: t("edit.forms.localTool.label"), exact: true }),
  ).toBeChecked();
  await panel
    .getByRole("textbox", { name: t("edit.forms.localTool.name"), exact: true })
    .fill(tool.name);
  const idField = panel.getByRole("textbox", { name: t("edit.forms.localTool.id"), exact: true });
  if (options.typeId) {
    await idField.fill(tool.id);
  } else {
    // Key-Users never see the id.
    await expect(idField).toHaveCount(0);
  }
  await panel
    .getByRole("combobox", { name: t("edit.forms.localTool.kind"), exact: true })
    .selectOption("spreadsheet");
  await panel
    .getByRole("combobox", { name: t("edit.forms.localTool.user"), exact: true })
    .selectOption(ROLE);
  await expect(
    panel.getByRole("region", { name: t("edit.preview.changes"), exact: true }),
  ).toContainText(named(tool));
  await expect(panel.getByText(t("edit.preview.noNewErrors"), { exact: true })).toBeVisible();
}

// The proposal is declined if it is still open, and the scenario archived if it is still listed:
// main and the ref list look as before, but for the run's two snapshots, which stay (ADR-0004).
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
      if ((await refInfo(admin, SCENARIO.ref)) !== undefined) {
        const archived = await admin.post(`/api/v1/scenarios/${SCENARIO.slug}/archive`);
        expect(archived.status(), await archived.text()).toBe(200);
      }
    }
  });
});

test("an expert snapshots main and creates a scenario from that snapshot", async ({
  page,
  playwright,
}) => {
  await signIn(page, "expert", "/r/main/landscape");
  const mainHead = (await refInfo(page.request, "main"))?.commit;
  if (mainHead === undefined) throw new Error("main is not in the ref list");

  await test.step("Snapshot anlegen on main: the final name, the note; it opens", async () => {
    const switcher = await openSwitcher(page, "main", t("ref.asIs"));
    await switcher
      .getByRole("button", { name: t("scenarios.switcher.createSnapshot"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: t("scenarios.snapshot.title"), exact: true });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(plain(t("scenarios.snapshot.permanent", { ref: "main" })), { exact: true }),
    ).toBeVisible();
    await dialog
      .getByRole("textbox", { name: t("scenarios.create.name"), exact: true })
      .fill(MAIN_SNAPSHOT.name);
    await expect(
      dialog.getByText(plain(t("scenarios.create.finalName", { name: MAIN_SNAPSHOT.ref })), {
        exact: true,
      }),
    ).toBeVisible();
    await dialog
      .getByRole("textbox", { name: t("scenarios.snapshot.note"), exact: true })
      .fill(MAIN_NOTE);
    await dialog.getByRole("button", { name: t("scenarios.create.create"), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/r/${literal(inPath(MAIN_SNAPSHOT.ref))}/landscape$`));
    await expect(switcherTrigger(page, MAIN_SNAPSHOT.ref, t("ref.snapshot"))).toBeVisible();
    expect(await refInfo(page.request, MAIN_SNAPSHOT.ref)).toMatchObject({
      kind: "snapshot",
      commit: mainHead,
      snapshot: { createdBy: OIDC_USERS.expert.name, note: MAIN_NOTE },
    });
    forkCommit = mainHead;
  });

  await test.step("Szenario daraus anlegen: the snapshot preselected; the scenario opens", async () => {
    const switcher = await openSwitcher(page, MAIN_SNAPSHOT.ref, t("ref.snapshot"));
    const row = switcherRow(switcher, MAIN_SNAPSHOT.ref);
    await expect(row).toContainText(OIDC_USERS.expert.name);
    await expect(row).toContainText(MAIN_NOTE);
    await row
      .getByRole("button", { name: t("scenarios.switcher.fromSnapshot"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: t("scenarios.scenario.title"), exact: true });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("radio", { name: t("scenarios.scenario.fromSnapshot"), exact: true }),
    ).toBeChecked();
    await expect(
      dialog.getByRole("combobox", { name: t("scenarios.scenario.snapshot"), exact: true }),
    ).toHaveValue(MAIN_SNAPSHOT.ref);
    await dialog
      .getByRole("textbox", { name: t("scenarios.create.name"), exact: true })
      .fill(SCENARIO.name);
    await expect(
      dialog.getByText(plain(t("scenarios.create.finalName", { name: SCENARIO.ref })), {
        exact: true,
      }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: t("scenarios.create.create"), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/r/${literal(inPath(SCENARIO.ref))}/landscape$`));
    await expect(switcherTrigger(page, SCENARIO.ref, t("ref.toBe"))).toBeVisible();
    expect(await refInfo(page.request, SCENARIO.ref)).toMatchObject({
      kind: "scenario",
      commit: forkCommit,
    });
  });

  await test.step("the audit log: both creations with the origin ref, by the expert", async () => {
    await asAdmin(playwright, async (admin) => {
      const expert = expect.objectContaining({ displayName: OIDC_USERS.expert.name });
      expect(await auditFor(admin, { runId: SLUG_TOKEN, origin: "ref" })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "ref-update",
            ref: MAIN_SNAPSHOT.ref,
            old: null,
            actor: expert,
          }),
          expect.objectContaining({
            type: "ref-update",
            ref: SCENARIO.ref,
            old: null,
            new: forkCommit,
            actor: expert,
          }),
        ]),
      );
    });
  });
});

test("the expert edits the scenario with a guided form: one commit, main unchanged", async ({
  page,
  playwright,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/my-area?department=${DEPARTMENT.key}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(DEPARTMENT.name);
  const panel = await openEditPanel(page);

  await test.step("Wir nutzen ein Werkzeug, das fehlt, with its id; Speichern", async () => {
    await fillLocalTool(panel, EXPERT_TOOL, { typeId: true });
    const save = panel.getByRole("button", { name: t("edit.submit.commit"), exact: true });
    await expect(save).toBeEnabled();
    await save.click();
    const sent = panel.getByRole("status").filter({ hasText: t("edit.sent.committed") });
    await expect(sent).toBeVisible();
    const head = (await refInfo(page.request, SCENARIO.ref))?.commit;
    if (head === undefined) throw new Error(`${SCENARIO.ref} is not in the ref list`);
    expect(head).not.toBe(forkCommit);
    editCommit = head;
    await expect(sent).toContainText(
      t("edit.sent.committedDescription", { ref: SCENARIO.ref, commit: head.slice(0, 7) }),
    );
  });

  await test.step("the scenario has the tool, main does not; the fork point stays", async () => {
    expect(await fileOn(page.request, SCENARIO.ref, VERTRIEB_FILE)).toContain(
      `local system ${EXPERT_TOOL.id} "${EXPERT_TOOL.name}"`,
    );
    expect(await fileOn(page.request, "main", VERTRIEB_FILE)).not.toContain(id);
    const compared = await compareScenario(page.request);
    expect(compared).toMatchObject({
      mode: "fork",
      mergeBase: forkCommit,
      from: forkCommit,
      head: { ref: SCENARIO.ref, commit: editCommit },
    });
    expect(compared.diff.added.map((entry) => entry.key)).toEqual([EXPERT_TOOL.key]);
  });

  await test.step("the audit log: one form commit on the scenario, from the fork point", async () => {
    await asAdmin(playwright, async (admin) => {
      const updates = (await auditFor(admin, { runId: SLUG_TOKEN, origin: "form" })).filter(
        (event) => event.type === "ref-update" && event.ref === SCENARIO.ref,
      );
      expect(updates).toEqual([
        expect.objectContaining({
          old: forkCommit,
          new: editCommit,
          actor: expect.objectContaining({ displayName: OIDC_USERS.expert.name }),
          paths: [VERTRIEB_FILE],
        }),
      ]);
    });
  });
});

test("a Vertrieb keyuser sees no create action and proposes a tool into the scenario", async ({
  page,
}) => {
  await openAs(page, "keyuser-vertrieb", `/r/${inPath(SCENARIO.ref)}/my-area`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(DEPARTMENT.name);

  await test.step("the switcher: only Vergleichen, no create or archive action", async () => {
    const switcher = await openSwitcher(page, SCENARIO.ref, t("ref.toBe"));
    const snapshot = switcherRow(switcher, MAIN_SNAPSHOT.ref);
    await expect(
      snapshot.getByRole("button", { name: t("scenarios.switcher.compare"), exact: true }),
    ).toBeVisible();
    for (const action of [
      t("scenarios.switcher.createScenario"),
      t("scenarios.switcher.createSnapshot"),
      t("scenarios.switcher.fromSnapshot"),
      t("scenarios.switcher.archive"),
    ]) {
      await expect(switcher.getByRole("button", { name: action, exact: true })).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    await expect(switcher).toBeHidden();
    // The server refuses them anyway (ADR-0008).
    const scenario = await page.request.post("/api/v1/scenarios", {
      data: { name: `keyuser-${SLUG_TOKEN}`, from: "main" },
    });
    expect(scenario.status(), await scenario.text()).toBe(403);
    const snapshotted = await page.request.post("/api/v1/snapshots", {
      data: { name: `keyuser-${SLUG_TOKEN}`, ref: SCENARIO.ref },
    });
    expect(snapshotted.status(), await snapshotted.text()).toBe(403);
    const archived = await page.request.post(`/api/v1/scenarios/${SCENARIO.slug}/archive`);
    expect(archived.status(), await archived.text()).toBe(403);
  });

  await test.step("the form on the scenario: Vorschlag senden into the scenario", async () => {
    const panel = await openEditPanel(page);
    await fillLocalTool(panel, KEYUSER_TOOL, { typeId: false });
    await panel.getByRole("textbox", { name: t("edit.proposal.title"), exact: true }).fill(TITLE);
    const send = panel.getByRole("button", { name: t("edit.submit.propose"), exact: true });
    await expect(send).toBeEnabled();
    await send.click();
    const sent = panel.getByRole("status").filter({ hasText: t("edit.sent.proposal") });
    await expect(sent).toBeVisible();
    const href =
      (await panel
        .getByRole("link", { name: t("edit.panel.openProposal"), exact: true })
        .getAttribute("href")) ?? "";
    const match = new RegExp(`/r/${literal(inPath(SCENARIO.ref))}/review/proposals/(\\d+)$`).exec(
      href,
    );
    if (match?.[1] === undefined) throw new Error(`"Vorschlag öffnen" leads to ${href}`);
    proposalNumber = Number(match[1]);
    await expect(sent).toContainText(
      t("edit.sent.proposalDescription", {
        number: proposalNumber,
        title: TITLE,
        ref: SCENARIO.ref,
      }),
    );
  });

  await test.step("the proposal targets the scenario; the scenario is unchanged", async () => {
    const detail = await proposal(page.request, proposalNumber);
    expect(detail).toMatchObject({
      number: proposalNumber,
      ref: `proposal/${proposalNumber}`,
      title: TITLE,
      status: "open",
      origin: "form",
      target: SCENARIO.ref,
      departments: [DEPARTMENT.key],
    });
    expect(await fileOn(page.request, detail.ref, VERTRIEB_FILE)).toContain(
      `local system ${KEYUSER_TOOL.id} "${KEYUSER_TOOL.name}"`,
    );
    expect(await fileOn(page.request, SCENARIO.ref, VERTRIEB_FILE)).not.toContain(KEYUSER_TOOL.id);
    expect((await refInfo(page.request, SCENARIO.ref))?.commit).toBe(editCommit);
  });
});

test("archiving is refused while the proposal is open; the expert merges it into the scenario", async ({
  page,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);

  await test.step("Archivieren: the open proposal named, the button disabled, 409 proposal_open", async () => {
    const switcher = await openSwitcher(page, SCENARIO.ref, t("ref.toBe"));
    await switcherRow(switcher, SCENARIO.ref)
      .getByRole("button", { name: t("scenarios.switcher.archive"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: t("scenarios.archive.title"), exact: true });
    await expect(dialog).toBeVisible();
    const blocking = t("scenarios.archive.proposal", { number: proposalNumber, title: TITLE });
    await expect(dialog.getByRole("note")).toContainText(
      plain(t("scenarios.archive.blocked", { count: 1, proposals: blocking })),
    );
    await expect(
      dialog.getByRole("link", { name: t("scenarios.archive.openProposal"), exact: true }),
    ).toHaveAttribute("href", `/r/${inPath(SCENARIO.ref)}/review/proposals/${proposalNumber}`);
    await expect(
      dialog.getByRole("button", { name: t("scenarios.archive.confirm"), exact: true }),
    ).toBeDisabled();
    await expect(
      dialog.getByText(t("scenarios.archive.reason", { count: 1, numbers: `#${proposalNumber}` }), {
        exact: true,
      }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: t("scenarios.archive.cancel"), exact: true }).click();
    await expect(dialog).toBeHidden();

    const refused = await page.request.post(`/api/v1/scenarios/${SCENARIO.slug}/archive`);
    expect(refused.status(), await refused.text()).toBe(409);
    expect(await refused.json()).toMatchObject({
      code: "proposal_open",
      details: { ref: SCENARIO.ref, proposals: expect.arrayContaining([proposalNumber]) },
    });
    expect((await refInfo(page.request, SCENARIO.ref))?.commit).toBe(editCommit);
  });

  await test.step("Übernehmen on the review page: merged into the scenario", async () => {
    await page.goto(`/r/${inPath(SCENARIO.ref)}/review/proposals/${proposalNumber}`);
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
    await expect(
      page.getByRole("region", { name: t("proposals.review.changes.title"), exact: true }),
    ).toContainText(named(KEYUSER_TOOL));
    await confirmMerge(page);
    const merged = plain(
      t("proposals.review.closed.merged", { name: OIDC_USERS.expert.name, target: SCENARIO.ref }),
    );
    await expect(page.getByRole("status").filter({ hasText: merged })).toBeVisible();
    expect(await proposal(page.request, proposalNumber)).toMatchObject({
      status: "merged",
      target: SCENARIO.ref,
    });
    const scenario = await fileOn(page.request, SCENARIO.ref, VERTRIEB_FILE);
    expect(scenario).toContain(`local system ${EXPERT_TOOL.id} "${EXPERT_TOOL.name}"`);
    expect(scenario).toContain(`local system ${KEYUSER_TOOL.id} "${KEYUSER_TOOL.name}"`);
    expect(await fileOn(page.request, "main", VERTRIEB_FILE)).not.toContain(id);
  });
});

test("Änderungen zeigen marks both tools; the chip counts the ModelDiff from the fork point", async ({
  page,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const compared = await compareScenario(page.request);
  expect(compared.from).toBe(forkCommit);
  expect(compared.diff.added.map((entry) => entry.key).sort()).toEqual(
    [KEYUSER_TOOL.key, EXPERT_TOOL.key].sort(),
  );
  expect(compared.diff.removed).toEqual([]);
  const count = compared.changeCount;
  expect(count).toBe(
    compared.diff.added.length + compared.diff.removed.length + compared.diff.changed.length,
  );
  const diagram = page.getByRole("region", { name: t("explore.landscape.diagram") });
  const chip = page.getByRole("button", {
    name: t("scenarios.changes.chip", { kind: t("ref.scenario"), count, base: "main" }),
    exact: true,
  });

  await test.step("the chip: Szenario · N Änderungen gegenüber main; no marker yet", async () => {
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute("aria-expanded", "false");
    await expect(diagram.locator(NODE(EXPERT_TOOL.key))).toBeAttached();
    await expect(diagram.locator(NODE(KEYUSER_TOOL.key))).toBeAttached();
    await expect(diagram.locator("[data-change]")).toHaveCount(0);
  });

  await test.step("Änderungen zeigen: both tools marked as added, ERP not", async () => {
    const show = page.getByRole("button", { name: t("scenarios.changes.show"), exact: true });
    await expect(show).toHaveAttribute("aria-pressed", "false");
    await show.click();
    await expect(show).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/[?&]changes=true/);
    for (const tool of [EXPERT_TOOL, KEYUSER_TOOL]) {
      await expect(diagram.locator(`${NODE(tool.key)} [data-change="added"]`)).toHaveCount(1);
    }
    await expect(diagram.locator(`${NODE("element:erp")} [data-change]`)).toHaveCount(0);
  });

  await test.step("the chip opens the side list: the same count, both tools under Neu", async () => {
    await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    const list = page.locator("#comparison-changes");
    await expect(list).toBeVisible();
    await expect(list.getByRole("heading", { level: 2 })).toHaveText(t("scenarios.changes.title"));
    await expect(list.locator("h2 + span")).toHaveText(String(count));
    await expect(list).toContainText(t("scenarios.changes.fork"));
    // Expert mode reads the compared commits: from the fork point to the scenario's head.
    await expect(list).toContainText(forkCommit.slice(0, 7));
    await expect(list).toContainText(compared.head.commit.slice(0, 7));
    const added = list.locator('[data-changes="added"]');
    await expect(added).toContainText(`${t("scenarios.changes.added")} · 2`);
    // Expert mode names the elements by their DSL path.
    await expect(added).toContainText(`vertrieb.${EXPERT_TOOL.id}`);
    await expect(added).toContainText(`vertrieb.${KEYUSER_TOOL.id}`);
    await expect(list.locator('[data-changes="removed"]')).toHaveCount(0);
  });
});

test("the expert snapshots the scenario: listed with author and note, it opens read-only", async ({
  page,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const head = (await refInfo(page.request, SCENARIO.ref))?.commit;
  if (head === undefined) throw new Error(`${SCENARIO.ref} is not in the ref list`);

  await test.step("Snapshot anlegen on the scenario: it opens", async () => {
    const switcher = await openSwitcher(page, SCENARIO.ref, t("ref.toBe"));
    await switcher
      .getByRole("button", { name: t("scenarios.switcher.createSnapshot"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: t("scenarios.snapshot.title"), exact: true });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(plain(t("scenarios.snapshot.permanent", { ref: SCENARIO.ref })), {
        exact: true,
      }),
    ).toBeVisible();
    await dialog
      .getByRole("textbox", { name: t("scenarios.create.name"), exact: true })
      .fill(SCENARIO_SNAPSHOT.name);
    await expect(
      dialog.getByText(plain(t("scenarios.create.finalName", { name: SCENARIO_SNAPSHOT.ref })), {
        exact: true,
      }),
    ).toBeVisible();
    await dialog
      .getByRole("textbox", { name: t("scenarios.snapshot.note"), exact: true })
      .fill(SCENARIO_NOTE);
    await dialog.getByRole("button", { name: t("scenarios.create.create"), exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(
      new RegExp(`/r/${literal(inPath(SCENARIO_SNAPSHOT.ref))}/landscape$`),
    );
  });

  await test.step("listed with author and note, at the scenario's head with both tools", async () => {
    expect(await refInfo(page.request, SCENARIO_SNAPSHOT.ref)).toMatchObject({
      kind: "snapshot",
      commit: head,
      snapshot: { createdBy: OIDC_USERS.expert.name, note: SCENARIO_NOTE },
    });
    const switcher = await openSwitcher(page, SCENARIO_SNAPSHOT.ref, t("ref.snapshot"));
    const row = switcherRow(switcher, SCENARIO_SNAPSHOT.ref);
    await expect(
      row.getByRole("button", { name: `${SCENARIO_SNAPSHOT.ref} · ${t("ref.snapshot")}` }),
    ).toHaveAttribute("aria-current", "true");
    await expect(row).toContainText(OIDC_USERS.expert.name);
    await expect(row).toContainText(SCENARIO_NOTE);
    await page.keyboard.press("Escape");
    await expect(switcher).toBeHidden();
    for (const tool of [EXPERT_TOOL, KEYUSER_TOOL]) {
      const { element } = await getJson<ElementResponse>(
        page.request,
        `/api/v1/refs/${inPath(SCENARIO_SNAPSHOT.ref)}/elements/${encodeURIComponent(tool.key)}`,
      );
      expect(element).toMatchObject({ key: tool.key, name: tool.name });
    }
  });

  await test.step("read-only: the editor's note, no edit panel, a commit onto it refused", async () => {
    await page.goto(`/r/${inPath(SCENARIO_SNAPSHOT.ref)}/editor`);
    await expect(page.getByText(t("editor.readOnly.label"), { exact: true })).toBeVisible();
    await expect(
      page.getByText(plain(t("editor.readOnly.snapshot", { ref: SCENARIO_SNAPSHOT.ref })), {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: t("editor.save.action"), exact: true }),
    ).toHaveCount(0);

    await page.goto(`/r/${inPath(SCENARIO_SNAPSHOT.ref)}/my-area?department=${DEPARTMENT.key}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(DEPARTMENT.name);
    await expect(editPanel(page)).toHaveCount(0);

    const snapshot = await workspace(page, SCENARIO_SNAPSHOT.ref);
    const refused = await page.request.post(
      `/api/v1/refs/${inPath(SCENARIO_SNAPSHOT.ref)}/commits`,
      {
        data: {
          expectedParent: snapshot.commit,
          changes: {
            upsert: [{ path: `departments/vertrieb/${id}.c4v`, content: "" }],
            delete: [],
          },
          message: `E2E ${id}: darf nicht auf einen Snapshot`,
          origin: "editor",
        },
      },
    );
    // `:ref` of the route is a `WritableRef`: a snapshot is refused before anything is read.
    expect(refused.status(), await refused.text()).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "bad_request" });
    expect((await refInfo(page.request, SCENARIO_SNAPSHOT.ref))?.commit).toBe(head);
  });
});

test("without an open proposal the expert archives the scenario; it leaves the ref list", async ({
  page,
  playwright,
}) => {
  await openAs(page, "expert", `/r/${inPath(SCENARIO.ref)}/landscape`);
  const head = (await refInfo(page.request, SCENARIO.ref))?.commit;
  if (head === undefined) throw new Error(`${SCENARIO.ref} is not in the ref list`);

  await test.step("Archivieren: nothing blocks it; the page switches to main", async () => {
    const switcher = await openSwitcher(page, SCENARIO.ref, t("ref.toBe"));
    await switcherRow(switcher, SCENARIO.ref)
      .getByRole("button", { name: t("scenarios.switcher.archive"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: t("scenarios.archive.title"), exact: true });
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole("button", {
      name: t("scenarios.archive.confirm"),
      exact: true,
    });
    await expect(confirm).toBeEnabled();
    await expect(dialog.getByRole("note")).toHaveCount(0);
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/r\/main\/landscape$/);
  });

  await test.step("the ref list: the scenario is gone, both snapshots stay; audited", async () => {
    const names = (await refs(page.request)).map((ref) => ref.name);
    expect(names).not.toContain(SCENARIO.ref);
    expect(names).toEqual(expect.arrayContaining([MAIN_SNAPSHOT.ref, SCENARIO_SNAPSHOT.ref]));
    await asAdmin(playwright, async (admin) => {
      expect(await auditFor(admin, { runId: SLUG_TOKEN, origin: "ref" })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "ref-update",
            ref: SCENARIO.ref,
            old: head,
            new: null,
            actor: expect.objectContaining({ displayName: OIDC_USERS.expert.name }),
          }),
        ]),
      );
    });
  });
});
