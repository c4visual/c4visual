// The key the limits per client address count by. The limits themselves, over the routes, are in
// public-demo.test.ts and local-account-throttle.test.ts.

import { describe, expect, test } from "vitest";
import { clientKey } from "../src/auth/client-key.ts";

describe("the key of a client address", () => {
  test("an IPv4 address is its own key", () => {
    expect(clientKey("203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("203.0.113.8")).not.toBe(clientKey("203.0.113.7"));
  });

  test("every address of an IPv6 /64 has one key, however it is written", () => {
    for (const address of [
      "2001:db8:1:2::1",
      "2001:db8:1:2::",
      "2001:db8:1:2:ffff:ffff:ffff:ffff",
      "2001:0DB8:0001:0002:0000:0000:0000:0009",
      "2001:db8:1:2::192.0.2.1",
      "2001:db8:1:2::1%eth0",
    ]) {
      expect(clientKey(address), address).toBe("2001:db8:1:2::/64");
    }
  });

  test("another /64 has another key, also where the network part holds zeros", () => {
    expect(clientKey("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
    expect(clientKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientKey("2001:db8:0:1::1")).toBe("2001:db8:0:1::/64");
    expect(clientKey("::1")).toBe("0:0:0:0::/64");
  });

  test("an IPv4-mapped address counts as its IPv4 address", () => {
    expect(clientKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("::ffff:cb00:7108")).toBe("203.0.113.8");
    expect(clientKey("::ffff:0.0.0.9")).toBe("0.0.0.9");
  });

  test("what is no address stays as it is", () => {
    expect(clientKey("")).toBe("");
    expect(clientKey("unknown")).toBe("unknown");
  });
});
