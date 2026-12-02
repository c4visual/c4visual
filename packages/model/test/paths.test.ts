import {
  caseFoldedPath,
  findCaseTwin,
  findMergeCaseTwin,
  isPortablePathSegment,
  isPortableWorkspacePath,
  isSafeRelativePath,
  isSafeWorkspacePath,
  MAX_PATH_LENGTH,
  MAX_PATH_SEGMENT_BYTES,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";

const SAFE = ["c4visual.json", "catalog/systems.c4v", "README.md", "a/b/c.txt", "catalog/.gitkeep"];

/** Paths that climb out, are absolute or are not normalized POSIX paths (zip slip). */
const UNSAFE = [
  "",
  "/catalog/systems.c4v",
  "../catalog/systems.c4v",
  "catalog/../../x.c4v",
  "catalog/..",
  "./catalog/systems.c4v",
  "catalog/./systems.c4v",
  "catalog//systems.c4v",
  "catalog/",
  "catalog\\systems.c4v",
  "catalog\\..\\..\\evil.c4v",
  "C:/catalog/systems.c4v",
  "C:catalog/systems.c4v",
  "catalog/systems.c4v:stream",
  "catalog/sys\u0000tems.c4v",
  "catalog/sys\ntems.c4v",
  "catalog/sys\u007ftems.c4v",
  `${"a/".repeat(256)}x.c4v`,
];

const GIT = [".git/config", "catalog/.git/x.c4v", "departments/x/.GIT/config", "a/.Git"];

/**
 * Names git treats as its own directory on NTFS (trailing spaces and dots, the 8.3 short name) and
 * HFS+ (ignorable code points), as core.protectNTFS and core.protectHFS refuse them.
 */
const GIT_ALIASES = [
  // NTFS: trailing spaces and dots.
  ".git /config",
  ".git./config",
  ".GIT. . /HEAD",
  "catalog/.Git  ",
  "departments/x/.git.../a.c4v",
  // NTFS: the 8.3 short name of `.git`.
  "git~1/config",
  "GIT~1/config",
  "catalog/Git~1",
  "departments/x/git~1. /a.c4v",
  // HFS+: ignorable code points before, inside and after.
  ".g\u200cit/config",
  "\u200d.git/config",
  ".git\u200e/config",
  "catalog/.G\u200fI\u202aT",
  "catalog/.gi\u202bt\u202c/x.c4v",
  "catalog/.\u202d\u202egit/x.c4v",
  ".\u206ag\u206bi\u206ct\u206d\u206e\u206f/config",
  "\ufeff.git/config",
];

/** Look-alikes of `.git` that git allows on every file system, so they stay allowed here. */
const GIT_LOOK_ALIKES = [
  ".github/workflows/ci.c4v",
  "catalog/.gitkeep",
  "catalog/.gitignore",
  "git~2/config",
  "catalog/GIT~10.c4v",
  "catalog/git~1x.c4v",
  "catalog/git/x.c4v",
  "catalog/.git-x/a.c4v",
  "catalog/x.git",
  "catalog/ .git",
  "catalog/..git",
  "catalog/.git x",
];

describe("isSafeRelativePath", () => {
  test("accepts normalized relative POSIX paths, also inside .git", () => {
    for (const path of [...SAFE, ...GIT]) expect(isSafeRelativePath(path), path).toBe(true);
  });

  test("rejects traversal, absolute and Windows paths (zip slip)", () => {
    for (const path of UNSAFE) {
      expect(isSafeRelativePath(path), JSON.stringify(path)).toBe(false);
    }
  });

  test("accepts paths up to MAX_PATH_LENGTH characters", () => {
    expect(isSafeRelativePath("a".repeat(MAX_PATH_LENGTH))).toBe(true);
    expect(isSafeRelativePath("a".repeat(MAX_PATH_LENGTH + 1))).toBe(false);
  });
});

describe("isSafeWorkspacePath", () => {
  test("accepts safe paths outside git's directory", () => {
    for (const path of SAFE) expect(isSafeWorkspacePath(path), path).toBe(true);
  });

  test("rejects every unsafe path and .git segments in any letter case", () => {
    for (const path of [...UNSAFE, ...GIT]) {
      expect(isSafeWorkspacePath(path), JSON.stringify(path)).toBe(false);
    }
  });

  test("rejects git's NTFS and HFS+ aliases of .git in any letter case and segment", () => {
    for (const path of GIT_ALIASES) {
      expect(isSafeRelativePath(path), JSON.stringify(path)).toBe(true);
      expect(isSafeWorkspacePath(path), JSON.stringify(path)).toBe(false);
    }
  });

  test("accepts look-alikes that git allows: .github, .gitkeep, git~2", () => {
    for (const path of GIT_LOOK_ALIKES) {
      expect(isSafeWorkspacePath(path), JSON.stringify(path)).toBe(true);
    }
  });
});

/**
 * Paths Git for Windows refuses to check out (`error: invalid path`): safe to read and to
 * delete, never to write. A separate list, because `packages/workspace`'s copy of the safety
 * rules has no such rule (`apps/server/test/path-rules.test.ts`).
 */
const NOT_PORTABLE = [
  // Device names, in any letter case, as a folder, a file and with an extension.
  "departments/con/con.c4v",
  "departments/aux/nul.c4v",
  "catalog/aux.c4v",
  "catalog/AUX.c4v",
  "catalog/Prn.c4v",
  "catalog/nul",
  "catalog/COM1.c4v",
  "catalog/com9.tar.c4v",
  "departments/lpt1/prozess.bpmn",
  "departments/sales/processes/nul.bpmn",
  "catalog/conin$.c4v",
  "catalog/CONOUT$",
  // A device name followed by spaces is still the device.
  "catalog/aux .c4v",
  "catalog/con  /x.c4v",
  // Characters Windows allows in no name.
  "catalog/was ist das?.c4v",
  "catalog/a*b.c4v",
  "catalog/a|b.c4v",
  "catalog/<neu>.c4v",
  'catalog/"neu".c4v',
  // A dot or a space at the end of a segment.
  "catalog/foo /x.c4v",
  "catalog/foo./x.c4v",
  "catalog/x.c4v ",
  "catalog/x.c4v.",
];

/** Names that only look reserved: Windows and git check them out. */
const PORTABLE = [
  ...SAFE,
  "departments/vertrieb/processes/o2c.bpmn",
  "catalog/auxiliary.c4v",
  "catalog/aux-2.c4v",
  "catalog/aux_2.c4v",
  "departments/controlling/con_trolling.c4v",
  "departments/sales/processes/aux-2.bpmn",
  "catalog/com10.c4v",
  "catalog/com0.c4v",
  "catalog/lpt.c4v",
  "catalog/null.c4v",
  "catalog/console.c4v",
  "catalog/x.con",
  "catalog/my aux.c4v",
  "catalog/stückliste (alt) & neu!.c4v",
  "catalog/ leading space.c4v",
  "catalog/.hidden.c4v",
];

describe("isPortableWorkspacePath", () => {
  test('refuses device names, < > " | ? * and a trailing dot or space in any segment', () => {
    for (const path of NOT_PORTABLE) {
      expect(isPortableWorkspacePath(path), JSON.stringify(path)).toBe(false);
    }
  });

  test("is a write-side rule beside isSafeWorkspacePath, which still accepts those paths", () => {
    for (const path of NOT_PORTABLE) {
      expect(isSafeWorkspacePath(path), JSON.stringify(path)).toBe(true);
    }
  });

  test("accepts ordinary names, also ones that start like a device name", () => {
    for (const path of PORTABLE) {
      expect(isPortableWorkspacePath(path), JSON.stringify(path)).toBe(true);
    }
  });

  test("isPortablePathSegment judges an id that becomes a folder or a file name", () => {
    for (const id of ["con", "CON", "prn", "aux", "nul", "com1", "COM9", "lpt1", "lpt9"]) {
      expect(isPortablePathSegment(id), id).toBe(false);
      expect(isPortablePathSegment(`${id}.bpmn`), id).toBe(false);
      expect(isPortablePathSegment(`${id}-2.bpmn`), id).toBe(true);
      expect(isPortablePathSegment(`${id}_2`), id).toBe(true);
    }
    for (const id of ["controlling", "vertrieb", "com", "com10", "lpt0", "o2c"]) {
      expect(isPortablePathSegment(id), id).toBe(true);
    }
  });

  test("refuses a name longer than MAX_PATH_SEGMENT_BYTES UTF-8 bytes, the path still safe", () => {
    const name = (length: number, letter = "x") => `${letter.repeat(length - 4)}.c4v`;
    expect(isPortablePathSegment(name(MAX_PATH_SEGMENT_BYTES))).toBe(true);
    expect(isPortablePathSegment(name(MAX_PATH_SEGMENT_BYTES + 1))).toBe(false);
    const long = `catalog/${name(260)}`;
    expect(isSafeWorkspacePath(long)).toBe(true);
    expect(isPortableWorkspacePath(long)).toBe(false);
    // Bytes, not characters: 127 umlauts are 254 bytes, 128 are 256; 64 emoji are 256 bytes.
    expect(isPortablePathSegment("ü".repeat(127))).toBe(true);
    expect(isPortablePathSegment("ü".repeat(128))).toBe(false);
    expect(isPortablePathSegment("😀".repeat(63))).toBe(true);
    expect(isPortablePathSegment("😀".repeat(64))).toBe(false);
  });
});

describe("findCaseTwin", () => {
  const TREE = [
    "c4visual.json",
    "catalog/actors.c4v",
    "catalog/systems.c4v",
    "departments/sales/processes/o2c.bpmn",
    "departments/sales/sales.c4v",
  ];
  const twin = (written: string[], tree: string[] = [...TREE, ...written]) =>
    findCaseTwin(written, tree);

  test("finds a file that differs from another file of the tree only in letter case", () => {
    expect(twin(["catalog/Actors.c4v"])).toEqual({
      path: "catalog/Actors.c4v",
      twin: "catalog/actors.c4v",
    });
    expect(twin(["C4VISUAL.json"])?.twin).toBe("c4visual.json");
    expect(twin(["departments/sales/processes/O2C.bpmn"])?.twin).toBe(
      "departments/sales/processes/o2c.bpmn",
    );
  });

  test("finds a folder that differs from a folder of the tree only in letter case", () => {
    expect(twin(["departments/Sales/roles.c4v"])).toEqual({
      path: "departments/Sales/roles.c4v",
      twin: "departments/sales/processes/o2c.bpmn",
    });
    expect(twin(["Catalog/interfaces.c4v"])?.twin).toBe("catalog/actors.c4v");
  });

  test("finds a file named like a folder in another case, and the reverse", () => {
    expect(twin(["departments/SALES"])?.twin).toBe("departments/sales/processes/o2c.bpmn");
    expect(twin(["catalog/Systems.c4v/x.c4v"])?.twin).toBe("catalog/systems.c4v");
  });

  test("finds twins among the written paths themselves", () => {
    expect(twin(["catalog/data.c4v", "catalog/Data.c4v"])).toEqual({
      path: "catalog/data.c4v",
      twin: "catalog/Data.c4v",
    });
  });

  test("treats composed and decomposed letters as one name (macOS)", () => {
    expect(twin(["catalog/stückliste.c4v"], ["catalog/stückliste.c4v"])?.twin).toBe(
      "catalog/stückliste.c4v",
    );
    expect(twin(["catalog/STÜCKLISTE.c4v"], ["catalog/stückliste.c4v"])).toBeDefined();
  });

  test("folds letters that share one upper case, as NTFS and APFS do", () => {
    for (const [a, b] of [
      ["ſ", "s"],
      ["ı", "i"],
      ["µ", "μ"],
      ["ς", "σ"],
    ]) {
      expect(twin([`catalog/${a}ystem.c4v`], [`catalog/${b}ystem.c4v`]), a).toBeDefined();
      expect(
        findMergeCaseTwin(
          [`catalog/${a}.c4v`, `catalog/${b}.c4v`],
          [`catalog/${a}.c4v`],
          [`catalog/${b}.c4v`],
        ),
        a,
      ).toBeDefined();
    }
  });

  test("ß, ẞ and ss fold alike: Straße, STRAẞE and STRASSE are one name", () => {
    const names = ["Straße.c4v", "STRAẞE.c4v", "STRASSE.c4v", "strasse.c4v", "straẞe.c4v"];
    for (const a of names) {
      expect(caseFoldedPath(a), a).toBe("strasse.c4v");
      for (const b of names) {
        if (a !== b) expect(twin([`catalog/${a}`], [`catalog/${b}`]), `${a} ${b}`).toBeDefined();
      }
    }
    expect(twin(["catalog/Straße.c4v"], ["catalog/Strase.c4v"])).toBeUndefined();
  });

  test("a path is no twin of itself, and other names are none either", () => {
    expect(twin(["catalog/actors.c4v"])).toBeUndefined();
    expect(twin(["catalog/actors2.c4v", "departments/sales/roles.c4v"])).toBeUndefined();
    expect(twin(["catalog/sub/actors.c4v"])).toBeUndefined();
    expect(twin([])).toBeUndefined();
  });

  test("judges the written paths only: twins the tree already has stay", () => {
    const tree = [...TREE, "catalog/Actors.c4v"];
    expect(findCaseTwin(["catalog/systems.c4v"], tree)).toBeUndefined();
    expect(findCaseTwin(["catalog/actors.c4v"], tree)?.twin).toBe("catalog/Actors.c4v");
  });

  test("a rename that changes only the letter case is no twin once the old path is gone", () => {
    const tree = TREE.filter((path) => path !== "catalog/actors.c4v");
    expect(findCaseTwin(["catalog/Actors.c4v"], [...tree, "catalog/Actors.c4v"])).toBeUndefined();
  });
});

describe("case twins introduced by a merge", () => {
  test.each([
    {
      name: "file spellings from separate heads",
      merged: ["catalog/Foo.c4v", "catalog/foo.c4v"],
      ours: ["catalog/Foo.c4v"],
      theirs: ["catalog/foo.c4v"],
      twin: true,
    },
    {
      name: "folder spellings with different leaves",
      merged: ["catalog/Reports/a.c4v", "catalog/reports/b.c4v"],
      ours: ["catalog/Reports/a.c4v"],
      theirs: ["catalog/reports/b.c4v"],
      twin: true,
    },
    {
      name: "legacy pair in both heads",
      merged: ["catalog/Foo.c4v", "catalog/foo.c4v", "catalog/new.c4v"],
      ours: ["catalog/Foo.c4v", "catalog/foo.c4v"],
      theirs: ["catalog/Foo.c4v", "catalog/foo.c4v", "catalog/new.c4v"],
      twin: false,
    },
    {
      name: "legacy pair already in one head",
      merged: ["catalog/Foo.c4v", "catalog/foo.c4v"],
      ours: ["catalog/Foo.c4v", "catalog/foo.c4v"],
      theirs: [],
      twin: false,
    },
    {
      name: "third spelling beside a legacy pair",
      merged: ["catalog/Foo.c4v", "catalog/foo.c4v", "catalog/FOO.c4v"],
      ours: ["catalog/Foo.c4v", "catalog/foo.c4v"],
      theirs: ["catalog/FOO.c4v"],
      twin: true,
    },
    {
      name: "legacy pair cannot hide a later new pair",
      merged: ["catalog/Old.c4v", "catalog/old.c4v", "catalog/New.c4v", "catalog/new.c4v"],
      ours: ["catalog/Old.c4v", "catalog/old.c4v", "catalog/New.c4v"],
      theirs: ["catalog/Old.c4v", "catalog/old.c4v", "catalog/new.c4v"],
      twin: true,
    },
    {
      name: "new leaves inside unchanged legacy folder spellings",
      merged: ["catalog/Old/a.c4v", "catalog/old/b.c4v", "catalog/Old/c.c4v"],
      ours: ["catalog/Old/a.c4v", "catalog/old/b.c4v"],
      theirs: ["catalog/Old/a.c4v", "catalog/old/b.c4v", "catalog/Old/c.c4v"],
      twin: false,
    },
    {
      name: "resolution introduces a spelling in neither head",
      merged: ["catalog/Foo.c4v", "catalog/foo.c4v"],
      ours: ["catalog/Foo.c4v"],
      theirs: ["catalog/Foo.c4v"],
      twin: true,
    },
    {
      name: "removing an old spelling is safe",
      merged: ["catalog/foo.c4v"],
      ours: ["catalog/Foo.c4v"],
      theirs: ["catalog/foo.c4v"],
      twin: false,
    },
    {
      name: "NFC spelling aliases follow the canonical path rule",
      merged: ["catalog/\u00c4.c4v", "catalog/A\u0308.c4v"],
      ours: ["catalog/\u00c4.c4v"],
      theirs: ["catalog/A\u0308.c4v"],
      twin: true,
    },
  ])("$name", ({ merged, ours, theirs, twin }) => {
    const result = findMergeCaseTwin(merged, ours, theirs);
    if (twin) {
      expect(result).toBeDefined();
      expect(findCaseTwin([result?.path as string], [result?.twin as string])).toEqual(result);
    } else expect(result).toBeUndefined();
  });
});

test("merge twin detection agrees with the canonical pair rule for every three-spelling parent/result subset", () => {
  const names = ["catalog/Foo.c4v", "catalog/foo.c4v", "catalog/FOO.c4v"];
  const subset = (bits: number) => names.filter((_, i) => (bits & (1 << i)) !== 0);
  for (let left = 0; left < 8; left++)
    for (let right = 0; right < 8; right++)
      for (let result = 0; result < 8; result++) {
        const ours = subset(left),
          theirs = subset(right),
          merged = subset(result);
        const expected = merged.some((a, i) =>
          merged
            .slice(i + 1)
            .some(
              (b) =>
                findCaseTwin([a], [b]) !== undefined &&
                !(ours.includes(a) && ours.includes(b)) &&
                !(theirs.includes(a) && theirs.includes(b)),
            ),
        );
        expect(
          findMergeCaseTwin(merged, ours, theirs) !== undefined,
          JSON.stringify({ ours, theirs, merged }),
        ).toBe(expected);
      }
});
