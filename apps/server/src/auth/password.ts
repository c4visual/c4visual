import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * scrypt cost parameters: N = 2^ln, block size r, parallelization p. The default is the OWASP
 * equivalent of N=2^17, r=8, p=1 that needs 16 MiB instead of 128 MiB per hash, so concurrent
 * login attempts (at most one per libuv thread) cannot exhaust a small container's memory.
 */
export interface ScryptParams {
  readonly ln: number;
  readonly r: number;
  readonly p: number;
}

export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { ln: 14, r: 8, p: 5 };

const SALT_BYTES = 16;
const KEY_BYTES = 32;

/**
 * Hash format: `scrypt:ln=<ln>,r=<r>,p=<p>:<salt>:<key>`, salt and key in base64url. It avoids `$`
 * on purpose so it survives `.env` files, shells and compose interpolation unquoted.
 */
const HASH_PATTERN =
  /^scrypt:ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2}):([A-Za-z0-9_-]{16,}):([A-Za-z0-9_-]{32,})$/;

interface ParsedHash {
  readonly params: ScryptParams;
  readonly salt: Buffer;
  readonly key: Buffer;
}

function parseHash(hash: string): ParsedHash | null {
  const match = HASH_PATTERN.exec(hash);
  if (!match) return null;
  const [, ln, r, p, salt, key] = match;
  const params = { ln: Number(ln), r: Number(r), p: Number(p) };
  if (params.ln < 10 || params.ln > 20 || params.r < 1 || params.r > 32) return null;
  if (params.p < 1 || params.p > 16) return null;
  return {
    params,
    salt: Buffer.from(salt ?? "", "base64url"),
    key: Buffer.from(key ?? "", "base64url"),
  };
}

/** True if `hash` is a password hash this module can verify (see {@link hashPassword}). */
export function isPasswordHash(hash: string): boolean {
  return parseHash(hash) !== null;
}

function deriveKey(
  password: string,
  salt: Buffer,
  params: ScryptParams,
  length: number,
): Promise<Buffer> {
  const N = 2 ** params.ln;
  // scrypt needs 128 * N * r bytes; Node's default limit (32 MiB) is too low for larger N.
  const maxmem = 256 * N * params.r;
  return new Promise((resolve, reject) => {
    scrypt(password, salt, length, { N, r: params.r, p: params.p, maxmem }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

/** Hashes a password with scrypt and a random salt. */
export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, params, KEY_BYTES);
  const encoded = `ln=${params.ln},r=${params.r},p=${params.p}`;
  return `scrypt:${encoded}:${salt.toString("base64url")}:${key.toString("base64url")}`;
}

/** Checks a password against a hash from {@link hashPassword} in constant time. */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const parsed = parseHash(hash);
  if (!parsed) return false;
  const key = await deriveKey(password, parsed.salt, parsed.params, parsed.key.length);
  return timingSafeEqual(key, parsed.key);
}

/** Compares two strings in constant time (independent of where they differ and of their lengths). */
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(a), digest(b));
}
