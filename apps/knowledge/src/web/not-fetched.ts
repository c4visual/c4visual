/**
 * Why there is no answer to use:
 *
 * - `address`: none that may be asked: not `https`, a name or password in it, or longer than allowed. `host`: not one of the allowed hosts.
 * - `name`: nobody knows it. `not-public`: one of its addresses is not out in the internet. `proxy`: it did not let us through.
 * - `connection`, `certificate`; `redirects`: too many. `elsewhere`: a redirect to where the caller does not go.
 * - `too-slow`, `too-large`, `type`: not the kind of content that was asked for. `encoding`: packed in a way we did not offer, or broken.
 */
export type FetchFailure =
  | "address"
  | "host"
  | "name"
  | "not-public"
  | "proxy"
  | "connection"
  | "certificate"
  | "redirects"
  | "elsewhere"
  | "too-slow"
  | "too-large"
  | "type"
  | "encoding";

/** Carries a fixed code only: a message of Node could quote what the site sent. */
export class NotFetched extends Error {
  readonly reason: FetchFailure;
  constructor(reason: FetchFailure) {
    super(reason);
    this.name = "NotFetched";
    this.reason = reason;
  }
}
