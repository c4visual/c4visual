# ADR-0054: MPL-2.0 for Eigen inside the unmodified library of ONNX Runtime

- **Status:** Accepted
- **Date:** 2026-12-28
- **Amends:** [ADR-0014](0014-mit-license-dependency-policy.md); next to it, [ADR-0016](0016-mpl-build-time-tools.md) stays as it is

## Context

The search by meaning ([ADR-0053](0053-knowledge-base-about-the-systems.md) §11) runs its model with `onnxruntime-node`, in the image of the optional knowledge
container. The npm package names MIT as its licence. Its native library, `libonnxruntime.so.1`, is compiled by Microsoft from the code of ONNX Runtime and of
other projects, and the notices of ONNX Runtime name **Eigen** among them, which is under the Mozilla Public License 2.0.

ADR-0014 allows no copyleft licence in what ships, and [ADR-0016](0016-mpl-build-time-tools.md) allows MPL-2.0 only for tools of the build: a package that
ships needs a decision of its own.

MPL-2.0 holds for the files of Eigen alone, not for the program around them. Whoever passes on a compiled form has to say where the source code is and must not
restrict the rights to it (its section 3.2). It sets no condition for the rest of the image, nor for a company that runs or changes C4visual.

## Decision

- **One named exception, no general permission.** MPL-2.0 is allowed for **Eigen** as a part of the unmodified library `libonnxruntime.so.1` of
  **`onnxruntime-node` 1.31.1**, in the **image of the knowledge container**. Another part under MPL-2.0, another library or another image needs its own decision. The
  server's image, the web app, the command line and the VS Code extension stay without it.
- **We build and change neither Eigen nor the library.**
- **The notices of that image** name Eigen with the commit the library is built with and the address of its source code, and carry the text of its licence. They name every other
  part that was found in the Linux libraries as well, and ONNX Runtime's own notices go into the image as they are, because the npm package leaves them out. The list of
  components (SBOM) names Eigen and the other parts, too.
- **What was found** stands in `apps/knowledge/licences/onnxruntime/parts.json`, with the checksums of both libraries and of the notices. It was looked up in ONNX Runtime's list of
  sources (`cmake/deps.txt`), in its notices and in the libraries themselves; the maker does not say which parts are in which build. Eigen is the only one that is not permissive. Four carry terms
  that are not on the list of ADR-0014 but ask for no more than MIT does, and are allowed here with it: curl (its own licence), Boost Mp11 (Boost Software License 1.0, not the Business Source License),
  and SQLite and MurmurHash3 (public domain).
- **A new version does not pass unseen:** `pnpm check-licenses` fails when a library is another file than the one looked at, and `scripts/onnxruntime.test.mjs` when the version or the notices
  are others. Then somebody looks at the parts again ([dependencies.md](../process/dependencies.md)). While Eigen stays the only part that is not permissive, a dated line here is enough.

## Consequences

- The search by meaning can ship as measured in #658.
- A person who passes the image on has to leave the notices in it, as with every other part.

## Alternatives considered

- **ONNX Runtime as WebAssembly** (`onnxruntime-web`): built from the same code, so it does not get rid of Eigen; and it is a quarter as fast with twice the memory (#658).
- **Building ONNX Runtime ourselves without Eigen:** not offered by its build, and a native library of our own to keep up to date.
- **No search by meaning:** then hardly any German question finds an English page.
