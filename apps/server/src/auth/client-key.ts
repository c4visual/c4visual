import { isIPv6 } from "node:net";

/** The eight groups of a valid IPv6 address, as lower-case hex without leading zeros. */
function groupsOf(address: string): string[] {
  // The URL parser writes every spelling of an address the same way, a dotted IPv4 tail included.
  const [head = "", tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const split = (part: string) => (part === "" ? [] : part.split(":"));
  if (tail === undefined) return split(head);
  const [before, after] = [split(head), split(tail)];
  const zeros = Array<string>(8 - before.length - after.length).fill("0");
  return [...before, ...zeros, ...after];
}

/**
 * What the limits per client address count by: an IPv4 address itself, an IPv6 address by its
 * /64 network. A /64 is the network of one connection, and a device changes its address within
 * it (privacy extensions). An IPv4-mapped address (`::ffff:192.0.2.1`, how a dual-stack
 * socket names an IPv4 client) counts as its IPv4 address, or all of IPv4 would share one key.
 *
 * `address` is Fastify's `request.ip`. The logs keep the full address.
 */
export function clientKey(address: string): string {
  const [bare = address] = address.split("%", 1);
  if (!isIPv6(bare)) return address;
  const groups = groupsOf(bare);
  if (groups.slice(0, 5).every((group) => group === "0") && groups[5] === "ffff") {
    return groups
      .slice(6)
      .flatMap((group) => {
        const value = Number.parseInt(group, 16);
        return [value >> 8, value & 0xff];
      })
      .join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}
