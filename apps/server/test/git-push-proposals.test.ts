// Pushes to proposal branches (ADR-0023, ADR-0024): real `git push`es against a listening
// server. A new `proposal/<slug>` registers a proposal through ProposalService in post-receive;
// later pushes add commits or, forced, restart the review; closed proposals, deletes and numbered
// branches refuse; the `target=` push option names a scenario, `title=` and `description=` a new
// proposal's texts; scope and base follow the merge
// base with the target; there is no gate, the merge refuses errors (also behind a forged
// `C4visual-Renamed-Key` trailer). The push lock: at the end. Every test copies one
// repository seeded per file; the app's proposals are written without the service.
import { setTimeout as delay } from "node:timers/promises";
import {
  type CompileErrorsDetails,
  ProposalDescription,
  ProposalTitle,
} from "@c4visual/api-contract";
import { renamedKeysProblem } from "@c4visual/model";
import { processGitRunner } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { loadAuthContext } from "../src/auth/grants.ts";
import { type Principal, principalFromAuth, type Transport } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { proposalEvents, proposalPushIntents, proposals } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { pushTarget, pushTexts } from "../src/git/push-policy.ts";
import { pushedProposalTexts } from "../src/proposals/push-texts.ts";
import { updateProposal } from "../src/proposals/store.ts";
import { client } from "./git-client.ts";
import {
  AUTHOR,
  BROKEN_MASTERDATA,
  CRM,
  expectRefused,
  hashObject,
  MASTERDATA,
  PUSH_TIMEOUT,
  type Pushing,
  pushing,
  remoteLines,
  SYSTEMS,
  useSeededBase,
} from "./git-push-fixtures.ts";
import { seedProposal, writeCommit } from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true, compiles: true });
// Every test copies it: `main` holds BASE.
const seededBase = useSeededBase({ answerRepeats: true });

const VERTRIEB = 'department vertrieb "Vertrieb" {\n}\n';
const EINKAUF = 'department einkauf "Einkauf" {\n}\n';
const ACCEPTED = "C4visual accepted the push.";

/** The principal of user `userId` over `transport`, with every scope (a session's). */
async function principalOf(
  server: TestServer,
  userId: string,
  transport: Transport = "rest",
): Promise<Principal> {
  return principalFromAuth(await loadAuthContext(server.db, userId, "session"), transport);
}

/** A new user with `grants` and their principal over REST. */
async function person(
  server: TestServer,
  grants: ReadonlyArray<{ role: Role; department?: string }>,
): Promise<Principal> {
  return principalOf(server, await userWith(server, grants));
}

/**
 * Proposal #1 of the token's Expert on `proposal/1` with `files` (default: the Vertrieb file), as
 * a push registers it but without one: one git process (`seedProposal`). Returns its
 * head.
 */
function seedPushed(
  p: Pushing,
  files: Readonly<Record<string, string>> = { "departments/vertrieb/vertrieb.c4v": VERTRIEB },
): Promise<string> {
  return seedProposal(p.server, {
    number: 1,
    base: p.main,
    files,
    createdBy: p.userId,
    title: "Vertrieb",
    origin: "git",
    author: AUTHOR,
  });
}

/** Checks out `branch` of the server's repository in the clone (from its folder, no HTTP). */
async function checkout(p: Pushing, branch: string): Promise<void> {
  await client(p.work, ["fetch", "--quiet", p.server.repoPath, branch]);
  await client(p.work, ["checkout", "--quiet", "--detach", "FETCH_HEAD"]);
}

describe("a push registers and updates a proposal", () => {
  test(
    "a new proposal/<slug> registers proposal #1 against main and prints its review link",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const pushed = await p.commit(
          { "departments/vertrieb/vertrieb.c4v": VERTRIEB },
          "Vertrieb anlegen\n\nDie Abteilung fehlte noch.",
        );
        const run = await p.push(["HEAD:refs/heads/proposal/vertrieb"]);
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)).toEqual([
          ACCEPTED,
          "proposal/vertrieb: proposal #1 created for main; changed files: 1",
          "  Open in C4visual: http://localhost:3000/r/main/review/proposals/1",
        ]);
        expect(await p.repository.resolve("refs/heads/proposal/vertrieb")).toBe(pushed);
        expect(await p.repository.resolve("refs/heads/main")).toBe(p.main);

        const detail = await p.server.app.proposals.get(1);
        expect(detail).toMatchObject({
          number: 1,
          ref: "proposal/vertrieb",
          // One commit on its merge base: its subject and body.
          title: "Vertrieb anlegen",
          description: "Die Abteilung fehlte noch.",
          status: "open",
          origin: "git",
          target: "main",
          departments: ["org:vertrieb"],
          touchesCatalog: false,
          head: pushed,
          base: p.main,
          stale: false,
          createdBy: { id: p.userId },
        });
        expect(detail?.events).toEqual([
          expect.objectContaining({
            type: "created",
            commit: pushed,
            by: { id: p.userId, displayName: null },
          }),
        ]);
        // The ref switcher labels the branch.
        expect((await p.server.app.proposals.refLabels()).get("proposal/vertrieb")).toEqual({
          number: 1,
          title: "Vertrieb anlegen",
        });
        expect(p.events).toEqual([
          {
            type: "ref-update",
            actor: { userId: p.userId, tokenId: p.tokenId, transport: "git" },
            origin: "git",
            ref: "proposal/vertrieb",
            old: null,
            new: pushed,
            paths: ["departments/vertrieb/vertrieb.c4v"],
          },
        ]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "an Expert adds commits to a KeyUser's app proposal; the Rückfrage stays",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const keyuser = await person(p.server, [{ role: "keyuser", department: "einkauf" }]);
        // The KeyUser's upload proposal #1, written without the service.
        const created = {
          head: await seedProposal(p.server, {
            number: 1,
            base: p.main,
            files: { "departments/einkauf/einkauf.c4v": EINKAUF },
            createdBy: keyuser.userId,
            title: "Einkauf",
            origin: "upload",
            author: AUTHOR,
          }),
        };
        await updateProposal(p.server.db, 1, { reviewState: "changes_requested" });
        await checkout(p, "proposal/1");

        // A fast-forward: commits added. The Expert is no creator, so the Rückfrage stays.
        const added = await p.commit({ "departments/vertrieb/vertrieb.c4v": VERTRIEB }, "Vertrieb");
        const commit = await p.push(["HEAD:refs/heads/proposal/1"]);
        expect(commit.code, commit.stderr).toBe(0);
        expect(remoteLines(commit.stderr)).toEqual([
          ACCEPTED,
          "proposal/1: proposal #1 updated; changed files: 2",
          "  Open in C4visual: http://localhost:3000/r/main/review/proposals/1",
        ]);
        const afterCommit = await p.server.app.proposals.get(1);
        expect(afterCommit).toMatchObject({
          head: added,
          origin: "upload",
          departments: ["org:einkauf", "org:vertrieb"],
          reviewState: "changes_requested",
        });
        expect(afterCommit?.events.at(-1)).toMatchObject({
          type: "committed",
          commit: added,
          origin: "git",
          by: { id: p.userId },
        });

        expect(p.events).toMatchObject([
          { type: "ref-update", origin: "git", ref: "proposal/1", old: created.head, new: added },
        ]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "an Expert's force push to a KeyUser's app proposal restarts its review and ends the Rückfrage",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const keyuser = await person(p.server, [{ role: "keyuser", department: "einkauf" }]);
        // The KeyUser's upload proposal #1 (two files), written without the service.
        const head = await seedProposal(p.server, {
          number: 1,
          base: p.main,
          files: {
            "departments/einkauf/einkauf.c4v": EINKAUF,
            "departments/vertrieb/vertrieb.c4v": VERTRIEB,
          },
          createdBy: keyuser.userId,
          title: "Einkauf",
          origin: "upload",
          author: AUTHOR,
        });
        await updateProposal(p.server.db, 1, { reviewState: "changes_requested" });
        await checkout(p, "proposal/1");

        // The commit amended: not a fast-forward.
        await client(p.work, ["commit", "--quiet", "--amend", "-m", "Einkauf, neu"]);
        const amended = await client(p.work, ["rev-parse", "HEAD"]);
        const forced = await p.push(["+HEAD:refs/heads/proposal/1"]);
        expect(forced.code, forced.stderr).toBe(0);
        expect(remoteLines(forced.stderr)).toEqual([
          ACCEPTED,
          "proposal/1: proposal #1 replaced by a force push, its review starts again; changed files: 2",
          "  Open in C4visual: http://localhost:3000/r/main/review/proposals/1",
        ]);
        expect(await p.repository.resolve("refs/heads/proposal/1")).toBe(amended);
        const afterForce = await p.server.app.proposals.get(1);
        expect(afterForce?.head).toBe(amended);
        expect(afterForce?.reviewState).toBeUndefined();
        expect(afterForce?.events.at(-1)).toMatchObject({
          type: "review_restarted",
          from: head,
          to: amended,
        });
        expect(p.events).toMatchObject([
          { type: "ref-update", origin: "git", ref: "proposal/1", old: head, new: amended },
        ]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "the scope counts what changed since the merge base: a head that merged main is not stale",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        // A pushed proposal of the Einkauf file, seeded (one push less).
        const first = await seedPushed(p, { "departments/einkauf/einkauf.c4v": EINKAUF });
        await checkout(p, "proposal/1");

        // main moves on in the catalog; the branch merges it in.
        const moved = await writeCommit(p.server.repoPath, {
          ref: "main",
          parent: p.main,
          files: { "catalog/systems.c4v": `${SYSTEMS}${CRM}` },
          author: AUTHOR,
          message: "CRM",
        });
        expect((await p.server.app.proposals.get(1))?.stale).toBe(true);
        await client(p.work, ["fetch", "--quiet", p.server.repoPath, "main"]);
        await client(p.work, ["merge", "--quiet", "--no-edit", "FETCH_HEAD"]);
        const merged = await client(p.work, ["rev-parse", "HEAD"]);

        const run = await p.push(["HEAD:refs/heads/proposal/1"]);
        expect(run.code, run.stderr).toBe(0);
        // The catalog change came from main: not the proposal's.
        expect(remoteLines(run.stderr)[1]).toBe(
          "proposal/1: proposal #1 updated; changed files: 1",
        );
        expect(await p.server.app.proposals.get(1)).toMatchObject({
          head: merged,
          base: moved,
          stale: false,
          departments: ["org:einkauf"],
          touchesCatalog: false,
        });
        // The audit names what the push changed on the branch.
        expect(p.events.at(-1)).toMatchObject({
          ref: "proposal/1",
          old: first,
          new: merged,
          paths: ["catalog/systems.c4v"],
        });
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "no gate: a proposal with a new error lands from a [read, propose] token; its merge refuses",
    async () => {
      const p = await pushing(startServer, { scopes: ["read", "propose"], seeded: seededBase });
      try {
        const pushed = await p.commit({ "catalog/masterdata.c4v": BROKEN_MASTERDATA }, "Einkauf");
        const run = await p.push(["HEAD:refs/heads/proposal/kaputt"]);
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)[1]).toBe(
          "proposal/kaputt: proposal #1 created for main; changed files: 1",
        );
        expect(await p.server.app.proposals.get(1)).toMatchObject({
          head: pushed,
          touchesCatalog: true,
        });

        const expert = await principalOf(p.server, p.userId);
        const error = await p.server.app.proposals
          .merge({
            principal: expert,
            transport: "rest",
            author: AUTHOR,
            number: 1,
            expectedHead: pushed,
            expectedTargetHead: p.main,
          })
          .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(ApiProblem);
        expect((error as ApiProblem).code).toBe("compile_errors");
        expect(
          ((error as ApiProblem).details as CompileErrorsDetails).introduced.map(
            ({ code }) => code,
          ),
        ).toEqual(["C4V-MD-002"]);
        expect(await p.repository.resolve("refs/heads/main")).toBe(p.main);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a forged C4visual-Renamed-Key trailer hides no error: review and merge still refuse",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        // `dispo` loses its second leading system (its inherited C4V-MD-002 is fixed), a new group
        // `einkauf` gets two (a new C4V-MD-002). Nothing is renamed, yet the commit claims
        // `dispo -> einkauf`: mapped, the base's finding would look like the new group's.
        const forged = MASTERDATA.replace("    leading plm\n", "").replace(
          "}\n}\n",
          '}\n  group einkauf "Einkauf" {\n    leading erp\n    leading plm\n  }\n}\n',
        );
        const trailer = "C4visual-Renamed-Key: data:material.dispo -> data:material.einkauf";
        const pushed = await p.commit(
          { "catalog/masterdata.c4v": forged },
          `Einkauf\n\n${trailer}`,
        );
        const run = await p.push(["HEAD:refs/heads/proposal/einkauf"]);
        expect(run.code, run.stderr).toBe(0);
        expect((await p.repository.readCommit(pushed))?.message).toContain(trailer);
        // A pair no rename of this commit can hold (`renamedKeysProblem`): `dispo` stays.
        const parent = await p.server.app.models.readCompiled(p.main);
        const child = await p.server.app.models.readCompiled(pushed);
        expect(
          renamedKeysProblem(parent.result.model, child.result.model, {
            "data:material.dispo": "data:material.einkauf",
          }),
        ).toEqual({
          from: "data:material.dispo",
          to: "data:material.einkauf",
          check: "from-still-declared",
        });

        const expert = await principalOf(p.server, p.userId);
        const acting = { principal: expert, transport: "rest" } as const;
        const review = await p.server.app.proposals.review(
          await p.server.app.proposals.reviewHeads(1, acting),
        );
        expect(review.canMerge).toBe(false);
        expect(review.diagnostics.introduced.map(({ code, target }) => [code, target])).toEqual([
          ["C4V-MD-002", "data:material.einkauf"],
        ]);

        const error = await p.server.app.proposals
          .merge({
            ...acting,
            author: AUTHOR,
            number: 1,
            expectedHead: pushed,
            expectedTargetHead: p.main,
          })
          .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(ApiProblem);
        expect((error as ApiProblem).code).toBe("compile_errors");
        expect(
          ((error as ApiProblem).details as CompileErrorsDetails).introduced.map(
            ({ code, target }) => [code, target],
          ),
        ).toEqual([["C4V-MD-002", "data:material.einkauf"]]);
        expect(await p.repository.resolve("refs/heads/main")).toBe(p.main);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "an unchanged push and a restart recover the original registration once",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const recordPush = vi
          .spyOn(p.server.app.proposals, "recordPush")
          .mockRejectedValueOnce(new Error("database gone"));
        const first = await p.commit({ "departments/vertrieb/vertrieb.c4v": VERTRIEB }, "Vertrieb");
        const run = await p.push(["HEAD:refs/heads/proposal/vertrieb"]);
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)).toEqual([
          ACCEPTED,
          "proposal/vertrieb: the push landed, but C4visual could not record the proposal. The server will retry registration at startup.",
        ]);
        expect(await p.repository.resolve("refs/heads/proposal/vertrieb")).toBe(first);
        expect(await p.server.app.proposals.get(1)).toBeNull();
        // The ref moved, so the audit has it.
        expect(p.events).toHaveLength(1);
        expect(p.server.logs.some((line) => line.includes("the proposal was not recorded"))).toBe(
          true,
        );

        const again = await p.push(["HEAD:refs/heads/proposal/vertrieb"]);
        expect(again.code, again.stderr).toBe(0);
        expect(recordPush).toHaveBeenCalledTimes(1);
        expect(await p.server.db.select().from(proposalPushIntents)).toHaveLength(1);
        const ref = "refs/heads/proposal/vertrieb";
        const move = (from: string, to: string) =>
          processGitRunner.run("git", p.server.repoPath, ["update-ref", ref, to, from]);
        expect((await move(first, p.main)).exitCode).toBe(0);
        await p.server.app.proposals.reconcile();
        expect(await p.server.app.proposals.get(1)).toBeNull();
        expect(await p.server.db.select().from(proposalPushIntents)).toHaveLength(1);
        expect((await move(p.main, first)).exitCode).toBe(0);
        await p.server.app.close();
        const restored = await startServer({
          database: p.server,
          config: { repoPath: p.server.repoPath },
        });
        await restored.app.ready();
        await restored.app.proposals.reconcile();
        expect(await restored.db.select().from(proposals)).toMatchObject([
          {
            number: 1,
            headCommit: first,
            baseCommit: p.main,
            title: "Vertrieb",
            createdBy: p.userId,
          },
        ]);
        expect(await restored.db.select().from(proposalEvents)).toMatchObject([
          {
            type: "created",
            actor: p.userId,
            data: { commit: first },
          },
        ]);
        expect(await restored.db.select().from(proposalPushIntents)).toEqual([]);
      } finally {
        vi.restoreAllMocks();
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
  test(
    "the next push of a branch whose registration failed registers it first, then adds its commit",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        vi.spyOn(p.server.app.proposals, "recordPush").mockRejectedValueOnce(
          new Error("database gone"),
        );
        const first = await p.commit({ "departments/vertrieb/vertrieb.c4v": VERTRIEB }, "Vertrieb");
        const branch = "HEAD:refs/heads/proposal/vertrieb";
        expect((await p.push([branch])).code).toBe(0);
        expect(await p.server.app.proposals.get(1)).toBeNull();

        const second = await p.commit({ "departments/einkauf/einkauf.c4v": EINKAUF }, "Einkauf");
        const run = await p.push([branch]);
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)[1]).toBe(
          "proposal/vertrieb: proposal #1 updated; changed files: 2",
        );
        expect(await p.server.app.proposals.get(1)).toMatchObject({
          number: 1,
          title: "Vertrieb",
          head: second,
          events: [
            { type: "created", commit: first },
            { type: "committed", commit: second, origin: "git" },
          ],
        });
        expect(await p.server.db.select().from(proposalPushIntents)).toEqual([]);
        // The push released the proposal's key: an app write goes through.
        await p.server.app.proposals.withdraw({
          principal: await principalOf(p.server, p.userId),
          transport: "rest",
          number: 1,
        });
        expect((await p.server.app.proposals.get(1))?.status).toBe("withdrawn");
      } finally {
        vi.restoreAllMocks();
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
  test(
    "a failed pre-receive intent write refuses the push before its ref moves",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        vi.spyOn(p.server.app.proposals, "preparePush").mockRejectedValueOnce(
          new Error("database unavailable"),
        );
        await p.commit({ "departments/vertrieb/vertrieb.c4v": VERTRIEB }, "Vertrieb");
        const pushed = await p.push(["HEAD:refs/heads/proposal/vertrieb"]);
        expect(pushed.code).not.toBe(0);
        expect(await p.repository.resolve("refs/heads/proposal/vertrieb")).toBeNull();
        expect(await p.server.db.select().from(proposalPushIntents)).toEqual([]);
        expect(await p.server.db.select().from(proposals)).toEqual([]);
      } finally {
        vi.restoreAllMocks();
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

describe("the title of a pushed proposal", () => {
  test(
    "-o title= and -o description= name a new proposal of several commits; a later push ignores them",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        await p.commit({ "departments/vertrieb/vertrieb.c4v": VERTRIEB }, "Vertrieb");
        await p.commit({ "departments/einkauf/einkauf.c4v": EINKAUF }, "Einkauf");
        const run = await p.push([
          "-o",
          "title=Vertrieb und Einkauf anlegen",
          "-o",
          "description=Beide Abteilungen fehlten.",
          "-o",
          "description=Bitte prüfen.",
          "HEAD:refs/heads/proposal/abteilungen",
        ]);
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)[1]).toBe(
          "proposal/abteilungen: proposal #1 created for main; changed files: 2",
        );
        const named = {
          title: "Vertrieb und Einkauf anlegen",
          description: "Beide Abteilungen fehlten.\nBitte prüfen.",
        };
        expect(await p.server.app.proposals.get(1)).toMatchObject(named);

        // A later push adds its commit and keeps the title and description.
        await p.commit({ "departments/vertrieb/vertrieb.c4v": `${VERTRIEB}\n` }, "Leerzeile");
        const later = await p.push([
          "-o",
          "title=Anderer Titel",
          "-o",
          "description=Anders.",
          "HEAD:refs/heads/proposal/abteilungen",
        ]);
        expect(later.code, later.stderr).toBe(0);
        expect(remoteLines(later.stderr)[1]).toBe(
          "proposal/abteilungen: proposal #1 updated; changed files: 2",
        );
        expect(await p.server.app.proposals.get(1)).toMatchObject(named);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a commit whose subject holds a lone CR is recorded, the title one line",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        // git ends a line only at LF: the subject holds the CR (written as an object, so no
        // client-side cleanup changes it).
        await p.commit({ "departments/vertrieb/vertrieb.c4v": VERTRIEB }, "Vertrieb");
        const tree = await client(p.work, ["rev-parse", "HEAD^{tree}"]);
        const odd = await hashObject(
          p.work,
          `tree ${tree}\nparent ${p.main}\nauthor Seed <seed@example.invalid> 1700000000 +0000\ncommitter Seed <seed@example.invalid> 1700000000 +0000\n\nVertrieb\ranlegen\n\nFehlte noch.\n`,
        );
        const run = await p.push([`${odd}:refs/heads/proposal/vertrieb`]);
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)[1]).toBe(
          "proposal/vertrieb: proposal #1 created for main; changed files: 1",
        );
        expect(await p.server.app.proposals.get(1)).toMatchObject({
          title: "Vertrieb anlegen",
          description: "Fehlte noch.",
          head: odd,
        });
        expect(await p.server.db.select().from(proposalPushIntents)).toEqual([]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "the reconcile records a stored push intent whose title holds a CR, and goes on after one that throws",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const head = await p.commit({ "departments/vertrieb/vertrieb.c4v": VERTRIEB }, "Vertrieb");
        // Both branches moved without the hooks (git's local transport): only the intents say so.
        for (const branch of ["proposal/alt", "proposal/weg"]) {
          await client(p.work, ["push", "--quiet", p.server.repoPath, `HEAD:refs/heads/${branch}`]);
        }
        const plan = {
          old: null,
          head,
          target: "main",
          base: p.main,
          paths: ["departments/vertrieb/vertrieb.c4v"],
          description: "",
        };
        await p.server.db.insert(proposalPushIntents).values([
          // As an older version stored it: the commit's subject, unsanitised.
          {
            branch: "proposal/alt",
            actor: p.userId,
            plan: {
              ...plan,
              branch: "proposal/alt",
              kind: "create",
              number: null,
              title: "Fix\rimport",
              description: "Mit Text.",
            },
          },
          // One that cannot be recorded: its proposal does not exist.
          {
            branch: "proposal/weg",
            actor: p.userId,
            plan: { ...plan, branch: "proposal/weg", kind: "commit", number: 99, title: "" },
          },
        ]);

        await p.server.app.proposals.reconcile();
        expect(await p.server.db.select().from(proposals)).toMatchObject([
          {
            number: 1,
            ref: "proposal/alt",
            title: "Fix import",
            description: "Mit Text.",
            headCommit: head,
            createdBy: p.userId,
          },
        ]);
        // The one that threw is kept (its push landed) and logged.
        expect(
          (await p.server.db.select().from(proposalPushIntents)).map(({ branch }) => branch),
        ).toEqual(["proposal/weg"]);
        expect(
          p.server.logs.filter((line) =>
            line.includes("could not record a pushed proposal from its push intent"),
          ),
        ).toHaveLength(1);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test("pushedProposalTexts: one line, no NUL, cut; an empty title is the slug", () => {
    expect(
      pushedProposalTexts("proposal/crm", { title: " Fix\r\nimport\rnow\0 ", description: "a\0b" }),
    ).toEqual({ title: "Fix import now", description: "ab" });
    expect(pushedProposalTexts("proposal/crm", { title: "\r\0", description: "" }).title).toBe(
      "crm",
    );
    const texts = pushedProposalTexts(`proposal/${"s".repeat(130)}`, {
      title: "",
      description: "d".repeat(4100),
    });
    expect(texts.title).toBe("s".repeat(120));
    expect(texts.description).toHaveLength(4000);
    expect(ProposalTitle.safeParse(texts.title).success).toBe(true);
    expect(ProposalDescription.safeParse(texts.description).success).toBe(true);
  });

  test("pushTexts: the last non-empty title, the description lines in order, both cut", () => {
    expect(pushTexts([])).toEqual({});
    expect(pushTexts(["target=main", "ci.skip", "title=", "description="])).toEqual({});
    expect(pushTexts(["title=  Erst  ", "title=CRM einführen", "title= "])).toEqual({
      title: "CRM einführen",
    });
    expect(pushTexts(["description=Zeile 1", "description=", "description=Zeile 3"])).toEqual({
      description: "Zeile 1\n\nZeile 3",
    });
    // A title is one line of at most 120 characters; a description at most 4000.
    expect(pushTexts([`title=${"a".repeat(130)}`]).title).toBe("a".repeat(120));
    expect(pushTexts(["title=a\nb"]).title).toBe("a b");
    expect(pushTexts([`description=${"b".repeat(4100)}`]).description).toHaveLength(4000);
    // A title option alone leaves the description to the commits, and the other way round.
    expect(pushTexts(["title=CRM"])).toEqual({ title: "CRM" });
    expect(pushTexts(["description=Nur Text"])).toEqual({ description: "Nur Text" });
  });
});

describe("the target of a pushed proposal", () => {
  test(
    "-o target=scenario/<slug> names an existing scenario",
    async () => {
      const p = await pushing(startServer, {
        scenarios: ["scenario/erp-2027"],
        seeded: seededBase,
      });
      try {
        await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` }, "CRM");
        const run = await p.push([
          "-o",
          "target=scenario/erp-2027",
          "HEAD:refs/heads/proposal/crm",
        ]);
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)).toEqual([
          ACCEPTED,
          "proposal/crm: proposal #1 created for scenario/erp-2027; changed files: 1",
          "  Open in C4visual: http://localhost:3000/r/scenario%2Ferp-2027/review/proposals/1",
        ]);
        expect((await p.server.app.proposals.get(1))?.target).toBe("scenario/erp-2027");
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a push registering a proposal for a scenario holds an archive of it back until it is recorded: 409 proposal_open",
    async () => {
      const p = await pushing(startServer, {
        scenarios: ["scenario/erp-2027"],
        seeded: seededBase,
      });
      try {
        const service = p.server.app.proposals;
        const expert = await sessionFor(p.server, [{ role: "expert" }]);
        const lockPush = vi.spyOn(service, "lockPush");
        const recordPush = service.recordPush.bind(service);
        let archiving: Promise<{ statusCode: number; json: () => unknown }> | undefined;
        let beforeRecord: string | undefined;
        // `post-receive`: the branch has moved, the proposal is not registered yet. An archive
        // started here waits for the push's key on the scenario.
        vi.spyOn(service, "recordPush").mockImplementation(async (input) => {
          const started = p.server.app.inject({
            method: "POST",
            url: "/api/v1/scenarios/erp-2027/archive",
            headers: { cookie: expert.cookie },
          });
          archiving = started;
          beforeRecord = await Promise.race([
            started.then(() => "settled"),
            delay(100).then(() => "waiting"),
          ]);
          return recordPush(input);
        });
        await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` }, "CRM");
        const run = await p.push([
          "-o",
          "target=scenario/erp-2027",
          "HEAD:refs/heads/proposal/crm",
        ]);
        expect(run.code, run.stderr).toBe(0);
        expect(lockPush).toHaveBeenCalledWith(["proposal/crm"], "scenario/erp-2027");
        expect(beforeRecord).toBe("waiting");
        const archived = await archiving;
        expect(archived?.statusCode).toBe(409);
        expect(archived?.json()).toMatchObject({
          code: "proposal_open",
          details: { ref: "scenario/erp-2027", proposals: [1] },
        });
        expect(await p.repository.resolve("refs/heads/scenario/erp-2027")).toBe(p.main);
      } finally {
        vi.restoreAllMocks();
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "-o target= naming an unknown scenario refuses (German)",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` }, "CRM");
        const refused = await p.push(
          ["-o", "target=scenario/gibt-es-nicht", "HEAD:refs/heads/proposal/crm-2"],
          {},
        );
        expect(refused.code).not.toBe(0);
        expect(remoteLines(refused.stderr)).toEqual([
          "C4visual hat den Push abgelehnt. Nichts wurde geschrieben.",
          "refs/heads/proposal/crm-2: Das Ziel scenario/gibt-es-nicht gibt es nicht. Nennen Sie ein bestehendes Szenario mit -o target=scenario/<name>. (Regel unknown-target)",
        ]);
        expect(await p.repository.resolve("refs/heads/proposal/crm-2")).toBeNull();
        expect(p.events).toEqual([]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "an existing proposal's target is fixed",
    async () => {
      const p = await pushing(startServer, {
        scenarios: ["scenario/erp-2027"],
        seeded: seededBase,
      });
      try {
        await seedPushed(p);
        await checkout(p, "proposal/1");
        await p.commit({ "departments/einkauf/einkauf.c4v": EINKAUF }, "Einkauf");
        const lines = await expectRefused(
          p,
          ["-o", "target=scenario/erp-2027", "HEAD:refs/heads/proposal/1"],
          "target-fixed",
          "refs/heads/proposal/1",
        );
        expect(lines[1]).toBe(
          "refs/heads/proposal/1: Proposal #1 targets main; a proposal's target never changes. (rule target-fixed)",
        );
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test("pushTarget: no option (main by default), one main or scenario, anything else invalid", () => {
    expect(pushTarget([])).toEqual({ target: undefined });
    expect(pushTarget(["ci.skip"])).toEqual({ target: undefined });
    expect(pushTarget(["target=main"])).toEqual({ target: "main" });
    expect(pushTarget(["target=scenario/erp-2027", "target=scenario/erp-2027"])).toEqual({
      target: "scenario/erp-2027",
    });
    for (const options of [
      ["target="],
      ["target=proposal/1"],
      ["target=snapshot/ist"],
      ["target=refs/heads/main"],
      ["target=main", "target=scenario/erp-2027"],
    ]) {
      expect(pushTarget(options)).toEqual({ invalid: true });
    }
  });
});

describe("refused proposal pushes", () => {
  // One push per test: the proposal they refuse on is seeded, not pushed.
  test(
    "a delete of a proposal branch: nothing lands",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const head = await seedPushed(p);
        await expectRefused(p, [":refs/heads/proposal/1"], "delete", "refs/heads/proposal/1");
        expect(await p.repository.resolve("refs/heads/proposal/1")).toBe(head);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a push to a closed proposal: nothing lands",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const head = await seedPushed(p);
        await p.server.app.proposals.withdraw({
          principal: await principalOf(p.server, p.userId),
          transport: "rest",
          number: 1,
        });
        p.events.length = 0;
        await checkout(p, "refs/archive/proposal/1");
        const next = await p.commit({ "departments/einkauf/einkauf.c4v": EINKAUF }, "Einkauf");
        const lines = await expectRefused(
          p,
          ["HEAD:refs/heads/proposal/1"],
          "proposal-closed",
          "refs/heads/proposal/1",
        );
        expect(lines[1]).toBe(
          "refs/heads/proposal/1: Proposal #1 on this branch is closed; push to a new branch name. (rule proposal-closed)",
        );
        expect(await p.repository.resolve(next)).toBeNull();
        expect(await p.repository.resolve("refs/archive/proposal/1")).toBe(head);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a branch that only repeats main changes nothing",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        await expectRefused(
          p,
          ["HEAD:refs/heads/proposal/leer"],
          "no-changes",
          "refs/heads/proposal/leer",
        );
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a branch from an unrelated history shares none with the target",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        await client(p.work, ["checkout", "--quiet", "--orphan", "fremd"]);
        await p.commit({ "departments/vertrieb/vertrieb.c4v": VERTRIEB }, "Fremd");
        await expectRefused(
          p,
          ["HEAD:refs/heads/proposal/fremd"],
          "proposal-not-from-target",
          "refs/heads/proposal/fremd",
        );
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

// A push intent is kept until its push is recorded or proven not to have landed. One whose
// branch is at neither of its commits can only be cleared when the repository does not hold the
// pushed commit at all (#363): then no push of it landed, and none can be recorded.
describe("a push intent whose branch is at neither of its commits", () => {
  const REMOVED = "a push intent whose pushed commit the repository lacks was removed";
  const UNRESOLVED = "Unresolved proposal push";

  /** The intent of a push of `head` onto `old` that added commits to proposal `number`. */
  const intentOf = (p: Pushing, branch: string, number: number, old: string, head: string) => ({
    branch,
    actor: p.userId,
    plan: {
      branch,
      old,
      head,
      kind: "commit" as const,
      number,
      target: "main",
      base: p.main,
      paths: ["departments/einkauf/einkauf.c4v"],
      title: "",
      description: "",
    },
  });
  /** What the log says about removed intents: one line each. */
  const removals = (p: Pushing) =>
    p.server.logs
      .filter((line) => line.includes(REMOVED))
      .map((line) => {
        const { level, ref, old, head } = JSON.parse(line) as Record<string, unknown>;
        return { level, ref, old, head };
      });
  const branches = async (p: Pushing) =>
    (await p.server.db.select().from(proposalPushIntents)).map(({ branch }) => branch);
  /** Proposal #1 as pushed and, in the clone only, a commit on top of it. */
  async function withLostCommit(p: Pushing) {
    const head = await seedPushed(p);
    await checkout(p, "proposal/1");
    const lost = await p.commit({ "departments/einkauf/einkauf.c4v": EINKAUF }, "Einkauf");
    expect(await p.repository.resolve(lost)).toBeNull();
    return { head, lost };
  }

  test(
    "the pushed commit is missing: the startup reconcile removes it and logs the branch and both commits",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const { head, lost } = await withLostCommit(p);
        await p.server.db.insert(proposalPushIntents).values([
          // The branch is elsewhere, and a branch that is gone.
          intentOf(p, "proposal/1", 1, p.main, lost),
          intentOf(p, "proposal/weg", 7, p.main, lost),
        ]);

        await p.server.app.proposals.reconcile();
        expect(await branches(p)).toEqual([]);
        expect(removals(p)).toEqual(
          expect.arrayContaining([
            { level: 40, ref: "proposal/1", old: p.main, head: lost },
            { level: 40, ref: "proposal/weg", old: p.main, head: lost },
          ]),
        );
        expect(removals(p)).toHaveLength(2);
        // Nothing else changed.
        expect(await p.repository.resolve("refs/heads/proposal/1")).toBe(head);
        expect(await p.server.app.proposals.get(1)).toMatchObject({ status: "open", head });
        expect(p.events).toEqual([]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "the pushed commit is missing: the next push of the branch removes it and lands, also the very commit it named",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const { head, lost } = await withLostCommit(p);
        await p.server.db
          .insert(proposalPushIntents)
          .values(intentOf(p, "proposal/1", 1, p.main, lost));

        // The retry sends the commit the intent names: in quarantine during pre-receive, so the
        // repository still lacks it when the intent is judged.
        const run = await p.push(["HEAD:refs/heads/proposal/1"]);
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr).slice(0, 2)).toEqual([
          ACCEPTED,
          "proposal/1: proposal #1 updated; changed files: 2",
        ]);
        expect(removals(p)).toEqual([{ level: 40, ref: "proposal/1", old: p.main, head: lost }]);
        expect(await p.repository.resolve("refs/heads/proposal/1")).toBe(lost);
        expect(await p.server.app.proposals.get(1)).toMatchObject({ status: "open", head: lost });
        // The push's own intent was recorded with it.
        expect(await branches(p)).toEqual([]);
        expect(p.events).toMatchObject([{ ref: "proposal/1", old: head, new: lost }]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "the pushed commit is missing: an app write of the proposal removes it and goes through",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const { lost } = await withLostCommit(p);
        await p.server.db
          .insert(proposalPushIntents)
          .values(intentOf(p, "proposal/1", 1, p.main, lost));
        await p.server.app.proposals.withdraw({
          principal: await principalOf(p.server, p.userId),
          transport: "rest",
          number: 1,
        });
        expect((await p.server.app.proposals.get(1))?.status).toBe("withdrawn");
        expect(await branches(p)).toEqual([]);
        expect(removals(p)).toEqual([{ level: 40, ref: "proposal/1", old: p.main, head: lost }]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "the repository has the pushed commit, on no branch: kept, and pushes and app writes stay refused",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const head = await seedPushed(p);
        await checkout(p, "proposal/1");
        // A commit the repository holds on no ref: as a push's that an older version dropped.
        const tree = await client(p.work, ["rev-parse", "HEAD^{tree}"]);
        const unreachable = await hashObject(
          p.server.repoPath,
          `tree ${tree}\nparent ${head}\nauthor Seed <seed@example.invalid> 1700000000 +0000\ncommitter Seed <seed@example.invalid> 1700000000 +0000\n\nVerloren\n`,
        );
        expect(await p.repository.resolve(unreachable)).toBe(unreachable);
        await p.server.db
          .insert(proposalPushIntents)
          .values(intentOf(p, "proposal/1", 1, p.main, unreachable));

        await p.server.app.proposals.reconcile();
        expect(await branches(p)).toEqual(["proposal/1"]);

        await p.commit({ "departments/einkauf/einkauf.c4v": EINKAUF }, "Einkauf");
        const run = await p.push(["HEAD:refs/heads/proposal/1"]);
        expect(run.code, run.stderr).not.toBe(0);
        expect(await p.repository.resolve("refs/heads/proposal/1")).toBe(head);
        await expect(
          p.server.app.proposals.withdraw({
            principal: await principalOf(p.server, p.userId),
            transport: "rest",
            number: 1,
          }),
        ).rejects.toThrow(UNRESOLVED);
        expect(await p.server.app.proposals.get(1)).toMatchObject({ status: "open", head });
        expect(await branches(p)).toEqual(["proposal/1"]);
        expect(removals(p)).toEqual([]);
        expect(p.events).toEqual([]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

describe("the push lock", () => {
  test(
    "a push holds its proposals: a withdraw waits until the push releases them",
    async () => {
      const { commits, copy } = seededBase();
      const { repoPath, workspace } = await copy();
      const server = await startServer({ config: { repoPath }, deps: { workspace } });
      // Ready first: the startup reconcile would repair the row seeded before it.
      await server.app.ready();
      const expert = await person(server, [{ role: "expert" }]);
      const service = server.app.proposals;
      // The Expert's proposal #1, written without the service.
      await seedProposal(server, {
        number: 1,
        base: commits[0] as string,
        files: { "catalog/systems.c4v": `${SYSTEMS}${CRM}` },
        createdBy: expert.userId,
        title: "CRM",
        origin: "editor",
        author: AUTHOR,
      });

      const release = await service.lockPush(["proposal/1", "proposal/neu"]);
      let withdrawn = false;
      const withdraw = service
        .withdraw({ principal: expert, transport: "rest", number: 1 })
        .then(() => {
          withdrawn = true;
        });
      // A second push of the same branch waits too.
      let second = false;
      const next = service.lockPush(["proposal/neu"]).then((done) => {
        second = true;
        return done;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(withdrawn).toBe(false);
      expect(second).toBe(false);
      release();
      release();
      await withdraw;
      (await next)();
      expect(withdrawn).toBe(true);
      expect((await service.get(1))?.status).toBe("withdrawn");
    },
    PUSH_TIMEOUT,
  );
});
