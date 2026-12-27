import { documentsOfSystemSteps, type LandscapeKey, type ModelDocument } from "@c4visual/model";
import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import type { GroupedDocument } from "./instructions-data";
import { DocumentLinks } from "./instructions-page";

/**
 * On the page of a system or a module, below the documents about it (#574): the instructions and test cases of the steps that run
 * in it, by process. Nothing without one.
 */
export function SystemStepDocuments(props: {
  readonly compiled: Compiled;
  readonly system: LandscapeKey;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const heading = useId();
  const { system, currentRef } = props;
  const { model } = props.compiled;
  const groups = useMemo(() => {
    const { compare } = new Intl.Collator(locale, { numeric: true });
    return [...Map.groupBy(documentsOfSystemSteps(model, system), ({ process }) => process)]
      .flatMap(([key, entries]) => {
        const process = findElement(model, key);
        if (process?.kind !== "process") return [];
        const documents = [...Map.groupBy(entries, ({ document }) => document)]
          .flatMap(([document, own]): GroupedDocument[] => {
            const element = findElement(model, document) as ModelDocument | undefined;
            const steps = own.map(
              ({ step }) => process.steps.find(({ id }) => id === step)?.name ?? step,
            );
            return element === undefined ? [] : [{ document: element, steps }];
          })
          .sort((a, b) => compare(a.document.name, b.document.name));
        return [{ key, name: process.name, documents }];
      })
      .sort((a, b) => compare(a.name, b.name));
  }, [model, system, locale]);
  if (groups.length === 0) return null;
  return (
    <section
      aria-labelledby={heading}
      data-system-step-documents=""
      className="min-w-0 rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <h2 id={heading} className="m-0 font-semibold text-base">
        {t("documents.affected.systemSteps.title")}
      </h2>
      <p className="m-0 text-[13px] text-text-muted">{t("documents.affected.systemSteps.help")}</p>
      <div className="mt-3 columns-[320px] gap-6">
        {groups.map((group) => (
          <div key={group.key} className="mb-4 flex break-inside-avoid flex-col gap-2">
            <h3 lang={content} className="m-0 break-words font-semibold text-[13px] text-text-3">
              {group.name}
            </h3>
            <DocumentLinks documents={group.documents} currentRef={currentRef} kinds />
          </div>
        ))}
      </div>
    </section>
  );
}
