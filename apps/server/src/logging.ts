import { DrizzleQueryError } from "drizzle-orm";
import { DatabaseError } from "pg";
import { stdSerializers } from "pino";
import { CONNECT_TIMEOUT_MESSAGES } from "./db/errors.ts";

// Error graphs are application/library values, not a reason to let logging recurse without bound.
const MAX_OBJECTS = 64;
const MAX_DEPTH = 16;
const MAX_PROPERTIES = 256;
const MAX_PROTOTYPES = 8;
// Node 24 lazily formats ordinary Error stacks through this shared intrinsic getter.
// Only this native accessor is safe to retain; custom stack getters are not executed.
const nativeStackGetter = Object.getOwnPropertyDescriptor(new Error(), "stack")?.get;
// PostgreSQL SQLSTATE classes. Never accept arbitrary driver messages or user-defined properties.
const SQLSTATE_CLASSES = new Set([
  "00",
  "01",
  "02",
  "03",
  "08",
  "09",
  "0A",
  "0B",
  "0F",
  "0L",
  "0P",
  "0Z",
  "20",
  "21",
  "22",
  "23",
  "24",
  "25",
  "26",
  "27",
  "28",
  "2B",
  "2D",
  "2F",
  "34",
  "38",
  "39",
  "3B",
  "3D",
  "3F",
  "40",
  "42",
  "44",
  "53",
  "54",
  "55",
  "57",
  "58",
  "72",
  "F0",
  "HV",
  "P0",
  "XX",
]);
/**
 * Node's codes of a connection that failed: a database error whose cause carries one is
 * logged with it, so "not reachable" and "host does not resolve" differ in the log. An exact
 * list; no other property of a driver error passes.
 */
const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
]);
interface Inspection {
  database: boolean;
  opaque: boolean;
  /** A SQLSTATE of a database error. */
  code?: string;
  /** The first of {@link NETWORK_CODES} anywhere in the graph. */
  networkCode?: string;
  /**
   * One of node-postgres's fixed connect-timeout messages (`CONNECT_TIMEOUT_MESSAGES`) anywhere
   * in the graph: an error without a code, logged as `ETIMEDOUT`.
   */
  connectTimeout?: boolean;
}
interface SafeLogError {
  readonly [key: string]: unknown;
  readonly type: string;
  readonly message: string;
  readonly stack: string;
  readonly code?: string;
}
/** Read data properties only: invoking an error getter can itself throw or reveal private text. */
function propertyDescriptor(value: object, key: PropertyKey): PropertyDescriptor | undefined {
  let current: object | null = value;
  for (let count = 0; current !== null && count < MAX_PROTOTYPES; count++) {
    const descriptor = Object.getOwnPropertyDescriptor(current, key);
    if (descriptor !== undefined) return descriptor;
    current = Object.getPrototypeOf(current);
  }
  if (current !== null) throw new Error("Uninspectable error prototype chain");
  return undefined;
}
function dataProperty(value: object, key: PropertyKey): unknown {
  const descriptor = propertyDescriptor(value, key);
  if (descriptor === undefined) return undefined;
  if (!("value" in descriptor)) throw new Error("Uninspectable error property");
  return descriptor.value;
}
/** Pino also reads non-enumerable standard fields, outside its custom-field iteration. */
function inspectStandardFields(value: object): void {
  for (const key of ["message", "name", "constructor", "stack"]) {
    const descriptor = propertyDescriptor(value, key);
    if (descriptor === undefined || "value" in descriptor) continue;
    if (key !== "stack" || nativeStackGetter === undefined || descriptor.get !== nativeStackGetter)
      throw new Error("Uninspectable standard error property");
  }
  const errorConstructor = dataProperty(value, "constructor");
  if (
    errorConstructor !== null &&
    (typeof errorConstructor === "object" || typeof errorConstructor === "function")
  ) {
    dataProperty(errorConstructor, "name");
    dataProperty(errorConstructor, Symbol.toStringTag);
  }
}
function inspect(error: unknown): Inspection {
  const result: Inspection = { database: false, opaque: false };
  const pending = [{ value: error, depth: 0 }];
  const seen = new Set<object>();
  let properties = 0;
  try {
    while (pending.length > 0) {
      const item = pending.pop();
      if (item === undefined) break;
      const { value, depth } = item;
      if (value === null || typeof value !== "object") continue;
      if (depth > MAX_DEPTH || seen.has(value) || seen.size >= MAX_OBJECTS) {
        result.opaque = true;
        break;
      }
      seen.add(value);
      if (value instanceof DrizzleQueryError || value instanceof DatabaseError) {
        result.database = true;
        const code = dataProperty(value, "code");
        if (
          typeof code === "string" &&
          /^[0-9A-Z]{5}$/.test(code) &&
          SQLSTATE_CLASSES.has(code.slice(0, 2))
        )
          result.code = code;
      }
      if (result.networkCode === undefined) {
        // A data property only; an accessor fails closed below, as every enumerable field does.
        const code = propertyDescriptor(value, "code");
        if (code !== undefined && typeof code.value === "string" && NETWORK_CODES.has(code.value))
          result.networkCode = code.value;
      }
      if (result.connectTimeout !== true) {
        // An exact match of a fixed driver message; the message itself never passes.
        const message = propertyDescriptor(value, "message");
        if (
          message !== undefined &&
          typeof message.value === "string" &&
          CONNECT_TIMEOUT_MESSAGES.has(message.value)
        )
          result.connectTimeout = true;
      }
      inspectStandardFields(value);
      const cause = dataProperty(value, "cause");
      // Pino also supports function-valued causes. Never execute one during privacy inspection.
      if (typeof cause === "function" || typeof dataProperty(value, "toJSON") === "function") {
        result.opaque = true;
        break;
      }
      pending.push({ value: cause, depth: depth + 1 });
      pending.push({ value: dataProperty(value, "errors"), depth: depth + 1 });
      // Pino preserves enumerable error fields, including nested plain metadata objects.
      for (const key in value) {
        if (++properties > MAX_PROPERTIES) {
          result.opaque = true;
          return result;
        }
        if (key !== "cause" && key !== "errors")
          pending.push({ value: dataProperty(value, key), depth: depth + 1 });
      }
    }
  } catch {
    result.opaque = true;
  }
  return result;
}

/** Root app/request/background error boundary. Never copy SQL text, values, stacks or causes. */
export function serializeError(error: Error): SafeLogError {
  const checked = inspect(error);
  if (checked.database)
    return {
      type: "DatabaseError",
      message: "Database operation failed",
      stack: "[redacted]",
      // The SQLSTATE, else the connection's failure (ECONNREFUSED, ENOTFOUND, …), else
      // ETIMEDOUT for the pool's own connect timeout, which carries no code.
      ...(checked.code !== undefined
        ? { code: checked.code }
        : checked.networkCode !== undefined
          ? { code: checked.networkCode }
          : checked.connectTimeout === true
            ? { code: "ETIMEDOUT" }
            : {}),
    };
  if (!checked.opaque) {
    try {
      return stdSerializers.err(error);
    } catch {
      /* Logging must remain safe even for malformed error objects. */
    }
  }
  return { type: "Error", message: "Error details unavailable", stack: "[redacted]" };
}
