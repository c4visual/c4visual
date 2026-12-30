import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
const version = JSON.parse(read("package.json")).version;

test("all workspace manifests share the root release version", () => {
  for (const parent of ["apps", "packages"]) {
    for (const entry of readdirSync(new URL(`${parent}/`, root), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = `${parent}/${entry.name}/package.json`;
      expect(JSON.parse(read(path)).version, path).toBe(version);
    }
  }
});

test("compose.yaml, the quick start and the Kubernetes base run the image of the root version", () => {
  if (version === "0.0.0") return; // Placeholder until the owner's first release decision.
  // The publisher's version tag: a `+build` suffix becomes `_` (docs/process/release.md, step 2).
  const image = `ghcr.io/c4visual/c4visual:${version.replaceAll("+", "_")}`;
  for (const file of ["compose.yaml", "compose.quickstart.yaml"]) {
    const images = [...read(file).matchAll(/^ {4}image: \$\{C4V_IMAGE:-([^}]+)\}$/gm)];
    expect(
      images.map(([, reference]) => reference),
      file,
    ).toEqual([image]);
  }
  // The Kubernetes base (deploy/kubernetes, ADR-0001): the tag alone; an install's overlay pins
  // the digest the release names (docs/operate/kubernetes.md).
  const base = read("deploy/kubernetes/base/c4visual.yaml");
  expect([...base.matchAll(/^ {10}image: (.+)$/gm)].map(([, reference]) => reference)).toEqual([
    image,
  ]);
  // The optional knowledge container always has the server's version (ADR-0053).
  for (const file of ["compose.yaml", "compose.quickstart.knowledge.yaml"]) {
    const optional = [...read(file).matchAll(/^ {4}image: \$\{C4V_KNOWLEDGE_IMAGE:-([^}]+)\}$/gm)];
    expect(
      optional.map(([, reference]) => reference),
      file,
    ).toEqual([image.replace(":", "-knowledge:")]);
  }
  const component = read("deploy/kubernetes/components/knowledge/knowledge.yaml");
  expect([...component.matchAll(/^ {10}image: (.+)$/gm)].map(([, name]) => name)).toEqual([
    image.replace(":", "-knowledge:"),
  ]);
});

test("the README, the support table and the roadmap name the root version as the released one", () => {
  if (version === "0.0.0") return; // Placeholder until the owner's first release decision.
  // After the tag no file of a release changes any more (docs/process/release.md, step 2).
  for (const [file, text] of [
    ["README.md", `**Status:** version ${version}, released `],
    ["SECURITY.md", `the latest release (${version}) | Yes |`],
    ["docs/product/roadmap.md", `(release ${version}, see `],
  ])
    expect(read(file), file).toContain(text);
});

test("a chosen release version has its own changelog heading", () => {
  if (version === "0.0.0") return; // Placeholder until the owner's first release decision.
  expect(
    read("CHANGELOG.md")
      .split("\n")
      .some((line) => line.startsWith(`## [${version}]`)),
  ).toBe(true);
});
