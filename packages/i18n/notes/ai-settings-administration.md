# AI settings administration

`ui.admin.aiSettings.*` and `ui.admin.tabs.aiSettings` supply the approved settings page in both
languages: model/finite deadlines/token limits, actual usage, provider disclosure fields, neutral
key presence, validation and disable confirmation. `errors.output` interpolates the loaded
`allowance`; settings copy contains no credentials, model defaults or installation-specific privacy
URLs. Active-answer cancellation remains the integration responsibility.

The connection check adds `ui.admin.aiSettings.check.*`: `action`, `pending`, `hint`,
`failed`/`failedChip` (the check itself could not run) and, per `AiConnectionOutcome`, one
`outcome.<outcome>.chip` and one `.text` (`ok`, `model_unavailable` and `request_rejected` take
`model`; `throttled` is plural by `count`). `lastFailure` and `lastFailureHint` label the usage
panel's last provider failure, whose class reads as that outcome's chip. The audit page's sentence
is `ui.admin.audit.what.aiConnectionChecked` (`outcome`).
