/**
 * Whether `hostname` is this machine: `localhost`, `127.0.0.1` or `::1`, the last with the
 * brackets of `URL.hostname` or without. The one list for every rule that lets plain http or an
 * unencrypted login through on loopback only: OAuth redirect URIs, an http issuer, the Origin
 * check, the sign-in's cookie warning and the SMTP server.
 */
export function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}
