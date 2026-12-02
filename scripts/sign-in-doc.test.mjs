// Keeps the admin's sign-in guide complete: docs/operate/sign-in.md has one
// step-by-step section per identity provider (Entra ID, Keycloak, AD FS) and a role and department
// plan with a worked example on the reference workspace, whose departments exist there (or are
// marked as not in `main` yet), and whose script creates exactly the mappings of its table.

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const url = (file) => new URL(`../${file}`, import.meta.url);
const GUIDE = readFileSync(url("docs/operate/sign-in.md"), "utf8");

/** The text of `### <name>` up to the next `##` or `###` heading. */
function subsection(name) {
  const lines = GUIDE.split("\n");
  const start = lines.indexOf(`### ${name}`);
  if (start === -1) return undefined;
  const next = lines.findIndex((line, i) => i > start && /^#{2,3} /.test(line));
  return lines.slice(start + 1, next === -1 ? lines.length : next).join("\n");
}

const EXAMPLE_DEPARTMENTS = readdirSync(url("examples/muster-fertigung/departments")).sort();

/** The rows of the worked example's plan: group, role, department ("" for none). */
function planRows() {
  const section = subsection("Worked example: Muster Fertigung") ?? "";
  return [...section.matchAll(/^\| `([^`]+)` \| `([a-z]+)` \| (?:`([a-z_]+)`|—) \|/gm)].map(
    ([, group, role, department]) => ({ group, role, department: department ?? "" }),
  );
}

describe("docs/operate/sign-in.md", () => {
  test.each(["Microsoft Entra ID", "Keycloak", "AD FS"])(
    "%s has its own step-by-step section that configures C4V_OIDC_*",
    (provider) => {
      const section = subsection(provider);
      expect(section, `### ${provider}`).toBeDefined();
      const steps = [...section.matchAll(/^ {0,3}(\d+)\. \*\*/gm)].map(([, n]) => Number(n));
      expect(steps.length).toBeGreaterThanOrEqual(5);
      expect(steps).toEqual(steps.map((_, i) => i + 1));
      expect(section).toMatch(/C4V_OIDC_PROVIDER=(entra-id|generic)/);
      expect(section).toContain("C4V_OIDC_CLIENT_ID=");
      expect(section).toContain("/api/v1/auth/oidc/callback");
      expect(section).toContain("/login?signedOut=true");
    },
  );

  test("the worked example maps every role and only departments of the reference workspace", () => {
    const rows = planRows();
    expect(new Set(rows.map((row) => row.role))).toEqual(
      new Set(["viewer", "keyuser", "expert", "admin"]),
    );
    const keyUserDepartments = rows.filter((row) => row.role === "keyuser");
    expect(keyUserDepartments.length).toBeGreaterThanOrEqual(3);
    for (const { group, department } of keyUserDepartments) {
      expect(group).toMatch(/^C4visual\.KeyUser\./);
      // The one department that is planned but not modelled yet says so in its row.
      if (!EXAMPLE_DEPARTMENTS.includes(department)) {
        expect(GUIDE).toMatch(new RegExp(`\`${department}\` \\| [^\\n]*not in \`main\` yet`));
      }
    }
    for (const row of rows.filter((row) => row.role !== "keyuser")) expect(row.department).toBe("");
  });

  test("the worked example's script creates exactly the mappings of its table", () => {
    const section = subsection("Worked example: Muster Fertigung") ?? "";
    const script = section.match(/```sh\n([\s\S]*?)```/)?.[1] ?? "";
    const loop = (name) =>
      script
        .match(new RegExp(`for ${name} in ([^;]+);`))?.[1]
        .trim()
        .split(/\s+/) ?? [];
    const created = [
      ...loop("role").map((role) => ({
        group: `C4visual.${role}`,
        role: role.toLowerCase(),
        department: "",
      })),
      ...loop("department").map((name) => ({
        group: `C4visual.KeyUser.${name}`,
        role: "keyuser",
        department: name.toLowerCase(),
      })),
    ];
    const key = (row) => `${row.group} ${row.role} ${row.department}`;
    expect(created.map(key).sort()).toEqual(planRows().map(key).sort());
  });
});
