import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  proposalEvents,
  proposals,
  roleAssignments,
  roleMappings,
  users,
} from "../src/db/schema.ts";
import { useTestDatabases } from "./helpers.ts";

const newDatabase = useTestDatabases();

async function newUser() {
  const database = await newDatabase();
  const [user] = await database.db
    .insert(users)
    .values({ provider: "test", subject: "someone" })
    .returning({ id: users.id });
  if (!user) throw new Error("insert returned no user");
  return { ...database, userId: user.id };
}

describe("migrations", () => {
  test("create the app tables and nothing else", async () => {
    const { client } = await newDatabase();
    const { rows } = await client.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' order by 1",
    );
    expect(rows.map((row) => row.table_name)).toEqual([
      "ai_budget_calls",
      "ai_interview_usage",
      "ai_monthly_usage",
      "ai_settings",
      "api_tokens",
      "app_commits",
      "areas_off",
      "audit_events",
      "colour_profiles",
      "compiled_models",
      "direct_commit_intents",
      "document_ai_texts",
      "document_approvals",
      "document_change_origins",
      "document_confirmations",
      "document_draft_files",
      "document_draft_pictures",
      "document_drafts",
      "document_facts",
      "document_texts",
      "element_comment_replies",
      "element_comments",
      "interview_briefing_versions",
      "interview_invitation_mails",
      "interview_pending_invitations",
      "interview_proposal_evidence",
      "interview_sessions",
      "interview_submission_attempts",
      "interview_turns",
      "interviews",
      "knowledge_confirmations",
      "knowledge_container",
      "knowledge_gone_pages",
      "knowledge_jobs",
      "knowledge_pages",
      "knowledge_removed_pages",
      "knowledge_site_pages",
      "knowledge_sites",
      "knowledge_sources",
      "knowledge_state_files",
      "knowledge_state_pages",
      "knowledge_state_pictures",
      "knowledge_state_tables",
      "knowledge_states",
      "knowledge_tables",
      "knowledge_totals",
      "local_accounts",
      "mail_cursor",
      "mail_outbox",
      "mail_scanned_events",
      "oauth_clients",
      "oauth_codes",
      "oauth_refresh_history",
      "picture_totals",
      "pictures",
      "proposal_change_summaries",
      "proposal_comments",
      "proposal_document_checks",
      "proposal_events",
      "proposal_mail_duties",
      "proposal_operations",
      "proposal_push_intents",
      "proposal_reads",
      "proposal_write_intents",
      "proposals",
      "pushed_merges",
      "reader_report_help",
      "reader_reports",
      "role_assignments",
      "role_mappings",
      "search_passages",
      "search_terms",
      "search_totals",
      "search_vectors",
      "sessions",
      "user_preferences",
      "users",
      "value_stream_report_drafts",
      "value_stream_report_mails",
      "value_stream_report_schedules",
      "value_stream_reports",
      "word_import_files",
      "word_import_pictures",
      "word_imports",
      "work_summary_mails",
    ]);
  });

  test("give users an empty groups list by default", async () => {
    const { db } = await newUser();
    const [user] = await db.select({ groups: users.groups }).from(users);
    expect(user?.groups).toEqual([]);
  });
});

describe("role_mappings constraints", () => {
  test("require a department exactly on keyuser mappings", async () => {
    const { db } = await newDatabase();
    await db.insert(roleMappings).values({ idpGroup: "g", role: "keyuser", department: "einkauf" });
    await db.insert(roleMappings).values({ idpGroup: "g", role: "expert" });
    await expect(
      db.insert(roleMappings).values({ idpGroup: "g", role: "keyuser" }),
    ).rejects.toThrow();
    await expect(
      db.insert(roleMappings).values({ idpGroup: "g", role: "viewer", department: "einkauf" }),
    ).rejects.toThrow();
  });

  test("reject duplicates, also without a department", async () => {
    const { db } = await newDatabase();
    await db.insert(roleMappings).values({ idpGroup: "g", role: "admin" });
    await expect(
      db.insert(roleMappings).values({ idpGroup: "g", role: "admin" }),
    ).rejects.toThrow();
  });
});

describe("role_assignments constraints", () => {
  test("allow a department scope only on keyuser grants", async () => {
    const { db, userId } = await newUser();
    await db.insert(roleAssignments).values({ userId, role: "keyuser", department: "einkauf" });
    await expect(
      db.insert(roleAssignments).values({ userId, role: "expert", department: "einkauf" }),
    ).rejects.toThrow();
  });

  test("reject unknown roles", async () => {
    const { client, userId } = await newUser();
    await expect(
      client.query("insert into role_assignments (user_id, role) values ($1, 'root')", [userId]),
    ).rejects.toThrow(/role_assignments_role_check/);
  });

  test("reject duplicate grants, also without a department", async () => {
    const { db, userId } = await newUser();
    await db.insert(roleAssignments).values({ userId, role: "admin" });
    await expect(db.insert(roleAssignments).values({ userId, role: "admin" })).rejects.toThrow();
  });
});

describe("api_tokens constraints (ADR-0024)", () => {
  test("scopes are a non-empty subset of read, propose and commit", async () => {
    const { client, userId } = await newUser();
    const insert = (name: string, scopes: string) =>
      client.query(
        `insert into api_tokens (user_id, name, token_hash, scopes) values ($1, $2, $2, ${scopes})`,
        [userId, name],
      );
    await insert("read", "array['read']");
    await insert("all", "array['read', 'propose', 'commit']");
    await insert("propose", "array['propose']");
    const refused: readonly (readonly [string, string])[] = [
      ["empty", "'{}'::text[]"],
      ["unknown", "array['read', 'merge']"],
      ["null element", "array['read', null]"],
      ["null", "null"],
    ];
    for (const [name, scopes] of refused) {
      await expect(insert(name, scopes), name).rejects.toThrow();
    }
  });
});

describe("proposals constraints", () => {
  const proposal = (userId: string, ref: string) => ({
    title: "T",
    targetRef: "main",
    ref,
    baseCommit: "a".repeat(40),
    headCommit: "a".repeat(40),
    origin: "editor" as const,
    createdBy: userId,
  });

  test("allow only known statuses, review states and origins, and one row per ref", async () => {
    const { db, userId } = await newUser();
    await db.insert(proposals).values(proposal(userId, "proposal/1"));
    await expect(db.insert(proposals).values(proposal(userId, "proposal/1"))).rejects.toThrow();
    for (const bad of [
      { status: "draft" },
      { reviewState: "approved" },
      { origin: "email" },
    ] as const) {
      await expect(
        db.insert(proposals).values({ ...proposal(userId, "proposal/2"), ...(bad as object) }),
      ).rejects.toThrow();
    }
  });

  test("number from the identity; deleting a proposal deletes its events", async () => {
    const { db, userId } = await newUser();
    const [row] = await db
      .insert(proposals)
      .values(proposal(userId, "proposal/x"))
      .returning({ number: proposals.number });
    expect(row?.number).toBe(1);
    await db.insert(proposalEvents).values({ number: 1, type: "created", data: { commit: "c" } });
    await expect(
      db.insert(proposalEvents).values({ number: 1, type: "unknown" as "created" }),
    ).rejects.toThrow();
    await db.delete(proposals).where(eq(proposals.number, 1));
    expect(await db.select().from(proposalEvents)).toEqual([]);
  });
});
