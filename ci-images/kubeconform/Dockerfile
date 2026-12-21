# CI-only validator of the rendered Kubernetes base (deploy/kubernetes, ADR-0016's update of
# 2026-12-12): kubeconform, Apache-2.0, its author's official image, pinned by version and digest
# (Dependabot's `docker` entry proposes new digests). scripts/k8s-smoke.mjs runs this FROM line's
# image as it is; it downloads the JSON schemas of the kind node's Kubernetes version from
# github.com/yannh/kubernetes-json-schema. Nothing of it enters C4visual's image or a release asset.
FROM ghcr.io/yannh/kubeconform:v0.8.0@sha256:faffaf43f95aa6425306e1ab8d6fcad72acb9049158f38e574c085ea1ec0f64e
