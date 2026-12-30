/**
 * „Sätze mit Zahlen haben sich geändert“ in the panel of a draft that revises a text (#837): the sentences of the present text with a
 * number, an amount or a limit that are gone or read differently, as they were and as they are now. `changedFigures` finds them by fixed
 * rules, from the text as it is now: whoever puts a sentence back sees it go.
 */
import { type Block, type ChangedFigure, changedFigures } from "@c4visual/markdown";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale } from "../../i18n/use-locale";
import { align } from "../documents/text-difference";

/** So many stand there at once: a test case may hold dozens of numbers. */
const SHOWN = 5;

export function ChangedFigures(props: {
  /** The text that is revised, and the one that is written now; `undefined`: it is not read, as in the Markdown view. */
  readonly before: readonly Block[] | undefined;
  readonly after: readonly Block[] | undefined;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const [all, setAll] = useState(false);
  const { before, after } = props;
  const figures = useMemo(
    () => (before === undefined || after === undefined ? undefined : changedFigures(before, after)),
    [before, after],
  );
  if (figures === undefined)
    return <p className="m-0 text-text-2">{t("documents.aiDraft.panel.figures.notCompared")}</p>;
  if (figures.length === 0) return null;
  const shown = all ? figures : figures.slice(0, SHOWN);
  return (
    <section
      className="flex flex-col gap-2 border-border border-t pt-3"
      data-changed-figures={figures.length}
    >
      <h3 className="m-0 font-semibold text-sm">
        {t("documents.aiDraft.panel.figures.title", { count: figures.length })}
      </h3>
      <p className="m-0 text-text-2">
        {t("documents.aiDraft.panel.figures.help", { count: figures.length })}
      </p>
      <ul className="m-0 flex list-none flex-col gap-3 p-0 text-[13px]">
        {shown.map((figure, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two rows of a table may say the same
          <li key={index} className="border-border border-l-2 pl-3" data-kind={figure.kind}>
            <p className="m-0 font-semibold">
              {t(`documents.aiDraft.panel.figures.${figure.kind}`)}
            </p>
            <Sentences figure={figure} lang={content} />
          </li>
        ))}
      </ul>
      {/* It stays when all are shown, so that the focus does. */}
      {figures.length > SHOWN && (
        <div>
          <Button className="min-h-9" aria-expanded={all} onClick={() => setAll(!all)}>
            {all
              ? t("documents.aiDraft.panel.figures.fewer", { count: SHOWN })
              : t("documents.aiDraft.panel.figures.all", { count: figures.length })}
          </Button>
        </div>
      )}
    </section>
  );
}

const REMOVED = "text-text-muted line-through";
const ADDED = "bg-accent-tint underline decoration-accent decoration-1 underline-offset-4";

function Sentences({ figure, lang }: { readonly figure: ChangedFigure; readonly lang: string }) {
  const { t } = useTranslation();
  const { before, after } = figure;
  const parts = useMemo(
    () => (after === undefined ? undefined : partsOf(before, after)),
    [before, after],
  );
  return (
    <dl className="m-0 mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
      <dt className="text-text-muted">{t("documents.aiDraft.panel.figures.before")}</dt>
      <dd className="m-0 break-words" lang={lang}>
        {parts === undefined
          ? before
          : parts.map(
              ({ state, text }, index) =>
                state !== "added" && (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one sentence in their order
                  <Part key={index} of={state === "removed" ? "del" : undefined} text={text} />
                ),
            )}
      </dd>
      {parts !== undefined && (
        <>
          <dt className="text-text-muted">{t("documents.aiDraft.panel.figures.after")}</dt>
          <dd className="m-0 break-words" lang={lang}>
            {parts.map(
              ({ state, text }, index) =>
                state !== "removed" && (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one sentence in their order
                  <Part key={index} of={state === "added" ? "ins" : undefined} text={text} />
                ),
            )}
          </dd>
        </>
      )}
    </dl>
  );
}

function Part({ of, text }: { readonly of: "del" | "ins" | undefined; readonly text: string }) {
  if (of === undefined) return text;
  const Mark = of;
  const words = text.trimEnd();
  // The space behind it belongs to nobody.
  return (
    <>
      <Mark className={of === "del" ? REMOVED : ADDED}>{words}</Mark>
      {text.slice(words.length)}
    </>
  );
}

/** Both sentences as one row of words that stay, go and come; neighbours of one kind together. */
function partsOf(before: string, after: string) {
  const words = (text: string) => text.split(/(?<=\s)/);
  // „erlaubt“ and „Erlaubt“ are one word: a sentence only begins elsewhere.
  const key = (word: string) => word.trim().toLowerCase();
  const parts: { state: "same" | "added" | "removed"; text: string }[] = [];
  for (const { state, part } of align(words(before), words(after), key, { left: 1_000_000 }) ??
    []) {
    const last = parts.at(-1);
    if (last?.state === state) last.text += part;
    else parts.push({ state, text: part });
  }
  return parts.length === 0
    ? [
        { state: "removed" as const, text: before },
        { state: "added" as const, text: after },
      ]
    : parts;
}
