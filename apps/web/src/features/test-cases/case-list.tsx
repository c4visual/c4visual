/** The proposed test cases to pick from (#578). Nothing is chosen beforehand: what is kept is the person's decision. */
import type { ProposedTestCase, TestCaseDraftBasis } from "@c4visual/api-contract";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale } from "../../i18n/use-locale";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { openResults, pathText, sourceNames } from "./cases";

export function CaseList(props: {
  readonly cases: readonly ProposedTestCase[];
  readonly basis: Pick<TestCaseDraftBasis, "steps" | "coverage" | "documents">;
  /** The places of the chosen ones in `cases`. */
  readonly picked: ReadonlySet<number>;
  readonly onPick: (picked: ReadonlySet<number>) => void;
  readonly onEdit: () => void;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const id = useId();
  const { cases, basis, picked, onPick } = props;
  const toggle = (index: number) => {
    const next = new Set(picked);
    if (!next.delete(index)) next.add(index);
    onPick(next);
  };
  return (
    <Panel
      aria-label={t("testCases.pick.title")}
      title={t("testCases.pick.title")}
      {...(cases.length === 0 ? {} : { hint: t("testCases.pick.help") })}
    >
      {cases.length === 0 ? (
        <PanelMessage>{t("testCases.pick.none")}</PanelMessage>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col p-0">
            {cases.map((proposed, index) => {
              const open = openResults(proposed);
              const sources = sourceNames(proposed, basis.documents);
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: the list of an answer never changes, and names may repeat
                <li key={index} className="border-border border-b last:border-b-0">
                  <label
                    htmlFor={`${id}-${index}`}
                    className="flex cursor-pointer items-start gap-3 px-[18px] py-3 hover:bg-surface-subtle"
                    data-proposed-case={proposed.kind}
                  >
                    <input
                      id={`${id}-${index}`}
                      type="checkbox"
                      checked={picked.has(index)}
                      onChange={() => toggle(index)}
                      aria-describedby={`${id}-${index}-about`}
                      className="mt-0.5 size-4 shrink-0 accent-accent"
                    />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span lang={content} className="break-words font-semibold text-sm">
                          {proposed.name}
                        </span>
                        <Chip>{t(`testCases.kind.${proposed.kind}`)}</Chip>
                      </span>
                      <span
                        id={`${id}-${index}-about`}
                        className="mt-0.5 flex flex-col gap-0.5 text-[13px] text-text-muted"
                      >
                        <span>
                          {t("testCases.pick.way", { way: pathText(proposed, basis, t) })}
                        </span>
                        {sources.length > 0 && (
                          <span>{t("testCases.pick.sources", { names: sources.join(", ") })}</span>
                        )}
                        {open > 0 && (
                          <span>{t("testCases.pick.openResults", { count: open })}</span>
                        )}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
            {picked.size < cases.length && (
              <Button onClick={() => onPick(new Set(cases.keys()))}>
                {t("testCases.pick.all")}
              </Button>
            )}
            <Button variant="primary" disabled={picked.size === 0} onClick={props.onEdit}>
              {picked.size === 0
                ? t("testCases.pick.editNone")
                : t("testCases.pick.edit", { count: picked.size })}
            </Button>
          </div>
        </>
      )}
    </Panel>
  );
}
