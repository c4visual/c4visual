/** What of a MediaWiki is read over its interface (#662): its name spaces and the languages of its articles, each with how many there are. */
import type { MediaWikiChoice, MediaWikiLooked } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
import { DialogNote, DialogSection } from "../../components/dialog-parts";
import { useLocale } from "../../i18n/use-locale";
import { languageName } from "./source-dialog";

export type ByInterface = Extract<MediaWikiLooked, { way: "interface" }>;

/** What the wiki itself counts as its content, in its own language: a translation is read only when somebody wants it. */
export function usualChoice({ nameSpaces }: ByInterface): MediaWikiChoice {
  const own = nameSpaces.filter(({ isContent }) => isContent);
  return {
    nameSpaces: (own.length > 0 ? own : nameSpaces.slice(0, 1)).map(({ id }) => id),
    languages: [],
    coversPictures: false,
  };
}

/** Articles of a choice. */
export const articlesOf = ({ nameSpaces }: ByInterface, choice: MediaWikiChoice): number =>
  nameSpaces
    .filter(({ id }) => choice.nameSpaces.includes(id))
    .reduce(
      (sum, { count, languages }) =>
        languages
          .filter(({ code }) => choice.languages.includes(code))
          .reduce((all, one) => all + one.count, sum + count),
      0,
    );

/** The languages of all name spaces, with how many articles each has in those that are chosen; the most common first, wherever they are. */
function languagesOf({ nameSpaces }: ByInterface, chosen: readonly number[]) {
  const found = new Map<string, { all: number; count: number }>();
  for (const { id, languages } of nameSpaces)
    for (const { code, count } of languages) {
      const { all, count: before } = found.get(code) ?? { all: 0, count: 0 };
      found.set(code, { all: all + count, count: before + (chosen.includes(id) ? count : 0) });
    }
  return [...found]
    .map(([code, one]) => ({ code, ...one }))
    .sort((a, b) => b.all - a.all || (a.code < b.code ? -1 : 1));
}

export function MediaWikiChoices(props: {
  readonly looked: ByInterface;
  readonly choice: MediaWikiChoice;
  /** Somebody wants them. */
  readonly pictures: boolean;
  /** What an Expert has said about the source. */
  readonly sourceLanguage: string | null;
  readonly disabled: boolean;
  readonly onChange: (choice: MediaWikiChoice) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { looked, choice, disabled, onChange } = props;
  const number = new Intl.NumberFormat(locale);
  const { nameSpaces, languages } = choice;
  const found = languagesOf(looked, nameSpaces);
  const licence = looked.licence?.name ?? looked.licence?.address ?? null;
  const own = props.sourceLanguage?.toLowerCase().split("-", 1)[0];
  const isOwnThere =
    own !== undefined &&
    looked.language?.split("-", 1)[0] !== own &&
    found.some(({ code }) => code.split("-", 1)[0] === own && !languages.includes(code));
  return (
    <>
      <DialogSection title={t("knowledge.site.nameSpaces")}>
        <Choices
          label={t("knowledge.site.nameSpaces")}
          of="nameSpaces"
          disabled={disabled}
          entries={looked.nameSpaces.map(({ id, name, count }) => ({
            ...{ key: String(id), isOn: nameSpaces.includes(id), count: number.format(count) },
            name: name === "" ? t("knowledge.site.mainNameSpace") : name,
            onToggle: () => onChange({ ...choice, nameSpaces: toggled(nameSpaces, id) }),
          }))}
        />
        {nameSpaces.length === 0 && (
          <DialogNote role="alert">{t("knowledge.site.nameSpacesNone")}</DialogNote>
        )}
      </DialogSection>
      {found.length > 0 && (
        <DialogSection title={t("knowledge.site.languages")}>
          <p className="m-0 text-[13px]">
            {looked.language === null
              ? t("knowledge.site.languagesUnknown")
              : t("knowledge.site.languagesHelp", {
                  language: languageName(looked.language, locale),
                })}
            {isOwnThere &&
              ` ${t("knowledge.site.languageOfSource", { language: languageName(own, locale) })}`}
          </p>
          <Choices
            label={t("knowledge.site.languages")}
            of="languages"
            disabled={disabled}
            entries={found.map(({ code, count }) => ({
              ...{ key: code, isOn: languages.includes(code), count: number.format(count) },
              name: languageName(code, locale),
              onToggle: () => onChange({ ...choice, languages: toggled(languages, code) }),
            }))}
          />
        </DialogSection>
      )}
      {props.pictures && (
        <DialogSection title={t("knowledge.site.wikiPictures")}>
          <p className="m-0 text-[13px]">{t("knowledge.site.wikiPicturesHelp")}</p>
          {licence !== null && (
            <label className="flex min-h-8 items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={choice.coversPictures}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...choice, coversPictures: event.currentTarget.checked })
                }
              />
              <span className="min-w-0 break-words">
                {t("knowledge.site.coversPictures", { licence })}
              </span>
            </label>
          )}
        </DialogSection>
      )}
    </>
  );
}

const toggled = <T,>(all: readonly T[], one: T): T[] =>
  all.includes(one) ? all.filter((other) => other !== one) : [...all, one];

/** More entries than these are one line that opens: a large wiki has a hundred of them, and the window scrolls already. */
const MANY = 10;
/** So many of the chosen ones that line names. */
const NAMED = 3;

function Choices(props: {
  readonly label: string;
  readonly of: "nameSpaces" | "languages";
  readonly disabled: boolean;
  readonly entries: readonly {
    readonly key: string;
    readonly name: string;
    readonly count: string;
    readonly isOn: boolean;
    readonly onToggle: () => void;
  }[];
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { entries, of } = props;
  const list = (
    <fieldset
      aria-label={props.label}
      className="m-0 grid grid-cols-2 gap-x-4 border-0 p-0 max-sm:grid-cols-1"
    >
      {entries.map(({ key, name, count, isOn, onToggle }) => (
        <label key={key} className="flex min-h-8 items-center gap-2 text-[13px]">
          <input type="checkbox" checked={isOn} disabled={props.disabled} onChange={onToggle} />
          <span className="min-w-0 break-words">{name}</span>
          <span className="ml-auto text-text-3">{count}</span>
        </label>
      ))}
    </fieldset>
  );
  if (entries.length <= MANY) return list;
  const chosen = entries.filter(({ isOn }) => isOn);
  const number = new Intl.NumberFormat(locale);
  const all = number.format(entries.length);
  const more = chosen.length - NAMED;
  return (
    <details className="text-[13px]" data-knowledge-choices={of}>
      <summary className="min-h-6 cursor-pointer break-words">
        {chosen.length === 0
          ? t(`knowledge.site.chosen.${of}None`, { all })
          : t(`knowledge.site.chosen.${of}`, {
              ...{ number: number.format(chosen.length), all },
              names: chosen
                .slice(0, NAMED)
                .map(({ name }) => name)
                .join(", "),
            })}
        {more > 0 && ` ${t("knowledge.site.chosen.more", { number: number.format(more) })}`}
      </summary>
      <div className="mt-1.5">{list}</div>
    </details>
  );
}
