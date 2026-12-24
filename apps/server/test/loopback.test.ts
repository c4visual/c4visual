import { expect, test } from "vitest";
import { isLoopbackHost } from "../src/loopback.ts";

test.each([
  ["localhost", true],
  ["127.0.0.1", true],
  // `URL.hostname` keeps the brackets, a host taken apart (the SMTP server's) has none.
  ["[::1]", true],
  ["::1", true],
  ["127.0.0.2", false],
  ["localhost.example.com", false],
  ["c4visual.localhost", false],
  ["192.168.1.20", false],
  ["[::2]", false],
  ["", false],
])("isLoopbackHost(%s) is %s", (hostname, loopback) => {
  expect(isLoopbackHost(hostname)).toBe(loopback);
});
