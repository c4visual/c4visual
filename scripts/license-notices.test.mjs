// The notices of a bundle (license-notices.mjs `bundledPackages`, `bundleNotices`) on fixture
// package folders in the layouts pnpm installs. The Docker image's notices:
// third-party-notices.test.mjs.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { bundledPackages, bundleNotices, packageDirOf } from "./license-notices.mjs";

const dirs = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-bundle-notices-"));
  dirs.push(dir);
  return dir;
}

/** A package folder with a package.json, the given files and one module; returns the module. */
function writePackage(dir, manifest, files = {}) {
  mkdirSync(path.join(dir, "lib"), { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest));
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  const module = path.join(dir, "lib", "index.js");
  writeFileSync(module, "export {};\n");
  return module;
}

test("finds the package folder after the last node_modules, scoped or not", () => {
  expect(packageDirOf("/repo/node_modules/.pnpm/a@1.0.0/node_modules/a/lib/x.js")).toBe(
    "/repo/node_modules/.pnpm/a@1.0.0/node_modules/a",
  );
  expect(
    packageDirOf("C:\\repo\\node_modules\\.pnpm\\@s+b@2.0.0\\node_modules\\@s\\b\\dist\\y.mjs"),
  ).toBe("C:/repo/node_modules/.pnpm/@s+b@2.0.0/node_modules/@s/b");
  expect(packageDirOf("C:/repo/node_modules/c/index.js?commonjs-proxy")).toBe(
    "C:/repo/node_modules/c",
  );
  // C4visual's own sources, virtual modules and a bare node_modules folder are no package.
  expect(packageDirOf("C:/repo/packages/dsl/src/index.ts")).toBeNull();
  expect(packageDirOf("\0rolldown/runtime.js")).toBeNull();
  expect(packageDirOf("/repo/node_modules/@s")).toBeNull();
});

test("lists each bundled package once, sorted, with its license and notice files", () => {
  const root = tempDir();
  const store = path.join(root, "node_modules", ".pnpm");
  const zeta = writePackage(
    path.join(store, "zeta@1.10.0", "node_modules", "zeta"),
    { name: "zeta", version: "1.10.0", license: "MIT", homepage: "https://example.com/zeta" },
    { LICENSE: "Zeta license\r\n", "README.md": "not a license" },
  );
  const zetaOld = writePackage(path.join(store, "zeta@1.9.0", "node_modules", "zeta"), {
    name: "zeta",
    version: "1.9.0",
    licenses: [{ type: "MIT" }, { type: "Apache-2.0" }],
  });
  const scoped = writePackage(path.join(store, "@s+b@2.0.0", "node_modules", "@s", "b"), {
    name: "@s/b",
    version: "2.0.0",
    license: "ISC",
  });
  const own = path.join(root, "packages", "dsl", "src", "index.ts");

  const packages = bundledPackages([
    zeta,
    path.join(path.dirname(zeta), "other.js"),
    zetaOld,
    scoped,
    own,
    "\0rolldown/runtime.js",
  ]);

  expect(packages.map(({ name, version, license }) => `${name} ${version} ${license}`)).toEqual([
    "@s/b 2.0.0 ISC",
    "zeta 1.9.0 (MIT OR Apache-2.0)",
    "zeta 1.10.0 MIT",
  ]);
  expect(packages[2]?.homepage).toBe("https://example.com/zeta");
  expect(packages[2]?.files).toEqual([{ name: "LICENSE", text: "Zeta license" }]);

  const text = bundleNotices([zeta, scoped], ["A bundle with two packages.", ""]);
  expect(text).toBe(
    [
      "C4visual third-party notices",
      "=".repeat(80),
      "",
      "A bundle with two packages.",
      "",
      "Packages (2):",
      "",
      "  @s/b 2.0.0 (ISC)",
      "  zeta 1.10.0 (MIT)",
      "",
      "",
      "=".repeat(80),
      "@s/b 2.0.0",
      "License: ISC",
      "-".repeat(80),
      "The package contains no license file.",
      "License text of ISC: https://spdx.org/licenses/ISC.html",
      "",
      "",
      "=".repeat(80),
      "zeta 1.10.0",
      "License: MIT",
      "Homepage: https://example.com/zeta",
      "-".repeat(80),
      "LICENSE:",
      "",
      "Zeta license",
      "",
    ].join("\n"),
  );
});

test("refuses a bundled module whose package has no name and version", () => {
  const root = tempDir();
  const module = writePackage(path.join(root, "node_modules", "broken"), { private: true });
  expect(() => bundledPackages([module])).toThrow(/no package\.json with a name and a version/);
});

test("prints the licenses a package keeps in a folder for the code it has bundled itself", () => {
  const dir = path.join(tempDir(), "node_modules", "reader");
  const module = writePackage(
    dir,
    { name: "reader", version: "1.0.0", license: "MIT" },
    { LICENSE: "Reader license" },
  );
  mkdirSync(path.join(dir, "dist", "licenses"), { recursive: true });
  writeFileSync(path.join(dir, "dist", "licenses", "LICENSE_DECODER"), "Decoder license");
  expect(bundledPackages([module])[0]?.files).toEqual([
    { name: "dist/licenses/LICENSE_DECODER", text: "Decoder license" },
    { name: "LICENSE", text: "Reader license" },
  ]);
});
