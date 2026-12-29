// Git clone and push over smart HTTP (ADR-0024) against the Docker image, with the git of
// the machine that runs the suite (support/writes.ts `git`, the token as HTTP Basic password).
// An expert's commit token clones `main` and pushes a new department, which the landscape then
// shows; a push whose tip has an unknown reference is refused with C4V-REF-001; an expert's read
// token clones but cannot push, and a viewer's token cannot clone; a push to `proposal/<slug>`
// creates a proposal and prints the link to its review. Every department, branch and token is
// named after the test's run id, so a kept stack runs the spec again.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { APIRequestContext, Page, PlaywrightWorkerArgs } from "@playwright/test";
import { BASE_URL } from "../support/env";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t } from "../support/texts";
import { asAdmin, auditFor, createToken, GIT_URL, git, runId, workspace } from "../support/writes";

// Each test signs its own user in.
test.use({ storageState: { cookies: [], origins: [] } });

/** The `remote:` lines of git's stderr: what the server's hooks printed, padding trimmed. */
function remoteLines(stderr: string): string[] {
  return stderr
    .split(/\r?\n/)
    .filter((line) => line.startsWith("remote: "))
    .map((line) => line.slice("remote: ".length).trimEnd());
}

/** The file of department `id`: the folder name is the department id (C4V-FILE-001). */
function departmentFile(id: string): string {
  return `departments/${id}/${id}.c4v`;
}

/**
 * A department `id` with a role that uses the ERP of the catalog and a local Excel tool (shadow
 * IT, one new C4V-LOC-001 warning); `uses` lists what the role uses, so a test can add an unknown
 * reference there.
 */
function departmentSource(id: string, uses = "erp, werkzeug"): string {
  return `department ${id} "E2E ${id}" {
  description "Per git push angelegt (#356)"
  partOf geschaeftsfuehrung

  role sachbearbeitung "Sachbearbeitung" {
    count 2
    uses ${uses}
  }

  local system werkzeug "Werkzeug ${id}.xlsx" {
    description "Per git push angelegt (#356)"
    category spreadsheet
  }
}
`;
}

/** 1-based `line:column` of the first occurrence of `needle` in `text`. */
function locate(text: string, needle: string): string {
  const lines = text.split("\n");
  const index = lines.findIndex((line) => line.includes(needle));
  if (index < 0) throw new Error(`the text has no ${needle}`);
  return `${index + 1}:${(lines[index] ?? "").indexOf(needle) + 1}`;
}

/** The commit `main` points to on the server (the read routes of the signed-in `page`). */
async function mainCommit(page: Page): Promise<string> {
  return (await workspace(page, "main")).commit;
}

/** Clones `main` into a fresh folder of the test's output and returns the work tree. */
async function cloneMain(token: string, name = "clone"): Promise<string> {
  const parent = test.info().outputPath(name);
  mkdirSync(parent, { recursive: true });
  await git(["clone", "--quiet", GIT_URL, "repo"], { cwd: parent, token });
  return path.join(parent, "repo");
}

/** Writes `files` into the work tree `cwd` and commits them with `message`; the commit id. */
async function commitFiles(
  cwd: string,
  files: Readonly<Record<string, string>>,
  message: string,
): Promise<string> {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  }
  await git(["add", "--", ...Object.keys(files)], { cwd });
  await git(["commit", "--quiet", "-m", message], { cwd });
  return (await git(["rev-parse", "HEAD"], { cwd })).stdout.trim();
}

/** `git ls-remote` of one branch as `token` sees it: its commit, or `null` if it does not exist. */
async function remoteHead(cwd: string, token: string, branch: string): Promise<string | null> {
  const { stdout } = await git(["ls-remote", GIT_URL, `refs/heads/${branch}`], { cwd, token });
  return stdout.split(/\s/)[0] || null;
}

/** A request context that sends only `Authorization: Basic` with `token`, as git does. */
function basicRequest(
  playwright: PlaywrightWorkerArgs["playwright"],
  token: string,
): Promise<APIRequestContext> {
  return playwright.request.newContext({
    baseURL: BASE_URL,
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: {
      authorization: `Basic ${Buffer.from(`e2e:${token}`).toString("base64")}`,
    },
  });
}

/** The landscape region of the page. */
function landscape(page: Page) {
  return page.getByRole("region", { name: t("explore.landscape.diagram") });
}

test("an expert's commit token clones main and pushes a new department; the landscape shows it", async ({
  page,
  playwright,
}) => {
  const id = runId();
  const file = departmentFile(id);
  await signIn(page, "expert", "/r/main/landscape");
  const { token } = await createToken(page.request, ["read", "propose", "commit"], { runId: id });

  const repo = await cloneMain(token);
  const before = await mainCommit(page);
  expect((await git(["rev-parse", "HEAD"], { cwd: repo, token })).stdout.trim()).toBe(before);
  expect((await git(["branch", "--show-current"], { cwd: repo })).stdout).toBe("main\n");

  const pushed = await commitFiles(
    repo,
    { [file]: departmentSource(id) },
    `E2E ${id}: neue Abteilung`,
  );
  const run = await git(["push", "origin", "main"], { cwd: repo, token });
  // The summary of the gated change: one file; the department, its role and its local system
  // added; the local system's C4V-LOC-001 is the one new warning. Then the link to `main`.
  expect(remoteLines(run.stderr)).toEqual([
    t("gitPush.accepted"),
    t("gitPush.summary", {
      ref: "main",
      files: 1,
      added: 3,
      changed: 0,
      removed: 0,
      resolved: 0,
      warnings: 1,
    }),
    t("gitPush.link", { url: `${BASE_URL}/r/main` }),
  ]);
  expect(await mainCommit(page)).toBe(pushed);
  expect(await remoteHead(repo, token, "main")).toBe(pushed);

  await test.step("the landscape shows the department with its local system", async () => {
    const focus = encodeURIComponent(`org:${id}`);
    await page.goto(`/r/main/landscape?level=L1&focus=${focus}`);
    const diagram = landscape(page);
    const group = diagram.locator(`.react-flow__node[data-id="group:org:${id}"]`);
    await expect(group).toBeVisible();
    await expect(group).toContainText(`E2E ${id}`);
    await expect(
      diagram.locator(`.react-flow__node[data-id="element:${id}.werkzeug"]`),
    ).toBeVisible();
  });

  await test.step("the audit log has the push as a ref update of main over git", async () => {
    const events = await asAdmin(playwright, (admin) =>
      auditFor(admin, { runId: id, origin: "git" }),
    );
    expect(events).toEqual([
      expect.objectContaining({
        type: "ref-update",
        origin: "git",
        transport: "git",
        actor: expect.objectContaining({ displayName: OIDC_USERS.expert.name }),
        token: expect.objectContaining({ name: `e2e ${id}` }),
        ref: "main",
        old: before,
        new: pushed,
        paths: [file],
      }),
    ]);
  });
});

test("a push whose tip has an unknown reference is refused with C4V-REF-001; main stays", async ({
  page,
  playwright,
}) => {
  const id = runId();
  const file = departmentFile(id);
  const missing = `${id}_fehlt`;
  const source = departmentSource(id, `erp, werkzeug, ${missing}`);
  await signIn(page, "expert", "/r/main/landscape");
  const { token } = await createToken(page.request, ["read", "propose", "commit"], { runId: id });

  const repo = await cloneMain(token);
  const before = await mainCommit(page);
  await commitFiles(repo, { [file]: source }, `E2E ${id}: unbekannter Verweis`);
  const run = await git(["push", "origin", "main"], { cwd: repo, token, allowFailure: true });
  expect(run.code, run.stderr).not.toBe(0);
  // The refusal names the ref, the rule and the introduced error with its place, code and
  // message (packages/i18n), then the hint to validate in the clone. The message carries the
  // did-you-mean hint (packages/diagnostic-text): the department's own local system
  // `<id>.werkzeug` is 8 edits from `<id>_fehlt`, within the 40 % limit of
  // packages/dsl/src/suggestions.ts, for every run id.
  expect(remoteLines(run.stderr)).toEqual([
    t("gitPush.refused"),
    t("gitPush.refusal", {
      ref: "refs/heads/main",
      text: t("gitPush.compileErrors", { count: 1 }),
      rule: "compile-errors",
    }),
    t("gitPush.compileError", {
      location: `${file}:${locate(source, missing)}`,
      code: "C4V-REF-001",
      message: `${t("C4V-REF-001", { ns: "diagnostics", reference: missing })} ${t(
        "diagnostics.didYouMean",
        { suggestion: `${id}.werkzeug` },
      )}`,
    }),
    t("gitPush.validateHint"),
  ]);
  expect(run.stderr).toContain("C4V-REF-001");
  expect(await mainCommit(page)).toBe(before);
  expect(await remoteHead(repo, token, "main")).toBe(before);

  expect(
    await asAdmin(playwright, (admin) => auditFor(admin, { runId: id, origin: "git" })),
  ).toEqual([]);
});

test("an expert's read token clones, but its push stops at git's 403", async ({
  page,
  playwright,
}) => {
  const id = runId();
  await signIn(page, "expert", "/r/main/landscape");
  const before = await mainCommit(page);
  const { token } = await createToken(page.request, ["read"], { runId: id });

  const repo = await cloneMain(token);
  expect((await git(["rev-parse", "HEAD"], { cwd: repo })).stdout.trim()).toBe(before);
  await commitFiles(repo, { [departmentFile(id)]: departmentSource(id) }, `E2E ${id}`);
  const run = await git(["push", "origin", "main"], { cwd: repo, token, allowFailure: true });
  expect(run.code, run.stderr).not.toBe(0);
  expect(run.stderr).toContain("403");
  expect(remoteLines(run.stderr)).toEqual([]);
  // The server refuses the push's advertisement: a push needs the propose scope at least.
  const http = await basicRequest(playwright, token);
  try {
    const response = await http.get("/git/c4visual.git/info/refs?service=git-receive-pack");
    expect(response.status()).toBe(403);
    expect(await response.json()).toMatchObject({
      code: "forbidden",
      details: { scope: "propose" },
    });
  } finally {
    await http.dispose();
  }
  expect(await remoteHead(repo, token, "main")).toBe(before);
  expect(await mainCommit(page)).toBe(before);
});

test("a viewer's read token cannot clone: 403, the role, not the scope", async ({
  page,
  playwright,
}) => {
  const id = runId();
  await signIn(page, "viewer", "/r/main/landscape");
  const { token } = await createToken(page.request, ["read"], { runId: id });

  const parent = test.info().outputPath("clone");
  mkdirSync(parent, { recursive: true });
  const run = await git(["clone", "--quiet", GIT_URL, "repo"], {
    cwd: parent,
    token,
    allowFailure: true,
  });
  expect(run.code, run.stderr).not.toBe(0);
  expect(run.stderr).toContain("403");
  expect(existsSync(path.join(parent, "repo"))).toBe(false);
  const http = await basicRequest(playwright, token);
  try {
    const response = await http.get("/git/c4visual.git/info/refs?service=git-upload-pack");
    expect(response.status()).toBe(403);
    expect(await response.json()).toEqual({ code: "forbidden", message: "Requires role expert" });
  } finally {
    await http.dispose();
  }
});

test("a push to proposal/<slug> creates a proposal and prints the link to its review", async ({
  page,
}) => {
  const id = runId();
  const slug = id.replace(/_/g, "-");
  const branch = `proposal/${slug}`;
  const file = departmentFile(id);
  const title = `E2E ${id}: neue Abteilung als Vorschlag`;
  const description = "Per git push vorgeschlagen (#356).";
  await signIn(page, "expert", "/r/main/landscape");
  // Without commit: the token proposes, it never changes main (ADR-0024).
  const { token } = await createToken(page.request, ["read", "propose"], { runId: id });

  const repo = await cloneMain(token);
  const before = await mainCommit(page);
  const head = await commitFiles(
    repo,
    { [file]: departmentSource(id) },
    `${title}\n\n${description}`,
  );

  await test.step("the same commit pushed to main is refused for the token's scope", async () => {
    const run = await git(["push", "origin", "main"], { cwd: repo, token, allowFailure: true });
    expect(run.code, run.stderr).not.toBe(0);
    expect(remoteLines(run.stderr)).toContain(
      t("gitPush.refusal", {
        ref: "refs/heads/main",
        text: t("gitPush.rule.tokenScope", { scope: t("scope.commit") }),
        rule: "token-scope",
      }),
    );
    expect(await mainCommit(page)).toBe(before);
  });

  const run = await git(["push", "origin", `HEAD:refs/heads/${branch}`], { cwd: repo, token });
  const lines = remoteLines(run.stderr);
  const link = lines
    .map((line) => /\/r\/main\/review\/proposals\/([1-9][0-9]*)$/.exec(line))
    .find((match) => match !== null);
  if (link === undefined || link === null) {
    throw new Error(`the push printed no review link:\n${run.stderr}`);
  }
  const number = Number(link[1]);
  const url = `${BASE_URL}/r/main/review/proposals/${number}`;
  expect(lines).toEqual([
    t("gitPush.accepted"),
    t("gitPush.proposalCreated", { ref: branch, number, target: "main", files: 1 }),
    t("gitPush.link", { url }),
  ]);
  expect(await remoteHead(repo, token, branch)).toBe(head);
  expect(await mainCommit(page)).toBe(before);

  const proposal = await page.request.get(`/api/v1/proposals/${number}`);
  expect(proposal.status(), await proposal.text()).toBe(200);
  expect(await proposal.json()).toMatchObject({
    number,
    ref: branch,
    title,
    description,
    status: "open",
    origin: "git",
    target: "main",
    head,
    departments: [`org:${id}`],
    touchesCatalog: false,
  });

  await test.step("the link opens the proposal's review", async () => {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  });
});
