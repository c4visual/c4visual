import type { Audience, Session } from "@c4visual/api-contract";
import type { DiagnosticCode, Locale } from "@c4visual/i18n";

export interface HelpContext {
  readonly audience: Audience;
  readonly locale: Locale;
  readonly role: Session["role"] | undefined;
}
export interface HelpGuide {
  readonly href: string;
  readonly language: Locale;
  readonly fallback: boolean;
}

/**
 * A page of the documentation site the image serves under /help (apps/docs): `use/scenarios`,
 * `de/use/faq#anchor`, `de/` (the German home) or "" (the home page), as the site's clean URL.
 * Never an arbitrary URL, workspace path or internal record; scripts/docs.test.mjs checks that each
 * literal names a page below docs/ and one of its headings.
 */
export function docsUrl(page: string): string {
  if (
    !/^(?:de\/)?(?:(?:getting-started|use|model|operate|reference)\/[a-z0-9-]+(?:#[\p{L}\p{M}\p{N}_-]+)?)?$/u.test(
      page,
    )
  )
    throw new Error("Not a page of the documentation");
  return `/help/${page}`;
}

function guide(page: string, locale: Locale): HelpGuide {
  const language = page.startsWith("de/") ? "de" : "en";
  return { href: docsUrl(page), language, fallback: language !== locale };
}

/**
 * The AI guide's section on the briefing's org notes and how a department gets onto `main`
 * (ADR-0017, update 2026-12-12), in the reader's language.
 */
export function briefingOrgGuide(locale: Locale): HelpGuide {
  return guide(
    locale === "de"
      ? "de/operate/ai-assistant#hinweise-zur-organisation"
      : "operate/ai-assistant#notes-on-the-organization",
    locale,
  );
}

/** What helps to write for the Word import: the one-page guide and the template, in the reader's language. */
export function wordWritingHelp(locale: Locale): {
  readonly guide: string;
  readonly template: string;
} {
  return {
    guide: docsUrl(locale === "de" ? "de/use/write-instructions" : "use/write-instructions"),
    template: `/help/${locale === "de" ? "files/vorlage-arbeitsanweisung.docx" : "files/work-instruction-template.docx"}`,
  };
}

/** The entry of a diagnostic code in the reference, in the reader's language (#739). */
export function diagnosticCodeGuide(code: DiagnosticCode, locale: Locale): string {
  const page = locale === "de" ? "de/reference/diagnostics" : "reference/diagnostics";
  return docsUrl(`${page}#${code.toLowerCase()}`);
}

/** How to find, read and print a document. */
function readingGuide(locale: Locale): HelpGuide {
  return guide(
    locale === "de"
      ? "de/use/read-the-architecture#eine-anleitung-lesen-und-drucken"
      : "use/read-the-architecture#read-and-print-an-instruction",
    locale,
  );
}

/** How to write or correct a document in the app. */
function writingGuide(locale: Locale): HelpGuide {
  return guide(
    locale === "de"
      ? "de/use/keep-your-department-current#eine-anleitung-schreiben-oder-korrigieren"
      : "use/keep-your-department-current#write-or-correct-an-instruction",
    locale,
  );
}

/** Current presentation audience, with the scoped interview entry for a roleless identity. */
export function audienceGuide(context: HelpContext): HelpGuide {
  const { locale, role, audience } = context;
  if (role === null) return guide(locale === "de" ? "de/use/interview" : "use/interview", locale);
  if (audience === "expert") return guide(locale === "de" ? "de/" : "", locale);
  if (audience === "keyuser")
    return guide(
      locale === "de" ? "de/use/keep-your-department-current" : "use/keep-your-department-current",
      locale,
    );
  return guide(
    locale === "de" ? "de/use/read-the-architecture" : "use/read-the-architecture",
    locale,
  );
}

/** Literal section targets remain checked against the Markdown headings by docs.test.mjs. */
export function pageGuide(pathname: string, context: HelpContext): HelpGuide {
  const { locale } = context;
  const de = locale === "de";
  if (pathname.startsWith("/interviews"))
    return guide(de ? "de/use/interview#die-einladung" : "use/interview#the-invitation", locale);
  if (pathname.startsWith("/account/notifications") || pathname.startsWith("/admin/mail"))
    return guide(
      de
        ? "de/operate/email-notifications#was-an-wen-geht"
        : "operate/email-notifications#what-is-sent-to-whom",
      locale,
    );
  if (
    pathname.startsWith("/account/password") ||
    /\/admin\/(?:local-accounts|people|role-)/.test(pathname)
  )
    return guide(de ? "de/operate/sign-in" : "operate/sign-in", locale);
  if (pathname.startsWith("/account/api-tokens") || pathname.startsWith("/admin/api-tokens"))
    return guide(de ? "de/operate/running#api-tokens" : "operate/running#api-tokens", locale);
  if (pathname.startsWith("/admin/audit"))
    return guide(de ? "de/operate/running#protokoll" : "operate/running#audit-log", locale);
  if (pathname.startsWith("/admin/ai"))
    return guide(
      de ? "de/operate/ai-assistant#einrichten" : "operate/ai-assistant#set-it-up",
      locale,
    );
  if (pathname.startsWith("/admin/mirror"))
    return guide(
      de ? "de/operate/git-and-mirror#push-spiegelung" : "operate/git-and-mirror#push-mirror",
      locale,
    );
  if (pathname.startsWith("/admin/knowledge-container"))
    return guide("operate/knowledge-container", locale);
  if (pathname.startsWith("/admin/support-file"))
    return guide(de ? "de/operate/running#support-datei" : "operate/running#support-file", locale);
  if (pathname.startsWith("/admin/areas"))
    return guide(
      de
        ? "de/operate/customization#funktionen-ein-oder-aus"
        : "operate/customization#features-on-or-off",
      locale,
    );
  if (pathname.startsWith("/admin/work-instructions"))
    return guide(
      de
        ? "de/operate/customization#warnungen-bei-fehlenden-arbeitsanweisungen"
        : "operate/customization#warnings-about-missing-work-instructions",
      locale,
    );
  if (pathname.startsWith("/admin/reader-reports"))
    return guide(
      de ? "de/operate/customization#hilfe-für-leser" : "operate/customization#help-for-readers",
      locale,
    );
  if (pathname.startsWith("/admin/pictures"))
    return guide(
      de
        ? "de/operate/documents#bilder-und-ihre-grenzen"
        : "operate/documents#pictures-and-their-limits",
      locale,
    );
  const page = /^\/r\/[^/]+\/([^/]+)(.*)$/.exec(pathname);
  switch (page?.[1]) {
    case "landscape":
      return guide(
        de
          ? "de/use/read-the-architecture#mit-der-unternehmenslandschaft-beginnen"
          : "use/read-the-architecture#start-with-the-company-landscape",
        locale,
      );
    case "my-area":
      return guide(
        de
          ? "de/use/keep-your-department-current#mein-bereich-öffnen"
          : "use/keep-your-department-current#open-my-area",
        locale,
      );
    case "instructions":
      if (page[2] === "/import")
        return guide(
          de
            ? "de/use/keep-your-department-current#word-dateien-einbringen"
            : "use/keep-your-department-current#bring-in-word-files",
          locale,
        );
      if (page[2] === "/new") return writingGuide(locale);
      if (page[2] === "/changes")
        return guide(
          de
            ? "de/use/scenarios#welche-anleitungen-betroffen-sind"
            : "use/scenarios#which-instructions-are-affected",
          locale,
        );
      return readingGuide(locale);
    case "process":
      if (page[2]?.endsWith("/edit"))
        return guide(
          de
            ? "de/use/keep-your-department-current#einen-prozess-im-prozess-editor-bearbeiten"
            : "use/keep-your-department-current#edit-a-process-in-the-process-editor",
          locale,
        );
      return guide(
        de
          ? "de/use/read-the-architecture#einem-prozess-folgen"
          : "use/read-the-architecture#follow-a-process",
        locale,
      );
    case "masterdata":
      if (/^\/data-model(?:\/|$)/.test(page[2] ?? ""))
        return guide(
          de
            ? "de/use/kpis#sehen-wonach-sich-eine-zahl-aufgliedern-lässt"
            : "use/kpis#see-what-a-number-can-be-broken-down-by",
          locale,
        );
      return guide(
        de
          ? "de/use/read-the-architecture#sehen-wer-welche-stammdaten-führt"
          : "use/read-the-architecture#see-who-leads-which-master-data",
        locale,
      );
    case "kpis":
      if (/^\/[^/]+\/lineage$/.test(page[2] ?? ""))
        return guide(
          de
            ? "de/use/kpis#den-zahlen-im-diagramm-folgen"
            : "use/kpis#follow-the-numbers-as-a-diagram",
          locale,
        );
      return guide(de ? "de/use/kpis" : "use/kpis", locale);
    case "capabilities":
      return guide(
        de
          ? "de/use/read-the-architecture#sehen-was-das-unternehmen-kann"
          : "use/read-the-architecture#see-what-the-company-can-do",
        locale,
      );
    case "diagnostics":
      return guide(
        de
          ? "de/use/read-the-architecture#die-befunde-abarbeiten"
          : "use/read-the-architecture#work-through-the-findings",
        locale,
      );
    case "review":
      if (context.audience === "keyuser")
        return guide(
          de
            ? "de/use/keep-your-department-current#ihre-vorschläge-verfolgen"
            : "use/keep-your-department-current#follow-your-proposals",
          locale,
        );
      return guide(
        de
          ? "de/use/review-and-decide#finden-was-auf-sie-wartet"
          : "use/review-and-decide#find-what-waits-for-you",
        locale,
      );
    case "editor":
      return guide(
        de ? "de/model/expert-tools#1-der-web-editor" : "model/expert-tools#1-the-web-editor",
        locale,
      );
    case "e":
      if (/^\/documents\/[^/]+\/edit$/.test(page[2] ?? "")) return writingGuide(locale);
      if (/^\/documents(?:\/|$)/.test(page[2] ?? "")) return readingGuide(locale);
      if (/^\/data-sources(?:\/|$)/.test(page[2] ?? ""))
        return guide(
          de
            ? "de/use/kpis#die-datenbanktabellen-nachschlagen"
            : "use/kpis#look-up-the-database-tables",
          locale,
        );
      if (!/\/(?:interfaces|process-matrix)$/.test(page[2] ?? ""))
        return guide(
          de
            ? "de/use/read-the-architecture#was-architektur-enthält"
            : "use/read-the-architecture#what-architecture-holds",
          locale,
        );
      return guide(
        de
          ? "de/use/read-the-architecture#schnittstellen-und-prozesse-als-tabellen-lesen"
          : "use/read-the-architecture#read-interfaces-and-processes-as-tables",
        locale,
      );
    default:
      return audienceGuide(context);
  }
}

/** What a draft of a document sends to the provider of the AI, and what is kept of it (#577). */
export function aiDataGuide(locale: Locale): string {
  return docsUrl(
    locale === "de"
      ? "de/operate/ai-assistant#entwürfe-von-dokumenten"
      : "operate/ai-assistant#drafts-of-documents",
  );
}
