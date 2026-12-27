// CI-only image rehearsal: inspect the actual OCI export and scan both shipped architectures.
// Docker runs only when invoked as a CLI; pure metadata checks are exercised by focused tests.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ARCHITECTURES = ["amd64", "arm64"];
/** Its archive stays as release/scan-amd64.tar: `docker load` makes it `c4visual-scan:amd64`. */
export const STARTED_ARCHITECTURE = "amd64";
/** Validate the real image index, each architecture's labels and its two attestations. */
export function inspectOci(index, blob, version, sha) {
  const descriptors = [];
  function visit(descriptor) {
    if (
      descriptor.mediaType?.includes("image.index") ||
      descriptor.mediaType?.includes("manifest.list")
    ) {
      for (const child of blob(descriptor.digest).manifests) visit(child);
    } else descriptors.push(descriptor);
  }
  for (const descriptor of index.manifests) visit(descriptor);
  const selectedImages = [];
  for (const architecture of ARCHITECTURES) {
    const images = descriptors.filter(
      (d) => d.platform?.os === "linux" && d.platform.architecture === architecture,
    );
    if (images.length !== 1) throw new Error(`Expected one linux/${architecture} image`);
    const image = images[0];
    const manifest = blob(image.digest);
    const config = blob(manifest.config.digest);
    if (config.os !== "linux" || config.architecture !== architecture)
      throw new Error(`OCI configuration does not match linux/${architecture}`);
    const labels = config.config?.Labels;
    if (
      labels?.["org.opencontainers.image.version"] !== version ||
      labels?.["org.opencontainers.image.revision"] !== sha
    )
      throw new Error(`Wrong version/revision labels for ${architecture}`);
    const attached = descriptors.filter(
      (d) =>
        d.annotations?.["vnd.docker.reference.digest"] === image.digest &&
        d.annotations?.["vnd.docker.reference.type"] === "attestation-manifest",
    );
    const statements = attached.flatMap((d) =>
      blob(d.digest).layers.map((layer) => blob(layer.digest)),
    );
    const checked = [];
    for (const [kind, accepts] of [
      ["build provenance", (type) => type?.startsWith("https://slsa.dev/provenance/")],
      ["image SBOM attestation", (type) => type === "https://spdx.dev/Document"],
    ]) {
      const matching = statements.filter((statement) => accepts(statement.predicateType));
      if (matching.length === 0) throw new Error(`Missing ${kind} for ${architecture}`);
      for (const statement of matching) {
        if (
          !Array.isArray(statement.subject) ||
          statement.subject.length === 0 ||
          !statement.subject.every((subject) => subject?.digest?.sha256 === image.digest.slice(7))
        )
          throw new Error(`Wrong or missing ${kind} subject for ${architecture}`);
        checked.push({
          predicateType: statement.predicateType,
          subjectDigests: statement.subject.map((subject) => `sha256:${subject.digest.sha256}`),
        });
      }
    }
    selectedImages.push({
      architecture,
      imageDigest: image.digest,
      configDigest: manifest.config.digest,
      attestationSubjects: checked,
    });
  }
  return {
    images: selectedImages,
    platforms: ARCHITECTURES.map((arch) => `linux/${arch}`),
    sbom: true,
    provenance: true,
    version,
    sha,
  };
}

/** Explicit selection: unsupported/absent architectures must never fall back to the host. */
export function materializationArgs(architecture) {
  if (!ARCHITECTURES.includes(architecture))
    throw new Error("An explicit supported architecture is required");
  return [
    "--override-os",
    "linux",
    "--override-arch",
    architecture,
    "copy",
    "oci-archive:/tmp/image.oci.tar",
    `docker-archive:/tmp/scan.tar:c4visual-scan:${architecture}`,
  ];
}

/** Bind the sole Docker-save configuration to the exact original OCI platform configuration. */
export function inspectDockerArchive(manifest, readConfig, expected) {
  if (!Array.isArray(manifest) || manifest.length !== 1)
    throw new Error("Expected exactly one Docker-save image");
  const configPath = manifest[0].Config;
  if (
    typeof configPath !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9/._-]*$/.test(configPath) ||
    configPath.split("/").some((part) => part === ".." || part === "." || part === "")
  )
    throw new Error("Invalid Docker-save configuration path");
  const bytes = readConfig(configPath);
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const config = JSON.parse(bytes.toString("utf8"));
  if (
    digest !== expected.configDigest ||
    config.os !== "linux" ||
    config.architecture !== expected.architecture
  )
    throw new Error(
      `Materialized configuration ${digest} (${config.os}/${config.architecture}) does not match ${expected.configDigest} (linux/${expected.architecture})`,
    );
  return {
    architecture: config.architecture,
    sourceImageDigest: expected.imageDigest,
    sourceConfigDigest: expected.configDigest,
    selectedConfigDigest: digest,
  };
}

/** Both OS packages and bundled npm packages must be visible, not a falsely empty scan. */
export function assertFullInventory(sbom) {
  const purls = sbom.components?.map((component) => component.purl ?? "") ?? [];
  if (
    !purls.some((purl) => purl.startsWith("pkg:npm/")) ||
    !purls.some((purl) => purl.startsWith("pkg:deb/"))
  )
    throw new Error("Image SBOM must include Debian and bundled npm components");
}

function docker(args) {
  return execFileSync("docker", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}
function main(args) {
  const [archive, scanner, skopeo, output] = args;
  if (
    !archive ||
    !/^c4visual-release-trivy:[0-9]+$/.test(scanner ?? "") ||
    !/^c4visual-release-skopeo:[0-9]+$/.test(skopeo ?? "") ||
    !output
  )
    throw new Error("Use <OCI archive> <owned scanner image> <owned Skopeo image> <output folder>");
  const out = resolve(output);
  mkdirSync(out, { recursive: true });
  const metadata = JSON.parse(readFileSync(resolve(out, "../metadata.json"), "utf8"));
  function blob(digest) {
    if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Error("Invalid OCI blob digest");
    const bytes = execFileSync("tar", ["-xOf", archive, `blobs/sha256/${digest.slice(7)}`], {
      maxBuffer: 16 * 1024 * 1024,
    });
    if (`sha256:${createHash("sha256").update(bytes).digest("hex")}` !== digest)
      throw new Error("OCI manifest/config/attestation digest mismatch");
    return JSON.parse(bytes.toString("utf8"));
  }
  const index = JSON.parse(
    execFileSync("tar", ["-xOf", archive, "index.json"], { encoding: "utf8" }),
  );
  const proof = inspectOci(index, blob, metadata.version, metadata.sha);
  proof.materializerVersion = docker([
    "run",
    "--rm",
    "--network",
    "none",
    skopeo,
    "--version",
  ]).trim();
  if (!/^skopeo version /.test(proof.materializerVersion))
    throw new Error("Materializer did not identify its version");
  const errors = [];
  for (const architecture of ARCHITECTURES) {
    const materializer = docker([
      "create",
      "--network",
      "none",
      skopeo,
      ...materializationArgs(architecture),
    ]).trim();
    if (!/^[a-f0-9]{64}$/.test(materializer))
      throw new Error("Docker returned no owned materializer ID");
    const scanArchive = resolve(out, `../scan-${architecture}.tar`);
    try {
      docker(["cp", archive, `${materializer}:/tmp/image.oci.tar`]);
      docker(["start", "--attach", materializer]);
      if (docker(["inspect", "--format", "{{.State.ExitCode}}", materializer]).trim() !== "0")
        throw new Error("Skopeo materialization failed");
      docker(["cp", `${materializer}:/tmp/scan.tar`, scanArchive]);
      const read = (path) =>
        execFileSync("tar", ["-xOf", scanArchive, path], { maxBuffer: 16 * 1024 * 1024 });
      const selection = inspectDockerArchive(
        JSON.parse(read("manifest.json").toString("utf8")),
        read,
        proof.images.find((image) => image.architecture === architecture),
      );
      proof.images.find((image) => image.architecture === architecture).selection = selection;
      // Only the verified single-platform Docker archive reaches Trivy0.76.1. It cannot read
      // the OCI tar directly, and its OCI directory reader otherwise chooses the first image.
      const id = docker([
        "create",
        "--network",
        "host",
        "--volume",
        "c4visual-release-trivy-cache:/cache",
        scanner,
        "image",
        "--cache-dir",
        "/cache",
        "--input",
        "/image.docker.tar",
        "--scanners",
        "vuln",
        "--severity",
        "HIGH,CRITICAL",
        "--ignore-unfixed",
        "--exit-code",
        "1",
        "--format",
        "cyclonedx",
        "--output",
        "/sbom.cdx.json",
      ]).trim();
      if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Docker returned no owned container ID");
      const sbomFile = join(out, `c4visual-image-${architecture}.cdx.json`);
      try {
        // docker cp works with the runner's separate DinD daemon; a host bind mount would not.
        docker(["cp", scanArchive, `${id}:/image.docker.tar`]);
        let scanError;
        try {
          docker(["start", "--attach", id]);
        } catch (error) {
          scanError = error;
        }
        docker(["cp", `${id}:/sbom.cdx.json`, sbomFile]);
        assertFullInventory(JSON.parse(readFileSync(sbomFile, "utf8")));
        const exitCode = docker(["inspect", "--format", "{{.State.ExitCode}}", id]).trim();
        if (scanError || exitCode !== "0") throw scanError ?? new Error(`Trivy exited ${exitCode}`);
      } finally {
        docker(["rm", "--force", id]);
      }
    } catch (error) {
      errors.push(`${architecture}: ${error.message}`);
    } finally {
      docker(["rm", "--force", materializer]);
      // The workflow starts the scanned image of the runner's own architecture before anything is published.
      if (architecture !== STARTED_ARCHITECTURE) rmSync(scanArchive, { force: true });
    }
  }
  console.log(JSON.stringify({ ...proof, scansPassed: errors.length === 0, scanErrors: errors }));
  if (errors.length) throw new Error(errors.join("\n"));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2));
