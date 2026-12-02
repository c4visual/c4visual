# Help-reader chrome

`ui.shell.help` owns the app entry, contextual link and explicit English fallback labels.
Its `reader` subtree also supplies the build-time static reader's navigation, skip link,
unavailable-reference message and footer in the document's language. The source Markdown is
authored by ADR-0011 audience rules: technical admin/Expert/reference English; non-IT viewing,
KeyUser, interview, tour and rollout/FAQ/troubleshooting guides de/en. A missing German technical
guide is stated as English, never silently translated or presented as German. The build consumes
the existing public resources; this adds no runtime dependency to i18n.
