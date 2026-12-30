// Keeps the published docs navigable ("Docs basics"): every relative link in
// README.md and docs/ resolves, down to the heading anchor of a Markdown page; no user doc links into
// CLAUDE.md, docs/process/ or docs/design/ (the indexes may, in their contributors
// section); the docs index has its four parts and lists every user doc; README.md has a "Start
// here" entry per audience; the internal records carry the "For contributors" line; a German page
// `docs/de/<path>.md` has its English page `docs/<path>.md` (ADR-0011, update 2026-11-12). The
// documentation site (apps/docs) lists every user page in its structure, and the "Start here" paths
// of its home pages open pages that exist; VitePress fails the site's build on a dead link
// (CI's step "Build the documentation site"), and the German search finds the English-only pages. The
// public-repo files
// CONTRIBUTING.md, SECURITY.md and CHANGELOG.md exist, README.md links them, and CONTRIBUTING.md
// carries no agent specifics. The admin guides describe API tokens through the app,
// not through the token routes. The AI assistant admin guide carries no issue
// numbers or internals, and the detail it carried is in apps/server/CLAUDE.md. The
// reverse-proxy configurations live in reverse-proxy.md (and its German version) only, and
// git-and-mirror.md links them.
// The Expert tools guide covers the editor, git, VS Code, the command line in CI and MCP clients, with
// every MCP tool and error code and every CLI command, so setting up a client needs no CLAUDE.md;
// the VS Code extension's README.md links it on GitHub.
// The scenarios and snapshots guide is linked from the README's benefits, the docs index and the
// review guide (the README's short "Start here" too).
// The security and data-flow overview for evaluators (docs/operate/security.md) is linked
// from the docs index, README.md, SECURITY.md and the deployment guide; its Content-Security-Policy
// table names the directives the server sends, its variables are the documented ones, and its list
// of what the AI feature sends and its account of when the provider is contacted are the admin
// guide's; the admin page's data notice names the inviter's focus as the guide does.
// The reference pages stay complete: Diagnostics lists every code of the specification with its
// severity, Configuration every variable the deployment and the server read, and Command line
// every command with its options.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { OLDEST_TESTED_RELEASE } from "./upgrade-from.mjs";

const url = (file) => new URL(`../${file}`, import.meta.url);
const read = (file) => readFileSync(url(file), "utf8");

/** Repo-relative paths of the Markdown files below `dir`, sorted. */
// The documentation site's route file docs/de/[part]/[page].md is no page: it frames the English
// pages for the German site.
const markdownBelow = (dir) =>
  readdirSync(url(dir), { recursive: true })
    .map((entry) => `${dir}/${String(entry).replaceAll("\\", "/")}`)
    .filter((file) => file.endsWith(".md") && !file.includes("[") && statSync(url(file)).isFile())
    .sort();

/** The public-repo files at the root. */
const ROOT_FILES = ["CONTRIBUTING.md", "SECURITY.md", "CHANGELOG.md", "CODE_OF_CONDUCT.md"];

const DOCS = ["README.md", ...ROOT_FILES, ...markdownBelow("docs")];

/** Engineering records: written for contributors, so they may cite the designs and the evidence. */
const isInternal = (file) =>
  file === "CONTRIBUTING.md" ||
  /^docs\/(process|design|adr|architecture)\//.test(file) ||
  /^docs\/product\/(roadmap|views)\.md$/.test(file);

/** The files carrying the "For contributors" line. */
const needsContributorLine = (file) => /^docs\/(process|design)\//.test(file);
const CONTRIBUTOR_LINE =
  "> **For contributors:** an internal project record. User docs start at the [docs index](../README.md).";

/** A user doc must not link here. */
const isForbiddenTarget = (target) =>
  posix.basename(target) === "CLAUDE.md" || /^docs\/(process|design)\//.test(target);

/** The section of each index that may link into the internals. */
const CONTRIBUTOR_SECTION = {
  "README.md": "Development",
  "docs/README.md": "Project internals (contributors)",
};

/**
 * Links from user docs into the internals that an story removes; the test fails once an entry
 * is no longer needed, so the list only shrinks.
 */
const PENDING_LINKS = {};

/** Start-here entries without a link until their guide exists. */
const PENDING_START = {};

const AUDIENCES = ["Admins", "Experts", "Key users", "Department heads", "Management"];
const INDEX_PARTS = [
  "Use C4visual",
  "Run C4visual",
  "Reference",
  "Project internals (contributors)",
];

const blank = (match) => match.replace(/[^\n]/g, " ");

/** The text with fenced code and HTML comments blanked out, line breaks kept. */
const withoutBlocks = (text) =>
  text
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, blank)
    .replace(/<!--[\s\S]*?-->/g, blank);

/** The text with inline code blanked out as well: what remains can hold links. */
const prose = (text) => withoutBlocks(text).replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, blank);

/**
 * The numbered items that neither start at 1 nor go on counting in their section: a list a merge has cut in two. A stray
 * item that happens to fit the count is not seen.
 */
function cutLists(text) {
  const cut = [];
  let last = 0;
  let before = "";
  withoutBlocks(text)
    .split("\n")
    .forEach((line, index) => {
      const number = /^(\d+)\. /.exec(line)?.[1];
      if (/^#{1,6} /.test(line)) last = 0;
      // In the middle of a sentence a number is no list item; right below a finished one it was meant as one.
      else if (number !== undefined && /^(?:$|\s|\d+\. )|[.:!?)]$/.test(before)) {
        if (Number(number) !== 1 && Number(number) !== last + 1) cut.push(index + 1);
        last = Number(number);
      }
      before = line;
    });
  return cut;
}

/** GitHub's heading anchor: lower case, punctuation dropped, each space a hyphen. */
function slug(heading) {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

const headingsCache = new Map();
/** The anchors a Markdown page offers: its headings (numbered like GitHub) and explicit ids. */
function anchorsOf(file) {
  if (headingsCache.has(file)) return headingsCache.get(file);
  const text = withoutBlocks(read(file));
  const anchors = new Set();
  const seen = new Map();
  for (const [, heading] of text.matchAll(/^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/gm)) {
    const base = slug(heading);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  for (const [, id] of text.matchAll(/<[a-z]+\s[^>]*\b(?:id|name)="([^"]+)"/gi))
    anchors.add(id.toLowerCase());
  headingsCache.set(file, anchors);
  return anchors;
}

/** Every relative link of a file: inline links, images and reference definitions. */
function linksOf(file) {
  const text = prose(read(file));
  const lineAt = (index) => text.slice(0, index).split("\n").length;
  const links = [];
  const add = (raw, index) => {
    const href = raw.startsWith("<") ? raw.slice(1, -1) : raw;
    if (/^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith("//")) return;
    const hash = href.indexOf("#");
    const path = hash === -1 ? href : href.slice(0, hash);
    const anchor = hash === -1 ? "" : decodeURIComponent(href.slice(hash + 1));
    const target = path ? posix.normalize(posix.join(posix.dirname(file), decodeURI(path))) : file;
    links.push({ file, line: lineAt(index), href, target, anchor });
  };
  for (const match of text.matchAll(
    /\]\(\s*(<[^>\n]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g,
  )) {
    add(match[1], match.index);
  }
  for (const match of text.matchAll(/^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)/gm)) {
    add(match[1], match.index);
  }
  return links;
}

/** The lines of `## <name>` up to the next `## ` heading, as [first, last] (1-based). */
function sectionLines(file, name) {
  const lines = prose(read(file)).split("\n");
  const start = lines.indexOf(`## ${name}`);
  if (start === -1) return undefined;
  const next = lines.findIndex((line, i) => i > start && /^## /.test(line));
  return [start + 1, next === -1 ? lines.length : next];
}

const inSection = (link, name) => {
  const range = sectionLines(link.file, name);
  return range !== undefined && link.line >= range[0] && link.line <= range[1];
};

const ALL_LINKS = DOCS.flatMap(linksOf);
const where = (link) => `${link.file}:${link.line} → ${link.href}`;
const key = (link) => (link.anchor ? `${link.target}#${link.anchor}` : link.target);

describe("docs links", () => {
  test("every relative link resolves inside the repository", () => {
    const broken = ALL_LINKS.filter(
      (link) => link.target.startsWith("..") || !existsSync(url(link.target)),
    );
    expect(broken.map(where)).toEqual([]);
  });

  test("every anchor into a Markdown page names one of its headings", () => {
    const broken = ALL_LINKS.filter(
      (link) =>
        link.anchor &&
        link.target.endsWith(".md") &&
        existsSync(url(link.target)) &&
        !anchorsOf(link.target).has(link.anchor.toLowerCase()),
    );
    expect(broken.map(where)).toEqual([]);
  });

  test("a numbered list starts at 1 or goes on counting in its section (#617)", () => {
    expect(cutLists("## A\n\n1. a\n2. b\n\nText.\n\n3. c\n\n## B\n\n1. a\n")).toEqual([]);
    expect(cutLists("## A\n\n1. a\n2. b\n\n## B\n\n1. a\n2. b\n\nOn the\n16. day.\n")).toEqual([]);
    expect(cutLists("## A\n\n1. a\n2. b\n\n## B\n\nText.\n\n3. c\n")).toEqual([10]);
    expect(cutLists("## A\n\n1. a\n2. b\n3. c\n\nText.\n3. d\n")).toEqual([8]);
    const guides = DOCS.filter((file) => !isInternal(file) && file !== "CHANGELOG.md");
    expect(guides.flatMap((file) => cutLists(read(file)).map((line) => `${file}:${line}`))).toEqual(
      [],
    );
  });

  test("no user doc links into CLAUDE.md, process/ or design/", () => {
    const offending = ALL_LINKS.filter(
      (link) =>
        !isInternal(link.file) &&
        isForbiddenTarget(link.target) &&
        !(link.file in CONTRIBUTOR_SECTION && inSection(link, CONTRIBUTOR_SECTION[link.file])),
    );
    expect(offending.filter((link) => !(key(link) in PENDING_LINKS)).map(where)).toEqual([]);
    const used = new Set(offending.map(key));
    const stale = Object.keys(PENDING_LINKS).filter((target) => !used.has(target));
    expect(stale, "remove the entry from PENDING_LINKS").toEqual([]);
  });

  test("the app's links into the docs name a heading of the page they open", () => {
    // The app uses curated same-origin guide literals; the extension links GitHub, and so
    // does the VS Code extension's details page (apps/vscode/README.md); a moved section
    // must keep its anchor or the link changes with it.
    const sources = [
      ...readdirSync(url("apps/web/src"), { recursive: true })
        .map((entry) => `apps/web/src/${String(entry).replaceAll("\\", "/")}`)
        .filter((file) => /\.tsx?$/.test(file)),
      "apps/vscode/README.md",
    ];
    const links = sources.flatMap((file) => {
      const source = read(file);
      const repository = [
        ...source.matchAll(
          /https:\/\/github\.com\/c4visual\/c4visual\/blob\/main\/([^"'`#\s]+\.md)#([^"'`\s)]+)/g,
        ),
      ].map(([, target, anchor]) => ({ file, target, anchor }));
      const local = [
        ...source.matchAll(
          /["']((?:de\/)?(?:getting-started|use|model|operate|reference)\/[a-z0-9-]+)(?:#([^"']+))?["']/g,
        ),
      ].map(([, target, anchor = ""]) => ({ file, target: `docs/${target}.md`, anchor }));
      return [...repository, ...local];
    });
    expect(links.map(({ target, anchor }) => `${target}#${anchor}`)).toEqual(
      expect.arrayContaining([
        "docs/operate/ai-assistant.md#set-it-up",
        "docs/operate/ai-assistant.md#what-is-sent-to-anthropic",
        "docs/operate/git-and-mirror.md#push-mirror",
        "docs/model/expert-tools.md#3-vs-code",
      ]),
    );
    const broken = links.filter(
      ({ target, anchor }) =>
        !existsSync(url(target)) || (anchor !== "" && !anchorsOf(target).has(anchor)),
    );
    expect(broken).toEqual([]);
  });

  test("the admin guides create and revoke API tokens in the app, not by route", () => {
    // Admins and Experts create tokens on "API-Tokens" in the account menu and revoke anyone's on
    // Administration · "API-Tokens (alle)"; the token routes are the app's, not a user's task.
    const userDocs = DOCS.filter((file) => !isInternal(file));
    const routes = userDocs.filter((file) =>
      /\/api\/v1\/(?:admin\/)?api-tokens\b/.test(prose(read(file))),
    );
    expect(routes).toEqual([]);
    const ui = (locale) => JSON.parse(read(`packages/i18n/src/locales/${locale}/ui.json`));
    const [en, de] = [ui("en"), ui("de")];
    const both = (pick) => `„${pick(en)}“ („${pick(de)}“)`;
    const menu = both((t) => t.shell.account.apiTokens);
    const create = both((t) => t.account.create.submit);
    for (const file of ["docs/operate/running.md", "docs/operate/git-and-mirror.md"]) {
      const text = read(file).replace(/\n\s*/g, " ");
      expect(text, file).toContain(`initials, top right) → ${menu}`);
      expect(text, file).toContain(create);
    }
    const running = read("docs/operate/running.md").replace(/\n\s*/g, " ");
    expect(running).toContain(`„${en.admin.allTokens.title}“`);
    expect(running).toContain(`„${en.admin.allTokens.revokeAll}“`);
  });

  // These sections moved to pages of their own with 0.6.3 (#761). Changelogs, release notes and pages people saved still name
  // the old addresses, so each has to stay in the install guide, with the link to the new place behind it.
  test.each([
    [
      "docs/operate/",
      { "reverse-proxy": "reverse-proxy", kubernetes: "kubernetes", upgrade: "upgrade" },
      {
        "reverse-proxy":
          "security-headers caddy traefik nginx iis check-the-headers the-knowledge-containers-routes",
        kubernetes:
          "what-the-cluster-needs install-on-kubernetes run-it-on-kubernetes upgrade-on-kubernetes",
      },
    ],
    [
      "docs/de/operate/",
      { "reverse-proxy": "reverse-proxy", kubernetes: "kubernetes", aktualisieren: "upgrade" },
      {
        "reverse-proxy":
          "sicherheits-header caddy traefik nginx iis die-header-prüfen die-routen-des-wissens-containers",
        kubernetes:
          "was-der-cluster-braucht auf-kubernetes-installieren auf-kubernetes-betreiben auf-kubernetes-aktualisieren",
      },
    ],
  ])("the old addresses of the install guide in %s lead on", (folder, sections, parts) => {
    const install = read(`${folder}install.md`);
    const headings = [...install.matchAll(/^## (.+)$/gm)].map(([, heading]) => slug(heading));
    for (const [anchor, page] of Object.entries(sections)) {
      expect(headings).toContain(anchor);
      expect(install).toContain(`](${page}.md)`);
    }
    for (const [page, anchors] of Object.entries(parts))
      for (const anchor of anchors.split(" "))
        expect(install.replace(/\s+/g, " ")).toMatch(
          new RegExp(`<a id="${anchor}"></a>\\[[^\\]]+\\]\\(${page}\\.md#${anchor}\\)`),
        );
  });

  test("the reverse-proxy configurations live in reverse-proxy.md only", () => {
    // A second copy drifts: git-and-mirror.md's nginx block once lacked `proxy_http_version 1.1`,
    // without which nginx buffers a chunked push. The git guide links that page instead.
    const userDocs = DOCS.filter((file) => !isInternal(file));
    const configs = userDocs.filter((file) =>
      /^ {0,3}(`{3,}|~{3,})[ \t]*(nginx|caddy)\b|proxy_pass\b|reverse_proxy\b/m.test(read(file)),
    );
    // The German page is its translation, with the same blocks.
    expect(configs).toEqual(["docs/de/operate/reverse-proxy.md", "docs/operate/reverse-proxy.md"]);
    const gitLinks = ALL_LINKS.filter((link) => link.file === "docs/operate/git-and-mirror.md");
    expect(gitLinks.map(key)).toEqual(
      expect.arrayContaining([
        "docs/operate/reverse-proxy.md#caddy",
        "docs/operate/reverse-proxy.md#nginx",
        "docs/operate/reverse-proxy.md#iis",
      ]),
    );
    const gitLocation = read("docs/operate/reverse-proxy.md").match(/location \/git\/ \{[^}]*\}/);
    expect(gitLocation?.[0]).toContain("proxy_http_version 1.1;");
  });

  test("the checker finds links, anchors and the forbidden targets", () => {
    expect(slug("Administration · Spiegelung (`/admin/mirror`)")).toBe(
      "administration--spiegelung-adminmirror",
    );
    expect(slug("Maintainer's decisions (A–E, 2026-11-11)")).toBe(
      "maintainers-decisions-ae-2026-11-11",
    );
    expect(slug("Prüfung (Teil 2)")).toBe("prüfung-teil-2");
    expect(isForbiddenTarget("CLAUDE.md")).toBe(true);
    expect(isForbiddenTarget("apps/server/CLAUDE.md")).toBe(true);
    expect(isForbiddenTarget("docs/design/interview.md")).toBe(true);
    expect(isForbiddenTarget("docs/product/roadmap.md")).toBe(false);
    expect(ALL_LINKS.length).toBeGreaterThan(100);
    expect(ALL_LINKS.some((link) => link.file === "README.md" && link.target === "CLAUDE.md")).toBe(
      true,
    );
  });
});

describe("docs index and README", () => {
  test("docs/README.md has the four parts in order", () => {
    const headings = [...read("docs/README.md").matchAll(/^## (.+)$/gm)].map(([, h]) => h);
    expect(headings.filter((h) => INDEX_PARTS.includes(h))).toEqual(INDEX_PARTS);
  });

  test("the index lists every user doc in Use, Run or Reference, and internals only below", () => {
    const index = linksOf("docs/README.md");
    const userParts = index.filter((link) =>
      INDEX_PARTS.slice(0, 3).some((p) => inSection(link, p)),
    );
    const internalPart = index.filter((link) => inSection(link, INDEX_PARTS[3]));
    expect(userParts.filter((link) => isInternal(link.target)).map(where)).toEqual([]);
    expect(internalPart.filter((link) => !isInternal(link.target)).map(where)).toEqual([]);
    const listed = new Set(userParts.map((link) => link.target));
    const userDocs = DOCS.filter((file) => file.startsWith("docs/") && !isInternal(file));
    // The site's home pages (apps/docs) are the site's index; docs/README.md is GitHub's.
    const homes = ["docs/README.md", "docs/index.md", "docs/de/index.md"];
    const missing = userDocs.filter((file) => !homes.includes(file) && !listed.has(file));
    expect(missing).toEqual([]);
  });

  test("README.md has a Start here entry for each of the five audiences", () => {
    const range = sectionLines("README.md", "Start here");
    expect(range).toBeDefined();
    const lines = read("README.md").split("\n").slice(range[0], range[1]);
    const entries = lines.join("\n").split(/\n(?=- )/);
    const links = linksOf("README.md").filter((link) => inSection(link, "Start here"));
    for (const audience of AUDIENCES) {
      const entry = entries.find((e) => e.startsWith(`- **${audience}**`));
      expect(entry, audience).toBeDefined();
      const linked = /\]\(/.test(entry);
      expect(linked, `${audience}: link its guide, or list it in PENDING_START`).toBe(
        !(audience in PENDING_START),
      );
    }
    expect(links.filter((link) => isInternal(link.target)).map(where)).toEqual([]);
  });

  test("the internal records start with the For contributors line", () => {
    const missing = DOCS.filter(needsContributorLine).filter(
      (file) => read(file).split("\n")[2] !== CONTRIBUTOR_LINE,
    );
    expect(missing).toEqual([]);
  });

  test("every German page has its English page", () => {
    const german = DOCS.filter((file) => file.startsWith("docs/de/"));
    expect(german.length).toBeGreaterThan(5);
    const orphans = german.filter((file) => !existsSync(url(file.replace(/^docs\/de\//, "docs/"))));
    expect(orphans).toEqual([]);
    expect(DOCS.filter((file) => file.endsWith(".de.md"))).toEqual([]);
  });

  test("ADR-0011 records the docs language by audience", () => {
    const adr = read("docs/adr/0011-i18n-de-en.md");
    expect(adr).toMatch(/^- \*\*Updated:\*\* 2026-11-12: amendment, docs language by audience/m);
    const update = adr.slice(adr.indexOf("## Amendment 2026-11-12"));
    expect(update).toContain("`<name>.de.md`");
    expect(update).toMatch(/admins and Experts and reference pages stay in\s+English/);
  });
});

describe("scenarios and snapshots guide", () => {
  const GUIDE = "docs/use/scenarios.md";

  test("the README's benefits, the docs index and the review guide link it", () => {
    // The README's short "Start here" leaves it to the docs index; its benefits link it.
    const benefits = linksOf("README.md").filter((link) => inSection(link, "What you get"));
    expect(benefits.map((link) => link.target)).toContain(GUIDE);
    const index = linksOf("docs/README.md").filter((link) => inSection(link, "Use C4visual"));
    expect(index.map((link) => link.target)).toContain(GUIDE);
    const review = linksOf("docs/use/review-and-decide.md").map((link) => link.target);
    expect(review).toContain(GUIDE);
  });
});

describe("AI assistant admin guide", () => {
  const GUIDE = "docs/operate/ai-assistant.md";

  test("the guide answers the admin's questions without issue numbers or internals", () => {
    const headings = [...read(GUIDE).matchAll(/^## (.+)$/gm)].map(([, h]) => h);
    expect(headings).toEqual(
      expect.arrayContaining([
        "Before you switch it on",
        "What is sent to Anthropic",
        "What it costs",
        "What is kept, and for how long",
        "Set it up",
      ]),
    );
    expect(prose(read(GUIDE))).toMatch(/works council/i);
    // Link targets may carry a numbered anchor (`review.md#8-…`); the words around them may not.
    const text = prose(read(GUIDE)).replace(/\]\([^)]*\)/g, "]");
    const internal =
      /(?:^|[\s(])#\d+\b|\bADR-\d+|\b(?:CLAUDE\.md|leases?|fences?|ledger|SQL|UUIDs?|sweeps?|PGlite|M\d(?:\.\d)?)\b/gi;
    expect([...text.matchAll(internal)].map(([match]) => match.trim())).toEqual([]);
  });

  test("the detail it carried lives on in apps/server's notes", () => {
    const server = read("apps/server/notes/ai-interview-assistant-adr-0017.md");
    const start = server.indexOf("### Moved from the admin guide");
    expect(start).not.toBe(-1);
    const moved = server.slice(start, server.indexOf("\n## ", start));
    for (const fact of [
      "ConfigError",
      "Token counting is itself a",
      "1,024",
      "2,048",
      "ADR-0030's join approximation",
      "writeDepartmentText",
      "insertion matrix",
      "interview-sessions.md",
    ])
      expect(moved, fact).toContain(fact);
  });
});

describe("Expert tools guide", () => {
  const GUIDE = "docs/model/expert-tools.md";
  const guide = () => read(GUIDE);
  /** The quoted names of a `const NAME = [ … ] as const` array in a TypeScript source. */
  const constNames = (file, name) => {
    const source = read(file);
    const start = source.indexOf(`export const ${name} = [`);
    expect(start, `${file}: ${name}`).not.toBe(-1);
    const list = source
      .slice(start, source.indexOf("] as const", start))
      .replace(/\/\*[\s\S]*?\*\//g, "");
    return [...list.matchAll(/"([a-z_]+)"/g)].map(([, value]) => value);
  };

  test("covers the five tools, and the indexes list it for Experts", () => {
    const headings = [...guide().matchAll(/^## (.+)$/gm)].map(([, h]) => h);
    expect(headings).toEqual(
      expect.arrayContaining([
        "1. The web editor",
        "2. Git: clone and push",
        "3. VS Code",
        "4. The command line in CI",
        "5. MCP clients",
      ]),
    );
    const [first, last] = sectionLines("README.md", "Start here");
    const experts = read("README.md")
      .split("\n")
      .slice(first, last)
      .join("\n")
      .split(/\n(?=- )/)
      .find((e) => e.startsWith("- **Experts**"));
    expect(experts).toContain("](docs/model/expert-tools.md)");
    expect(linksOf("docs/README.md").some((link) => link.target === GUIDE)).toBe(true);
  });

  test("sets up MCP clients on its own: every tool, every error code, no CLAUDE.md", () => {
    const text = guide();
    for (const line of [
      "claude mcp add --transport http c4visual",
      '--header "Authorization: Bearer c4v_…"',
      "/mcp?lang=en",
      "mcp-remote",
      "node /path/to/c4visual.mjs mcp /path/to/clone",
    ])
      expect(text, line).toContain(line);
    const tools = [
      "READ_TOOL_NAMES",
      "PROPOSAL_TOOL_NAMES",
      "COMPARE_TOOL_NAMES",
      "COMMENT_TOOL_NAMES",
      "REPORT_TOOL_NAMES",
      "KNOWLEDGE_TOOL_NAMES",
      "WRITE_TOOL_NAMES",
    ].flatMap((name) => constNames("packages/mcp/src/tools/tool.ts", name));
    expect(tools.length).toBeGreaterThan(10);
    expect(tools.filter((tool) => !text.includes(`| \`${tool}\` |`))).toEqual([]);
    // The guide documents the listed tools' codes. `invalid_edit` reaches a client only as the
    // answer to a call of a tool the server does not list (`write_department_text`, refused by
    // apps/server/src/routes/mcp.ts), so it is not among them.
    const codes = constNames("packages/mcp/src/errors.ts", "MCP_ERROR_CODES").filter(
      (code) => code !== "invalid_edit",
    );
    expect(codes.length).toBeGreaterThan(10);
    expect(codes.filter((code) => !text.includes(`\`${code}\``))).toEqual([]);
    expect(
      linksOf(GUIDE)
        .filter((link) => isForbiddenTarget(link.target))
        .map(where),
    ).toEqual([]);
    expect(prose(text)).not.toMatch(/CLAUDE\.md/);
  });

  test("names every command of the command line and its exit codes", () => {
    const text = guide();
    const commands = constNames("apps/cli/src/args.ts", "COMMANDS");
    expect(commands).toEqual([
      "validate",
      "build",
      "assess",
      "export",
      "diff",
      "import",
      "init",
      "mcp",
    ]);
    for (const command of commands) expect(text, command).toContain(`| \`c4visual ${command}`);
    for (const option of ["--ref <rev>", "--max-warnings", "--json", "--lang"])
      expect(text, option).toContain(option);
    for (const code of ["0", "1", "2"]) expect(text).toContain(`| \`${code}\` |`);
  });

  test("the admin guide keeps git's server side and the VS Code rollout, and links the guide", () => {
    const admin = read("docs/operate/git-and-mirror.md");
    for (const anchor of ["git-access", "vs-code-extension", "push-mirror"])
      expect(anchorsOf("docs/operate/git-and-mirror.md").has(anchor), anchor).toBe(true);
    const targets = linksOf("docs/operate/git-and-mirror.md").map(key);
    expect(targets).toContain(`${GUIDE}#2-git-clone-and-push`);
    expect(targets).toContain(`${GUIDE}#3-vs-code`);
    // The real-VS-Code smoke is a contributor's checklist (apps/vscode/notes, linked from its CLAUDE.md).
    expect(admin).not.toContain("Manual smoke");
    expect(read("apps/vscode/notes/manual-smoke-in-a-real-vs-code.md")).toContain(
      "# Manual smoke in a real VS Code",
    );
    expect(read("apps/vscode/CLAUDE.md")).toContain("notes/manual-smoke-in-a-real-vs-code.md");
  });
});

describe("public-repo files", () => {
  test("README.md links the public root documents", () => {
    for (const file of ROOT_FILES) expect(existsSync(url(file)), file).toBe(true);
    const linked = new Set(linksOf("README.md").map((link) => link.target));
    expect(ROOT_FILES.filter((file) => !linked.has(file))).toEqual([]);
  });

  test("CONTRIBUTING.md describes the work without agent specifics", () => {
    const text = prose(read("CONTRIBUTING.md"));
    const agentic =
      /\b(?:sessions?|worktrees?|subagents?|agents?|Codex|Claude Code|claim commit|branch is the lock|live canvas|ci-runner)\b|\/story-(?:next|start|finish)/gi;
    expect([...text.matchAll(agentic)].map(([match]) => match)).toEqual([]);
    for (const heading of ["How work is tracked", "Making a change", "Definition of Done"])
      expect(sectionLines("CONTRIBUTING.md", heading), heading).toBeDefined();
  });

  test("SECURITY.md names a private report channel and the supported versions", () => {
    const text = read("SECURITY.md");
    expect(sectionLines("SECURITY.md", "Supported versions")).toBeDefined();
    expect(sectionLines("SECURITY.md", "Reporting a vulnerability")).toBeDefined();
    expect(text).toContain("**Report a vulnerability**");
  });

  test("CONTRIBUTING.md keeps the rules of docs/process/workflow.md", () => {
    const workflow = "docs/process/workflow.md";
    expect(linksOf(workflow).map((link) => link.target)).toContain("CONTRIBUTING.md");
    /** The lines of a section whose heading starts with `prefix`. */
    const section = (file, prefix) => {
      const lines = withoutBlocks(read(file)).split("\n");
      const start = lines.findIndex((line) => line.startsWith(`## ${prefix}`));
      expect(start, `${file}: ## ${prefix}`).not.toBe(-1);
      const next = lines.findIndex((line, i) => i > start && /^## /.test(line));
      return lines.slice(start + 1, next === -1 ? lines.length : next);
    };
    const tableKeys = (lines) =>
      lines
        .filter((line) => /^\| (?!File \||---)/.test(line))
        .map((line) => line.split("|")[1].trim());
    const bullets = (lines) => lines.filter((line) => line.startsWith("- ")).length;
    expect(tableKeys(section("CONTRIBUTING.md", "Shared files"))).toEqual(
      tableKeys(section(workflow, "Shared files")),
    );
    const labels = (lines) => tableKeys(lines).filter((key) => /^`(?:type|status|area):/.test(key));
    expect(labels(section("CONTRIBUTING.md", "How work is tracked"))).toEqual(
      labels(section(workflow, "Tracking model")),
    );
    for (const heading of ["Definition of Ready", "Definition of Done"])
      expect(bullets(section("CONTRIBUTING.md", heading)), heading).toBe(
        bullets(section(workflow, heading)),
      );
    // Feature detail goes into a package's notes, its CLAUDE.md stays short (root CLAUDE.md).
    const done = (file) => section(file, "Definition of Done").join(" ").replace(/\s+/g, " ");
    for (const text of [
      done("CONTRIBUTING.md"),
      done(workflow),
      read(".github/pull_request_template.md"),
    ])
      expect(text).toContain("i18n (de + en) and the package's `notes/` (");
  });

  test("CHANGELOG.md starts with an Unreleased section", () => {
    const headings = [...read("CHANGELOG.md").matchAll(/^## (.+)$/gm)].map(([, h]) => h);
    expect(headings[0]).toBe("Unreleased");
  });
});

describe("security and data-flow overview", () => {
  const PAGE = "docs/operate/security.md";
  const page = () => read(PAGE);
  /** The lines of a `## <name>` section of the page, joined. */
  const section = (name) => {
    const range = sectionLines(PAGE, name);
    expect(range, `${PAGE}: ## ${name}`).toBeDefined();
    return page()
      .split("\n")
      .slice(range[0], range[1] - 1)
      .join("\n");
  };
  const squash = (text) => text.replace(/\s+/g, " ");

  test("the docs index, README.md and SECURITY.md link it", () => {
    const run = linksOf("docs/README.md").filter((link) => inSection(link, "Run C4visual"));
    expect(run.map((link) => link.target)).toContain(PAGE);
    for (const file of ["README.md", "SECURITY.md", "docs/operate/install.md"])
      expect(
        linksOf(file).map((link) => link.target),
        file,
      ).toContain(PAGE);
  });

  test("it has the sections an evaluator looks for", () => {
    const headings = [...withoutBlocks(page()).matchAll(/^## (.+)$/gm)].map(([, h]) => h);
    expect(headings).toEqual([
      "In short",
      "Architecture",
      "Trust boundaries",
      "What is stored where",
      "Sign-in and permissions",
      "Outbound connections",
      "What the AI feature sends",
      "No telemetry",
      "Transport, cookies and headers",
      "Limits on what comes in",
      "Audit log",
      "Backup and restore",
      "Threat model",
      "Hardening checklist",
      "Reporting a vulnerability",
      "Known limits",
    ]);
    // One diagram, with the parts of the reference deployment and the five optional targets.
    const [diagram, ...more] = [...page().matchAll(/^```mermaid\n([\s\S]*?)^```$/gm)];
    expect(more).toEqual([]);
    for (const part of ["Browser", "Reverse proxy", "PostgreSQL", "repo volume"])
      expect(diagram[1], part).toContain(part);
    for (const optional of [
      "Identity provider",
      "push mirror",
      "AI provider",
      "Mail server",
      "Wikis on the internet",
    ])
      expect(diagram[1], optional).toMatch(new RegExp(`${optional}[^"\n]*<br/>optional`));
  });

  test("the Content-Security-Policy in words names every directive the server sends", () => {
    const source = read("apps/server/src/web/security-headers.ts");
    const policy = source.match(/export const CONTENT_SECURITY_POLICY = \[\n([\s\S]*?)\]\.join/)[1];
    const directives = [...policy.matchAll(/^ {2}"([^"]+)",$/gm)].map(([, directive]) => directive);
    expect(directives.length).toBeGreaterThan(5);
    const rows = section("Transport, cookies and headers")
      .split("\n")
      .filter((line) => /^\| `/.test(line));
    const named = rows.flatMap((row) =>
      [...row.split("|")[1].matchAll(/`([^`]+)`/g)].map(([, directive]) => directive),
    );
    // The help's pages add `script-src` with the hashes of their inline scripts.
    expect(source).toContain(`["script-src 'self'", ...scriptHashes].join(" ")`);
    expect([...named].sort()).toEqual([...directives, "script-src 'self' 'sha256-…'"].sort());
    // The headers beside it, with the values the server sets.
    const headers = source.slice(source.indexOf("export const SECURITY_HEADERS = {"));
    for (const [, name, value] of headers
      .slice(0, headers.indexOf("}"))
      .matchAll(/^ {2}"(x-content-type-options|referrer-policy)": "([^"]+)",$/gm))
      expect(squash(section("Transport, cookies and headers")).toLowerCase()).toContain(
        `\`${name}: ${value}\``,
      );
  });

  test("every variable it names is one the deployment documents", () => {
    const envExample = read(".env.example");
    // Or one only the quick start sets, in its server's environment.
    const quickStart = read("compose.quickstart.yaml");
    const documented = new Set([
      ...[...envExample.matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map(([, name]) => name),
      ...[...quickStart.matchAll(/^ {6}(C4V_[A-Z0-9_]+): /gm)].map(([, name]) => name),
    ]);
    const named = new Set(
      [...page().matchAll(/`((?:C4V|ANTHROPIC|POSTGRES)_[A-Z0-9_]+)(?:=[^`]*)?`/g)].map(
        ([, name]) => name,
      ),
    );
    expect(named.size).toBeGreaterThan(8);
    expect([...named].filter((name) => !documented.has(name))).toEqual([]);
  });

  test("what an interview never sends is the admin guide's list", () => {
    const guide = read("docs/operate/ai-assistant.md");
    const sent = guide.slice(guide.indexOf("Each request carries:"), guide.indexOf("Not sent:"));
    // A further item is a reason to read the table's row and the notice again.
    expect([...sent.matchAll(/^- /gm)]).toHaveLength(13);
    const mine = squash(section("What the AI feature sends"));
    const notSent = squash(guide.slice(guide.indexOf("Not sent:")).split("\n\n")[0])
      .replace(/^Not sent: /, "")
      .replace(/\.$/, "")
      .split(/, (?:and )?/);
    expect(notSent).toHaveLength(7);
    for (const item of notSent) expect(mine).toContain(item);
  });

  test("what stays of a sent interview is said in one sentence everywhere (ADR-0017, #581)", () => {
    // The owner's decision of 2026-12-28. The people interviewed, the reviewers and the works council read the same.
    for (const [locale, folder, sentence] of [
      [
        "en",
        "docs",
        "The summary of the changes and the open points stay with the proposal without a time limit.",
      ],
      [
        "de",
        "docs/de",
        "Die Zusammenfassung der Änderungen und die offenen Punkte bleiben ohne Frist beim Vorschlag.",
      ],
    ]) {
      const ui = JSON.parse(read(`packages/i18n/src/locales/${locale}/ui.json`));
      const notice = ui.interview.participant.retention;
      expect(notice, `${locale}: the notice before an interview`).toContain(sentence);
      const deleted = ui.proposals.interview.transcriptState.pruned;
      expect(deleted, `${locale}: the review page`).toContain(sentence);
      for (const page of [
        "operate/ai-assistant.md",
        "operate/security.md",
        "operate/running.md",
        "use/interview.md",
        "use/review-and-decide.md",
      ])
        expect(squash(read(`${folder}/${page}`)), `${folder}/${page}`).toContain(sentence);
    }
  });

  test("the one table of AI uses names every switch of the code, and the overviews link to it (#581)", () => {
    const settings = read("packages/api-contract/src/ai-settings.ts");
    const switches = [
      .../AI_USE_SWITCHES = \[([^\]]+)\]/.exec(settings)[1].matchAll(/"(\w+)"/g),
    ].map(([, name]) => name);
    expect(switches.length).toBeGreaterThan(1);
    for (const [locale, folder, heading, anchor, planned] of [
      ["en", "docs/operate", "## AI in C4visual", "ai-in-c4visual", "Planned"],
      ["de", "docs/de/operate", "## KI in C4visual", "ki-in-c4visual", "Geplant"],
    ]) {
      const guide = read(`${folder}/ai-assistant.md`);
      const [table] = guide.slice(guide.indexOf(`\n${heading}\n`)).match(/(?:^\|.*\n)+/m);
      const rows = table
        .trim()
        .split("\n")
        .slice(2)
        .map((row) => row.slice(2, -2).split(" | "));
      // Before the first other section: an admin finds it without scrolling.
      expect(guide.indexOf("\n## ")).toBe(guide.indexOf(`\n${heading}\n`));
      for (const row of rows) expect(row, row[0]).toHaveLength(5);
      const ui = JSON.parse(read(`packages/i18n/src/locales/${locale}/ui.json`)).admin.aiSettings;
      for (const name of switches)
        expect(rows.map((row) => row[4])).toContain(`„${ui.uses[name].label}“`);
      expect(guide).toContain(`„${ui.enable}“`);
      // Interview, review, document, test cases, process, and what is planned.
      expect(rows).toHaveLength(6);
      expect(rows.at(-1)[0]).toContain(planned);
      for (const page of ["security.md", "running.md"])
        expect(read(`${folder}/${page}`), page).toContain(`(ai-assistant.md#${anchor})`);
    }
  });

  test("the admin page's data notice names the inviter's focus, as the guide's list does", () => {
    // The focus is sent in the interview context block beside the project briefing.
    const guide = squash(read("docs/operate/ai-assistant.md"));
    expect(guide).toContain(
      "the project briefing with the notes on the department and the units above it (its parent departments, sites, legal entities and the company), and the interview's focus",
    );
    const label = (locale) =>
      JSON.parse(read(`packages/i18n/src/locales/${locale}/ui.json`)).admin.aiSettings.dataFields[
        "project-briefing"
      ];
    expect(label("en")).toContain("project briefing by the administration and the focus");
    expect(label("de")).toContain("Projektbriefing der Administration und der Schwerpunkt");
  });

  test("when the AI provider is contacted is the admin guide's account", () => {
    // The guide names the interview's occasions and three others (the admin's check, a value stream
    // review with the drafts from its ideas, ADR-0045, and a draft of a document or of test cases, #577, #578; the security page counts the
    // drafts from ideas as a fourth); a further one, or another wording, is a reason to read the page's three places
    // again. Begin's opening reply is an interview request (2026-11-17).
    const guide = read("docs/operate/ai-assistant.md");
    const when = squash(
      guide.slice(
        guide.indexOf("## What is sent to Anthropic"),
        guide.indexOf("Each request carries:"),
      ),
    );
    expect(when).toContain(
      "A request goes out only after the person has accepted the data notice: once when they choose Begin",
    );
    expect(when).toContain("and then each time they explicitly send an answer");
    expect(when).toContain("Three other occasions send requests: an admin's „Check connection“");
    expect(when).toContain("a value stream review that an Expert or admin starts");
    expect(when).toContain(
      "a person who has a document or test cases drafted, after they confirmed what goes out",
    );
    // A weekly schedule an admin sets starts a review too (#398, ADR-0045 update 2026-12-12).
    expect(when).toContain("or that an admin's weekly schedule starts");
    expect(when.match(/\brequest\b/g)).toHaveLength(1);
    const opener = squash(section("What the AI feature sends").split("each request of an")[0]);
    expect(opener).toContain("accepted the data notice and chosen Begin");
    expect(opener).toContain("each answer goes out when the person explicitly sends it");
    expect(opener).toContain(
      "Four other occasions send requests: a draft of a document or of test cases that a person has made after they confirmed what goes out",
    );
    expect(when).toContain("a draft proposal an Expert or admin makes from one of its ideas");
    expect(opener).toContain("„Draft as proposal“ from one of a review's ideas");
    expect(opener).toContain("an admin's „Check connection“");
    const row = section("Outbound connections")
      .split("\n")
      .find((line) => line.startsWith("| AI provider |"));
    expect(row).toContain("accepted the data notice chooses Begin");
    expect(row).toContain("„Check connection“");
    expect(row).toContain("„Create AI review“ for a value stream");
    expect(row).toContain("the weekly schedule an admin set for a value stream starts a review");
    expect(row).toContain("„Draft as proposal“ on one of a review's ideas");
    expect(row).toContain(
      "confirms what is sent and chooses „Create draft“ or „Propose test cases“",
    );
    expect(squash(section("Audit log"))).toContain("each „Check connection“ of the AI provider");
    expect(squash(section("Audit log"))).toContain("each value stream review the AI made");
  });

  test("the threat model has 10 to 15 rows, each with a mitigation and a source", () => {
    const rows = section("Threat model")
      .split("\n")
      .filter((line) => /^\| (?!Asset \||---)/.test(line))
      .map((line) => line.split(" | ").map((cell) => cell.replace(/^\| | \|$/g, "").trim()));
    expect(rows.length).toBeGreaterThanOrEqual(10);
    expect(rows.length).toBeLessThanOrEqual(15);
    for (const row of rows) {
      expect(row, row[1]).toHaveLength(4);
      expect(row[2].length, row[1]).toBeGreaterThan(20);
      expect(row[3], row[1]).toMatch(/\]\(/);
    }
  });

  test("it names no issue number and no CLAUDE.md", () => {
    // Issue numbers and contributor files mean nothing to its readers; the proxy and token-route
    // rules for every user doc are checked above.
    const text = prose(page()).replace(/\]\([^)]*\)/g, "]");
    expect([...text.matchAll(/(?:^|[\s(])#\d+\b/g)].map(([match]) => match.trim())).toEqual([]);
    expect(text).not.toMatch(/\bCLAUDE\.md\b/);
  });
});

describe("the reference pages", () => {
  /** The text of `## <name>` up to the next `## ` heading, code blocks included. */
  const sectionText = (file, name) => {
    const text = read(file);
    const start = text.indexOf(`\n## ${name}\n`);
    expect(start, `${file}: ## ${name}`).toBeGreaterThan(-1);
    const next = text.indexOf("\n## ", start + 1);
    return next === -1 ? text.slice(start) : text.slice(start, next);
  };

  test("Configuration names every variable the deployment and the server read, and no other", () => {
    const names = (text, pattern) => [...text.matchAll(pattern)].map(([, name]) => name);
    const config = read("apps/server/src/config.ts");
    const schema = config.slice(config.indexOf("const envSchema = z"));
    expect(schema).not.toBe("");
    const read_ = new Set([
      ...names(read(".env.example"), /^([A-Z][A-Z0-9_]+)=/gm),
      ...names(schema, /^ {4}([A-Z][A-Z0-9_]+): /gm),
      ...names(read("Dockerfile"), /^ARG (C4V_[A-Z0-9_]+)/gm),
      ...names(read("compose.yaml"), /\$\{([A-Z][A-Z0-9_]+)/g),
      // What compose.yaml sets for a container itself, such as the server's address for the knowledge container.
      ...names(read("compose.yaml"), /^ {6}(C4V_[A-Z0-9_]+): /gm),
      ...names(read("compose.quickstart.yaml"), /^ {6}(C4V_[A-Z0-9_]+): /gm),
      ...names(read("compose.quickstart.knowledge.yaml"), /^ {6}(C4V_[A-Z0-9_]+): /gm),
    ]);
    // Node's own variable for a company CA, which the sign-in and mail pages set.
    const documented = new Set([...read_, "NODE_EXTRA_CA_CERTS"]);
    const page = read("docs/reference/configuration.md");
    const rows = new Set(names(page, /^\| `([A-Z][A-Z0-9_]+)` \|/gm));
    expect(read_.size).toBeGreaterThan(40);
    expect([...read_].filter((name) => !rows.has(name)).sort()).toEqual([]);
    const named = new Set(names(page, /`((?:C4V|ANTHROPIC|POSTGRES|NODE)_[A-Z0-9_]+)/g));
    expect([...named].filter((name) => !documented.has(name)).sort()).toEqual([]);
  });

  test("Command line documents every command with each of its options", () => {
    const args = read("apps/cli/src/args.ts");
    const commands = [...args.matchAll(/^ {2}(\w+): \[/gm)].map(([, name]) => name);
    expect(commands).toEqual([
      "validate",
      "build",
      "assess",
      "export",
      "diff",
      "import",
      "init",
      "mcp",
    ]);
    const flags = Object.fromEntries(
      [...args.matchAll(/^ {2}(\w+): \{ flag: "(--[a-z-]+)"/gm)].map(([, name, flag]) => [
        name,
        flag,
      ]),
    );
    for (const command of commands) {
      const list = args.slice(args.indexOf(`  ${command}: [`));
      const options = [...list.slice(0, list.indexOf("]")).matchAll(/"(\w+)"/g)].map(
        ([, name]) => name,
      );
      const section = sectionText("docs/reference/cli.md", `c4visual ${command}`);
      expect(section).toContain(`c4visual ${command} `);
      const global = new Set(["--lang"]);
      for (const option of options)
        if (!global.has(flags[option]))
          expect(section, `${command} ${flags[option]}`).toContain(`\`${flags[option]}`);
    }
    for (const flag of ["--lang", "--help", "--version"])
      expect(sectionText("docs/reference/cli.md", "Options of every command")).toContain(flag);
    for (const code of ["0", "1", "2"])
      expect(sectionText("docs/reference/cli.md", "Exit codes")).toContain(`| \`${code}\` |`);
  });
});

describe("the documentation site (apps/docs)", () => {
  /** The user pages below the site's five parts, as paths without `.md`, sorted. */
  const PART_FOLDERS = ["getting-started", "use", "model", "operate", "reference"];
  const sitePages = () =>
    PART_FOLDERS.flatMap((folder) => markdownBelow(`docs/${folder}`))
      .map((file) => file.slice("docs/".length, -".md".length))
      .sort();

  test("its structure lists every user page once, with its German version where it exists", async () => {
    const { PARTS } = await import("../apps/docs/.vitepress/structure.ts");
    expect(PARTS.map((part) => part.folder)).toEqual(PART_FOLDERS);
    const pages = PARTS.flatMap((part) =>
      part.pages.map((page) => {
        expect(page.path.startsWith(`${part.folder}/`), page.path).toBe(true);
        return page;
      }),
    );
    expect(pages.map((page) => page.path).sort()).toEqual(sitePages());
    for (const page of pages)
      expect(page.german, page.path).toBe(existsSync(url(`docs/de/${page.path}.md`)));
    // No German page outside the structure: each one has its English page in it.
    const german = markdownBelow("docs/de")
      .filter((file) => file !== "docs/de/index.md")
      .map((file) => file.slice("docs/de/".length, -".md".length));
    expect(german.filter((path) => !pages.some((page) => page.path === path))).toEqual([]);
  });

  test("the public site says that it is ahead of a release, the help in the app does not", async () => {
    const { developmentNote } = await import("../apps/docs/.vitepress/development-note.ts");
    // Pages at the root and below a path; the base of the help is the one the image builds with.
    for (const base of ["/", "/c4visual/"]) {
      expect(developmentNote(base, "en")).toMatch(/version in development/);
      expect(developmentNote(base, "de")).toMatch(/an der gerade gearbeitet wird/);
    }
    const helpBase = /C4V_DOCS_BASE=(\S+)/.exec(read("Dockerfile"))?.[1];
    expect(helpBase).toBe("/help/");
    for (const locale of ["en", "de"]) expect(developmentNote(helpBase, locale)).toBeUndefined();
  });

  test.each([
    ["docs/index.md", ""],
    ["docs/de/index.md", "de/"],
  ])("the home page %s opens pages and sections that exist", async (file, folder) => {
    const text = read(file);
    const links = [...text.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(([, href]) => href);
    expect(links.length).toBeGreaterThan(8);
    // Relative to the page, so the links work under / (GitHub Pages) and /help/ (the app).
    expect(links.filter((href) => href.startsWith("/") || /^[a-z]+:/.test(href))).toEqual([]);
    const { PAGES } = await import("../apps/docs/.vitepress/structure.ts");
    for (const href of links) {
      const [path = "", anchor = ""] = href.split("#");
      const page = posix.normalize(posix.join(folder, path));
      // The German home stays in the German site: a translated page or an English-only page in
      // the German frame (de/<path>), never the English site.
      if (folder === "de/") expect(page.startsWith("de/"), `${file}: ${href}`).toBe(true);
      const framed = PAGES.find((entry) => `de/${entry.path}` === page && !entry.german);
      const target = `docs/${framed ? framed.path : page}.md`;
      expect(existsSync(url(target)), `${file}: ${href}`).toBe(true);
      if (anchor) expect(anchorsOf(target).has(anchor), `${file}: ${href}`).toBe(true);
    }
    // The three Start here paths of the approved home page.
    expect([...text.matchAll(/<div class="path">/g)]).toHaveLength(3);
  });

  test.each([
    // A German page's link to an English-only page opens it in the German frame.
    [
      "de/getting-started/rollout.md",
      "../../reference/cli.md#exit-codes",
      "../reference/cli.md#exit-codes",
    ],
    // A German-frame page's links resolve against its English page, and lead to the German
    // version of a translated page at its German section.
    ["de/reference/cli.md", "configuration.md", undefined],
    ["de/reference/cli.md", "../use/kpis.md", undefined],
    ["de/reference/cli.md", "../operate/running.md#audit-log", "../operate/running.md#protokoll"],
    [
      "de/reference/glossary.md",
      "../adr/0040-business-data-model.md",
      "https://github.com/c4visual/c4visual/blob/main/docs/adr/0040-business-data-model.md",
    ],
    [
      "de/reference/configuration.md",
      "../../.env.example",
      "https://github.com/c4visual/c4visual/blob/main/.env.example",
    ],
    // A download comes from the site itself, in both languages.
    ["use/write-instructions.md", "../public/files/x.docx", "/files/x.docx"],
    ["de/use/write-instructions.md", "../../public/files/x.docx", "/files/x.docx"],
    // The English site keeps its links.
    ["model/concepts.md", "language.md", undefined],
    ["use/kpis.md", "../model/concepts.md#link-the-kpis-to-their-data", undefined],
  ])("on %s, the link %s leads to %s", async (page, href, expected) => {
    const { siteLink } = await import("../apps/docs/.vitepress/markdown.ts");
    expect(siteLink(page, href)).toBe(expected);
  });

  test.each([
    // CHANGELOG.md's links are relative to the repository root.
    ["operate/changelog.md", "docs/operate/backup.md", "backup.md"],
    ["operate/changelog.md", "docs/operate/install.md#upgrade", "install.md#upgrade"],
    ["operate/changelog.md", "docs/reference/configuration.md", "../reference/configuration.md"],
    ["operate/changelog.md", "docs/operate/changelog.md", "changelog.md"],
    // On the German page: the German page at its German section, an English-only page in the
    // German frame.
    ["de/operate/changelog.md", "docs/operate/install.md#upgrade", "install.md#aktualisieren"],
    ["de/operate/changelog.md", "docs/operate/backup.md", "backup.md"],
    [
      "de/operate/changelog.md",
      "docs/reference/language-specification.md",
      "../reference/language-specification.md",
    ],
    // A file that is no site page opens on GitHub; an address stays.
    [
      "operate/changelog.md",
      "SECURITY.md",
      "https://github.com/c4visual/c4visual/blob/main/SECURITY.md",
    ],
    [
      "de/operate/changelog.md",
      "docs/product/roadmap.md",
      "https://github.com/c4visual/c4visual/blob/main/docs/product/roadmap.md",
    ],
    [
      "operate/changelog.md",
      "examples/muster-fertigung/README.md",
      "https://github.com/c4visual/c4visual/blob/main/examples/muster-fertigung/README.md",
    ],
    [
      "operate/changelog.md",
      "https://keepachangelog.com/en/1.1.0/",
      "https://keepachangelog.com/en/1.1.0/",
    ],
  ])(
    "on the changelog page %s, CHANGELOG.md's link %s leads to %s",
    async (page, href, expected) => {
      const { changelogLink } = await import("../apps/docs/.vitepress/markdown.ts");
      expect(changelogLink(page, href)).toBe(expected);
    },
  );

  test.each([
    ["docs/operate/changelog.md", "../../CHANGELOG.md"],
    ["docs/de/operate/changelog.md", "../../../CHANGELOG.md"],
  ])("%s includes CHANGELOG.md after the marker, and copies none of it", async (file, include) => {
    const { CHANGELOG_MARKER } = await import("../apps/docs/.vitepress/markdown.ts");
    const text = read(file);
    expect(text.trimEnd().endsWith(`${CHANGELOG_MARKER}\n\n<!--@include: ${include}-->`)).toBe(
      true,
    );
    expect(text).not.toContain("## [");
  });

  test("the changelog page shows the releases of CHANGELOG.md, without its template and links rebased", async () => {
    const { createMarkdownRenderer } = await import(
      "../apps/docs/node_modules/vitepress/dist/node/index.js"
    );
    const { CHANGELOG_MARKER, configureMarkdown } = await import(
      "../apps/docs/.vitepress/markdown.ts"
    );
    const { CODE_LANGUAGES } = await import("../apps/docs/.vitepress/code-languages.ts");
    const md = await createMarkdownRenderer(fileURLToPath(url("docs")), {
      languages: CODE_LANGUAGES,
      config: configureMarkdown,
    });
    // An empty Unreleased section, a release, the template comment and the link definitions.
    const changelog = [
      "# Changelog",
      "",
      "Intro for contributors, see [Upgrade](docs/operate/install.md#upgrade).",
      "",
      "## Unreleased",
      "",
      "## [0.2.0] - 2026-12-03",
      "",
      "### Changed",
      "",
      "- Take a [backup](docs/operate/backup.md), follow [Upgrade](docs/operate/install.md#upgrade),",
      "  see [SECURITY.md](SECURITY.md).",
      "",
      "<!--",
      "Template for a release:",
      "",
      "## [x.y.z] - YYYY-MM-DD",
      "-->",
      "",
      "[0.2.0]: https://github.com/c4visual/c4visual/releases/tag/v0.2.0",
    ].join("\n");
    // The page as VitePress sees it once it has included the file.
    const page = `# Changelog\n\nSee [Upgrade](install.md#upgrade).\n\n${CHANGELOG_MARKER}\n\n${changelog}\n`;
    const render = (relativePath) => {
      const env = { relativePath };
      const tokens = md.parse(page, { relativePath });
      const headings = tokens.flatMap((token, i) =>
        token.type === "heading_open" ? [`${token.tag} ${tokens[i + 1]?.content}`] : [],
      );
      const html = md.render(page, env);
      const links = [...html.matchAll(/<a href="([^"#][^"]*)"/g)].map(([, href]) => href);
      return { html, headings, links };
    };
    const en = render("operate/changelog.md");
    expect(en.headings).toEqual(["h1 Changelog", "h2 [0.2.0] - 2026-12-03", "h3 Changed"]);
    expect(en.links).toEqual([
      "./install.html#upgrade",
      "https://github.com/c4visual/c4visual/releases/tag/v0.2.0",
      "./backup.html",
      "./install.html#upgrade",
      "https://github.com/c4visual/c4visual/blob/main/SECURITY.md",
    ]);
    expect(en.html).not.toMatch(/Intro for contributors|Template|x\.y\.z|\[0\.2\.0\]:/);
    const de = render("de/operate/changelog.md");
    expect(de.headings).toEqual(en.headings);
    // The German page's links lead to the German pages, at their German sections.
    expect(de.links).toEqual(
      en.links.map((href, i) => (i === 3 ? "./install.html#aktualisieren" : href)),
    );
  });

  test.each([
    ["<code>C4V_PUBLIC_URL</code>", "<code>C4V_<wbr>PUBLIC_<wbr>URL</code>"],
    ["<code>departments/&lt;id&gt;/</code>", "<code>departments/<wbr>&lt;id&gt;/</code>"],
    ["<code>legalEntity</code>", "<code>legalEntity</code>"],
  ])("inline code %s wraps only at its separators", async (html, expected) => {
    const { breakableCode } = await import("../apps/docs/.vitepress/markdown.ts");
    expect(breakableCode(html)).toBe(expected);
  });

  test("the German site frames every English-only page", async () => {
    const { englishSource } = await import("../apps/docs/.vitepress/markdown.ts");
    const { PAGES } = await import("../apps/docs/.vitepress/structure.ts");
    expect(existsSync(url("docs/de/[part]/[page].md"))).toBe(true);
    for (const page of PAGES)
      expect(englishSource(`de/${page.path}.md`), page.path).toBe(
        page.german ? undefined : `${page.path}.md`,
      );
  });

  // One that is not loaded before the first page is loaded in a worker while the page waits, which failed once (#877).
  test("every language of a code block is loaded before the first page is rendered", async () => {
    const { createMarkdownRenderer, disposeMdItInstance } = await import(
      "../apps/docs/node_modules/vitepress/dist/node/index.js"
    );
    const { CODE_LANGUAGES, WITHOUT_COLOURS } = await import(
      "../apps/docs/.vitepress/code-languages.ts"
    );
    disposeMdItInstance();
    let loaded = [];
    await createMarkdownRenderer(fileURLToPath(url("docs")), {
      languages: CODE_LANGUAGES,
      shikiSetup: (highlighter) => {
        // The short names, too: `sh` of `shellscript`.
        loaded = highlighter.getLoadedLanguages();
      },
    });
    disposeMdItInstance();
    // As VitePress reads them: without `{2}` and `:line-numbers`; none is plain text.
    const known = new Set(["", "text", "txt", "plain", "plaintext", ...loaded, ...WITHOUT_COLOURS]);
    const missing = [...markdownBelow("docs"), "CHANGELOG.md"].flatMap((page) =>
      [...read(page).matchAll(/^[ \t>]*(?:`{3,}|~{3,})[ \t]*([\w+#.-]*)/gm)]
        .map(([, language]) => language.toLowerCase())
        .filter((language) => !known.has(language))
        .map((language) => `${page}: ${language}`),
    );
    expect(
      [...new Set(missing)],
      "add it to apps/docs/.vitepress/code-languages.ts (COLOURED, or WITHOUT_COLOURS when shiki does not know it)",
    ).toEqual([]);
  });

  test("the German search finds the English-only pages by their sections", async () => {
    const { createMarkdownRenderer, disposeMdItInstance } = await import(
      "../apps/docs/node_modules/vitepress/dist/node/index.js"
    );
    const { configureMarkdown, headingAnchors, slugify } = await import(
      "../apps/docs/.vitepress/markdown.ts"
    );
    const { CODE_LANGUAGES } = await import("../apps/docs/.vitepress/code-languages.ts");
    const { germanFrameSections } = await import("../apps/docs/.vitepress/search.ts");
    const { englishOnlyPages } = await import("../apps/docs/.vitepress/structure.ts");
    const docs = fileURLToPath(url("docs"));
    // VitePress keeps the first renderer it made: here the site's anchors, not another test's.
    disposeMdItInstance();
    const renderer = () =>
      createMarkdownRenderer(docs, {
        anchor: { slugify },
        languages: CODE_LANGUAGES,
        config: configureMarkdown,
      });
    const sections = (page) => germanFrameSections(docs, `${docs}/${page}`, renderer);
    for (const { path, text } of englishOnlyPages()) {
      const anchors = (await sections(`de/${path}.md`))?.map(({ anchor }) => anchor);
      expect(anchors, path).toEqual(headingAnchors(text));
    }
    const cli = await sections("de/reference/cli.md");
    const [codes] = cli.filter(({ anchor }) => anchor === "exit-codes");
    expect(codes).toMatchObject({ anchor: "exit-codes", titles: ["Command line", "Exit codes"] });
    // Every other page is VitePress's: it splits what it renders.
    for (const page of ["reference/diagnostics.md", "de/use/kpis.md", "de/index.md"])
      expect(await sections(page), page).toBeUndefined();
  });

  test("the site's build fails when the German search index lacks an English-only page", async () => {
    const { checkGermanSearch } = await import("../apps/docs/.vitepress/search.ts");
    const { englishOnlyPages } = await import("../apps/docs/.vitepress/structure.ts");
    const site = mkdtempSync(join(tmpdir(), "c4v-german-search-"));
    try {
      const chunks = join(site, "assets", "chunks");
      mkdirSync(chunks, { recursive: true });
      const ids = englishOnlyPages().map(({ path }) => `"/help/de/${path}#section"`);
      const write = (list) =>
        writeFileSync(join(chunks, "@localSearchIndexde.Ab1.js"), `export default '${list}'`);
      write(ids);
      expect(() => checkGermanSearch(site)).not.toThrow();
      write(ids.filter((id) => !id.includes("/glossary")));
      expect(() => checkGermanSearch(site)).toThrow(/does not find: de\/reference\/glossary$/);
    } finally {
      rmSync(site, { recursive: true, force: true });
    }
  });

  test("its pages leave the internal records out", async () => {
    const { INTERNAL } = await import("../apps/docs/.vitepress/markdown.ts");
    expect(INTERNAL).toEqual(
      expect.arrayContaining(["README.md", "adr", "architecture", "design", "process", "product"]),
    );
    const site = PART_FOLDERS.flatMap((folder) => markdownBelow(`docs/${folder}`));
    expect(site.filter(isInternal)).toEqual([]);
  });
});

test("the sample findings of the guides are the reference workspace's", () => {
  // The golden test keeps examples/muster-fertigung/README.md at what the check prints.
  const golden = read("examples/muster-fertigung/README.md");
  const [summary, warnings, infos] = /^0 errors, (\d+) warnings, (\d+) infos$/m.exec(golden);
  for (const page of ["reference/cli", "model/expert-tools", "de/model/expert-tools"])
    expect(read(`docs/${page}.md`), page).toContain(summary);
  expect(read("docs/product/views.md")).toContain(`${warnings} Warnungen, ${infos} Hinweise`);
  const lines = read("docs/reference/cli.md").match(/^\S+\.c4v:\d+:\d+ {2}\w+ {2}C4V-\S+/gm);
  expect(lines).toHaveLength(2);
  for (const line of lines) expect(golden).toContain(line);
});

test("every page and anchor of the app's help links (apps/web/src/lib/help.ts) exists", () => {
  const source = read("apps/web/src/lib/help.ts");
  const literals = [
    ...source.matchAll(
      /"((?:de\/)?(?:use|getting-started|model|operate|reference)\/[a-z0-9-]+)(?:#([^"]+))?"/g,
    ),
  ];
  expect(literals.length).toBeGreaterThan(20);
  const downloads = [...source.matchAll(/"(files\/[a-z-]+\.docx)"/g)].map(([, file]) => file);
  expect(downloads).toHaveLength(2);
  for (const file of downloads) expect(existsSync(url(`docs/public/${file}`)), file).toBe(true);
  for (const [, page, anchor] of literals) {
    const file = `docs/${page}.md`;
    expect(existsSync(url(file)), page).toBe(true);
    if (anchor) expect(anchorsOf(file).has(anchor.toLowerCase()), `${page}#${anchor}`).toBe(true);
  }
});

describe("the operator guides agree with the code (#430)", () => {
  const GUIDE_LOCALES = [
    { prefix: "docs/", locale: "en" },
    { prefix: "docs/de/", locale: "de" },
  ];

  test("nginx waits longer for the app than an AI value stream review takes", () => {
    const source = read("apps/server/src/ai/value-stream-report.ts");
    const ms = Number(
      /VALUE_STREAM_REPORT_TIMEOUT_MS = ([\d_]+)/.exec(source)[1].replaceAll("_", ""),
    );
    for (const { prefix } of GUIDE_LOCALES) {
      const install = read(`${prefix}operate/reverse-proxy.md`);
      const root = /location \/ \{([^}]*)\}/.exec(install);
      expect(root, prefix).not.toBeNull();
      const timeout = /proxy_read_timeout (\d+)s;/.exec(root[1]);
      expect(timeout, `${prefix} location / sets proxy_read_timeout`).not.toBeNull();
      expect(Number(timeout[1]) * 1000).toBeGreaterThan(ms);
    }
  });

  test("the Kubernetes CA step names the mirror's own CA file", () => {
    for (const { prefix } of GUIDE_LOCALES) {
      expect(read(`${prefix}operate/kubernetes.md`), prefix).toContain(
        "C4V_MIRROR_CA_FILE=/etc/c4visual/ca/company-ca.pem",
      );
    }
  });

  test("the security overview names every MCP read tool on comments and reports", async () => {
    const { COMMENT_TOOL_NAMES, REPORT_TOOL_NAMES } = await import(
      "../packages/mcp/src/tools/tool.ts"
    );
    for (const { prefix } of GUIDE_LOCALES) {
      const security = read(`${prefix}operate/security.md`);
      for (const name of [...COMMENT_TOOL_NAMES, ...REPORT_TOOL_NAMES])
        expect(security, `${prefix} ${name}`).toContain(`\`${name}\``);
    }
  });

  test("who decides on a document's proposal: a key user of the department too (ADR-0051)", () => {
    // Each place told an Expert's review for every proposal of its kind, documents included.
    const threat = (file) =>
      read(file)
        .split("\n")
        .find((text) => /^\| .*Prompt[- ]injection/i.test(text)) ?? "";
    const paragraph = (file, start) =>
      (
        read(file)
          .split(/\n(?:\n|\d\. )/)
          .find((text) => text.includes(start)) ?? ""
      ).replace(/\s+/g, " ");
    for (const { prefix, locale } of GUIDE_LOCALES) {
      const german = locale === "de";
      const { wordImport } = JSON.parse(read(`packages/i18n/src/locales/${locale}/ui.json`));
      const department = `${prefix}use/keep-your-department-current.md`;
      for (const [place, text] of [
        ["threat model", threat(`${prefix}operate/security.md`)],
        [
          "MCP clients",
          paragraph(
            `${prefix}model/expert-tools.md`,
            german
              ? "KI-Assistenten und andere MCP-Clients"
              : "AI assistants and other MCP clients",
          ),
        ],
        ["Word import", wordImport.page.saveHelp],
        [
          "Word import guide",
          paragraph(
            department,
            german ? "**12 Dokumente vorschlagen**" : "**Propose 12 documents**",
          ),
        ],
      ]) {
        expect(text, `${prefix} ${place}`).toMatch(german ? /Experte/ : /expert/i);
        expect(text, `${prefix} ${place}`).toMatch(/key-?\s?user/i);
      }
      expect(wordImport.page.subtitle).toMatch(german ? /Abteilung/ : /department/);
    }
  });

  test("what a public demo refuses in the database names the confirmations of documents", () => {
    for (const { prefix, locale } of GUIDE_LOCALES) {
      const [reports, confirmations] =
        locale === "de" ? [/Hinweise? /, /Bestätigung/] : [/reports? of/, /confirmation/];
      const row = read(`${prefix}operate/public-demo.md`)
        .split("\n")
        .find((text) => /^\| (?:A database that|Eine Datenbank, die)/.test(text));
      const overview = read(`${prefix}operate/security.md`)
        .split("\n\n")
        .find((text) => text.includes("`C4V_PUBLIC_DEMO=true`") && text.startsWith("**"));
      for (const text of [row, overview]) {
        expect(text, prefix).toMatch(reports);
        expect(text, prefix).toMatch(confirmations);
      }
    }
    expect(read("docs/adr/0037-public-read-only-demo.md")).toMatch(/confirmation of a document/);
  });

  test("the PostgreSQL connection on Kubernetes is not said to stay on the host", () => {
    expect(read("docs/operate/security.md")).toMatch(/crosses nodes/);
    expect(read("docs/de/operate/security.md")).toMatch(/zwischen Knoten/);
  });

  test("the review report lists say that descriptions and guideline texts are sent", () => {
    expect(read("docs/operate/ai-assistant.md")).toMatch(/guideline texts/);
    expect(read("docs/de/operate/ai-assistant.md")).toMatch(/Leitlinien-Texte/);
  });

  test("the review report lists name the linked process of a step (#497)", () => {
    const squash = (path) => read(path).replace(/\s+/g, " ");
    expect(squash("docs/operate/ai-assistant.md")).toContain(
      "the linked process that describes a step (its key and name)",
    );
    expect(squash("docs/de/operate/ai-assistant.md")).toContain(
      "dem verknüpften Prozess, der einen Schritt beschreibt (sein Schlüssel und Name)",
    );
  });

  test("the list of what a review does not send excepts the processes a finding names (#497)", () => {
    const squash = (path) => read(path).replace(/\s+/g, " ");
    expect(squash("docs/operate/ai-assistant.md")).toContain(
      "the keys of processes that a finding's text names",
    );
    expect(squash("docs/de/operate/ai-assistant.md")).toContain(
      "die Schlüssel der Prozesse, die der Text eines Befunds nennt",
    );
  });

  test("the leaver steps end the sessions before they revoke the tokens", () => {
    for (const [folder, sessions, tokens, mailStep] of [
      [
        "docs/operate",
        "1. **End their login sessions:**",
        "2. **Revoke all their tokens:**",
        "„End sessions“ („Sitzungen beenden“, step 1)",
      ],
      [
        "docs/de/operate",
        "1. **Ihre Anmeldesitzungen beenden:**",
        "2. **Alle ihre Tokens widerrufen:**",
        "„Sitzungen beenden“ (Schritt 1)",
      ],
    ]) {
      const page = `${folder}/sign-in.md`;
      expect(read(page), page).toContain(`\n${sessions}`);
      expect(read(page), page).toContain(`\n${tokens}`);
      // The mail guide names the step that stops a leaver's mails by its number.
      expect(read(`${folder}/email-notifications.md`).replace(/\s+/g, " ")).toContain(mailStep);
    }
  });

  test("the upgrade guide and the release runbook name the oldest release the upgrade is tested from", () => {
    for (const [page, sentence] of [
      ["docs/operate/upgrade.md", `is tested from version ${OLDEST_TESTED_RELEASE} on`],
      ["docs/de/operate/upgrade.md", `ist ab Version ${OLDEST_TESTED_RELEASE} getestet`],
      ["docs/process/release.md", `**oldest tested release**, today ${OLDEST_TESTED_RELEASE}:`],
    ]) {
      expect(read(page).replace(/\s+/g, " "), page).toContain(sentence);
    }
  });

  test("the audit log's list names every type of its filter", () => {
    for (const { prefix, locale } of GUIDE_LOCALES) {
      const ui = JSON.parse(read(`packages/i18n/src/locales/${locale}/ui.json`));
      const records = read(`${prefix}operate/running.md`);
      for (const [key, label] of Object.entries(ui.admin.audit.kind)) {
        if (key === "all" || key === "label") continue;
        expect(records, `${prefix} ${key}`).toContain(`„${label}“`);
      }
    }
  });
});
