import { expect, test } from "vitest";
import { cyclonedx, npmPurl, renderSbom } from "./sbom.mjs";

test("scoped npm components have scanner-readable unique purls, versions and licenses", () => {
  const artifact = { name: "C4visual fixture", version: "0.0.0" };
  const packages = [
    { name: "zeta", version: "1.2.3", license: "MIT" },
    { name: "@scope/lib", version: "2.0.0-beta.1", license: "Apache-2.0" },
    { name: "zeta", version: "1.2.3", license: "MIT" },
    { name: "zeta", version: "1.0.0" },
  ];
  const sbom = cyclonedx(packages, artifact);
  expect(sbom.bomFormat).toBe("CycloneDX");
  expect(sbom.specVersion).toBe("1.6");
  expect(sbom.components).toEqual([
    {
      type: "library",
      "bom-ref": "pkg:npm/%40scope/lib@2.0.0-beta.1",
      name: "@scope/lib",
      version: "2.0.0-beta.1",
      purl: "pkg:npm/%40scope/lib@2.0.0-beta.1",
      licenses: [{ license: { name: "Apache-2.0" } }],
    },
    {
      type: "library",
      "bom-ref": "pkg:npm/zeta@1.0.0",
      name: "zeta",
      version: "1.0.0",
      purl: "pkg:npm/zeta@1.0.0",
    },
    {
      type: "library",
      "bom-ref": "pkg:npm/zeta@1.2.3",
      name: "zeta",
      version: "1.2.3",
      purl: "pkg:npm/zeta@1.2.3",
      licenses: [{ license: { name: "MIT" } }],
    },
  ]);
  expect(sbom.metadata.component).toMatchObject({
    ...artifact,
    type: "application",
    "bom-ref": "c4visual",
  });
  expect(sbom.dependencies).toEqual([
    { ref: "c4visual", dependsOn: sbom.components.map((c) => c.purl) },
  ]);
  expect(renderSbom([...packages].reverse(), artifact)).toBe(renderSbom(packages, artifact));
  expect(renderSbom(packages, artifact)).toBe(`${JSON.stringify(sbom, null, 2)}\n`);
  expect(npmPurl({ name: "@s/a", version: "1.0.0+build.2" })).toBe(
    "pkg:npm/%40s/a@1.0.0%2Bbuild.2",
  );
});
