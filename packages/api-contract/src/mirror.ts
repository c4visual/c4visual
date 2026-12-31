import { z } from "zod";
import { CommitId, IsoDateTime } from "./primitives";

// The push mirror's status (ADR-0031): Administration → "Spiegelung". The mirror is
// configured by the server's environment only; these schemas carry no URL with user info,
// no token, no header and no request field that could point the mirror elsewhere.

/**
 * The environment variables of the mirror, for a page that names what to set. `token` or
 * `tokenFile` (one only) holds the credential; `username` and `caFile` are optional.
 */
export const MIRROR_VARIABLES = {
  url: "C4V_MIRROR_URL",
  token: "C4V_MIRROR_TOKEN",
  tokenFile: "C4V_MIRROR_TOKEN_FILE",
  username: "C4V_MIRROR_USERNAME",
  caFile: "C4V_MIRROR_CA_FILE",
} as const;

/** The variables the mirror needs to run: the URL and the token (or its `_FILE`). */
export const MIRROR_REQUIRED_VARIABLES = [MIRROR_VARIABLES.url, MIRROR_VARIABLES.token] as const;

export const MirrorRequiredVariable = z.enum(MIRROR_REQUIRED_VARIABLES);

export type MirrorRequiredVariable = z.infer<typeof MirrorRequiredVariable>;

/**
 * `off`: not configured; `running`: a push runs (or the startup push has not ended yet); `ok`:
 * the last push succeeded, or, while `lastSuccessAt` is `null`, the repository is empty and nothing
 * was pushed yet; `failing`: it failed (the mirror retries by itself).
 */
export const MIRROR_STATES = ["off", "ok", "running", "failing"] as const;

export const MirrorState = z.enum(MIRROR_STATES);

export type MirrorState = z.infer<typeof MirrorState>;

/** One ref the last successful push sent: its short name and commit (a snapshot's tag peeled). */
export const MirroredRefStatus = z.object({
  /** `main`, `scenario/erp-2027`, `snapshot/ist-2026`. */
  name: z.string().min(1),
  commit: CommitId,
});

export type MirroredRefStatus = z.infer<typeof MirroredRefStatus>;

/**
 * Answer of `mirrorStatus` and `syncMirror`. Never a token or a header.
 *
 * - `configured`: the mirror runs (both `C4V_MIRROR_URL` and a token are set);
 *   `credentialConfigured`: a token is set (`C4V_MIRROR_TOKEN` or its `_FILE`), never its value.
 * - `url`: the target as configured (user info is refused at startup); `null` while unset.
 * - `missing`: the required variables still to set (empty when `configured`).
 * - `lastAttemptAt`: when the last push started; `lastSuccessAt`: when the last successful one
 *   ended; both `null` before the first since the server started (the status lives in memory).
 * - `lastError`: the last failure's sanitised message (URLs cut to their host, no token) and when
 *   the current run of failures began; `null` after a success.
 * - `refs`: the refs and commits of the last successful push, sorted by name.
 */
export const MirrorStatusResponse = z.object({
  state: MirrorState,
  configured: z.boolean(),
  credentialConfigured: z.boolean(),
  url: z.string().nullable(),
  missing: z.array(MirrorRequiredVariable),
  lastAttemptAt: IsoDateTime.nullable(),
  lastSuccessAt: IsoDateTime.nullable(),
  lastError: z.object({ message: z.string(), since: IsoDateTime }).nullable(),
  refs: z.array(MirroredRefStatus),
});

export type MirrorStatusResponse = z.infer<typeof MirrorStatusResponse>;
