import { describe, expect, test } from "vitest";
import {
  DEFAULT_SCRYPT_PARAMS,
  hashPassword,
  isPasswordHash,
  safeEqual,
  verifyPassword,
} from "../src/auth/password.ts";
import { FAST_SCRYPT } from "./helpers.ts";

describe("password hashing", () => {
  test("verifies the right password and rejects others", async () => {
    const hash = await hashPassword("correct horse battery staple", FAST_SCRYPT);
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
    expect(await verifyPassword("correct horse battery stapl", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  test("encodes the cost parameters and a random salt", async () => {
    const first = await hashPassword("same password", FAST_SCRYPT);
    const second = await hashPassword("same password", FAST_SCRYPT);
    expect(first).toMatch(/^scrypt:ln=10,r=8,p=1:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
  });

  test("uses the default cost unless told otherwise", async () => {
    const { ln, r, p } = DEFAULT_SCRYPT_PARAMS;
    const hash = await hashPassword("default cost password");
    expect(hash.startsWith(`scrypt:ln=${ln},r=${r},p=${p}:`)).toBe(true);
    expect(await verifyPassword("default cost password", hash)).toBe(true);
  });

  test("recognizes only well-formed hashes", async () => {
    const hash = await hashPassword("some password", FAST_SCRYPT);
    expect(isPasswordHash(hash)).toBe(true);
    expect(isPasswordHash(hash.replace("ln=10", "ln=40"))).toBe(false);
    expect(isPasswordHash("$2b$10$N9qo8uLOickgx2ZMRZoMye")).toBe(false);
    expect(isPasswordHash("")).toBe(false);
    expect(await verifyPassword("some password", "not a hash")).toBe(false);
  });
});

describe("safeEqual", () => {
  test("compares strings of any length", () => {
    expect(safeEqual("admin", "admin")).toBe(true);
    expect(safeEqual("admin", "admin2")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});
