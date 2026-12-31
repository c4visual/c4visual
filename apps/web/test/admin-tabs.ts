import type { ADMIN_PAGES } from "../src/components/shell/navigation";

/** The tabs of the administration in German, in their order: here once, and every page's test compares with it. */
export const ADMIN_TAB_NAMES = {
  "/admin/role-mappings": "Rollen-Zuordnung",
  "/admin/role-assignments": "Direkte Rollen",
  "/admin/local-accounts": "Lokale Konten",
  "/admin/people": "Personen",
  "/admin/audit": "Protokoll",
  "/admin/api-tokens": "API-Tokens",
  "/admin/areas": "Funktionen",
  "/admin/ai-settings": "KI-Assistent",
  "/admin/mirror": "Spiegelung",
  "/admin/mail": "E-Mail",
  "/admin/colours": "Farben",
  "/admin/work-instructions": "Arbeitsanweisungen",
  "/admin/pictures": "Bilder",
  "/admin/reader-reports": "Hinweise",
  "/admin/knowledge-container": "Wissens-Container",
  "/admin/support-file": "Support-Datei",
} as const satisfies Record<(typeof ADMIN_PAGES)[number]["to"], string>;

export const ADMIN_TABS_IN_GERMAN: readonly string[] = Object.values(ADMIN_TAB_NAMES);
