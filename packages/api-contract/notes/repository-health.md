# Repository health

`HealthResponse.repository` is optional for older servers; current servers return
`{ status: "ok", writable: true }` only when the read-only repository readiness probe succeeds.
No public filesystem paths, refs, model content or write receipt. Database/repository failure
uses the existing 503 `service_unavailable`; this is access readiness, not backup consistency.
