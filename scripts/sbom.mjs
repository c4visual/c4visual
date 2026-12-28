// Deterministic CycloneDX inventory of the same installed/bundled packages as our notices.
// No clock, machine paths or registry calls: scanners identify bundled npm code by its purl.

/** @param {{name:string, version:string}} pkg */
export function npmPurl(pkg) {
  return `pkg:npm/${pkg.name.split("/").map(encodeURIComponent).join("/")}@${encodeURIComponent(pkg.version)}`;
}

/**
 * @param {readonly {name:string, version:string, license?:string}[]} packages
 * @param {{name:string, version:string}} artifact
 * @param {readonly object[]} others components that are no npm packages, each with its `bom-ref`
 */
export function cyclonedx(packages, artifact, others = []) {
  const components = [...new Map(packages.map((pkg) => [npmPurl(pkg), pkg])).entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([purl, pkg]) => ({
      type: "library",
      "bom-ref": purl,
      name: pkg.name,
      version: pkg.version,
      purl,
      ...(pkg.license ? { licenses: [{ license: { name: pkg.license } }] } : {}),
    }))
    .concat(others);
  return {
    $schema: "http://cyclonedx.org/schema/bom-1.6.schema.json",
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    version: 1,
    metadata: {
      component: {
        type: "application",
        "bom-ref": "c4visual",
        ...artifact,
        licenses: [{ license: { id: "MIT" } }],
      },
    },
    components,
    // A flat inventory, not an invented transitive graph. Every listed component is shipped.
    dependencies: [
      { ref: "c4visual", dependsOn: components.map((component) => component["bom-ref"]) },
    ],
  };
}

/** Deterministic UTF-8 JSON, with the same LF convention as the notices. */
export function renderSbom(packages, artifact, others) {
  return `${JSON.stringify(cyclonedx(packages, artifact, others), null, 2)}\n`;
}
