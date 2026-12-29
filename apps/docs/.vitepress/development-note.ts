/** The base of the in-app help (the Docker image builds the site with it). */
const HELP_BASE = "/help/";

const TEXTS = {
  en: "This describes the version in development. The help in your installation fits your version.",
  de: "Beschreibt die Version, an der gerade gearbeitet wird. Die Hilfe in Ihrer Installation passt zu Ihrer Version.",
} as const;

/**
 * The note at the top of every page of the public site, which is built from `main` and so shows what no release has yet. The help
 * in the app is built with the release it belongs to and has none.
 */
export function developmentNote(base: string, locale: keyof typeof TEXTS): string | undefined {
  return base === HELP_BASE ? undefined : TEXTS[locale];
}
