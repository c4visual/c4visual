// The review of a process against the Docker stack: its status (ADR-0046) and a comment on a step
// (ADR-0044). The local admin adds a run-unique process to Vertrieb. The Vertrieb keyuser sets
// its status to „In Abstimmung“ on the process page: the one direct commit to `main` below an
// Expert, named with the keyuser in the „Statusverlauf“ and the audit log. The keyuser then comments
// on a step, and the OIDC `expert` finds the comment on the process, answers it and sets it to
// „erledigt“. `main` holds exactly one commit more: comments are app data and write none. The
// local admin deletes the comment and restores Vertrieb's file afterwards, so a kept stack looks
// as before.
import { mkdirSync } from "node:fs";
import { AuditEventsResponse } from "@c4visual/api-contract";
import type { Page } from "@playwright/test";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, createToken, GIT_URL, git, runId, workspace } from "../support/writes";

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const id = runId();
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const PROCESS = { id: `pruefung_${id}`, name: `Prüfprozess ${id}` } as const;
const STEP = { id: "erledigen", name: "Erledigen" } as const;
const DECLARATION = [
  `  process ${PROCESS.id} "${PROCESS.name}" {`,
  "    category support",
  `    step ${STEP.id} "${STEP.name}"`,
  "  }",
  "",
].join("\n");
const COMMENT = `Wer erledigt das im Urlaub? ${id}`;
const REPLY = `Die Vertretung, steht jetzt im Handbuch. ${id}`;
const IN_REVIEW = t("review_status.in_review", { ns: "enums" });

/** Vertrieb's file before the run: what the clean-up restores. */
let before = "";
/** `main` with the process, before the keyuser's status. */
let base = "";

/** Saves Vertrieb's file on `main` as the local admin; the new commit. */
async function saveVertrieb(
  playwright: Parameters<typeof asAdmin>[0],
  content: (file: string) => string,
  message: string,
): Promise<string> {
  return asAdmin(playwright, async (admin) => {
    const main = await workspace(admin, "main");
    const next = content(main.file(VERTRIEB_FILE));
    if (next === main.file(VERTRIEB_FILE)) return main.commit;
    const response = await admin.post("/api/v1/refs/main/commits", {
      data: {
        expectedParent: main.commit,
        changes: { upsert: [{ path: VERTRIEB_FILE, content: next }], delete: [] },
        message: `E2E ${id}: ${message}`,
        origin: "editor",
      },
    });
    expect(response.status(), await response.text()).toBe(201);
    return (await workspace(admin, "main")).commit;
  });
}

test.beforeAll(async ({ playwright }) => {
  base = await saveVertrieb(
    playwright,
    (file) => {
      before = file;
      const end = file.lastIndexOf("}");
      return `${file.slice(0, end)}\n${DECLARATION}${file.slice(end)}`;
    },
    "Prüfprozess anlegen",
  );
});

test.afterAll(async ({ playwright }) => {
  await asAdmin(playwright, async (admin) => {
    const answer = await admin.get("/api/v1/process-comments", {
      params: { process: `process:${PROCESS.id}` },
    });
    expect(answer.status(), await answer.text()).toBe(200);
    const { comments } = (await answer.json()) as { comments: { id: string }[] };
    for (const comment of comments) {
      const deleted = await admin.delete(`/api/v1/process-comments/${comment.id}`);
      expect(deleted.ok(), await deleted.text()).toBe(true);
    }
  });
  if (before !== "") await saveVertrieb(playwright, () => before, "aufräumen");
});

/** The status chip of the process page, by the status it names. */
function chip(page: Page, status: string) {
  return page.getByRole("button", {
    name: t("explore.reviewStatus.change", { status }),
    exact: true,
  });
}

function comments(page: Page) {
  return page.getByRole("region", { name: t("explore.rail.title"), exact: true });
}

test("the department's keyuser sets the status with one commit of its own and comments on a step", async ({
  page,
  playwright,
}) => {
  await signIn(page, "keyuser-vertrieb", `/r/main/process/${PROCESS.id}?step=${STEP.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(PROCESS.name);

  await test.step("„Status setzen“ › „In Abstimmung“ commits to main", async () => {
    await chip(page, t("explore.reviewStatus.none")).click();
    await page.getByRole("menuitemradio", { name: IN_REVIEW, exact: true }).click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: t("explore.reviewStatus.set", { status: IN_REVIEW }) }),
    ).toBeVisible();
    await expect(chip(page, IN_REVIEW)).toBeVisible();
    const history = page.getByRole("region", {
      name: t("explore.reviewStatus.history.title"),
      exact: true,
    });
    await expect(history.getByRole("listitem")).toHaveCount(1);
    await expect(history.getByRole("listitem")).toContainText(OIDC_USERS["keyuser-vertrieb"].name);
    await expect(history.getByRole("listitem")).toContainText(
      t("explore.reviewStatus.history.change", {
        old: t("explore.reviewStatus.none"),
        new: IN_REVIEW,
      }),
    );
  });

  await test.step("„Kommentar zum Schritt“ saves a comment on the step", async () => {
    const button = page.getByRole("button", {
      name: t("explore.comments.stepButton"),
      exact: true,
    });
    await button.click();
    const entry = page.locator(`[data-step-comments="${STEP.id}"]`);
    await entry
      .getByRole("textbox", {
        name: t("explore.comments.entry.labelStep", { step: STEP.name }),
        exact: true,
      })
      .fill(COMMENT);
    await entry
      .getByRole("button", { name: t("explore.comments.entry.submit"), exact: true })
      .click();
    await expect(entry.getByText(t("explore.comments.entry.sent"), { exact: true })).toBeVisible();
    await expect(
      entry.getByText(t("explore.comments.openCount", { count: 1 }), { exact: true }),
    ).toBeVisible();
  });

  await test.step("the status is one audit event of the keyuser", async () => {
    const events = await asAdmin(playwright, async (admin) => {
      const response = await admin.get("/api/v1/admin/audit", {
        params: { kind: "review-status" },
      });
      expect(response.status(), await response.text()).toBe(200);
      return AuditEventsResponse.parse(await response.json()).events;
    });
    expect(
      events
        .filter((event) => event.reviewStatus?.process === `process:${PROCESS.id}`)
        .map(({ type, ref, actor, reviewStatus }) => [
          type,
          ref,
          actor?.displayName,
          reviewStatus?.old,
          reviewStatus?.new,
          reviewStatus?.role,
        ]),
    ).toEqual([
      [
        "process-review-status",
        "main",
        OIDC_USERS["keyuser-vertrieb"].name,
        null,
        "in_review",
        "keyuser",
      ],
    ]);
  });
});

test("the expert answers the comment and sets it to done; main has one commit more", async ({
  page,
  playwright,
}) => {
  await signIn(page, "expert", `/r/main/process/${PROCESS.id}`);
  await comments(page)
    .getByRole("button", {
      name: [
        t("explore.rail.expand"),
        t("bpmn.comments", { count: 1 }),
        t("bpmn.documents", { count: 0 }),
      ].join(", "),
      exact: true,
    })
    .click();
  const thread = comments(page).getByRole("article").filter({ hasText: COMMENT });
  await expect(thread).toContainText(OIDC_USERS["keyuser-vertrieb"].name);
  await expect(
    thread.getByRole("button", {
      name: t("explore.comments.onStep", { step: STEP.name }),
      exact: true,
    }),
  ).toBeVisible();

  await thread.getByRole("button", { name: t("explore.comments.reply.open"), exact: true }).click();
  await thread
    .getByRole("textbox", { name: t("explore.comments.reply.label"), exact: true })
    .fill(REPLY);
  await thread
    .getByRole("button", { name: t("explore.comments.reply.submit"), exact: true })
    .click();
  await expect(
    thread.getByRole("list", { name: t("explore.comments.replies"), exact: true }),
  ).toContainText(REPLY);

  await thread
    .getByRole("combobox", { name: t("explore.comments.stateLabel"), exact: true })
    .selectOption("done");
  // „Offene“ no longer lists it; „Alle“ shows who resolved it.
  await expect(
    comments(page).getByText(t("explore.comments.emptyOpen"), { exact: true }),
  ).toBeVisible();
  await comments(page)
    .getByRole("button", { name: t("explore.comments.show.all"), exact: true })
    .click();
  await expect(thread).toHaveAttribute("data-state", "done");
  await expect(thread).toContainText(
    t("explore.comments.stateChanged", {
      state: t("views.table.processComments.state.done"),
      name: OIDC_USERS.expert.name,
    }),
  );

  await test.step("main: the one status commit, by the keyuser, in the process alone", async () => {
    const main = await workspace(page.request, "main");
    expect(main.file(VERTRIEB_FILE)).toContain(
      `    category support\n    properties {\n      review_status "in_review"\n    }\n`,
    );
    const { token } = await asAdmin(playwright, (admin) =>
      createToken(admin, ["read"], { runId: id }),
    );
    const cwd = test.info().outputPath("clone");
    mkdirSync(cwd, { recursive: true });
    await git(["clone", "--quiet", "--bare", GIT_URL, "."], { cwd, token });
    const log = await git(["log", "--format=%H %an", `${base}..main`], { cwd });
    expect(log.stdout.trim().split("\n")).toEqual([
      `${main.commit} ${OIDC_USERS["keyuser-vertrieb"].name}`,
    ]);
  });
});
