import { EventEmitter } from "node:events";
import { type ClientBase, Pool } from "pg";
import { beforeEach, expect, test, vi } from "vitest";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const driver = vi.hoisted(() => ({
  construct: vi.fn(),
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
}));
vi.mock("pg", async (importOriginal) => ({
  ...(await importOriginal<typeof import("pg")>()),
  Client: class {
    constructor(config: unknown) {
      driver.construct(config);
    }
    connect = driver.connect;
    query = driver.query;
    end = driver.end;
  },
}));

const ADMIN_URL = "postgres://fixture-admin.invalid/postgres";
const NAME = "c4v_load_0123456789ab";
const ACTIVITY = "select 1 from pg_stat_activity where datname = $1 limit 1";
const DROP = `drop database if exists ${NAME}`;

beforeEach(() => {
  vi.resetAllMocks();
  driver.connect.mockResolvedValue(undefined);
  driver.query.mockResolvedValue({ rows: [] });
  driver.end.mockResolvedValue(undefined);
});

test("a resolved pool close is not disposal: drop waits for the exact database's last backend", async () => {
  let backendAlive = true;
  let finishClientEnd = () => {};
  class DelayedClient extends EventEmitter {
    _queryable = true;
    _ending = false;
    connect(callback: (error: null) => void) {
      callback(null);
    }
    end(callback: () => void) {
      this._ending = true;
      finishClientEnd = () => {
        backendAlive = false;
        this.emit("end");
        callback();
      };
    }
  }
  // Use the locked pg-pool implementation with just its client's network ending controlled.
  // ClientBase's query methods are unused: this proof only acquires, releases and ends it.
  const pool = new Pool({ Client: DelayedClient as unknown as new () => ClientBase });
  const removed = vi.fn();
  pool.on("remove", removed);
  const pooled = await pool.connect();
  pooled.release();
  await pool.end();
  expect(backendAlive).toBe(true);
  expect(removed).not.toHaveBeenCalled();
  let observed = () => {};
  const firstObservation = new Promise<void>((resolve) => {
    observed = resolve;
  });
  driver.query.mockImplementation(async (statement: string) => {
    if (statement === ACTIVITY) {
      observed();
      return { rows: backendAlive ? [{ "?column?": 1 }] : [] };
    }
    expect(statement).toBe(DROP);
    expect(backendAlive).toBe(false);
    return { rows: [] };
  });
  const disposal = dropOwnedPostgresDatabase(ADMIN_URL, NAME);
  await firstObservation;
  expect(driver.query).toHaveBeenCalledWith(ACTIVITY, [NAME]);
  expect(driver.query.mock.calls.some(([statement]) => statement === DROP)).toBe(false);
  expect(driver.end).not.toHaveBeenCalled();
  // Release the controlled backend, rather than guessing how long a disconnect takes.
  finishClientEnd();
  await disposal;
  expect(removed).toHaveBeenCalledOnce();
  expect(driver.construct).toHaveBeenCalledWith({ connectionString: ADMIN_URL });
  expect(
    driver.query.mock.calls.filter(([statement]) => statement === ACTIVITY).length,
  ).toBeGreaterThan(1);
  expect(driver.query).toHaveBeenLastCalledWith(DROP);
  expect(driver.end).toHaveBeenCalledOnce();
});

test.each([
  "postgres",
  "c4v_load_bad",
  "c4v_load_0123456789ab;drop database postgres",
  "other_0123456789ab",
])("refuses a non-owned database before opening the admin connection: %s", async (name) => {
  await expect(dropOwnedPostgresDatabase(ADMIN_URL, name)).rejects.toThrow(
    "Invalid owned database name",
  );
  expect(driver.construct).not.toHaveBeenCalled();
});

test.each(["connect", "activity", "drop", "end"])(
  "propagates %s errors without dropping early or retrying",
  async (stage) => {
    const failure = new Error(`controlled ${stage} failure`);
    if (stage === "connect") driver.connect.mockRejectedValue(failure);
    if (stage === "activity") driver.query.mockRejectedValue(failure);
    if (stage === "drop")
      driver.query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(failure);
    if (stage === "end") driver.end.mockRejectedValue(failure);
    await expect(dropOwnedPostgresDatabase(ADMIN_URL, NAME)).rejects.toBe(failure);
    expect(driver.end).toHaveBeenCalledOnce();
    expect(driver.query.mock.calls.filter(([statement]) => statement === DROP)).toHaveLength(
      stage === "drop" || stage === "end" ? 1 : 0,
    );
  },
);
