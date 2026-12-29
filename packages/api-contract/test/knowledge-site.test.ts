// Which pages belong to the reading of a site (#662): both containers go by it.
import { expect, test } from "vitest";
import { isPageOfReading, isPageOfSite } from "../src";

const HELP = "https://wiki.example.com/help";
const wiki = (articles: string | null, way: "interface" | "pages") =>
  ({ start: `${HELP}/`, mediaWiki: { articles, way } }) as Parameters<typeof isPageOfReading>[0];

test("the folder of the start page is read, with or without a slash or a file at its end", () => {
  for (const start of [HELP, `${HELP}/`, `${HELP}/index.html`]) {
    expect(isPageOfSite(start, start)).toBe(true);
    expect(isPageOfSite(start, `${HELP}/orders/create`), start).toBe(true);
    expect(isPageOfSite(start, "https://wiki.example.com/helpdesk"), start).toBe(false);
    expect(isPageOfSite(start, "https://other.example.com/help/orders"), start).toBe(false);
  }
  // A version is a folder, not a file.
  expect(isPageOfSite(`${HELP}/12.0`, `${HELP}/12.0/orders`)).toBe(true);
  expect(isPageOfSite(`${HELP}/12.0`, `${HELP}/11.0/orders`)).toBe(false);
});

test("no address with a question, no file, nothing for signing in, editing or searching", () => {
  for (const not of [
    "orders?edit=1",
    "orders#top",
    "a\\b",
    "manual.pdf",
    "picture.PNG",
    "login",
    "edit/orders",
    "search",
    "a".repeat(5000),
  ])
    expect(isPageOfSite(HELP, `${HELP}/${not}`), not.slice(0, 20)).toBe(false);
  expect(isPageOfSite(HELP, `${HELP}/research`)).toBe(true);
});

test("of a MediaWiki the path of its articles counts, not the folder of the start", () => {
  const read = wiki("https://wiki.example.com/wiki/$1", "pages");
  expect(isPageOfReading(read, "https://wiki.example.com/wiki/Orders")).toBe(true);
  for (const not of ["wiki/", "help/Orders", "wiki/Orders#Create", "wiki/Orders?action=edit"])
    expect(isPageOfReading(read, `https://wiki.example.com/${not}`), not).toBe(false);
  // While nobody knows where its articles stand, it is a site like any other.
  expect(isPageOfReading(wiki(null, "pages"), `${HELP}/orders`)).toBe(true);
  expect(isPageOfReading({ start: HELP, mediaWiki: null }, `${HELP}/orders`)).toBe(true);
});

test("an address with a question mark counts only when the interface gave it", () => {
  const articles = "https://wiki.example.com/w/index.php?title=$1";
  const orders = "https://wiki.example.com/w/index.php?title=Orders?";
  expect(isPageOfReading(wiki(articles, "interface"), orders)).toBe(true);
  expect(isPageOfReading(wiki(articles, "pages"), orders)).toBe(false);
});

test("where the articles stand at the root, the programs beside them are none", () => {
  const read = wiki("https://wiki.example.com/$1", "pages");
  expect(isPageOfReading(read, "https://wiki.example.com/Orders")).toBe(true);
  expect(isPageOfReading(read, "https://wiki.example.com/index.php")).toBe(false);
  expect(isPageOfReading(read, "https://wiki.example.com/index.php/Orders")).toBe(false);
});
