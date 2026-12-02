// MCP `propose_change` end to end (ADR-0013/0021/0023/0024). An
// MCP client (the SDK's, as Claude uses it) with an Einkauf keyuser's API token (scopes read and
// propose) reads Einkauf's file with get_file and proposes a targeted edit with propose_change:
// a new proposal branch, main unchanged. The same token may not touch the catalog (forbidden), and
// a change with an unknown reference is refused with compile_errors, creating nothing. Then the
// expert merges the proposal in the review page, and main has the change, in the UI and over MCP.
// The audit log has the one branch the MCP call created (origin and transport `mcp`, the token).
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { connectMcp, toolError, toolJson } from "../support/mcp";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { t, tEn } from "../support/texts";
import { asAdmin, auditFor, confirmMerge, createToken, runId } from "../support/writes";

// The keyuser and the expert sign in through the IdP.
test.use({ storageState: { cookies: [], origins: [] } });

const EINKAUF = "departments/einkauf/einkauf.c4v";
/** The department's first line, as the example has it: where the edits go in. */
const ANCHOR = 'department einkauf "Einkauf" {\n';

/** A UI text without its `<b>` markup, as the page draws it (`Trans` turns it into an element). */
function plain(text: string): string {
  return text.replace(/<\/?b>/g, "");
}

/** `get_file` of `path` on `ref`: `{ ref, commit, path, size, content }`. */
async function getFile(
  client: Client,
  path: string,
  ref?: string,
): Promise<{ ref: string; commit: string; content: string }> {
  const file = toolJson(
    await client.callTool({
      name: "get_file",
      arguments: ref === undefined ? { path } : { path, ref },
    }),
  );
  expect(file).toMatchObject({ path, ref: ref ?? "main" });
  expect(file.commit).toMatch(/^[0-9a-f]{40}$/);
  return file as { ref: string; commit: string; content: string };
}

test("an Einkauf keyuser proposes a change over MCP, an expert merges it in the UI", async ({
  page,
  baseURL,
  playwright,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  const id = runId();
  const key = `element:einkauf.${id}`;
  const name = `E2E ${id}`;
  const title = `Einkauf erfasst ${id}`;
  const addition = `  local system ${id} "${name}" {\n    description "Vorgeschlagen über MCP"\n    category spreadsheet\n  }\n`;

  await signIn(page, "keyuser-einkauf", "/r/main/my-area");
  const token = await createToken(page.request, ["read", "propose"], { runId: id });
  // The client carries the token alone: no cookie of the keyuser's browser session.
  const client = await connectMcp(baseURL, { authorization: `Bearer ${token.token}` });
  let proposal: { number: number; ref: string; url: string };
  let mainBefore: { commit: string; content: string };
  /** The proposal's first commit, as propose_change answered it. */
  let proposed = "";
  try {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(["get_file", "propose_change", "get_proposal"]),
    );

    await test.step("get_file reads Einkauf's file on main", async () => {
      mainBefore = await getFile(client, EINKAUF);
      // The anchor of the edits must occur exactly once (propose_change's `find`).
      expect(mainBefore.content.split(ANCHOR)).toHaveLength(2);
    });

    await test.step("a catalog path is forbidden for an Einkauf keyuser", async () => {
      const error = toolError(
        await client.callTool({
          name: "propose_change",
          arguments: {
            title: `Katalog ${id}`,
            changes: [
              { path: `catalog/${id}.c4v`, content: `system ${id} "${name}" { owner it }\n` },
            ],
          },
        }),
      );
      expect(error.code).toBe("forbidden");
    });

    await test.step("an unknown reference is refused with compile_errors", async () => {
      const missing = `${id}_fehlt`;
      const role = `  role ${id} "E2E-Rolle" {\n    uses ${missing}\n  }\n`;
      const error = toolError(
        await client.callTool({
          name: "propose_change",
          arguments: {
            title: `Kaputt ${id}`,
            changes: [{ path: EINKAUF, edits: [{ find: ANCHOR, replace: ANCHOR + role }] }],
          },
        }),
      );
      expect(error.code).toBe("compile_errors");
      // `uses <missing>` is the line after the role's: the line after the anchor, plus one.
      const roleLine = mainBefore.content
        .slice(0, mainBefore.content.indexOf(ANCHOR) + ANCHOR.length)
        .split("\n").length;
      expect(error.diagnostics).toEqual([
        expect.objectContaining({
          code: "C4V-REF-001",
          severity: "error",
          message: tEn("C4V-REF-001", { ns: "diagnostics", reference: missing }),
          file: EINKAUF,
          line: roleLine + 1,
        }),
      ]);
    });

    await test.step("propose_change creates a proposal; main is unchanged", async () => {
      const created = toolJson(
        await client.callTool({
          name: "propose_change",
          arguments: {
            title,
            description: `E2E ${id}: eine lokale Tabelle des Einkaufs.`,
            changes: [{ path: EINKAUF, edits: [{ find: ANCHOR, replace: ANCHOR + addition }] }],
          },
        }),
      );
      expect(created).toMatchObject({
        ref: "main",
        files: [{ path: EINKAUF, change: "updated" }],
        counts: { error: 0 },
      });
      expect(created.commit).toMatch(/^[0-9a-f]{40}$/);
      proposed = created.commit as string;
      expect(created.appended).toBeUndefined();
      // The new local system is a review item (C4V-LOC-001), a warning the change introduces.
      expect(created.warnings).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: "C4V-LOC-001", target: key })]),
      );
      proposal = created.proposal as typeof proposal;
      expect(proposal.ref).toBe(`proposal/${proposal.number}`);
      expect(proposal.url).toBe(
        new URL(`/r/main/review/proposals/${proposal.number}`, baseURL).href,
      );

      // main: the same commit and text as before the three calls; the branch has the change.
      const mainAfter = await getFile(client, EINKAUF);
      expect(mainAfter.commit).toBe(mainBefore.commit);
      expect(mainAfter.content).toBe(mainBefore.content);
      const onBranch = await getFile(client, EINKAUF, proposal.ref);
      expect(onBranch.commit).toBe(created.commit);
      expect(onBranch.content).toBe(mainBefore.content.replace(ANCHOR, ANCHOR + addition));

      const detail = toolJson(
        await client.callTool({ name: "get_proposal", arguments: { proposal: proposal.number } }),
      );
      expect(detail).toMatchObject({
        number: proposal.number,
        ref: proposal.ref,
        title,
        status: "open",
        target: "main",
        origin: "mcp",
        departments: ["org:einkauf"],
        mine: true,
        head: created.commit,
      });
      expect(detail.catalog).toBeUndefined();
    });
  } finally {
    await client.close();
  }

  await test.step("the expert merges the proposal on its review page", async () => {
    await page.context().clearCookies();
    const reviewPath = new URL(proposal.url).pathname;
    await signIn(page, "expert", reviewPath);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    const merge = page.getByRole("button", {
      name: t("proposals.actions.merge.button"),
      exact: true,
    });
    // Enabled once the review's merge check is ready; then the confirmation.
    await confirmMerge(page);
    const merged = plain(
      t("proposals.review.closed.merged", { name: OIDC_USERS.expert.name, target: "main" }),
    );
    await expect(page.getByRole("status").filter({ hasText: merged })).toBeVisible();
    await expect(merge).toHaveCount(0);
  });

  await test.step("main shows the change", async () => {
    await page.goto(`/r/main/e/${encodeURIComponent(key)}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(name);
    await expect(page.getByText(t("explore.state.notFound"), { exact: true })).toHaveCount(0);

    // Over MCP too: main now has the proposal's text, and the proposal is merged.
    const again = await connectMcp(baseURL, { authorization: `Bearer ${token.token}` });
    try {
      const mainMerged = await getFile(again, EINKAUF);
      expect(mainMerged.commit).not.toBe(mainBefore.commit);
      expect(mainMerged.content).toBe(mainBefore.content.replace(ANCHOR, ANCHOR + addition));
      const merged = toolJson(
        await again.callTool({ name: "get_proposal", arguments: { proposal: proposal.number } }),
      );
      expect(merged).toMatchObject({ number: proposal.number, status: "merged" });
    } finally {
      await again.close();
    }
  });

  await test.step("the audit log has the proposal's branch, created over MCP with the token", async () => {
    // The refused calls left nothing; the merge's events have the origin merge.
    const events = await asAdmin(playwright, (admin) =>
      auditFor(admin, { runId: id, origin: "mcp" }),
    );
    expect(events).toEqual([
      expect.objectContaining({
        type: "ref-update",
        origin: "mcp",
        transport: "mcp",
        actor: expect.objectContaining({ displayName: OIDC_USERS["keyuser-einkauf"].name }),
        token: { id: token.id, name: token.name },
        ref: proposal.ref,
        old: null,
        new: proposed,
        paths: [EINKAUF],
        proposal: { number: proposal.number, title },
      }),
    ]);
  });
});
