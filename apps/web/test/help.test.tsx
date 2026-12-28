import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { pageGuide } from "../src/lib/help";
import { json, renderApp, session } from "./helpers";

const CASES = [
  {
    locale: "de",
    role: "viewer",
    audience: "management",
    guide: "de/use/read-the-architecture",
    english: false,
  },
  {
    locale: "en",
    role: "viewer",
    audience: "management",
    guide: "use/read-the-architecture",
    english: false,
  },
  {
    locale: "de",
    role: "keyuser",
    audience: "keyuser",
    guide: "de/use/keep-your-department-current",
    english: false,
  },
  {
    locale: "en",
    role: "keyuser",
    audience: "keyuser",
    guide: "use/keep-your-department-current",
    english: false,
  },
  { locale: "de", role: "expert", audience: "expert", guide: "de/", english: false },
  { locale: "en", role: "expert", audience: "expert", guide: "", english: false },
  {
    locale: "de",
    role: null,
    audience: "management",
    guide: "de/use/interview",
    english: false,
  },
  {
    locale: "en",
    role: null,
    audience: "management",
    guide: "use/interview",
    english: false,
  },
  // Audience is presentation; an admin reading in Management receives the reading guide.
  {
    locale: "de",
    role: "admin",
    audience: "management",
    guide: "de/use/read-the-architecture",
    english: false,
  },
] as const;

test.each(CASES)(
  "help entries use the current audience/language and explicit fallback ($role, $locale)",
  async ({ locale, role, audience, guide, english }) => {
    const app = await renderApp({
      locale,
      url: role === null ? "/interviews" : "/r/main/landscape",
      session: session({ role, departments: role === "keyuser" ? ["org:vertrieb"] : [] }),
      preferences: { audience },
      routes: (request) =>
        request.method === "GET" && request.url === "/api/v1/interviews"
          ? json(200, { items: [], nextCursor: null })
          : undefined,
    });
    await app.user.click(
      screen.getByRole("button", { name: /^\S+ – (Angemeldet als|Signed in as) / }),
    );
    const menu = await screen.findByRole("menu");
    const help = within(menu).getByRole("menuitem", { name: locale === "de" ? /^Hilfe/ : /^Help/ });
    expect(help.getAttribute("href")).toBe(`/help/${guide}`);
    expect(help.getAttribute("target")).toBe("_blank");
    expect(help.getAttribute("rel")).toContain("noopener");
    expect(help.getAttribute("rel")).toContain("noreferrer");
    expect(help.getAttribute("hreflang")).toBe(english ? "en" : locale);
    expect(help.textContent?.includes(locale === "de" ? "Englisch" : "English")).toBe(english);
  },
);

test("a main page has a small contextual guide link outside its heading", async () => {
  await renderApp({ locale: "en" });
  const help = screen.getByRole("link", { name: "Help for this page" });
  expect(help.getAttribute("href")).toBe(
    "/help/use/read-the-architecture#start-with-the-company-landscape",
  );
  expect(help.getAttribute("target")).toBe("_blank");
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Company landscape");
});

const VIEWING = {
  en: {
    kpis: "use/kpis",
    dataModel: "use/kpis#see-what-a-number-can-be-broken-down-by",
    masterData: "use/read-the-architecture#see-who-leads-which-master-data",
    lineage: "use/kpis#follow-the-numbers-as-a-diagram",
    tables: "use/kpis#look-up-the-database-tables",
  },
  de: {
    kpis: "de/use/kpis",
    dataModel: "de/use/kpis#sehen-wonach-sich-eine-zahl-aufgliedern-lässt",
    masterData: "de/use/read-the-architecture#sehen-wer-welche-stammdaten-führt",
    lineage: "de/use/kpis#den-zahlen-im-diagramm-folgen",
    tables: "de/use/kpis#die-datenbanktabellen-nachschlagen",
  },
} as const;

const PAGES = [
  ["/r/main/kpis", "kpis"],
  ["/r/main/kpis/", "kpis"],
  ["/r/main/kpis/umsatz_netto", "kpis"],
  ["/r/main/kpis/reports", "kpis"],
  ["/r/main/kpis/origin", "kpis"],
  ["/r/main/kpis/monatsbericht/lineage", "lineage"],
  ["/r/main/masterdata/data-model", "dataModel"],
  ["/r/main/masterdata/data-ownership", "masterData"],
  ["/r/main/masterdata/transaction-data", "masterData"],
  ["/r/main/masterdata/rechnung", "masterData"],
  ["/r/main/e/data-sources", "tables"],
  ["/r/main/e/data-sources/schema:erp.rechnungskopf", "tables"],
] as const;

test.each(
  PAGES.flatMap(([pathname, section]) =>
    (["en", "de"] as const).flatMap((locale) =>
      (["management", "keyuser", "expert"] as const).map((audience) => ({
        pathname,
        section,
        locale,
        audience,
      })),
    ),
  ),
)(
  "the KPI and data model pages open their section of the KPI guide ($pathname, $locale, $audience, #2086)",
  ({ pathname, section, locale, audience }) => {
    const help = pageGuide(pathname, { audience, locale, role: "viewer" });
    expect(help.href).toBe(`/help/${VIEWING[locale][section]}`);
    expect(help.language).toBe(locale);
    expect(help.fallback).toBe(false);
  },
);

test.each([
  ["/admin/mail", "en", "/help/operate/email-notifications#what-is-sent-to-whom"],
  ["/admin/mail", "de", "/help/de/operate/email-notifications#was-an-wen-geht"],
  [
    "/admin/work-instructions",
    "en",
    "/help/operate/customization#warnings-about-missing-work-instructions",
  ],
  [
    "/admin/work-instructions",
    "de",
    "/help/de/operate/customization#warnungen-bei-fehlenden-arbeitsanweisungen",
  ],
  ["/admin/reader-reports", "en", "/help/operate/customization#help-for-readers"],
  ["/admin/reader-reports", "de", "/help/de/operate/customization#hilfe-für-leser"],
  ["/r/main/instructions/changes", "en", "/help/use/scenarios#which-instructions-are-affected"],
  [
    "/r/main/instructions/changes",
    "de",
    "/help/de/use/scenarios#welche-anleitungen-betroffen-sind",
  ],
  ["/admin/pictures", "en", "/help/operate/documents#pictures-and-their-limits"],
  ["/admin/pictures", "de", "/help/de/operate/documents#bilder-und-ihre-grenzen"],
  ["/r/main/instructions", "en", "/help/use/read-the-architecture#read-and-print-an-instruction"],
  [
    "/r/main/instructions",
    "de",
    "/help/de/use/read-the-architecture#eine-anleitung-lesen-und-drucken",
  ],
  [
    "/r/main/e/documents/document%3Alager.scan",
    "en",
    "/help/use/read-the-architecture#read-and-print-an-instruction",
  ],
  [
    "/r/main/e/documents/document%3Alager.scan",
    "de",
    "/help/de/use/read-the-architecture#eine-anleitung-lesen-und-drucken",
  ],
  [
    "/r/main/instructions/new",
    "en",
    "/help/use/keep-your-department-current#write-or-correct-an-instruction",
  ],
  [
    "/r/main/instructions/new",
    "de",
    "/help/de/use/keep-your-department-current#eine-anleitung-schreiben-oder-korrigieren",
  ],
  [
    "/r/main/e/documents/document%3Alager.scan/edit",
    "en",
    "/help/use/keep-your-department-current#write-or-correct-an-instruction",
  ],
  [
    "/r/main/e/documents/document%3Alager.scan/edit",
    "de",
    "/help/de/use/keep-your-department-current#eine-anleitung-schreiben-oder-korrigieren",
  ],
  [
    "/r/main/instructions/import",
    "en",
    "/help/use/keep-your-department-current#bring-in-word-files",
  ],
  [
    "/r/main/instructions/import",
    "de",
    "/help/de/use/keep-your-department-current#word-dateien-einbringen",
  ],
] as const)("the guide of %s opens in the reader's language (%s)", (page, locale, href) => {
  const help = pageGuide(page, { audience: "expert", locale, role: "admin" });
  expect(help.href).toBe(href);
  expect(help.language).toBe(locale);
  expect(help.fallback).toBe(false);
});
