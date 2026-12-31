// What `pnpm demo up` (scripts/demo.mjs) puts into a running demo, over HTTP only:
// one local account per demo user (ADR-0038), created by the setup admin with its role and
// department, its one-time password replaced by the demo's kept password; the demo company through
// the product's loader (`POST /api/v1/admin/demo`), the KeyUsers' proposals with the
// Expert's Rückfrage (demo-proposals.json), and one interview of the Einkauf KeyUser up to
// its submitted proposal, each person signed in with their account on the product's own
// sign-in, as at the browser. The interview's AI is the scripted stand-in of
// `pnpm e2e --interview-mock` (apps/web/e2e/compose.interview.yaml): the seed programs its
// replies, so no real AI key is used. `pnpm demo status` reads back what the demo holds (its refs
// and open proposals) the same way, adding nothing. No Docker and no compose here, so
// apps/server/test/demo-seed.test.ts runs it against a listening test server and a scripted
// provider that takes the same script.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The KeyUser proposals and the Expert's Rückfrage the first `up` adds after the load: each
 * proposal's author (a username of DEMO_USERS), title, note ("Nachricht an die IT") and edit
 * operations, as a guided form sends them; the Rückfrage's author, its proposal (an index into
 * `proposals`), the element it refers to and its text. And the interview: its author (a KeyUser
 * of DEMO_USERS), their department, and its turns, each the person's answer and the stand-in AI's
 * scripted replies to it (tool calls, then the text that ends the turn).
 */
export const PROPOSALS_FILE = fileURLToPath(new URL("./demo-proposals.json", import.meta.url));
/** The same in English, for the demo company in English (#1027). */
export const ENGLISH_PROPOSALS_FILE = fileURLToPath(
  new URL("./demo-proposals-en.json", import.meta.url),
);
const proposalsIn = (language) => (language === "en" ? ENGLISH_PROPOSALS_FILE : PROPOSALS_FILE);

/**
 * The demo's people, a local account each (ADR-0038): the username they sign in with, their display
 * name, their title in the demo's language, and their role. Keyusers carry their department (the example's ids).
 */
export const DEMO_USERS = [
  {
    username: "admin",
    name: "Sabine Hofmann",
    title: { de: "IT-Leitung", en: "Head of IT" },
    role: "admin",
  },
  {
    username: "expert",
    name: "Thomas Wagner",
    title: { de: "Enterprise-Architekt", en: "Enterprise Architect" },
    role: "expert",
  },
  {
    username: "vertrieb",
    name: "Julia Schneider",
    title: { de: "Key-User Vertrieb", en: "Key user of Sales" },
    role: "keyuser",
    department: "vertrieb",
  },
  {
    username: "einkauf",
    name: "Markus Becker",
    title: { de: "Key-User Einkauf", en: "Key user of Purchasing" },
    role: "keyuser",
    department: "einkauf",
  },
  {
    username: "management",
    name: "Dr. Klaus Richter",
    title: { de: "Geschäftsführung", en: "Executive Management" },
    role: "viewer",
  },
];

/**
 * `POST /api/v1/admin/local-accounts` of each demo user: the username, the display name, an
 * example email (display only), the role and a keyuser's department.
 */
export function accountRequests(users = DEMO_USERS) {
  return users.map(({ username, name, role, department }) => ({
    username,
    displayName: name,
    email: `${username}@muster-antriebstechnik.example`,
    role,
    ...(department === undefined ? {} : { department }),
  }));
}

/** The demo's proposals and Rückfrage ({@link PROPOSALS_FILE}). */
export function readDemoProposals(file = PROPOSALS_FILE) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/**
 * `POST /api/v1/proposals` of each demo proposal, with the username that sends it: edit
 * operations the server re-plans on the head of `main`, from `base` (that head).
 */
export function proposalRequests(demo, base) {
  return demo.proposals.map(({ author, title, note, operations }) => ({
    author,
    body: { source: "operations", title, target: "main", base, operations, note },
  }));
}

/**
 * `POST /api/v1/proposals/:number/comments` of the Rückfrage, with its author and its proposal
 * (an index into the proposals).
 */
export function rueckfrageRequest(demo) {
  const { author, proposal, elementKey, body } = demo.rueckfrage;
  return { author, proposal, body: { body, elementKey, requestsChanges: true } };
}

/**
 * The stand-in AI's script for the interview (`PUT /mock/script` of
 * apps/web/e2e/support/interview-provider-server.mjs): every turn's replies in order, each the
 * answer to one provider request; a turn ends with its text reply.
 */
export function interviewScript(demo) {
  return { steps: demo.interview.turns.flatMap((turn) => turn.steps) };
}

/**
 * The events of an interview turn's `text/event-stream` (one JSON event per `data:` line), or an
 * error unless the turn completed with every tool call accepted: a refused draft would send a
 * proposal without what the script drafted.
 */
export function turnEvents(stream) {
  const events = stream
    .split("\n\n")
    .flatMap((frame) => frame.split("\n").filter((line) => line.startsWith("data: ")))
    .map((line) => JSON.parse(line.slice("data: ".length)));
  const complete = events.at(-1);
  const refused = events.find((event) => event.type === "tool" && event.phase === "refused");
  if (complete?.type !== "complete" || complete.outcome !== "complete" || refused !== undefined) {
    throw new Error(`the interview turn did not complete: ${JSON.stringify(refused ?? complete)}`);
  }
  return events;
}

/**
 * `cookies` (name to value) after a response's `Set-Cookie` headers: each sets its cookie, an
 * empty value (a cleared cookie) removes it. Attributes are dropped: the demo runs on plain http
 * on one host.
 */
export function withSetCookies(cookies, headers) {
  const next = new Map(cookies);
  for (const header of headers) {
    const end = header.indexOf(";");
    const pair = end === -1 ? header : header.slice(0, end);
    const equals = pair.indexOf("=");
    if (equals <= 0) continue;
    const name = pair.slice(0, equals).trim();
    const value = pair.slice(equals + 1).trim();
    if (value === "") next.delete(name);
    else next.set(name, value);
  }
  return next;
}

/**
 * One person's requests to the demo's server, with the cookies the server set (the session).
 * Redirects are not followed:
 * `send` answers the response, `request` the status and the JSON body when it is expected. A
 * `signal` (optional) aborts its requests.
 */
function client(baseUrl, signal) {
  let cookies = new Map();
  async function send(method, url, body) {
    const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await fetch(new URL(url, baseUrl), {
      method,
      redirect: "manual",
      signal,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(cookie === "" ? {} : { cookie }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    cookies = withSetCookies(cookies, response.headers.getSetCookie());
    return response;
  }
  async function request(method, url, body, expected) {
    const response = await send(method, url, body);
    const text = await response.text();
    if (!expected.includes(response.status)) {
      throw new Error(`${method} ${url} answered ${response.status}: ${text.slice(0, 500)}`);
    }
    return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
  }
  return { send, request };
}

/** The password the demo keeps for `username` (`passwords`: by username). */
function passwordOf(passwords, username) {
  const password = passwords?.[username];
  if (typeof password !== "string") throw new Error(`the demo keeps no password for ${username}`);
  return password;
}

/**
 * Signs `username` in on the product's sign-in with their account's password, as the sign-in
 * page's form does. Returns that person's client.
 */
async function signIn(baseUrl, username, passwords) {
  const person = client(baseUrl);
  const credentials = { username, password: passwordOf(passwords, username) };
  await person.request("POST", "/api/v1/auth/login", credentials, [200]);
  return person;
}

/**
 * The demo users' local accounts (ADR-0038), on every `up`: the setup admin creates each one that
 * is missing, with its role and department, and the person's first sign-in replaces the one-time
 * password with the demo's kept one (`passwords`), so nobody is asked to set a password. An
 * account an earlier `up` left with its one-time password gets a new one first; any other
 * account that is there stays as it is. Returns whether it added any.
 */
async function seedAccounts(baseUrl, admin, passwords) {
  const listed = await admin.request("GET", "/api/v1/admin/local-accounts", undefined, [200]);
  if (!listed.body.enabled) {
    throw new Error("the server has local accounts off (C4V_LOCAL_ACCOUNTS): the demo needs them");
  }
  const existing = new Map(listed.body.accounts.map((account) => [account.username, account]));
  let added = false;
  for (const body of accountRequests()) {
    const password = passwordOf(passwords, body.username);
    const account = existing.get(body.username);
    let oneTime;
    if (account === undefined) {
      const created = await admin.request("POST", "/api/v1/admin/local-accounts", body, [201]);
      oneTime = created.body.password;
      added = true;
    } else if (account.mustChangePassword) {
      const reset = `/api/v1/admin/local-accounts/${account.id}/password`;
      oneTime = (await admin.request("POST", reset, undefined, [200])).body.password;
    } else {
      continue;
    }
    const change = { username: body.username, password: oneTime, newPassword: password };
    await client(baseUrl).request("POST", "/api/v1/auth/login/password", change, [200]);
  }
  return added;
}

/**
 * The first `up`'s proposals: each KeyUser proposes their change on the head of `main`, then the
 * Expert asks the Rückfrage. Only while there is no proposal at all, so a later `up` adds none,
 * also after the walkthrough's own proposals. Returns whether it added them.
 */
async function seedProposals(baseUrl, admin, passwords, language) {
  const existing = await admin.request("GET", "/api/v1/proposals?limit=1", undefined, [200]);
  if (existing.body.proposals.length > 0) return false;
  const demo = readDemoProposals(proposalsIn(language));
  const main = await admin.request("GET", "/api/v1/refs/main/workspace", undefined, [200]);
  const numbers = [];
  for (const { author, body } of proposalRequests(demo, main.body.commit)) {
    const person = await signIn(baseUrl, author, passwords);
    const created = await person.request("POST", "/api/v1/proposals", body, [201]);
    numbers.push(created.body.number);
  }
  const rueckfrage = rueckfrageRequest(demo);
  const expert = await signIn(baseUrl, rueckfrage.author, passwords);
  const comments = `/api/v1/proposals/${numbers[rueckfrage.proposal]}/comments`;
  await expert.request("POST", comments, rueckfrage.body, [201]);
  return true;
}

/**
 * The interview of the first `up`, only while there is no interview at all: the stand-in
 * AI gets its script, the admin switches the AI assistant on, the KeyUser starts an interview of
 * their own department, accepts the data notice, answers every turn, reviews the summary and
 * sends it. Then the AI assistant's settings are as before (off in a new demo), so nobody meets
 * the stand-in after its script is used up. Returns the number of the interview's proposal, or
 * undefined when there was an interview already.
 */
async function seedInterview(baseUrl, admin, passwords, mock, language) {
  const existing = await admin.request(
    "GET",
    "/api/v1/interview-invitations?limit=1",
    undefined,
    [200],
  );
  if (existing.body.items.length > 0) return undefined;
  const demo = readDemoProposals(proposalsIn(language));
  const ai = await admin.request("GET", "/api/v1/admin/ai", undefined, [200]);
  if (!ai.body.keyConfigured) {
    throw new Error("the server has no AI key: the interview needs the stand-in AI's settings");
  }
  const scripted = await fetch(new URL("/mock/script", mock.url), {
    method: "PUT",
    headers: { authorization: `Bearer ${mock.key}`, "content-type": "application/json" },
    body: JSON.stringify(interviewScript(demo)),
  });
  if (scripted.status !== 200) {
    throw new Error(
      `the stand-in AI refused its script: ${scripted.status} ${await scripted.text()}`,
    );
  }
  await admin.request("PUT", "/api/v1/admin/ai", { ...ai.body.settings, enabled: true }, [200]);
  try {
    const { author, department, turns } = demo.interview;
    const person = await signIn(baseUrl, author, passwords);
    const started = await person.request("POST", "/api/v1/interviews", { department }, [200]);
    const interview = `/api/v1/interviews/${started.body.invitation.id}`;
    const notice = { noticeVersion: ai.body.dataNotice.version };
    await person.request("POST", `${interview}/begin`, notice, [200]);
    const lease = await person.request("POST", `${interview}/writer`, { takeover: false }, [200]);
    const { writer } = lease.body;
    const revision = async () =>
      (await person.request("GET", interview, undefined, [200])).body.session.revision;
    for (const { answer } of turns) {
      const turn = {
        writer,
        revision: await revision(),
        requestId: randomUUID(),
        locale: language,
      };
      const response = await person.send("POST", `${interview}/turn`, { ...turn, text: answer });
      const stream = await response.text();
      if (response.status !== 200) {
        throw new Error(
          `POST ${interview}/turn answered ${response.status}: ${stream.slice(0, 500)}`,
        );
      }
      turnEvents(stream);
    }
    const version = { writer, revision: await revision() };
    const prepared = await person.request(
      "POST",
      `${interview}/confirmation/prepare`,
      version,
      [200],
    );
    const consent = {
      writer,
      revision: prepared.body.revision,
      confirmationId: prepared.body.id,
      confirmationHash: prepared.body.confirmationHash,
    };
    const accepted = { ...consent, accepted: true };
    await person.request("POST", `${interview}/confirmation`, accepted, [200]);
    const submitted = await person.request("POST", `${interview}/submit`, consent, [200]);
    if (submitted.body.state !== "submitted") {
      throw new Error(`the interview was not submitted: ${JSON.stringify(submitted.body)}`);
    }
    return submitted.body.proposalNumber;
  } finally {
    await admin.request("PUT", "/api/v1/admin/ai", ai.body.settings, [200]);
  }
}

/**
 * After the stack is up, signed in as the setup admin (`admin`: the local admin's credentials):
 * the demo users' accounts with their kept `passwords` (by username), the demo company through
 * the product's loader (only into an empty repository: 409 `not-empty` once anything is there),
 * the proposals while there are none, and the interview while there is none, with the stand-in AI
 * at `mock.url` and its fictional key `mock.key`, all in `language`. Returns what it added now and what the demo
 * holds.
 */
export async function seed({ baseUrl, admin: credentials, passwords, mock, language = "de" }) {
  const admin = client(baseUrl);
  await admin.request("POST", "/api/v1/auth/login", credentials, [200]);
  const accounts = await seedAccounts(baseUrl, admin, passwords);

  const load = await admin.request("POST", "/api/v1/admin/demo", { language }, [201, 409]);
  if (load.status === 409 && load.body?.details?.reason !== "not-empty") {
    throw new Error(`the server did not load the demo: ${JSON.stringify(load.body)}`);
  }
  const proposed = await seedProposals(baseUrl, admin, passwords, language);
  const interviewed = await seedInterview(baseUrl, admin, passwords, mock, language);
  return {
    accounts,
    loaded: load.status === 201,
    proposed,
    interviewed,
    ...(await holdings(admin)),
  };
}

/**
 * What the demo holds, asked by the signed-in admin: its refs and its open proposals (newest
 * first, as the server lists them).
 */
async function holdings(admin) {
  const refs = await admin.request("GET", "/api/v1/refs", undefined, [200]);
  const open = await admin.request("GET", "/api/v1/proposals?status=open", undefined, [200]);
  return {
    // The proposals' branches are listed with the proposals.
    refs: refs.body.refs.map((ref) => ref.name).filter((name) => !name.startsWith("proposal/")),
    proposals: open.body.proposals,
  };
}

/**
 * What a running demo holds, for `pnpm demo status`: signed in as the setup admin
 * (`admin`, its credentials) as the seed is, without adding anything. `signal` (optional) aborts
 * the requests.
 */
export async function demoHoldings({ baseUrl, admin: credentials, signal }) {
  const admin = client(baseUrl, signal);
  await admin.request("POST", "/api/v1/auth/login", credentials, [200]);
  return holdings(admin);
}

/**
 * The lines `up` and `status` print about what the demo holds: the refs and the open proposals
 * (newest first, as the server lists them), each with its author and an open Rückfrage.
 */
export function holdingLines({ refs, proposals }) {
  return [
    `Refs: ${refs.join(", ")}`,
    `Open proposals: ${proposals.length}`,
    ...proposals.map(({ number, title, createdBy, reviewState }) => {
      const rueckfrage = reviewState === "changes_requested" ? ", Rückfrage" : "";
      return `  #${number} ${title} (${createdBy.displayName ?? createdBy.id}${rueckfrage})`;
    }),
  ];
}

/**
 * The lines `up` prints about the content: what it added now, then what the demo holds
 * ({@link holdingLines}).
 */
export function contentLines({ accounts, loaded, proposed, interviewed, refs, proposals }) {
  const { author } = readDemoProposals().interview;
  const interviewee = DEMO_USERS.find((user) => user.username === author)?.name ?? author;
  return [
    loaded
      ? "Loaded the demo company Muster Antriebstechnik."
      : "The repository has content already: kept as it is (pnpm demo down --reset starts over).",
    ...(accounts ? ["Added a local account for each demo user."] : []),
    ...(proposed ? ["Added the KeyUsers' proposals and the Expert's Rückfrage."] : []),
    ...(interviewed === undefined
      ? []
      : [`Added the interview of ${interviewee}, sent as proposal #${interviewed}.`]),
    ...holdingLines({ refs, proposals }),
  ];
}
