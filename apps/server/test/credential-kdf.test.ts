// Count the actual native KDF boundary, not calls to a password helper. Every normal
// invocation below delegates to Node's real scrypt; startup work is measured separately from
// fresh and repeated credential attempts. No elapsed-time or equal-timing assertion is made.
import { scrypt } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createCredentials, LOCAL_ACCOUNT_PROVIDER } from "../src/auth/local-accounts.ts";
import { createLocalAdmin } from "../src/auth/local-admin.ts";
import { DEFAULT_SCRYPT_PARAMS, hashPassword, type ScryptParams } from "../src/auth/password.ts";
import { localAccounts, users } from "../src/db/schema.ts";
import { FAST_SCRYPT, useTestDatabases } from "./helpers.ts";

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, scrypt: vi.fn(actual.scrypt) };
});

const native = await vi.importActual<typeof import("node:crypto")>("node:crypto");
const kdf = vi.mocked(scrypt);
const newDatabase = useTestDatabases();
const USERNAME = "fixture.user";
const PASSWORD = "fixture account password";
const WRONG = "another fixture password";
const UNKNOWN_ID = "00000000-0000-0000-0000-000000000001";
// Distinct from the dummy's cost: a disabled row must still verify its own stored hash.
const STORED_COST: ScryptParams = { ...FAST_SCRYPT, p: 2 };

beforeEach(() => {
  kdf.mockClear();
});
afterEach(() => {
  kdf.mockImplementation(native.scrypt);
});

function expectKdfs(count: number, params: ScryptParams = FAST_SCRYPT): void {
  expect(kdf).toHaveBeenCalledTimes(count);
  for (const call of kdf.mock.calls) {
    expect(call[2]).toBe(32);
    expect(call[3]).toEqual({
      N: 2 ** params.ln,
      r: params.r,
      p: params.p,
      maxmem: 256 * 2 ** params.ln * params.r,
    });
  }
}

async function accountFixture(disabled = false) {
  const { db } = await newDatabase();
  const passwordHash = await hashPassword(PASSWORD, STORED_COST);
  // Fixture setup is a real KDF too, deliberately excluded from initialization/attempt counts.
  expectKdfs(1, STORED_COST);
  const [user] = await db
    .insert(users)
    .values({ provider: LOCAL_ACCOUNT_PROVIDER, subject: USERNAME })
    .returning({ id: users.id });
  if (user === undefined) throw new Error("No fixture account was inserted");
  await db.insert(localAccounts).values({
    userId: user.id,
    passwordHash,
    mustChangePassword: true,
    disabledAt: disabled ? new Date("2026-11-15T00:00:00Z") : null,
  });
  kdf.mockClear();
  return { db, userId: user.id };
}

const attempts = [
  { case: "known", username: " FIXTURE.USER ", password: PASSWORD, disabled: false },
  { case: "unknown", username: "missing.user", password: PASSWORD, disabled: false },
  { case: "wrong password", username: USERNAME, password: WRONG, disabled: false },
  { case: "disabled", username: USERNAME, password: PASSWORD, disabled: true },
] as const;

test.each(attempts)(
  "fresh $case verification performs one native KDF after initialization",
  async (attempt) => {
    const { db } = await accountFixture(attempt.disabled);
    const credentials = await createCredentials({
      db,
      localAdmin: null,
      localAccounts: true,
      scryptParams: FAST_SCRYPT,
    });
    expectKdfs(1);
    kdf.mockClear();

    const outcome = await credentials.verify(attempt.username, attempt.password);
    expect(outcome).toMatchObject(
      attempt.case === "known"
        ? { kind: "account", mustChangePassword: true }
        : { kind: "refused" },
    );
    expectKdfs(1, attempt.case === "unknown" ? FAST_SCRYPT : STORED_COST);
    if (attempt.case === "unknown") {
      kdf.mockClear();
      expect(await credentials.verify(attempt.username, attempt.password)).toEqual({
        kind: "refused",
      });
      expectKdfs(1);
    }
  },
);

test.each(attempts)("verifyAccount for $case performs one native KDF", async (attempt) => {
  const { db, userId } = await accountFixture(attempt.disabled);
  const credentials = await createCredentials({
    db,
    localAdmin: null,
    localAccounts: true,
    scryptParams: FAST_SCRYPT,
  });
  expectKdfs(1);
  kdf.mockClear();
  const outcome = await credentials.verifyAccount(
    attempt.case === "unknown" ? UNKNOWN_ID : userId,
    attempt.password,
  );
  expect(outcome).toMatchObject(
    attempt.case === "known" ? { kind: "account", mustChangePassword: true } : { kind: "refused" },
  );
  expectKdfs(1, attempt.case === "unknown" ? FAST_SCRYPT : STORED_COST);
});

test("credentials do not resolve until the real startup KDF has completed", async () => {
  const { db } = await newDatabase();
  let release = () => {};
  let hashed = () => {};
  const derived = new Promise<void>((resolve) => {
    hashed = resolve;
  });
  kdf.mockImplementationOnce((password, salt, length, options, callback) => {
    native.scrypt(password, salt, length, options, (error, key) => {
      release = () => callback(error, key);
      hashed();
    });
  });
  let ready = false;
  const initializing = createCredentials({
    db,
    localAdmin: null,
    localAccounts: true,
    scryptParams: FAST_SCRYPT,
  }).then((credentials) => {
    ready = true;
    return credentials;
  });
  await derived;
  expect(ready).toBe(false);
  expectKdfs(1);
  release();
  const credentials = await initializing;
  expect(ready).toBe(true);
  kdf.mockClear();
  expect(await credentials.verify("missing.user", WRONG)).toEqual({ kind: "refused" });
  expectKdfs(1);
});

test("native initialization failure rejects construction without a retry", async () => {
  const { db } = await newDatabase();
  await expect(
    createCredentials({
      db,
      localAdmin: null,
      localAccounts: true,
      scryptParams: { ...FAST_SCRYPT, r: -1 },
    }),
  ).rejects.toBeInstanceOf(RangeError);
  expect(kdf).toHaveBeenCalledTimes(1);
});

test("startup and unknown verification preserve the production default cost", async () => {
  const { db } = await newDatabase();
  const credentials = await createCredentials({ db, localAdmin: null, localAccounts: true });
  expectKdfs(1, DEFAULT_SCRYPT_PARAMS);
  kdf.mockClear();
  expect(await credentials.verify("missing.user", WRONG)).toEqual({ kind: "refused" });
  expectKdfs(1, DEFAULT_SCRYPT_PARAMS);
});

test("the bootstrap admin keeps precedence and its stored-hash cost", async () => {
  const { db } = await accountFixture();
  const adminPassword = "fixture bootstrap password";
  const passwordHash = await hashPassword(adminPassword, STORED_COST);
  expectKdfs(1, STORED_COST);
  const localAdmin = createLocalAdmin({ username: USERNAME, passwordHash });
  kdf.mockClear();
  const credentials = await createCredentials({
    db,
    localAdmin,
    localAccounts: true,
    scryptParams: FAST_SCRYPT,
  });
  expectKdfs(1);
  for (const [password, kind] of [
    [adminPassword, "admin"],
    [PASSWORD, "refused"],
  ] as const) {
    kdf.mockClear();
    expect(await credentials.verify(USERNAME, password)).toEqual({ kind });
    expectKdfs(1, STORED_COST);
  }
});

test("plain bootstrap preparation and stand-in initialization are separate from attempts", async () => {
  const { db } = await newDatabase();
  const localAdmin = createLocalAdmin({ username: "bootstrap", password: PASSWORD }, FAST_SCRYPT);
  expectKdfs(1);
  const credentials = await createCredentials({
    db,
    localAdmin,
    localAccounts: false,
    scryptParams: FAST_SCRYPT,
  });
  expectKdfs(2);
  kdf.mockClear();
  expect(await credentials.verify("bootstrap", PASSWORD)).toEqual({ kind: "admin" });
  expectKdfs(1);
});

test("managed accounts off with a bootstrap admin still checks the stand-in once", async () => {
  const { db, userId } = await accountFixture();
  const passwordHash = await hashPassword(WRONG, FAST_SCRYPT);
  expectKdfs(1);
  const credentials = await createCredentials({
    db,
    localAdmin: createLocalAdmin({ username: "bootstrap", passwordHash }),
    localAccounts: false,
    scryptParams: FAST_SCRYPT,
  });
  expectKdfs(2);
  kdf.mockClear();
  expect(await credentials.verify(USERNAME, PASSWORD)).toEqual({ kind: "refused" });
  expectKdfs(1);
  kdf.mockClear();
  expect(await credentials.verifyAccount(userId, PASSWORD)).toEqual({ kind: "refused" });
  expectKdfs(1);
});

test("both local methods off prepare no stand-in and refuse even stored accounts without a KDF", async () => {
  const { db, userId } = await accountFixture();
  const credentials = await createCredentials({
    db,
    localAdmin: null,
    localAccounts: false,
    scryptParams: FAST_SCRYPT,
  });
  expectKdfs(0);
  expect(await credentials.verify(USERNAME, PASSWORD)).toEqual({ kind: "refused" });
  expect(await credentials.verify("missing.user", WRONG)).toEqual({ kind: "refused" });
  expect(await credentials.verifyAccount(userId, PASSWORD)).toEqual({ kind: "refused" });
  expect(await credentials.verifyAccount(UNKNOWN_ID, WRONG)).toEqual({ kind: "refused" });
  expectKdfs(0);
});
