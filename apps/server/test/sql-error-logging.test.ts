import { DrizzleQueryError } from "drizzle-orm";
import { fastify } from "fastify";
import { DatabaseError } from "pg";
import { stdSerializers } from "pino";
import { expect, test } from "vitest";
import { serializeError } from "../src/logging.ts";

const TOKEN = "FICTIONAL_OIDC_TOKEN_LOG_PROBE";
const TRANSCRIPT = "FICTIONAL_TRANSCRIPT_LOG_PROBE";

function postgres() {
  const error = new DatabaseError(`constraint failed: ${TOKEN}`, 0, "error");
  error.code = "23514";
  error.detail = `Failing row contains ${TRANSCRIPT}`;
  error.hint = TOKEN;
  error.where = TRANSCRIPT;
  return error;
}
function drizzle() {
  return new DrizzleQueryError(
    `insert into fictional_table values ($1) -- ${TOKEN}`,
    [TRANSCRIPT],
    postgres(),
  );
}
function output(error: Error) {
  const lines: string[] = [];
  const app = fastify({
    logger: {
      serializers: { err: serializeError },
      stream: { write: (line) => void lines.push(line) },
    },
  });
  app.log.error({ err: error }, "background task failed");
  return JSON.parse(lines.join("")) as { err: Record<string, unknown> };
}
function safe(error: Error) {
  const result = output(error);
  const text = JSON.stringify(result);
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain(TRANSCRIPT);
  expect(result.err).toMatchObject({
    type: "DatabaseError",
    message: "Database operation failed",
    stack: "[redacted]",
  });
  expect(Object.keys(result.err).sort()).toEqual(["code", "message", "stack", "type"]);
  expect(result.err.code).toBe("23514");
}

test.each([
  ["Drizzle query and parameters", drizzle],
  ["PostgreSQL row/detail/hint", postgres],
  [
    "nested cause",
    () => new Error("outer failure", { cause: new Error("middle", { cause: drizzle() }) }),
  ],
  [
    "aggregate member",
    () => new AggregateError([new Error("ordinary"), drizzle()], "batch failed"),
  ],
  [
    "enumerable error property",
    () => Object.assign(new Error("wrapped"), { originalError: drizzle() }),
  ],
  [
    "nested metadata object",
    () => Object.assign(new Error("wrapped"), { metadata: { failure: drizzle() } }),
  ],
])("suppresses fictional SQL values in actual JSON output: %s", (_name, makeError) =>
  safe(makeError()),
);

test("request child loggers inherit the same database protection", async () => {
  const lines: string[] = [];
  const app = fastify({
    logger: {
      serializers: { err: serializeError },
      stream: { write: (line) => void lines.push(line) },
    },
  });
  app.get("/fictional-log-probe", (request) => {
    request.log.error({ err: drizzle() }, "request failed");
    return { ok: true };
  });
  try {
    expect((await app.inject("/fictional-log-probe")).statusCode).toBe(200);
    expect(lines.join("")).not.toContain(TOKEN);
    expect(lines.join("")).not.toContain(TRANSCRIPT);
    expect(
      lines.map((line) => JSON.parse(line)).find((entry) => entry.msg === "request failed").err
        .code,
    ).toBe("23514");
  } finally {
    await app.close();
  }
});

test("preserves the default useful representation of ordinary errors and causes", () => {
  const error = Object.assign(
    new Error("workspace unavailable", { cause: new Error("connection refused") }),
    { code: "ECONNREFUSED", attempt: 3 },
  );
  expect(output(error).err).toEqual(JSON.parse(JSON.stringify(stdSerializers.err(error))));
});

test("fails closed on a cause cycle without recursing or throwing", () => {
  const error = new Error("ordinary cyclic wrapper");
  error.cause = error;
  const result = output(error).err;
  expect(result).toEqual({
    type: "Error",
    message: "Error details unavailable",
    stack: "[redacted]",
  });
});

test("fails closed when a SQL cause lies beyond the bounded inspection depth", () => {
  let error: Error = drizzle();
  for (let index = 0; index < 40; index++) error = new Error("wrapper", { cause: error });
  const result = output(error).err;
  expect(result).toEqual({
    type: "Error",
    message: "Error details unavailable",
    stack: "[redacted]",
  });
});

test("does not expose malformed database error codes", () => {
  const error = postgres();
  error.code = TOKEN;
  const result = output(error).err;
  expect(result).toEqual({
    type: "DatabaseError",
    message: "Database operation failed",
    stack: "[redacted]",
  });
});

test("fails closed on an uninspectable cause getter", () => {
  const error = new Error("wrapper");
  Object.defineProperty(error, "cause", {
    get() {
      throw new Error(TOKEN);
    },
  });
  expect(output(error).err).toEqual({
    type: "Error",
    message: "Error details unavailable",
    stack: "[redacted]",
  });
});

test("fails closed on a wide error graph before reaching private SQL fields", () => {
  const error = Object.assign(new Error("many wrappers"), {
    children: Array.from({ length: 100 }, () => new Error("ordinary")),
    buried: drizzle(),
  });
  const logged = output(error).err;
  expect(JSON.stringify(logged)).not.toContain(TOKEN);
  expect(JSON.stringify(logged)).not.toContain(TRANSCRIPT);
  expect(logged.stack).toBe("[redacted]");
});

test("suppresses cycles in nested enumerable metadata", () => {
  const metadata: { self?: unknown } = {};
  metadata.self = metadata;
  expect(output(Object.assign(new Error("cycle"), { metadata })).err).toEqual({
    type: "Error",
    message: "Error details unavailable",
    stack: "[redacted]",
  });
});

test("does not invoke a dynamic cause or custom metadata serializer", () => {
  let called = false;
  const cause = () => {
    called = true;
    return drizzle();
  };
  const first = Object.assign(new Error("function cause"), { cause });
  const second = Object.assign(new Error("metadata serializer"), { metadata: { toJSON: cause } });
  for (const error of [first, second]) expect(output(error).err.stack).toBe("[redacted]");
  expect(called).toBe(false);
});

test("rejects a syntactically plausible but unknown SQLSTATE class", () => {
  const error = postgres();
  error.code = "ZZ999";
  expect(output(error).err).not.toHaveProperty("code");
});

test("ordinary aggregate errors preserve the public default serializer", () => {
  const error = new AggregateError([new Error("first"), new Error("second")], "several failures");
  expect(output(error).err).toEqual(JSON.parse(JSON.stringify(stdSerializers.err(error))));
});

test.each(["stack", "message", "name", "constructor"])(
  "does not invoke a custom non-enumerable %s getter",
  (field) => {
    let calls = 0;
    const error = new Error("ordinary wrapper");
    Object.defineProperty(error, field, {
      configurable: true,
      get() {
        calls++;
        return TRANSCRIPT;
      },
    });
    expect(output(error).err).toEqual({
      type: "Error",
      message: "Error details unavailable",
      stack: "[redacted]",
    });
    expect(calls).toBe(0);
  },
);

test("does not invoke a custom constructor name getter", () => {
  let calls = 0;
  const errorConstructor = function FictionalError() {};
  Object.defineProperty(errorConstructor, "name", {
    get() {
      calls++;
      return TOKEN;
    },
  });
  const error = new Error("ordinary wrapper");
  Object.defineProperty(error, "constructor", { value: errorConstructor });
  expect(output(error).err).toEqual({
    type: "Error",
    message: "Error details unavailable",
    stack: "[redacted]",
  });
  expect(calls).toBe(0);
});
