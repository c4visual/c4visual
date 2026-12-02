# Build identity

`BuildInfo` is strict `{ version, commit }` (full lowercase 40-hex SHA or null). Public
`HealthResponse` carries those fields beside status and optional pool aggregates. `Session.build`
is optional for compatibility with older servers, including identity/login answers: the UI can
report the server's build without a second request. No user, host or model data enters build info.
Public fingerprinting follows the latest Notes; older authenticated-only suggestions are superseded.
