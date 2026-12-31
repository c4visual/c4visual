export function languageName(language: string, locale: string): string {
  return (
    new Intl.DisplayNames(locale, { type: "language", fallback: "code" }).of(language) ?? language
  );
}
