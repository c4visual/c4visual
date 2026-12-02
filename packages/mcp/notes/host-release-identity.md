# Host release identity

The HTTP host passes its running `buildInfo().version` to `createMcpServer`; the offline CLI passes
the canonical root release version. Their initialization tests assert those host-supplied versions.
No tool exposure or authorization boundary changes with build identification.
