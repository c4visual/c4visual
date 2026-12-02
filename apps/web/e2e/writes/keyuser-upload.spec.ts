// A keyuser's upload into their own department lands as a proposal (ADR-0021: KeyUsers
// always propose; ADR-0023). The OIDC `keyuser-vertrieb` of oidc.spec.ts stages a new file under
// `departments/vertrieb/` through the API and proposes it: a new `proposal/<n>` with origin
// `upload`, their department and nothing of the catalog, the file on the branch and `main`
// unchanged. oidc.spec.ts proves the other half without writing: the same keyuser's staging under
// another department and under `catalog/` is refused by the department scope. The proposal is
// withdrawn at the end, so a kept stack does not collect open proposals of this spec.
import type { ProposalDetail, ProposalSummary, UploadPreview } from "@c4visual/api-contract";
import { OIDC_USERS, signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { runId, workspace } from "../support/writes";

// The keyuser signs in through the IdP.
test.use({ storageState: { cookies: [], origins: [] } });

test("a Vertrieb keyuser stages a file into their own department and gets a proposal", async ({
  page,
}) => {
  const id = runId();
  const path = `departments/vertrieb/${id}.c4v`;
  const key = `element:vertrieb.${id}`;
  const title = `Vertrieb lädt hoch ${id}`;
  // A contribution to the department (no display name: vertrieb.c4v declares it) with a local
  // system: the upload adds one element and the review warning of local elements.
  const content = `department vertrieb {\n  local system ${id} "E2E ${id}" {\n    description "Hochgeladen als Vorschlag"\n    category spreadsheet\n  }\n}\n`;

  await signIn(page, "keyuser-vertrieb", "/r/main/my-area");
  const mainBefore = await workspace(page, "main");
  expect(mainBefore.files.has(path)).toBe(false);

  const preview = await test.step("stage the file onto main", async () => {
    const staged = await page.request.post("/api/v1/refs/main/uploads", {
      data: { kind: "files", files: [{ path, content }] },
    });
    expect(staged.status(), await staged.text()).toBe(201);
    const body = (await staged.json()) as UploadPreview;
    expect(body).toMatchObject({
      ref: "main",
      baseCommit: mainBefore.commit,
      files: [{ path, change: "added" }],
      ignored: [],
      elements: { added: [key], removed: [], changed: [] },
      canCommit: true,
    });
    // The new local system is a review item (C4V-LOC-001), a warning; no error names it.
    expect(body.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "C4V-LOC-001", severity: "warning", target: key }),
      ]),
    );
    const own = body.diagnostics.filter((diagnostic) => JSON.stringify(diagnostic).includes(id));
    expect(own.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    return body;
  });

  const proposal = await test.step("propose the staged upload", async () => {
    const proposed = await page.request.post(
      `/api/v1/refs/main/uploads/${encodeURIComponent(preview.id)}/propose`,
      { data: { title, description: `E2E ${id}` } },
    );
    expect(proposed.status(), await proposed.text()).toBe(201);
    const body = (await proposed.json()) as ProposalSummary;
    expect(body).toMatchObject({
      ref: `proposal/${body.number}`,
      title,
      status: "open",
      origin: "upload",
      target: "main",
      departments: ["org:vertrieb"],
      touchesCatalog: false,
      createdBy: { displayName: OIDC_USERS["keyuser-vertrieb"].name },
      base: mainBefore.commit,
      stale: false,
    });
    return body;
  });

  await test.step("the branch has the file, main is unchanged", async () => {
    const branch = await workspace(page, proposal.ref);
    expect(branch.commit).toBe(proposal.head);
    expect(branch.files.get(path)).toBe(content);
    const mainAfter = await workspace(page, "main");
    expect(mainAfter.commit).toBe(mainBefore.commit);
    expect(mainAfter.files.has(path)).toBe(false);

    const detail = await page.request.get(`/api/v1/proposals/${proposal.number}`);
    expect(detail.status(), await detail.text()).toBe(200);
    expect((await detail.json()) as ProposalDetail).toMatchObject({
      number: proposal.number,
      description: `E2E ${id}`,
      events: [{ type: "created", commit: proposal.head }],
    });
  });

  await test.step("the keyuser withdraws it again", async () => {
    const withdrawn = await page.request.post(`/api/v1/proposals/${proposal.number}/withdraw`);
    expect(withdrawn.status(), await withdrawn.text()).toBe(200);
    expect((await withdrawn.json()) as ProposalSummary).toMatchObject({
      number: proposal.number,
      status: "withdrawn",
    });
  });
});
