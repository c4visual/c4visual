// What the upgrade test (`node scripts/docker-smoke.mjs --upgrade-from …`) checks in the database and in
// the log, whatever release it comes from: every table has a row, every stored row is still there, the
// first start logged no error. And the seeds only the upgrade needs. Nothing here knows the stack: the
// caller passes `request`, `sql` and `check`. Tests: scripts/upgrade-data.test.mjs.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { holds } from "./upgrade-from.mjs";

/**
 * The tables the test leaves empty, each with its reason. Every other table of the database has to hold a
 * row before the upgrade and after it: new stored data gets a seed (`fillRelease` in docker-smoke.mjs or
 * `seedAppData` below), or a line here when losing it costs nobody anything.
 */
export const UNSEEDED_TABLES = {
  proposal_push_intents: "lives during one git push; what it leaves is a proposal",
  proposal_write_intents: "lives during one write to a proposal",
  direct_commit_intents: "lives during one commit",
  mail_scanned_events: "read marks of one mail round, behind mail_cursor",
  work_summary_mails: "what the weekly mail saw last; without it the next Monday only takes note",
  document_change_origins: "derived from git, may be truncated at any time",
  proposal_document_checks: "derived from git, may be truncated at any time",
  document_drafts: "one person's draft of at most 24 hours; the AI makes it anew",
  document_draft_files: "the files of such a draft",
  document_draft_pictures: "the pictures of its files",
  knowledge_jobs:
    "work in progress of the optional knowledge container; an ended job is history of 30 days",
  knowledge_sites:
    "the reading of a site that is still going on; what it leaves is a prepared state",
  knowledge_site_pages: "the list of pages of such a reading",
  search_passages: "the index of the search in the knowledge base, made anew by itself",
  search_terms: "the words of that index",
  search_totals: "how much it holds",
  search_vectors:
    "the numbers of its passages for the search by meaning, computed anew by the container",
  knowledge_container:
    "when the knowledge container was last seen; written anew at its next request",
};

/**
 * The tables a new version may fill by itself at its first start. Every other table that the starting
 * release does not have is empty after the upgrade.
 */
export const FILLED_AT_START = [
  "document_approvals",
  "document_facts",
  "document_texts",
  "document_change_origins",
  "proposal_document_checks",
  "proposal_mail_duties",
  "pushed_merges",
  "work_summary_mails",
  "picture_totals",
  "knowledge_totals",
  "search_passages",
  "search_terms",
  "search_totals",
];

/** The tables whose rows are a cache: another version makes them anew. */
export const CACHES = [
  "compiled_models",
  "document_texts",
  "picture_totals",
  "knowledge_totals",
  ...Object.keys(UNSEEDED_TABLES),
];

/** The columns that say when something was used last, or what a mail round saw and tried. */
const USE_COLUMNS = {
  users: ["last_login_at"],
  sessions: ["last_seen_at", "expires_at"],
  api_tokens: ["last_used_at"],
  interview_invitation_mails: ["attempts", "next_attempt_at"],
  value_stream_report_mails: ["attempts", "next_attempt_at"],
  value_stream_report_schedules: ["last_checked_at", "last_outcome", "last_reason"],
  mail_cursor: ["last_event_id", "duties_at"],
  proposal_mail_duties: ["duty", "answer", "told", "silent"],
};

/** Every row of every table of the app, as JSON: `{ table: [row, …] }`. */
export async function readTables(sql) {
  const names = (
    await sql(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1;",
    )
  ).split(/\r?\n/);
  const rows = names.map(
    (name) =>
      `SELECT jsonb_build_object('table','${name}','rows',coalesce(jsonb_agg(to_jsonb(t)),'[]')) FROM "${name}" t`,
  );
  const lines = (await sql(`${rows.join("\nUNION ALL\n")};`)).split(/\r?\n/);
  return Object.fromEntries(
    lines.map((line) => JSON.parse(line)).map(({ table, rows }) => [table, rows]),
  );
}

/** The tables whose rows differ in any value between two readings, in either direction, whatever the rows' order. */
export function differingTables(before, after) {
  const rowsOf = (tables, name) =>
    tables[name] === undefined
      ? null
      : JSON.stringify(tables[name].map((row) => JSON.stringify(row)).sort());
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => rowsOf(before, name) !== rowsOf(after, name))
    .sort();
}

/** The tables without a row that have no line in {@link UNSEEDED_TABLES}. */
export const unseededTables = (tables) =>
  Object.keys(tables).filter((name) => tables[name].length === 0 && !(name in UNSEEDED_TABLES));

const without = (row, columns) =>
  Object.fromEntries(Object.entries(row).filter(([name]) => !columns.includes(name)));

/**
 * The rows of `before` that `after` does not hold with every value (`holds`: a newer version may add
 * columns), as `{ table, row }`. `mayGo(table, row)` names the rows that may change or go.
 */
export function lostRows(before, after, mayGo = () => false) {
  const lost = [];
  for (const [table, rows] of Object.entries(before)) {
    if (CACHES.includes(table)) continue;
    const left = [...(after[table] ?? [])];
    for (const row of rows) {
      if (mayGo(table, row)) continue;
      const kept = without(row, USE_COLUMNS[table] ?? []);
      const at = left.findIndex((candidate) => holds(candidate, kept));
      if (at === -1) lost.push({ table, row });
      else left.splice(at, 1);
    }
  }
  return lost;
}

/** The lines of a server log (pino, behind compose's prefix) at level error or above. */
export const errorLines = (log) =>
  log.split(/\r?\n/).filter((line) => /"level":[56]0\b/.test(line));

/** A client of the MCP endpoint that signed in through the browser (ADR-0034), and refreshed once. */
async function connectMcpClient({ request, form, check }, cookie, publicUrl) {
  const redirect = "http://127.0.0.1:4999/callback";
  const client = await request("POST", "/oauth/register", {
    body: { client_name: "Smoke upgrade", redirect_uris: [redirect] },
  });
  const verifier = randomBytes(32).toString("base64url");
  const resource = `${publicUrl}/mcp`;
  const allowed = await request("POST", "/api/v1/oauth/authorization", {
    cookie,
    body: {
      response_type: "code",
      client_id: client.json.client_id,
      redirect_uri: redirect,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      scope: "read",
      resource,
      decision: "allow",
    },
  });
  check(
    client.status === 201 && allowed.status === 200,
    "an MCP client registers, and the admin allows it to read",
  );
  const first = await form("/oauth/token", {
    grant_type: "authorization_code",
    code: new URL(allowed.json.redirectTo).searchParams.get("code"),
    redirect_uri: redirect,
    client_id: client.json.client_id,
    code_verifier: verifier,
    resource,
  });
  const connection = { clientId: client.json.client_id, resource, token: first.refresh_token };
  return { ...connection, token: await refreshMcpClient({ form, check }, connection) };
}

/** Renews the connection as an MCP client does by itself; answers its next refresh token. */
export async function refreshMcpClient({ form, check }, { clientId, resource, token }, label = "") {
  const next = await form("/oauth/token", {
    grant_type: "refresh_token",
    refresh_token: token,
    client_id: clientId,
    resource,
  });
  check(
    typeof next.access_token === "string" && next.refresh_token !== token,
    `${label}the MCP client renews its connection without a new sign-in`,
  );
  return next.refresh_token;
}

/**
 * The app data no other seed of the smoke test leaves: through the API, but for the drafts and mails of a
 * value stream report, which need the AI provider and a week. Returns what `checkAppData` asks for.
 */
export async function seedAppData(
  api,
  { cookie, userId, commit, report, recipient, proposal, publicUrl },
) {
  const { request, sql, check } = api;
  const text = (value) => `'${String(value).replaceAll("'", "''")}'`;
  const send = async (method, url, body, what) => {
    const answer = await request(method, url, { cookie, body });
    check(answer.status >= 200 && answer.status < 300, `${what} (${answer.status})`);
    return answer.json;
  };
  const opened = await request("GET", `/api/v1/proposals/${proposal}`, { cookie });
  check(opened.status === 200, `#${proposal} is opened, so it counts as read`);
  await send(
    "POST",
    "/api/v1/admin/role-mappings",
    { group: "smoke-logistik", role: "keyuser", department: "logistik" },
    "a group of the company login is mapped to a KeyUser role",
  );
  const profile = await send(
    "POST",
    "/api/v1/admin/colour-profiles",
    { name: "Smoke Farben", colours: { hosting: { saas: "violet" } } },
    "a colour profile is saved",
  );
  const preferences = { theme: "dark", locale: "en", mailActivity: false };
  await send("PUT", "/api/v1/me/preferences", preferences, "the admin's own settings are saved");
  const process = "process:o2c";
  const comment = await send(
    "POST",
    "/api/v1/process-comments",
    { process, body: "Smoke test: stimmt der Ablauf?" },
    "a process gets a comment",
  );
  await send(
    "POST",
    `/api/v1/process-comments/${comment.id}/replies`,
    { body: "Smoke test: ja" },
    "and the comment a reply",
  );
  await send(
    "PUT",
    "/api/v1/admin/ai/briefing",
    { baseVersion: null, briefing: "Smoke test: Projektinfo", departmentNotes: [] },
    "the project briefing of the interviews is saved",
  );
  await send(
    "PUT",
    "/api/v1/admin/value-stream-report-schedules",
    { valueStream: report.valueStream, weekday: 3 },
    "a value stream report is scheduled weekly",
  );
  const draft = { explanation: "Fictional.", operations: [], refusal: null, preview: null };
  await sql(`INSERT INTO value_stream_report_drafts(id,report_id,idea,value_stream,base_commit,locale,
      prompt_version,model,status,draft,plan_hash,author_id,created_at,input_tokens,output_tokens)
    VALUES (${text(randomUUID())},${text(report.id)},0,${text(report.valueStream)},${text(commit)},'de',
      'smoke','smoke','ready',${text(JSON.stringify({ ...draft, impact: [] }))}::json,'smoke',
      ${text(userId)},now(),12,3);
    INSERT INTO value_stream_report_mails(kind,user_id,value_stream,value_stream_name,report_id,score,created_at)
    VALUES ('report-available',${text(recipient)},${text(report.valueStream)},'Smoke',${text(report.id)},5.5,now());`);
  const mcp = await connectMcpClient(api, cookie, publicUrl);
  return { profile: profile.id, preferences, process, comment: comment.id, mcp };
}

/** What {@link seedAppData} left is served by the new version, not only stored. */
export async function checkAppData(api, cookie, seeded) {
  const { request, check } = api;
  const read = async (url) => (await request("GET", url, { cookie })).json;
  const { mappings } = await read("/api/v1/admin/role-mappings");
  const { profiles } = await read("/api/v1/colour-profiles");
  check(
    mappings.some(({ group }) => group === "smoke-logistik") &&
      profiles.some(({ id }) => id === seeded.profile) &&
      holds(await read("/api/v1/me/preferences"), seeded.preferences),
    "upgrade: the group mapping, the colour profile and a person's own settings are in use",
  );
  const { comments } = await read(
    `/api/v1/process-comments?process=${encodeURIComponent(seeded.process)}`,
  );
  check(
    comments.length === 1 && comments[0].id === seeded.comment && comments[0].replies.length === 1,
    "upgrade: the comment on a process and its reply are shown",
  );
  await refreshMcpClient(api, seeded.mcp, "upgrade: ");
}

/**
 * A knowledge source with a state in use and a prepared one (ADR-0053), each with a page and a picture; `null` from a release without them. The
 * states come in through the database: no route brings content in.
 */
export async function seedKnowledge({ request, sql, check }, cookie, userId) {
  const facts = { kind: "wiki", publisher: "vendor", version: "24", language: "en" };
  const made = await request("POST", "/api/v1/knowledge/sources", {
    cookie,
    body: {
      ...{ ...facts, licence: "CC BY 4.0", rightsHolder: null, responsible: null, ended: false },
      ...{ ref: "main", element: "element:erp", name: "Smoke Wiki" },
    },
  });
  if (made.status === 404) return null;
  const { id } = made.json;
  const basis = { basis: "licence", text: "CC BY 4.0" };
  const answered = await request("PUT", `/api/v1/knowledge/sources/${id}/basis`, {
    cookie,
    body: basis,
  });
  const ai = await request("PUT", `/api/v1/knowledge/sources/${id}/ai`, {
    cookie,
    body: { ai: false },
  });
  check(
    made.status === 201 && answered.status === 200 && ai.status === 200,
    "a knowledge source is named and answered for",
  );
  const report = {
    added: 1,
    changed: 0,
    same: 0,
    gone: 0,
    lost: {},
    unread: {},
    unreadExamples: [],
  };
  const key = "0123456789abcdef".repeat(2);
  for (const [status, title] of [
    ["live", "Smoke in use"],
    ["complete", "Smoke prepared"],
  ]) {
    const state = randomUUID();
    await sql(`WITH s AS (INSERT INTO knowledge_states(id,source,status,prepared_kind,prepared_by,uploaded,last_batch,pages,
        bytes,report,created_at,changed_at,ended_at,used_at) VALUES ('${state}','${id}','${status}','person','${userId}',false,1,1,5,
        '${JSON.stringify(report)}',now(),now(),now(),${status === "live" ? "now()" : "null"}) RETURNING id),
      p AS (INSERT INTO knowledge_pages(source,reference,title,text,bytes,original,lost,pictures,fingerprint)
        VALUES ('${id}','smoke','${title}','Smoke',5,'{"kind":"web","url":"https://wiki.example.com/smoke"}','[]','{}','smoke') RETURNING id),
      i AS (INSERT INTO knowledge_state_pictures(state,hash) SELECT id,'${"ab".repeat(32)}' FROM s)
      INSERT INTO knowledge_state_pages(state,key,address,page,position,read_at) SELECT s.id,'${key}','${key}',p.id,0,now() FROM s,p;`);
    if (status === "live")
      await sql(`UPDATE knowledge_sources SET live_state='${state}' WHERE id='${id}';`);
  }
  await sql(`INSERT INTO knowledge_removed_pages(root,reference,wiki,text_hash,removed_at)
    VALUES ('element:erp','smoke-removed','wiki.example.com','${"cd".repeat(32)}',now());`);
  await sql(
    `INSERT INTO knowledge_gone_pages(source,address,gone_at) VALUES ('${id}','${"ef".repeat(16)}',now());`,
  );
  // What the app counts along with each page: two of five bytes.
  await sql("INSERT INTO knowledge_totals(id,text_bytes) VALUES (1,10);");
  return {
    ...{ id, key, dictionary: await seedDictionary({ request, sql }, cookie, userId) },
    confirmed: await seedConfirmation({ request, sql }, cookie, { id, userId, report }),
  };
}

/** The file the state in use was read from, and who used it on what answers (#661); `false` from a release without it. */
async function seedConfirmation({ request, sql }, cookie, { id, userId, report }) {
  const files = await request("GET", `/api/v1/knowledge/sources/${id}/files`, { cookie });
  if (files.status !== 200) return false;
  const answers = { basis: "licence", text: "CC BY 4.0", ai: false, rightsHolder: "Smoke AG" };
  const used = [{ name: "smoke.pdf", version: null, edition: null, copyConfirmed: true }];
  await sql(`INSERT INTO knowledge_state_files(state,position,name,bytes,title,pictures,status,pages,total,report)
    SELECT live_state,0,'smoke.pdf',5,'smoke',true,'read',1,1,'${JSON.stringify(report)}' FROM knowledge_sources WHERE id='${id}';`);
  await sql(`INSERT INTO knowledge_confirmations(source,by,by_name,at,answers,files)
    VALUES ('${id}','${userId}','Smoke',now(),'${JSON.stringify(answers)}','${JSON.stringify(used)}');`);
  return true;
}

/** A dictionary of one table in use (#664), and its id; `null` from a release without them. */
async function seedDictionary({ request, sql }, cookie, userId) {
  const made = await request("POST", "/api/v1/knowledge/sources", {
    cookie,
    body: {
      ...{ kind: "dictionary", publisher: "own", version: null, language: null, licence: null },
      ...{ rightsHolder: null, responsible: null, ended: false },
      ...{ ref: "main", element: "element:erp", name: "Smoke tables" },
    },
  });
  if (made.status !== 201) return null;
  const { id } = made.json;
  const none = { tables: 0, columns: 0, examples: [] };
  const report = {
    ...{
      added: { ...none, tables: 1, columns: 1 },
      changed: none,
      gone: none,
      same: 0,
      columns: 1,
    },
    ...{ places: [{ database: null, schema: "dbo", tables: 1 }], placeCount: 1 },
    ...{ unread: {}, unreadExamples: [], cut: 0, ignoredColumns: [], ignoredSheets: [] },
  };
  const pages = {
    added: 0,
    changed: 0,
    same: 0,
    gone: 0,
    lost: {},
    unread: {},
    unreadExamples: [],
  };
  const column = { name: "SMOKE_NR", type: "int", key: true, description: null };
  const state = randomUUID();
  await sql(`WITH s AS (INSERT INTO knowledge_states(id,source,status,prepared_kind,prepared_by,uploaded,last_batch,pages,columns,
      report,dictionary,created_at,changed_at,ended_at,used_at) VALUES ('${state}','${id}','live','person','${userId}',true,2,1,1,
      '${JSON.stringify(pages)}','${JSON.stringify(report)}',now(),now(),now(),now()) RETURNING id),
    t AS (INSERT INTO knowledge_tables(source,key,schema,name,columns,column_count,folded_name,folded_names,folded_texts,folded_keys,fingerprint)
      VALUES ('${id}','${"ef".repeat(16)}','dbo','SMOKE','${JSON.stringify([column])}',1,'smoke',E'\\nsmoke_nr\\n','','{smoke_nr}','smoke') RETURNING id,key)
    INSERT INTO knowledge_state_tables(state,key,"table") SELECT s.id,t.key,t.id FROM s,t;`);
  await sql(`UPDATE knowledge_sources SET live_state='${state}' WHERE id='${id}';`);
  return id;
}

/** What {@link seedKnowledge} left: readers see the state in use, and the prepared one still waits. */
export async function checkKnowledge(
  { request, check },
  cookie,
  { id, key, dictionary, confirmed },
  label,
) {
  const at = `/api/v1/knowledge/sources/${id}`;
  const page = await request("GET", `${at}/pages/${key}`, { cookie });
  const open = await request("GET", `${at}/state`, { cookie });
  check(
    page.json?.title === "Smoke in use" && open.json?.status === "complete",
    `${label}: a knowledge source shows its page, and a prepared state still waits`,
  );
  if (confirmed) {
    const files = await request("GET", `${at}/files`, { cookie });
    check(
      files.json?.confirmed?.files[0]?.name === "smoke.pdf",
      `${label}: who confirmed the files of a source is still known`,
    );
  }
  if (!dictionary) return;
  const found = await request("POST", `/api/v1/knowledge/sources/${dictionary}/tables/search`, {
    cookie,
    body: { text: "smoke_nr" },
  });
  check(found.json?.tables?.[0]?.name === "SMOKE", `${label}: a dictionary finds its column`);
}
