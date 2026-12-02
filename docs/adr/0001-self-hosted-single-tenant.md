# ADR-0001: Self-hosted, single-tenant deployment per company

- **Status:** Accepted
- **Date:** 2026-11-04
- **Updated:** 2026-11-14, a link to the push mirror's ADR (see
  [Update 2026-11-14](#update-2026-11-14))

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
