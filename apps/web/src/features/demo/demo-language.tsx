/**
 * In which language the demo company is loaded (#1027), asked in both load dialogs. The interface's language is chosen beforehand. An install whose demo company has one language only is
 * asked nothing.
 */
import { type DemoLanguage, ROUTES } from "@c4visual/api-contract";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { useLocale } from "../../i18n/use-locale";
import { callApi } from "../../lib/api";

/** So long the dialog waits for the languages; then it loads German, as it did before there was a choice, and says so. */
const WAIT_MS = 5000;

export const demoLanguagesQuery = queryOptions({
  queryKey: ["demo-languages"],
  queryFn: ({ signal }) =>
    callApi(ROUTES.demoLanguages, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]),
    }),
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
});

export interface DemoLanguageState {
  readonly languages: readonly DemoLanguage[];
  readonly language: DemoLanguage | undefined;
  readonly choose: (language: DemoLanguage) => void;
  /** Whether the languages are still being read: until then nobody knows what "Laden" would load. */
  readonly isPending: boolean;
  /** Whether they could not be read. */
  readonly isUnknown: boolean;
}

/** The languages to choose from, and the one that is chosen; `open`: the dialog is there. */
export function useDemoLanguage(open: boolean): DemoLanguageState {
  const { locale } = useLocale();
  const { data, isPending, isError } = useQuery({ ...demoLanguagesQuery, enabled: open });
  const [chosen, choose] = useState<DemoLanguage>();
  const languages = data?.languages ?? [];
  // What was chosen counts only while it is offered.
  const language =
    [chosen, locale].map((one) => languages.find((other) => other === one)).find(Boolean) ??
    languages[0];
  return { languages, language, choose, isPending: isPending && !isError, isUnknown: isError };
}

export function DemoLanguageChoice(props: {
  readonly state: DemoLanguageState;
  readonly disabled: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { languages, language: chosen, choose, isUnknown } = props.state;
  if (isUnknown) return <DialogNote role="status">{t("explore.demo.language.unknown")}</DialogNote>;
  if (languages.length < 2) return null;
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0"
      aria-describedby={`${id}-help`}
    >
      <legend className="mb-1.5 p-0 font-semibold text-[13px]">
        {t("explore.demo.language.title")}
      </legend>
      {languages.map((language) => (
        <label key={language} className="flex cursor-pointer items-center gap-2.5 text-[13px]">
          <input
            type="radio"
            name={id}
            checked={chosen === language}
            disabled={props.disabled}
            onChange={() => choose(language)}
            className="size-4 shrink-0 accent-accent-fill"
          />
          {t(`explore.demo.language.${language}`)}
        </label>
      ))}
      <p id={`${id}-help`} className="m-0 text-[13px] text-text-2">
        {t("explore.demo.language.help")}
      </p>
    </fieldset>
  );
}
