// What a push prints (git/push-messages.ts, git/push-policy.ts `pushSummary`): the refusal with
// its introduced errors (at most MAX_LISTED_ERRORS, then a truncation line and the validate
// hint) and the summary lines of an accepted push, in German and English. Pure: the real pushes
// that print them are in test/git-push.test.ts and test/git-push-rules.test.ts.
import { compile } from "@c4visual/engine";
import type { Diagnostic, FileSet } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  acceptedMessages,
  MAX_LISTED_ERRORS,
  refLink,
  refusalMessages,
} from "../src/git/push-messages.ts";
import { type PushRefusal, type PushSummary, pushSummary } from "../src/git/push-policy.ts";
import { writeGate } from "../src/write/gate.ts";
import { BASE, CRM, SYSTEMS } from "./git-push-fixtures.ts";

/** C4V-MD-002 on `material.group_<n>`, at line `n` of `catalog/masterdata.c4v`. */
function twoLeading(n: number): Diagnostic {
  return {
    code: "C4V-MD-002",
    severity: "error",
    params: { data: `data:material.group_${n}`, systems: ["element:erp", "element:plm"] },
    target: `data:material.group_${n}`,
    source: {
      file: "catalog/masterdata.c4v",
      range: { start: { line: n, character: 2 }, end: { line: n, character: 10 } },
    },
  } as Diagnostic;
}

const errorsOf = (count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => twoLeading(from + index));

const compileErrors = (ref: string, introduced: readonly Diagnostic[]): PushRefusal => ({
  ref,
  rule: "compile-errors",
  introduced,
});

describe("refusalMessages", () => {
  test("an introduced error in English: header, ref and rule, the error, the validate hint", () => {
    const lines = refusalMessages([compileErrors("refs/heads/main", errorsOf(1, 3))], "en");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe("C4visual refused the push. Nothing was written.");
    expect(lines[1]).toBe(
      "refs/heads/main: The push introduces 1 new error: (rule compile-errors)",
    );
    expect(lines[2]).toMatch(/^ {2}catalog\/masterdata\.c4v:4:3 C4V-MD-002: \S/);
    // The shared renderer writes element keys as DSL paths, not as `data:…` keys.
    expect(lines[2]).toContain("material.group_3");
    expect(lines[2]).not.toContain("data:material");
    expect(lines[2]).not.toContain("element:");
    expect(lines[3]).toBe("Run “c4visual validate” in your clone to see every finding.");
  });

  test("the same in German", () => {
    const lines = refusalMessages([compileErrors("refs/heads/main", errorsOf(2))], "de");
    expect(lines[0]).toBe("C4visual hat den Push abgelehnt. Nichts wurde geschrieben.");
    expect(lines[1]).toBe("refs/heads/main: Der Push bringt 2 neue Fehler: (Regel compile-errors)");
    expect(lines[2]).toMatch(/^ {2}catalog\/masterdata\.c4v:1:3 C4V-MD-002: \S/);
    expect(lines[3]).toMatch(/^ {2}catalog\/masterdata\.c4v:2:3 C4V-MD-002: \S/);
    expect(lines[4]).toBe("Alle Befunde zeigt „c4visual validate“ in Ihrem Klon.");
    expect(lines).toHaveLength(5);
  });

  test(`at most ${MAX_LISTED_ERRORS} errors, then a truncation line and the hint`, () => {
    const english = refusalMessages([compileErrors("refs/heads/main", errorsOf(25))], "en");
    const listed = english.filter((line) => line.includes(" C4V-MD-002: "));
    expect(listed).toHaveLength(MAX_LISTED_ERRORS);
    expect(listed.at(-1)).toMatch(/^ {2}catalog\/masterdata\.c4v:20:3 /);
    expect(english.slice(-2)).toEqual([
      "  … and 5 more errors",
      "Run “c4visual validate” in your clone to see every finding.",
    ]);
    expect(english[1]).toBe(
      "refs/heads/main: The push introduces 25 new errors: (rule compile-errors)",
    );

    const german = refusalMessages([compileErrors("refs/heads/main", errorsOf(21))], "de");
    expect(german.slice(-2)).toEqual([
      "  … und 1 weiterer Fehler",
      "Alle Befunde zeigt „c4visual validate“ in Ihrem Klon.",
    ]);
  });

  test("the limit holds over every ref of the push; each truncated ref gets its own count", () => {
    const lines = refusalMessages(
      [
        compileErrors("refs/heads/main", errorsOf(15)),
        { ref: "refs/heads/feature", rule: "unmanaged-ref" },
        compileErrors("refs/heads/scenario/erp-2027", errorsOf(10, 100)),
      ],
      "en",
    );
    expect(lines.filter((line) => line.includes(" C4V-MD-002: "))).toHaveLength(MAX_LISTED_ERRORS);
    expect(lines).toEqual([
      "C4visual refused the push. Nothing was written.",
      "refs/heads/main: The push introduces 15 new errors: (rule compile-errors)",
      ...lines.slice(2, 17),
      "refs/heads/feature: Pushes go to main, scenario/<name> and proposal/<name> only. (rule unmanaged-ref)",
      "refs/heads/scenario/erp-2027: The push introduces 10 new errors: (rule compile-errors)",
      ...lines.slice(19, 24),
      "  … and 5 more errors",
      "Run “c4visual validate” in your clone to see every finding.",
    ]);
    expect(lines[23]).toMatch(/^ {2}catalog\/masterdata\.c4v:105:3 /);
  });

  test("a refusal without errors has no validate hint", () => {
    expect(refusalMessages([{ ref: "refs/heads/main", rule: "delete" }], "en")).toEqual([
      "C4visual refused the push. Nothing was written.",
      "refs/heads/main: A push never deletes a branch. (rule delete)",
    ]);
  });
});

describe("acceptedMessages", () => {
  const summary: PushSummary = {
    files: 2,
    added: 3,
    changed: 1,
    removed: 0,
    resolvedErrors: 1,
    introducedWarnings: 2,
  };

  test("one summary line and a link per moved ref, in English and German", () => {
    const refs = [
      { branch: "main", summary },
      { branch: "scenario/erp-2027", summary: { ...summary, added: 0, resolvedErrors: 0 } },
    ];
    expect(acceptedMessages(refs, "en", "https://c4visual.example.com/")).toEqual([
      "C4visual accepted the push.",
      "main: changed files: 2; elements added: 3, changed: 1, removed: 0; errors resolved: 1; new warnings: 2",
      "  Open in C4visual: https://c4visual.example.com/r/main",
      "scenario/erp-2027: changed files: 2; elements added: 0, changed: 1, removed: 0; errors resolved: 0; new warnings: 2",
      "  Open in C4visual: https://c4visual.example.com/r/scenario%2Ferp-2027",
    ]);
    expect(acceptedMessages(refs.slice(0, 1), "de", "https://c4visual.example.com")).toEqual([
      "C4visual hat den Push angenommen.",
      "main: geänderte Dateien: 2; Elemente neu: 3, geändert: 1, entfernt: 0; behobene Fehler: 1; neue Warnungen: 2",
      "  In C4visual öffnen: https://c4visual.example.com/r/main",
    ]);
  });

  test("proposal branches: the proposal, what the push did, the files and the review link", () => {
    const refs = [
      {
        branch: "proposal/crm",
        proposal: { number: 7, target: "scenario/erp-2027", kind: "create" as const },
        files: 3,
      },
      {
        branch: "proposal/4",
        proposal: { number: 4, target: "main", kind: "commit" as const },
        files: 1,
      },
      {
        branch: "proposal/fix",
        proposal: { number: 9, target: "main", kind: "restart" as const },
        files: 2,
      },
      { branch: "proposal/lost", proposal: null, files: 1 },
    ];
    expect(acceptedMessages(refs, "en", "https://c4visual.example.com/")).toEqual([
      "C4visual accepted the push.",
      "proposal/crm: proposal #7 created for scenario/erp-2027; changed files: 3",
      "  Open in C4visual: https://c4visual.example.com/r/scenario%2Ferp-2027/review/proposals/7",
      "proposal/4: proposal #4 updated; changed files: 1",
      "  Open in C4visual: https://c4visual.example.com/r/main/review/proposals/4",
      "proposal/fix: proposal #9 replaced by a force push, its review starts again; changed files: 2",
      "  Open in C4visual: https://c4visual.example.com/r/main/review/proposals/9",
      "proposal/lost: the push landed, but C4visual could not record the proposal. The server will retry registration at startup.",
    ]);
    expect(acceptedMessages(refs, "de", "https://c4visual.example.com")).toEqual([
      "C4visual hat den Push angenommen.",
      "proposal/crm: Vorschlag #7 für scenario/erp-2027 angelegt; geänderte Dateien: 3",
      "  In C4visual öffnen: https://c4visual.example.com/r/scenario%2Ferp-2027/review/proposals/7",
      "proposal/4: Vorschlag #4 aktualisiert; geänderte Dateien: 1",
      "  In C4visual öffnen: https://c4visual.example.com/r/main/review/proposals/4",
      "proposal/fix: Vorschlag #9 per Force-Push ersetzt, das Review beginnt neu; geänderte Dateien: 2",
      "  In C4visual öffnen: https://c4visual.example.com/r/main/review/proposals/9",
      "proposal/lost: Der Push ist angekommen, aber C4visual konnte den Vorschlag nicht erfassen. Der Server versucht die Erfassung beim nächsten Start erneut.",
    ]);
  });

  test("the proposal rules name the proposal and its target", () => {
    expect(
      refusalMessages(
        [
          { ref: "refs/heads/proposal/7", rule: "proposal-number" },
          { ref: "refs/heads/proposal/a", rule: "proposal-closed", number: 3 },
          { ref: "refs/heads/proposal/b", rule: "invalid-target" },
          { ref: "refs/heads/proposal/c", rule: "unknown-target", target: "scenario/x" },
          { ref: "refs/heads/proposal/d", rule: "target-fixed", number: 4, target: "main" },
          { ref: "refs/heads/proposal/e", rule: "proposal-not-from-target", target: "main" },
          { ref: "refs/heads/proposal/f", rule: "no-changes", target: "main" },
        ],
        "en",
      ).slice(1),
    ).toEqual([
      "refs/heads/proposal/7: Pushed proposals need a name with a letter, e.g. proposal/crm-migration; numbered proposals come from the app. (rule proposal-number)",
      "refs/heads/proposal/a: Proposal #3 on this branch is closed; push to a new branch name. (rule proposal-closed)",
      "refs/heads/proposal/b: The push option target= names exactly one target: main or scenario/<name>. (rule invalid-target)",
      "refs/heads/proposal/c: The target scenario/x does not exist. Name an existing scenario with -o target=scenario/<name>. (rule unknown-target)",
      "refs/heads/proposal/d: Proposal #4 targets main; a proposal's target never changes. (rule target-fixed)",
      "refs/heads/proposal/e: The branch shares no history with main. (rule proposal-not-from-target)",
      "refs/heads/proposal/f: The branch changes nothing against main. (rule no-changes)",
    ]);
  });

  test("a refused push to a proposal names who may push to it, in German and English", () => {
    // Not the text of `role`, which speaks of main and scenarios: a proposal takes pushes from
    // its author or a reviewer, an interview proposal from a reviewer only (ADR-0017).
    const refusals: PushRefusal[] = [
      { ref: "refs/heads/proposal/a", rule: "proposal-role", number: 3 },
      { ref: "refs/heads/proposal/b", rule: "interview-proposal-role", number: 4 },
      { ref: "refs/heads/main", rule: "role" },
    ];
    expect(refusalMessages(refusals, "en").slice(1)).toEqual([
      "refs/heads/proposal/a: Only the proposal's author, experts and admins push to proposal #3. (rule proposal-role)",
      "refs/heads/proposal/b: Proposal #4 comes from an interview; only experts and admins push to it. (rule interview-proposal-role)",
      "refs/heads/main: Only experts and admins push to main and scenarios. (rule role)",
    ]);
    expect(refusalMessages(refusals, "de").slice(1)).toEqual([
      "refs/heads/proposal/a: Auf Vorschlag #3 pushen nur die Autorin oder der Autor des Vorschlags, Experten und Admins. (Regel proposal-role)",
      "refs/heads/proposal/b: Vorschlag #4 stammt aus einem Interview; darauf pushen nur Experten und Admins. (Regel interview-proposal-role)",
      "refs/heads/main: Nur Experten und Admins pushen auf main und Szenarien. (Regel role)",
    ]);
  });

  test("nothing when no ref moved", () => {
    expect(acceptedMessages([], "en", "http://localhost:3000")).toEqual([]);
  });

  test("refLink keeps a base path and encodes the branch", () => {
    expect(refLink("https://intranet.example.com/c4v//", "scenario/soll")).toBe(
      "https://intranet.example.com/c4v/r/scenario%2Fsoll",
    );
  });
});

describe("pushSummary", () => {
  function fileSet(files: Readonly<Record<string, string>>): FileSet {
    return new Map(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }

  test("counts the semantic diff, the resolved errors and the new warnings of base → tip", async () => {
    const tipFiles = {
      ...BASE,
      // `material.dispo` keeps one leading system: BASE's C4V-MD-002 is resolved, plm unused.
      "catalog/masterdata.c4v":
        'masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n  }\n}\n',
      // plm removed, crm added.
      "catalog/systems.c4v": `${SYSTEMS.replace(/system plm[^}]*}\n/, "")}${CRM}`,
      // A department with a local system: C4V-LOC-001, a warning.
      "departments/vertrieb/vertrieb.c4v":
        'department vertrieb "Vertrieb" {\n  local system angebote "Angebote.xlsx" {\n    category spreadsheet\n  }\n}\n',
    };
    const base = await compile(fileSet(BASE));
    const result = await compile(fileSet(tipFiles));
    const gate = writeGate(base, result);
    expect(gate.passes).toBe(true);

    const summary = pushSummary({ base, result, gate }, 3);
    expect(summary).toEqual({
      files: 3,
      added: 3,
      changed: 1,
      removed: 1,
      resolvedErrors: 1,
      introducedWarnings: summary.introducedWarnings,
    });
    const warnings = gate.delta.introduced.filter((finding) => finding.severity === "warning");
    expect(warnings.map((finding) => finding.code)).toContain("C4V-LOC-001");
    expect(summary.introducedWarnings).toBe(warnings.length);
  });

  test("against the empty tree every element is added", async () => {
    const result = await compile(fileSet(BASE));
    const summary = pushSummary({ base: null, result, gate: writeGate(null, result) }, 4);
    expect(summary).toMatchObject({ files: 4, changed: 0, removed: 0, resolvedErrors: 0 });
    expect(summary.added).toBe(Object.keys(result.model.elements).length);
  });
});
