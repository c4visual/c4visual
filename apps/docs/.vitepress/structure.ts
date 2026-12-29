import { readFileSync } from "node:fs";

/**
 * The site's structure: five parts, each page once, in reading order. Every user page below docs/
 * is in it (scripts/docs.test.mjs checks that), with its English label and its German one. A page
 * without a German version (`german: false`) shows its English text in the German site's frame
 * under `de/<path>` (docs/de/[part]/[page].md), so the German site never switches to English.
 */
export interface Page {
  /** The page below docs/, without `.md`. */
  readonly path: string;
  readonly en: string;
  readonly de: string;
  /** Whether `docs/de/<path>.md` exists. */
  readonly german: boolean;
}

export interface Part {
  readonly en: string;
  readonly de: string;
  /** The folder below docs/ that holds the part's pages. */
  readonly folder: string;
  readonly collapsed: boolean;
  readonly pages: readonly Page[];
}

export const PARTS: readonly Part[] = [
  {
    en: "Getting started",
    de: "Erste Schritte",
    folder: "getting-started",
    collapsed: false,
    pages: [
      {
        path: "getting-started/what-is-c4visual",
        en: "What is C4visual",
        de: "Was ist C4visual",
        german: true,
      },
      {
        path: "getting-started/quick-start",
        en: "Try it in 5 minutes",
        de: "In 5 Minuten ausprobieren",
        german: true,
      },
      {
        path: "getting-started/tour",
        en: "A tour with the demo company",
        de: "Rundgang mit dem Beispielunternehmen",
        german: true,
      },
      {
        path: "getting-started/rollout",
        en: "From an empty install to your company model",
        de: "Vom leeren System zum Unternehmensmodell",
        german: true,
      },
    ],
  },
  {
    en: "Use",
    de: "Nutzen",
    folder: "use",
    collapsed: false,
    pages: [
      {
        path: "use/read-the-architecture",
        en: "Read the company architecture",
        de: "Die Unternehmensarchitektur lesen",
        german: true,
      },
      {
        path: "use/process-map",
        en: "Read the process map",
        de: "Die Prozesslandkarte lesen",
        german: true,
      },
      {
        path: "use/kpis",
        en: "KPIs and where the numbers come from",
        de: "Kennzahlen und woher die Zahlen kommen",
        german: true,
      },
      {
        path: "use/keep-your-department-current",
        en: "Keep your department current",
        de: "Den eigenen Bereich pflegen",
        german: true,
      },
      {
        path: "use/work-instructions",
        en: "Bring your work instructions in",
        de: "Arbeitsanweisungen einbringen",
        german: true,
      },
      {
        path: "use/write-instructions",
        en: "Write an instruction that helps",
        de: "Eine Anweisung schreiben, die hilft",
        german: true,
      },
      {
        path: "use/ai-drafts",
        en: "Have the AI draft texts",
        de: "Texte von der KI entwerfen lassen",
        german: true,
      },
      {
        path: "use/interview",
        en: "The department interview",
        de: "Das Abteilungsinterview",
        german: true,
      },
      {
        path: "use/review-and-decide",
        en: "Review and decide (Experts)",
        de: "Prüfen und entscheiden (Experten)",
        german: true,
      },
      {
        path: "use/scenarios",
        en: "Scenarios: Ist and Soll",
        de: "Szenarien: Ist und Soll",
        german: true,
      },
      { path: "use/faq", en: "Common questions", de: "Häufige Fragen", german: true },
      {
        path: "use/troubleshooting",
        en: "When something does not work",
        de: "Wenn etwas nicht klappt",
        german: true,
      },
    ],
  },
  {
    en: "Model",
    de: "Modellieren",
    folder: "model",
    collapsed: false,
    pages: [
      { path: "model/concepts", en: "Concepts", de: "Konzepte", german: true },
      {
        path: "model/language",
        en: "The .c4v language",
        de: "Die Sprache .c4v",
        german: true,
      },
      {
        path: "model/value-streams",
        en: "Value streams and hand-offs",
        de: "Wertströme und Übergaben",
        german: true,
      },
      {
        path: "model/linked-processes",
        en: "Linked processes",
        de: "Verknüpfte Prozesse",
        german: true,
      },
      {
        path: "model/tutorial",
        en: "Your first workspace",
        de: "Der erste Arbeitsbereich",
        german: true,
      },
      {
        path: "model/import",
        en: "Import from spreadsheets",
        de: "Aus Tabellen importieren",
        german: true,
      },
      {
        path: "model/knowledge-sources",
        en: "Knowledge about your systems",
        de: "Wissen über Ihre Systeme",
        german: true,
      },
      {
        path: "model/expert-tools",
        en: "Editor, git, VS Code and MCP",
        de: "Editor, Git, VS Code und MCP",
        german: true,
      },
    ],
  },
  {
    en: "Operate",
    de: "Betreiben",
    folder: "operate",
    collapsed: false,
    pages: [
      {
        path: "operate/install",
        en: "Install C4visual",
        de: "C4visual installieren",
        german: true,
      },
      { path: "operate/reverse-proxy", en: "Reverse proxy", de: "Reverse Proxy", german: true },
      { path: "operate/kubernetes", en: "Kubernetes", de: "Kubernetes", german: true },
      { path: "operate/upgrade", en: "Upgrade", de: "Aktualisieren", german: true },
      { path: "operate/changelog", en: "Changelog", de: "Änderungen", german: true },
      { path: "operate/sign-in", en: "Sign-in", de: "Anmeldung", german: true },
      { path: "operate/ai-assistant", en: "AI assistant", de: "KI-Assistent", german: true },
      {
        path: "operate/backup",
        en: "Backup and restore",
        de: "Sichern und wiederherstellen",
        german: true,
      },
      {
        path: "operate/documents",
        en: "Documents and their pictures",
        de: "Dokumente und ihre Bilder",
        german: true,
      },
      {
        path: "operate/knowledge-container",
        en: "The knowledge container",
        de: "Der Wissens-Container",
        german: true,
      },
      {
        path: "operate/helpdesk-assistant",
        en: "A helpdesk assistant of your own",
        de: "Ein eigener Helpdesk-Assistent",
        german: true,
      },
      { path: "operate/security", en: "Security", de: "Sicherheit", german: true },
      { path: "operate/customization", en: "Customising", de: "Anpassen", german: true },
      {
        path: "operate/email-notifications",
        en: "Email notifications",
        de: "E-Mail-Benachrichtigungen",
        german: true,
      },
      {
        path: "operate/git-and-mirror",
        en: "Git, VS Code and the mirror",
        de: "Git, VS Code und Spiegelung",
        german: true,
      },
      { path: "operate/running", en: "Running C4visual", de: "C4visual betreiben", german: true },
      {
        path: "operate/demo",
        en: "A demo for your team",
        de: "Eine Demo fürs Team",
        german: true,
      },
      { path: "operate/public-demo", en: "Public demo", de: "Öffentliche Demo", german: true },
      { path: "operate/accessibility", en: "Accessibility", de: "Barrierefreiheit", german: true },
      {
        path: "operate/interview-submission-recovery",
        en: "Interview submission recovery",
        de: "Interview-Übermittlung klären",
        german: true,
      },
    ],
  },
  {
    en: "Reference",
    de: "Referenz",
    folder: "reference",
    collapsed: true,
    pages: [
      {
        path: "reference/language-specification",
        en: "Language specification",
        de: "Sprachspezifikation",
        german: false,
      },
      {
        path: "reference/configuration",
        en: "Configuration",
        de: "Konfiguration",
        german: false,
      },
      { path: "reference/cli", en: "Command line", de: "Kommandozeile", german: false },
      { path: "reference/diagnostics", en: "Diagnostics", de: "Diagnosen", german: true },
      { path: "reference/glossary", en: "Glossary", de: "Glossar", german: false },
    ],
  },
];

/** Every page of the structure, in reading order. */
export const PAGES: readonly Page[] = PARTS.flatMap((part) => part.pages);

/** The pages without a German version, with their English text. */
export function englishOnlyPages(): { readonly path: string; readonly text: string }[] {
  return PAGES.filter((page) => !page.german).map(({ path }) => ({
    path,
    text: readFileSync(new URL(`../../../docs/${path}.md`, import.meta.url), "utf8"),
  }));
}
