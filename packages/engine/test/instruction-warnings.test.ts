import { type CompileResult, compile, createCompiler } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import {
  type InstructionWarningsEdit,
  setInstructionWarnings,
  workspaceInstructionWarnings,
} from "../src/workspace-config";
import { fileSet } from "./helpers";

// `workInstructionWarnings` of c4visual.json (spec §3, spec 1.7, ADR-0050): how it is read and how the
// app writes it into a company's file.

const read = (value: string) =>
  workspaceInstructionWarnings(`{ "dslVersion": "0", "workInstructionWarnings": ${value} }`);

describe("reading", () => {
  test("the company's choice and those of departments, by key and sorted", () => {
    expect(
      read(`{ "company": "always", "departments": { "vertrieb": "never", "lager": "automatic" } }`),
    ).toEqual({
      company: "always",
      departments: { "org:lager": "automatic", "org:vertrieb": "never" },
    });
    expect(read(`{ "departments": { "lager": "never" } }`)).toEqual({
      departments: { "org:lager": "never" },
    });
  });

  test("anything else counts as not written", () => {
    for (const value of [
      "null",
      '"never"',
      "[]",
      "{}",
      '{ "company": "Always" }',
      '{ "company": " always", "departments": [] }',
      '{ "company": true, "departments": { "lager": "nie", "vertrieb": null } }',
    ])
      expect(read(value), value).toBeUndefined();
    expect(workspaceInstructionWarnings(undefined)).toBeUndefined();
    expect(workspaceInstructionWarnings("kein JSON")).toBeUndefined();
    expect(read(`{ "company": "nie", "departments": { "lager": "never", "x": 1 } }`)).toEqual({
      departments: { "org:lager": "never" },
    });
  });
});

const FILES = {
  "catalog/stream.c4v": `valueStream o2c "Auftrag" { stage auftrag "Auftrag" }\n`,
  "departments/lager/lager.c4v": `department lager "Lager" {
  process packen "Packen" { stage o2c.auftrag }
}
`,
};
const config = (setting: string) => `{ "dslVersion": "0"${setting} }`;
const codes = ({ diagnostics }: CompileResult) => diagnostics.map(({ code }) => code);

describe("in a compile", () => {
  const always = config(`, "workInstructionWarnings": { "company": "always" }`);

  test("a changed setting alone changes the findings, also in the incremental compiler", async () => {
    expect(codes(await compile(fileSet(FILES)))).not.toContain("C4V-DOC-006");
    const full = await compile(fileSet(FILES, always));
    expect(codes(full)).toContain("C4V-DOC-006");
    const compiler = createCompiler();
    await compiler.load(fileSet(FILES));
    const next = await compiler.update({ upsert: [["c4visual.json", always]] });
    expect(next.diagnostics).toEqual(full.diagnostics);
    expect(next.model).toEqual(full.model);
  });

  test("a setting this version does not know makes no finding", async () => {
    const unknown = config(
      `, "workInstructionWarnings": { "company": "later", "team": 1 }, "neu": {}`,
    );
    const { model, diagnostics } = await compile(fileSet(FILES, unknown));
    expect(model).not.toHaveProperty("workInstructionWarnings");
    expect(diagnostics).toEqual((await compile(fileSet(FILES))).diagnostics);
  });
});

const departments = (choices: Record<string, "automatic" | "always" | "never" | null>) => ({
  departments: new Map(Object.entries(choices)),
});

describe("writing", () => {
  test("a new member comes last, in the file's own indentation, one line per department", () => {
    expect(
      setInstructionWarnings(`{\n    "dslVersion": "0"\n}\n`, {
        company: "never",
        ...departments({ lager: "always", vertrieb: "automatic" }),
      }),
    ).toBe(`{
    "dslVersion": "0",
    "workInstructionWarnings": {
        "company": "never",
        "departments": {
            "lager": "always",
            "vertrieb": "automatic"
        }
    }
}
`);
    expect(setInstructionWarnings(`{ "dslVersion": "0" }`, { company: "never" })).toBe(
      `{ "dslVersion": "0", "workInstructionWarnings": {"company":"never"} }`,
    );
    expect(setInstructionWarnings(`{"dslVersion":"0"}`, { company: "never" })).toBe(
      `{"dslVersion":"0", "workInstructionWarnings": {"company":"never"}}`,
    );
    expect(setInstructionWarnings(`{\r\n\t"dslVersion": "0"\r\n}`, { company: "never" })).toBe(
      `{\r\n\t"dslVersion": "0",\r\n\t"workInstructionWarnings": {\r\n\t\t"company": "never"\r\n\t}\r\n}`,
    );
  });

  test("a choice taken back goes, and what the member holds besides stays", () => {
    const text = `{ "workInstructionWarnings": { "note": [1], "departments": { "lager": "never", "weg": "always" } }, "dslVersion": "0" }`;
    const next = setInstructionWarnings(text, departments({ lager: null }));
    expect(JSON.parse(next as string)).toEqual({
      workInstructionWarnings: { note: [1], departments: { weg: "always" } },
      dslVersion: "0",
    });
    const last = setInstructionWarnings(next as string, departments({ weg: null }));
    expect(JSON.parse(last as string).workInstructionWarnings).toEqual({ note: [1] });
  });

  test("nothing to change leaves the text, and no JSON object is not touched", () => {
    const text = `{ "dslVersion": "0" }`;
    expect(setInstructionWarnings(text, { company: "automatic" })).toBe(text);
    expect(setInstructionWarnings(text, departments({ lager: null }))).toBe(text);
    expect(setInstructionWarnings(text, {})).toBe(text);
    for (const broken of ["", "[]", "{ // Notiz\n}", "null"])
      expect(setInstructionWarnings(broken, { company: "never" }), broken).toBeUndefined();
  });

  test("a name written twice: the one that counts is changed and no older choice comes back", () => {
    const twice = `{ "workInstructionWarnings": { "departments": { "lager": "never" } }, "workInstructionWarnings": { "departments": { "lager": "always", "lager": "never" } } }`;
    const next = setInstructionWarnings(twice, departments({ lager: null })) as string;
    expect(workspaceInstructionWarnings(next)).toBeUndefined();
  });

  test("over many files, only the setting changes, and it reads as chosen", () => {
    let seed = 11;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % n;
    };
    const pick = <T>(list: readonly T[]) => list[random(list.length)] as T;
    const values = [
      '"a, \\"b\\" } {"',
      '[1, { "x": "]" }]',
      "{}",
      "-1.5e3",
      "null",
      '{ "workInstructionWarnings": 1 }',
    ];
    const choices = ["automatic", "always", "never"] as const;
    for (let n = 0; n < 3000; n++) {
      const gap = pick(["", " ", "\n", "\n  ", "\n\t", "\r\n    ", "\n\n  "]);
      const setting = pick([
        undefined,
        '"x"',
        "{}",
        '{ "company": "always" }',
        '{"departments":{"a":"never","b":"nie"},"company":3}',
      ]);
      const members = Array.from(
        { length: random(4) },
        (_, at) => `"m${at}"${pick(["", " "])}: ${pick(values)}`,
      );
      if (setting !== undefined)
        members.splice(random(members.length + 1), 0, `"workInstructionWarnings": ${setting}`);
      const text = `${pick(["", "\uFEFF", "\n"])}{${members.map((member) => gap + member).join(pick([",", " ,"]))}${pick(["", "\n"])}}${pick(["", "\n"])}`;
      const edit: InstructionWarningsEdit = {
        ...(random(2) === 0 ? {} : { company: pick(choices) }),
        ...departments({ [pick(["a", "b", "c"])]: pick([...choices, null]) }),
      };
      const next = setInstructionWarnings(text, edit) as string;
      const parse = (json: string) => JSON.parse(json.replace(/^\uFEFF/, ""));
      const { workInstructionWarnings: _old, ...before } = parse(text);
      const { workInstructionWarnings: _new, ...after } = parse(next);
      expect(after, text).toEqual(before);
      for (const member of members) if (!member.startsWith('"work')) expect(next).toContain(member);
      const settings = workspaceInstructionWarnings(next);
      const old = workspaceInstructionWarnings(text);
      expect(settings?.company ?? "automatic", text).toBe(
        edit.company ?? old?.company ?? "automatic",
      );
      for (const id of ["a", "b", "c"]) {
        const chosen = edit.departments?.has(id)
          ? (edit.departments.get(id) ?? undefined)
          : old?.departments?.[`org:${id}`];
        expect(settings?.departments?.[`org:${id}`], `${text} ${id}`).toBe(chosen);
      }
      expect(setInstructionWarnings(next, edit), "again").toBe(next);
    }
  });
});
