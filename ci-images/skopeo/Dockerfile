# CI-only OCI archive materializer/copier (Skopeo, Apache-2.0). Nothing enters C4visual's image.
# Official stable container, pinned by its actual multi-arch index digest; Dependabot maintains the pin.
# Use the "-immutable" tag: quay.io re-pushes the plain version tag (v1.24.1 was rebuilt on
# 2026-11-17 and its old digest vanished); an immutable tag keeps its digest resolvable.
FROM quay.io/skopeo/stable:v1.25.1-immutable@sha256:497c4983a5dd1bfb85d953edabb534f6d34ddee7db19871d45a3f8eff0173281
