# ADR-0001: Self-hosted, single-tenant deployment per company

- **Status:** Accepted
- **Date:** 2026-11-04
- **Updated:** 2026-11-14, a link to the push mirror's ADR (see
  [Update 2026-11-14](#update-2026-11-14)); 2026-12-12, Kubernetes reference manifests beside
  `compose.yaml` (see [Update 2026-12-12](#update-2026-12-12-kubernetes-reference-manifests))

## Context

The target customers are manufacturing SMEs (200–1500 employees) in the German-speaking market with
small IT teams. A company architecture map lists systems, interfaces and OT connections, so it is
security-sensitive (it doubles as an attacker's map), and data sovereignty matters a lot to these
customers.

## Decision

- Each company runs **its own install**: one Docker image (API server + SPA + MCP endpoint) plus
  PostgreSQL and a volume holding the company's git repository.
- A `compose.yaml` reference deployment; TLS at the customer's reverse proxy.
- No multi-tenancy code. The data model is still organized around one workspace per install, with
  no global singletons that would block hosting later (e.g. instance-per-customer SaaS).
- No telemetry. Outbound traffic only to the configured IdP, optional git mirror and optional LLM
  provider.

## Consequences

- Simple authentication, operations and data isolation.
- Customers (or their IT partner) run updates and backups; we ship versioned images and document
  backup/restore (`git bundle` + `pg_dump`).
- A future SaaS starts as one instance per customer before any shared multi-tenant design.

## Alternatives considered

- **Multi-tenant SaaS:** easiest adoption, but tenant isolation, billing and hardened ops from day one,
  and a harder sell for data-sensitive customers.
- **Consultant workbench** (one operator, many client workspaces): a different product shape.
- **SaaS + self-hosted from day one:** most flexible, highest upfront effort.

## Update 2026-11-14

Update 2026-11-14 (a clarification that changes no decision): the "optional git mirror" in
the outbound traffic above is decided in [ADR-0031](0031-push-mirror.md): push only, configured by
the environment, and off while `C4V_MIRROR_URL` is empty.

## Update 2026-12-12 (Kubernetes reference manifests)

Issue #382. A Kubernetes install had to translate `compose.yaml` by hand and follow every runtime
change (a new variable, a volume, a probe, a PostgreSQL digest) from the release notes; a missed
one showed only when the pod started on the new version.

**Decision.** Beside `compose.yaml`, each release carries a kustomize base,
`deploy/kubernetes/base`, versioned with the release. It is a second form of the same install,
not a second product:

- **The same single instance.** The server is a Deployment with `replicas: 1` and the strategy
  `Recreate` (staged uploads and the push mirror's status live in its memory, and the repository
  volume is `ReadWriteOnce`), PostgreSQL 17 a StatefulSet with one replica. No autoscaler, no high
  availability, no external PostgreSQL, no Helm chart and no operator.
- **The same image and hardening.** The image is `compose.yaml`'s, by the tag of the root version
  (`scripts/version.test.mjs`); an install's overlay pins the digest the release names.
  PostgreSQL is `compose.yaml`'s image by the same digest (`scripts/base-images.test.mjs`, since
  Dependabot reads no Kubernetes manifest). uid/gid 1000, read-only root file system, every
  capability dropped, no privilege escalation, `RuntimeDefault` seccomp, `/tmp` an `emptyDir`,
  the pod's pause process as PID 1 for compose's `init: true`; PostgreSQL as the image's own user
  (999) under the same restrictions; both meet the Pod Security Standard `restricted`.
- **The same configuration.** A ConfigMap with every non-secret variable of `compose.yaml`
  (empty, as unset) and a Secret the install creates, whose keys `secret.example.yaml` names; a
  test holds both to `compose.yaml` and `.env.example`. The base has no namespace, no ingress and
  no Secret values: an install keeps an overlay of its own (hostname, secrets, storage class, CA
  bundle, branding, resources, ingress).
- **Tested in CI.** The job `kubernetes` renders the base with kustomize, validates it with
  kubeconform and applies it to a kind cluster (`scripts/k8s-smoke.mjs`, `pnpm k8s-smoke`):
  health, a sign-in, an upload, a git clone over `/git` with an API token and a restart. The tools
  are CI-only under [ADR-0016](0016-mpl-build-time-tools.md)'s update of 2026-12-12.

`compose.yaml` stays the reference deployment the guides use first; the install guide's section
"Kubernetes" describes the base, an overlay and an ingress example, and the changelog names
every change to the base.
