// Which hosts a wiki may be read from (`C4V_KNOWLEDGE_HOSTS`): an exact name and its port, and nothing that could mean another machine.
import { expect, test } from "vitest";
import { knowledgeHostOf, readKnowledgeHosts } from "../src";

test("names stand between commas or spaces, each once, with port 443 when none is named", () => {
  expect(
    readKnowledgeHosts(" wiki.example.com, Docs.Example.com:8443\nwiki.example.com:443 "),
  ).toEqual({ hosts: ["wiki.example.com:443", "docs.example.com:8443"], problems: [] });
  for (const empty of [undefined, "", " , "])
    expect(readKnowledgeHosts(empty)).toEqual({ hosts: [], problems: [] });
});

test.each([
  "localhost",
  "10.1.2.3",
  "0x7f.0x1",
  "[::1]:443",
  "*.example.com",
  "https://wiki.example.com",
  "wiki.example.com/help",
  "wiki.example.com:0",
  "wiki.example.com:65536",
  "wiki.example.com:https",
  "wiki..example.com",
  "müller.example.com",
  `${"a".repeat(64)}.example.com`,
  `${"a.".repeat(126)}example`,
])("%s is no host", (entry) => {
  const { hosts, problems } = readKnowledgeHosts(`${entry},wiki.example.com`);
  // The right one beside it still counts.
  expect(hosts).toEqual(["wiki.example.com:443"]);
  expect(problems).toEqual([expect.stringContaining(`"${entry.slice(0, 100)}" is no host`)]);
});

test("more than 100 hosts are said", () => {
  const names = (count: number) =>
    Array.from({ length: count }, (_, at) => `w${at}.example.com`).join(",");
  expect(readKnowledgeHosts(names(100)).problems).toEqual([]);
  expect(readKnowledgeHosts(names(101)).problems).toEqual(["names more than 100 hosts"]);
});

test("an address is compared as the list writes it, and only https can be on the list", () => {
  /** What `URL` makes of an address: no port when it is the usual one. */
  const of = (hostname: string, port = "", protocol = "https:") =>
    knowledgeHostOf({ protocol, hostname, port });
  expect(of("wiki.example.com")).toBe("wiki.example.com:443");
  expect(of("wiki.example.com", "8443")).toBe("wiki.example.com:8443");
  expect(of("wiki.example.com", "", "http:")).toBeUndefined();
  for (const never of ["localhost", "127.0.0.1", "[::1]"]) expect(of(never), never).toBeUndefined();
});
