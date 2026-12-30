import {
  type CompanyModel,
  documentsOfSystemSteps,
  type LandscapeKey,
  type ModelDocument,
} from "@c4visual/model";
import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { findElement } from "../views/text";
import { DocumentLinks } from "./document-links";
import type { GroupedDocument } from "./instructions-data";

export interface StepDocumentGroup {
  readonly key: string;
  readonly name: string;
  readonly documents: readonly GroupedDocument[];
}

/** The instructions and test cases of the steps that run in a system or module (#574), by process. */
export function useSystemStepDocuments(
  model: CompanyModel,
  system: LandscapeKey | undefined,
): readonly StepDocumentGroup[] {
  const { locale } = useLocale();
  return useMemo(() => {
    if (system === undefined) return [];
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
}

/** They stand in „Wissen“ of the system, below the documents about it. */
export function SystemStepDocuments(props: {
  readonly groups: readonly StepDocumentGroup[];
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const heading = useId();
  return (
    <section
      aria-labelledby={heading}
      data-system-step-documents=""
      className="min-w-0 border-border border-t px-[18px] py-3.5"
    >
      <h3 id={heading} className="m-0 font-semibold text-sm">
        {t("documents.affected.systemSteps.title")}
      </h3>
      <p className="m-0 text-[13px] text-text-muted">{t("documents.affected.systemSteps.help")}</p>
      <div className="mt-3 columns-[320px] gap-6">
        {props.groups.map((group) => (
          <div key={group.key} className="mb-4 flex break-inside-avoid flex-col gap-2">
            <h4 lang={content} className="m-0 break-words font-semibold text-[13px] text-text-3">
              {group.name}
            </h4>
            <DocumentLinks
              documents={group.documents}
              currentRef={props.currentRef}
              kinds
              approval
            />
          </div>
        ))}
      </div>
    </section>
  );
}
