import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { LOGIN_TIMEOUT_MS, type PendingLogin } from "./oidc.ts";

export interface SessionCookie {
  readonly name: string;
  /** The session token from a validly signed cookie, or `null`. */
  read(request: FastifyRequest): string | null;
  set(reply: FastifyReply, token: string, expiresAt: Date): void;
  clear(reply: FastifyReply): void;
}

/** The value of a validly signed cookie, or `null`. */
function readSigned(request: FastifyRequest, name: string): string | null {
  const raw = request.cookies[name];
  if (!raw) return null;
  const unsigned = request.unsignCookie(raw);
  return unsigned.valid ? unsigned.value : null;
}

/**
 * The session cookie: signed with the session secret, HttpOnly, SameSite=Lax, and Secure with the
 * `__Host-` prefix when the server is reached over https (`C4V_PUBLIC_URL`).
 */
export function sessionCookie(secure: boolean): SessionCookie {
  const name = secure ? "__Host-c4v_session" : "c4v_session";
  const options = { path: "/", httpOnly: true, sameSite: "lax", secure, signed: true } as const;
  return {
    name,
    read: (request) => readSigned(request, name),
    set(reply, token, expiresAt) {
      reply.setCookie(name, token, { ...options, expires: expiresAt });
    },
    clear(reply) {
      reply.clearCookie(name, options);
    },
  };
}

export interface LoginStateCookie {
  readonly name: string;
  /** The pending login from a validly signed, unexpired cookie, or `null`. */
  read(request: FastifyRequest, now?: Date): PendingLogin | null;
  set(reply: FastifyReply, pending: PendingLogin): void;
  clear(reply: FastifyReply): void;
}

const pendingLogin = z.object({
  state: z.string().min(1).max(256),
  nonce: z.string().min(1).max(256),
  codeVerifier: z.string().min(43).max(128),
  returnTo: z.string().startsWith("/").max(2048),
  expiresAt: z.number(),
});

/** Encodes a pending login as a cookie value (base64url JSON; the cookie signature protects it). */
export function encodePendingLogin(pending: PendingLogin): string {
  return Buffer.from(JSON.stringify(pending), "utf8").toString("base64url");
}

function decodePendingLogin(value: string): PendingLogin | null {
  try {
    const result = pendingLogin.safeParse(JSON.parse(Buffer.from(value, "base64url").toString()));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * The OIDC login state between the redirect to the IdP and the callback: state, nonce and PKCE
 * verifier, signed with the session secret (integrity; HttpOnly keeps it from scripts), valid for
 * {@link LOGIN_TIMEOUT_MS} and cleared by the callback. SameSite=Lax, so the browser sends it on
 * the IdP's top-level redirect back to the callback.
 */
export function loginStateCookie(secure: boolean): LoginStateCookie {
  const name = secure ? "__Host-c4v_oidc" : "c4v_oidc";
  const options = { path: "/", httpOnly: true, sameSite: "lax", secure, signed: true } as const;
  return {
    name,
    read(request, now = new Date()) {
      const value = readSigned(request, name);
      const pending = value === null ? null : decodePendingLogin(value);
      return pending !== null && pending.expiresAt > now.getTime() ? pending : null;
    },
    set(reply, pending) {
      reply.setCookie(name, encodePendingLogin(pending), {
        ...options,
        maxAge: LOGIN_TIMEOUT_MS / 1000,
      });
    },
    clear(reply) {
      reply.clearCookie(name, options);
    },
  };
}
