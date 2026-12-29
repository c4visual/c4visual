// Keeps the admin's customization guide complete and true: docs/operate/
// customization.md covers every setting of its scope with the environment variable that
// .env.example documents (and compose.yaml passes on), names no variable the deployment does not
// know, and its branding section states the validation (the name's length, the logo's
// size and types by content, the accent's 4.5:1 rule, the refusal message) and the display
// (the logo's size and places, the name in the footer and the tab, the lighter dark
// accent, severity colours unchanged) as the code has them. The examples of an accent (its dark
// variant, a refused colour and its message) are computed with the same functions the server and
// the app use.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { AUDIT_RETENTION_DEFAULT_DAYS } from "../packages/api-contract/src/audit.ts";
import {
  BRAND_ACCENT_MIN_CONTRAST,
  BRAND_LOGO_MAX_BYTES,
  BRAND_NAME_MAX_LENGTH,
  BRAND_SURFACES,
  brandAccentFor,
  brandAccentProblems,
  contrastRatio,
} from "../packages/api-contract/src/branding.ts";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const GUIDE_FILE = "docs/operate/customization.md";
const GUIDE = read(GUIDE_FILE);
/** The guide with line breaks folded to spaces, so a sentence matches across lines. */
const FLAT = GUIDE.replace(/\s*\n\s*/g, " ");

const ENV_EXAMPLE = read(".env.example");
const COMPOSE = read("compose.yaml");
const CONFIG = read("apps/server/src/config.ts");

/** The text of `## <name>` (or `### <name>`) up to the next heading of the same or a higher level. */
function section(name) {
  const lines = GUIDE.split("\n");
  const start = lines.findIndex(
    (line) => /^#{2,3} /.test(line) && line.replace(/^#+ /, "") === name,
  );
  if (start === -1) return undefined;
  const level = lines[start].indexOf(" ");
  const next = lines.findIndex(
    (line, i) => i > start && /^#{2,3} /.test(line) && line.indexOf(" ") <= level,
  );
  return lines
    .slice(start + 1, next === -1 ? lines.length : next)
    .join("\n")
    .replace(/\s*\n\s*/g, " ");
}

/** The issue's scope: each setting, the section that covers it and its variables. */
const SETTINGS = [
  { setting: "roles and department scope", section: "Roles and department scope", variables: [] },
  { setting: "audience modes", section: "View modes", variables: [] },
  { setting: "languages", section: "Languages", variables: [] },
  {
    setting: "upload limits",
    section: "Uploads",
    variables: ["C4V_UPLOAD_MAX_MB", "C4V_UPLOAD_MAX_FILES"],
  },
  {
    setting: "compile limits",
    section: "Compiling",
    variables: [
      "C4V_COMPILE_WORKERS",
      "C4V_COMPILE_WORKER_MEMORY_MB",
      "C4V_COMPILE_CACHE_KEEP",
      "C4V_COMPILE_CACHE_MAX_AGE_DAYS",
    ],
  },
  {
    setting: "picture limits",
    section: "Pictures of documents",
    variables: ["C4V_PICTURE_MAX_MB", "C4V_DOCUMENT_PICTURES_MAX_MB"],
  },
  {
    setting: "knowledge limits",
    section: "Knowledge sources",
    variables: [
      "C4V_KNOWLEDGE_MAX_PAGES",
      "C4V_KNOWLEDGE_TEXT_MAX_MB",
      "C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB",
      "C4V_KNOWLEDGE_PICTURES_MAX_MB",
      "C4V_KNOWLEDGE_FILE_MAX_MB",
      "C4V_KNOWLEDGE_FILES_MAX",
      "C4V_KNOWLEDGE_ZIP_MAX_FILES",
      "C4V_KNOWLEDGE_ZIP_MAX_MB",
      "C4V_KNOWLEDGE_DICTIONARY_MAX_MB",
      "C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS",
    ],
  },
  { setting: "git push limit", section: "Git pushes", variables: ["C4V_GIT_MAX_PUSH_MB"] },
  { setting: "session TTL", section: "Sessions", variables: ["C4V_SESSION_TTL_HOURS"] },
  {
    setting: "audit retention",
    section: "Audit log retention",
    variables: ["C4V_AUDIT_RETENTION_DAYS"],
  },
  { setting: "git on/off", section: "Git access on or off", variables: ["C4V_GIT_HTTP"] },
  { setting: "MCP sign-in on/off", section: "MCP sign-in on or off", variables: ["C4V_MCP_OAUTH"] },
  { setting: "workspace start", section: "Where the workspace starts", variables: [] },
  {
    setting: "branding",
    section: "Company branding",
    variables: ["C4V_BRAND_NAME", "C4V_BRAND_LOGO_FILE", "C4V_BRAND_ACCENT"],
  },
];

/** The defaults the guide states for a variable, against the server's schema. */
const DEFAULTS = {
  C4V_UPLOAD_MAX_MB: 20,
  C4V_UPLOAD_MAX_FILES: 2000,
  C4V_PICTURE_MAX_MB: 10,
  C4V_DOCUMENT_PICTURES_MAX_MB: 2000,
  C4V_KNOWLEDGE_MAX_PAGES: 20_000,
  C4V_KNOWLEDGE_TEXT_MAX_MB: 250,
  C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB: 1000,
  C4V_KNOWLEDGE_PICTURES_MAX_MB: 3000,
  C4V_KNOWLEDGE_FILE_MAX_MB: 100,
  C4V_KNOWLEDGE_FILES_MAX: 200,
  C4V_KNOWLEDGE_ZIP_MAX_FILES: 50_000,
  C4V_KNOWLEDGE_ZIP_MAX_MB: 1024,
  C4V_KNOWLEDGE_DICTIONARY_MAX_MB: 100,
  C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS: 1_000_000,
  C4V_GIT_MAX_PUSH_MB: 100,
  C4V_COMPILE_CACHE_KEEP: 100,
  C4V_COMPILE_CACHE_MAX_AGE_DAYS: 7,
  C4V_SESSION_TTL_HOURS: 12,
  C4V_AUDIT_RETENTION_DAYS: AUDIT_RETENTION_DEFAULT_DAYS,
};

/** Named constants the server's schema uses as a default, by name. */
const NAMED_DEFAULTS = { AUDIT_RETENTION_DEFAULT_DAYS };

describe("docs/operate/customization.md", () => {
  test.each(SETTINGS)("covers $setting with its environment variables", (entry) => {
    const text = section(entry.section);
    expect(text, `## ${entry.section}`).toBeDefined();
    for (const variable of entry.variables) {
      expect(text, `${entry.section}: ${variable}`).toContain(`\`${variable}`);
      // .env.example documents it, and compose.yaml hands it to the container.
      expect(ENV_EXAMPLE, `.env.example: ${variable}`).toMatch(new RegExp(`^${variable}=`, "m"));
      expect(COMPOSE, `compose.yaml: ${variable}`).toContain(`${variable}: \${${variable}:-}`);
    }
  });

  test("the overview table lists every setting's variables", () => {
    const table = section("At a glance") ?? "";
    for (const variable of SETTINGS.flatMap((entry) => entry.variables))
      expect(table, variable).toContain(`\`${variable}\``);
  });

  test("every variable the guide names is one the deployment knows", () => {
    const named = new Set([...GUIDE.matchAll(/\b(C4V_[A-Z0-9_]+)\b/g)].map(([, name]) => name));
    const unknown = [...named].filter((name) => !ENV_EXAMPLE.includes(name));
    expect(unknown).toEqual([]);
  });

  test("the stated defaults are the server's", () => {
    for (const [variable, value] of Object.entries(DEFAULTS)) {
      const schema = CONFIG.slice(CONFIG.indexOf(`    ${variable}: z`));
      const declared = schema.slice(0, schema.indexOf("\n    C4V_", 10));
      // A default the test does not recognise fails: a literal, or a constant named above.
      const argument = declared.match(/\.default\(([\w]+)\)/)?.[1];
      const declaredValue =
        argument === undefined
          ? undefined
          : /^[\d_]+$/.test(argument)
            ? Number(argument.replaceAll("_", ""))
            : NAMED_DEFAULTS[argument];
      expect(declaredValue, variable).toBe(value);
      expect(FLAT, variable).toMatch(new RegExp(`default ${value}\\b`));
    }
  });
});

describe("its branding section", () => {
  const BRANDING = section("Company branding") ?? "";

  test("states the branding's validation", () => {
    expect(BRANDING).toContain(`at most ${BRAND_NAME_MAX_LENGTH} characters`);
    expect(BRANDING).toContain(`at most ${BRAND_LOGO_MAX_BYTES / 1024} KB`);
    expect(BRANDING).toMatch(/SVG or (a )?PNG/);
    expect(BRANDING).toContain("by the file's **content**, not its name");
    expect(BRANDING).toContain(`${BRAND_ACCENT_MIN_CONTRAST}:1`);
    expect(BRANDING).toContain("`#rrggbb`");
    expect(BRANDING).toContain('C4V_BRAND_ACCENT="#');
    expect(BRANDING).toMatch(/Without quotes, the `#` can start a comment/);
    expect(BRANDING).toContain("**inside the container**");
    expect(BRANDING).toContain("compose.override.yaml");
    // The refusal as config.ts words it.
    expect(CONFIG).toContain('problem.theme === "light" ? "darker" : "lighter"');
    expect(BRANDING).toContain(
      "asks for a darker colour (or, against a dark surface, a lighter one)",
    );
  });

  test("the light surfaces it names are the ones the check measures", () => {
    for (const colour of Object.values(BRAND_SURFACES.light))
      expect(BRANDING, colour).toContain(`\`${colour}\``);
  });

  test("its accent examples are what the server and the app compute", () => {
    const example = BRANDING.match(/`(#[0-9a-f]{6})` shows as `(#[0-9a-f]{6})` in the dark theme/);
    expect(example).not.toBeNull();
    const [, configured, dark] = example;
    expect(brandAccentProblems(configured)).toEqual([]);
    expect(brandAccentFor("dark", configured)).toBe(dark);
    expect(BRANDING).toContain(`C4V_BRAND_ACCENT="${configured}"`);

    const refused = BRANDING.match(/For example, `C4V_BRAND_ACCENT="(#[0-9a-f]{6})"`/)?.[1];
    expect(refused).toBeDefined();
    const [problem] = brandAccentProblems(refused);
    expect(problem?.theme).toBe("light");
    const contrast = (Math.floor(problem.contrast * 100) / 100).toFixed(2);
    expect(GUIDE).toContain(
      `C4V_BRAND_ACCENT: contrast ${contrast}:1 against the light surface ${problem.surface} ` +
        `(${problem.background}) is below ${BRAND_ACCENT_MIN_CONTRAST}:1; choose a darker colour`,
    );

    const tint = BRANDING.match(
      /`(#[0-9a-f]{6})` reaches ([\d.]+):1 against the page but ([\d.]+):1 against its tint/,
    );
    expect(tint).not.toBeNull();
    const [, colour, page, own] = tint;
    const floor = (value) => (Math.floor(value * 100) / 100).toFixed(2);
    expect(floor(contrastRatio(colour, BRAND_SURFACES.light.page))).toBe(page);
    const [tintProblem] = brandAccentProblems(colour);
    expect(tintProblem?.surface).toBe("accent-tint");
    expect(floor(tintProblem.contrast)).toBe(own);
  });

  test("states the branding's display as the app draws it", () => {
    const brand = read("apps/web/src/components/shell/brand.tsx");
    expect(brand).toContain("h-6 w-auto max-w-[112px]");
    expect(BRANDING).toContain("24px high (at most 112px wide)");
    expect(brand).toContain("h-7 w-auto max-w-11");
    expect(BRANDING).toContain("28px high, at most 44px wide");
    // The rail's mark or logo carries the company name as its tooltip.
    expect(brand).toContain("title={name ?? undefined}");
    expect(BRANDING).toMatch(/On the icon rail, the name is the\s+tooltip of the logo/);
    const branding = read("apps/web/src/theme/branding.ts");
    expect(branding).toMatch(/`\$\{PRODUCT_NAME\} · \$\{name\}`/);
    expect(BRANDING).toContain("`C4visual · <name>`");
    expect(BRANDING).toContain("at the foot of the wide sidebar");
    expect(BRANDING).toContain("The dark theme shows a lighter variant");
    expect(BRANDING).toContain("**Severity colours never change.**");
    expect(BRANDING).toContain("on the sign-in page");
  });
});
