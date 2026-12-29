// The exception of ADR-0054: Eigen (MPL-2.0) inside the unmodified library of `onnxruntime-node`, looked at for one version, and only in the image of
// the knowledge container. That the library itself is the one looked at says `pnpm check-licenses`.

import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { embeddedFilesOf } from "./embedded-licenses.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const json = (file) => JSON.parse(read(file));
const looked = json("apps/knowledge/licences/onnxruntime/parts.json");

test("the version that is installed is the one whose parts and notices were looked at", () => {
  expect(json("apps/knowledge/package.json").dependencies["onnxruntime-node"]).toBe(looked.version);
  const notices = read("apps/knowledge/licences/onnxruntime/ThirdPartyNotices.txt");
  expect(createHash("sha256").update(notices).digest("hex")).toBe(looked.notices);
  expect(notices).toContain("Mozilla Public License Version 2.0");
  expect(read("docs/adr/0054-eigen-inside-onnx-runtime.md")).toContain(looked.version);
});

test("Eigen is the one part that is not permissive, and it is named with its source", () => {
  expect(
    looked.parts
      .filter(({ license }) => /GPL|MPL|EPL|SSPL|CDDL/.test(license))
      .map(({ name }) => name),
  ).toEqual(["eigen"]);
  const { version, source } = looked.parts.find(({ name }) => name === "eigen");
  const files = embeddedFilesOf("onnxruntime-node");
  expect(files.map(({ file }) => file)).toEqual([
    "bin/napi-v6/linux/x64/libonnxruntime.so.1",
    "bin/napi-v6/linux/arm64/libonnxruntime.so.1",
  ]);
  for (const { license, sha256, attribution } of files) {
    expect(license).toBe("MPL-2.0");
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(attribution).toContain(`${source}/tree/${version}`);
  }
});

test("nothing but the knowledge container has the library: not the server's image, the command line or the extension", () => {
  const manifests = globSync("{apps,packages}/*/package.json", { cwd: root }).map((file) =>
    file.replaceAll("\\", "/"),
  );
  expect(manifests.length).toBeGreaterThan(15);
  const using = (name) =>
    manifests.filter((file) => {
      const { dependencies, devDependencies, optionalDependencies, peerDependencies } = json(file);
      return (
        name in
        { ...dependencies, ...devDependencies, ...optionalDependencies, ...peerDependencies }
      );
    });
  expect(using("onnxruntime-node")).toEqual(["apps/knowledge/package.json"]);
  expect(using("onnxruntime-common")).toEqual([]);
  // Nobody takes it over from there.
  expect(using("@c4visual/knowledge")).toEqual([]);
  const dockerfile = read("Dockerfile");
  const server = dockerfile.slice(dockerfile.indexOf("AS runtime"));
  expect(server).not.toMatch(/apps\/knowledge|onnxruntime|search-model/);
});
