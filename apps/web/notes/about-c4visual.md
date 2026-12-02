# About C4visual

The look follows docs/design/README.md, "Build identity": the account menu's existing footer and 520px dialog,
in `user-avatar.tsx` / `about-dialog.tsx`: `shell.about.*`, muted 12px version footer, info entry,
read-only version/commit from `Session.build`, MIT and same-origin notices links, documentation and
Close. Missing older-server metadata is explicitly unavailable; never present the web bundle's
version as the server's. `APP_VERSION` remains the canonical root version for BPMN exporter metadata.
Menu close does not steal the dialog focus; closing returns it to the avatar. `about.test.tsx`
checks both languages, returned focus and unavailable metadata. Public-demo visitors get the same
menu with the label, „Über C4visual“ and the footer only, no account actions (`public-demo.test.tsx`). No new route; built from the existing account-menu and dialog
parts.
