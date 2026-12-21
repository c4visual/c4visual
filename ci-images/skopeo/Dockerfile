# CI-only OCI archive materializer/copier (Skopeo, Apache-2.0). Nothing enters C4visual's image.
# Official stable container, pinned by its actual multi-arch index digest; Dependabot maintains the pin.
# Use the "-immutable" tag: quay.io re-pushes the plain version tag (v1.24.1 was rebuilt on
# 2026-11-17 and its old digest vanished); an immutable tag keeps its digest resolvable.
FROM quay.io/skopeo/stable:v1.24.1-immutable@sha256:81a8d4265c339539cba229459fdc4cb3580e1d2c2cb4285271c75adaa0fcb9b5
