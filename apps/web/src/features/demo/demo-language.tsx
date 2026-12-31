/**
 * In which language the demo company is loaded (#1027), asked in both load dialogs. The interface's language is chosen beforehand. An install whose demo company has one language only is
 * asked nothing.
 */
import { type DemoLanguage, ROUTES } from "@c4visual/api-contract";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { callApi } from "../../lib/api";

const demoLanguagesQuery = queryOptions({
  queryKey: ["demo-languages"],
  queryFn: ({ signal }) => callApi(ROUTES.demoLanguages, { signal }),
  staleTime: Number.POSITIVE_INFINITY,
});

/** The languages to choose from, and the one that is chosen; `open`: the dialog is there. */
export function useDemoLanguage(open: boolean) {
  const { locale } = useLocale();
  const { data, isPending, isError } = useQuery({ ...demoLanguagesQuery, enabled: open });
  const [chosen, choose] = useState<DemoLanguage>();
  const languages = data?.languages ?? [];
  const language =
    chosen ?? languages.find((one) => one === locale) ?? (languages[0] as DemoLanguage | undefined);
  // Without an answer it loads as it always did.
  return { languages, language, choose, isPending: isPending && !isError };
}

export function DemoLanguageChoice(props: {
  readonly languages: readonly DemoLanguage[];
  readonly language: DemoLanguage | undefined;
  readonly disabled: boolean;
  readonly onChange: (language: DemoLanguage) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (props.languages.length < 2) return null;
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0"
      aria-describedby={`${id}-help`}
    >
      <legend className="mb-1.5 p-0 font-semibold text-[13px]">
        {t("explore.demo.language.title")}
      </legend>
      {props.languages.map((language) => (
        <label key={language} className="flex cursor-pointer items-center gap-2.5 text-[13px]">
          <input
            type="radio"
            name={id}
            checked={props.language === language}
            disabled={props.disabled}
            onChange={() => props.onChange(language)}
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
