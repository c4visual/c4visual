/**
 * The oldest release an install may come from when it upgrades to this version in one step, and the last
 * migration of that release. One place for the server, which refuses an older database
 * (`refuseTooOldDatabase` in migrate.ts), the upgrade test in Docker (scripts/upgrade-from.mjs) and the
 * docs test. Raising it is a decision of its own (docs/process/release.md, "Which releases upgrade
 * directly"): installs in between then need a stop. No import here: a plain Node script reads this file.
 */
export const OLDEST_RELEASE = {
  version: "0.4.0",
  migration: { tag: "0056_review_status_audit", when: 1797094319327 },
} as const;
