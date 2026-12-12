# CI-only renderer of the Kubernetes base (deploy/kubernetes, ADR-0016's update of 2026-12-12):
# kustomize, Apache-2.0, the Kubernetes project's official image, pinned by version and digest
# (Dependabot's `docker` entry proposes new digests). scripts/k8s-smoke.mjs runs this FROM line's
# image as it is, without network; nothing of it enters C4visual's image or a release asset.
FROM registry.k8s.io/kustomize/kustomize:v5.8.3@sha256:429eda4a1c76a7de458d0c4ca3ded9b5d764899ff6bdaeccc1d98b1b6ee873e4
