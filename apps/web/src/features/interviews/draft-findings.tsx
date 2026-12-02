import type { InterviewDraftPreview } from "@c4visual/api-contract";
import { renderDiagnostic } from "@c4visual/diagnostic-text";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { Chip, Panel } from "../views/ui/panel";

/** The draft's findings by state: each finding once (`findingGroups`). */
type FindingState = "introduced" | "resolved" | "inherited";

/**
 * The findings of a draft in three disjoint lists: "neu" (the draft introduces them), "behoben"
 * (the draft resolves them) and "schon vorher vorhanden" (present in the draft and already in its
 * checked base). The preview's `current` holds every finding of the draft, the introduced ones
 * included, so those are taken out of it (as a multiset: a finding that is there twice and new
 * once stays once).
 */
export function findingGroups<T>(findings: {
  readonly current: readonly T[];
  readonly introduced: readonly T[];
  readonly resolved: readonly T[];
}): Readonly<Record<FindingState, readonly T[]>> {
  const fresh = new Map<string, number>();
  for (const finding of findings.introduced) {
    const key = JSON.stringify(finding);
    fresh.set(key, (fresh.get(key) ?? 0) + 1);
  }
  const inherited = findings.current.filter((finding) => {
    const key = JSON.stringify(finding);
    const count = fresh.get(key) ?? 0;
    if (count === 0) return true;
    fresh.set(key, count - 1);
    return false;
  });
  return { introduced: findings.introduced, resolved: findings.resolved, inherited };
}

/** Counts/deltas come from the real worker; a missing domain detail is explicit, never invented. */
export function InterviewDraftFindings({ preview }: { readonly preview: InterviewDraftPreview }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const review = preview.findings;
  const unknown = t("interview.chat.unknownName");
  const element = (key: string) =>
    ownText(review?.names, key) ??
    preview.elements.find((item) => item.key === key)?.name ??
    preview.catalog.find((item) => item.key === key)?.name ??
    unknown;
  const step = (process: string | undefined, id: string) =>
    process === undefined
      ? t("interview.chat.unnamedStep")
      : (ownText(review?.steps[process], id) ??
        draftStepName(preview, process, id) ??
        t("interview.chat.unnamedStep"));
  const groups = review === undefined ? undefined : findingGroups(review);
  return (
    <Panel title={t("interview.chat.findings")}>
      <div className="space-y-4 p-[18px]">
        <p className="text-[13px] text-text-3">{t("interview.chat.findingScope")}</p>
        {groups === undefined ? (
          <p className="text-sm text-text-3">{t("interview.chat.findingsUnavailable")}</p>
        ) : (
          (["introduced", "resolved", "inherited"] as const).map((state) => (
            <div key={state} className="space-y-2" data-finding-state={state}>
              <h3 className="font-medium text-[13px]">
                {t(`interview.chat.findingState.${state}`, { number: groups[state].length })}
              </h3>
              <ul className="space-y-2">
                {findingRows(groups[state]).map(({ finding, key }) => (
                  <li key={key} className="space-y-1 rounded-lg border border-border p-3">
                    <Chip tone={finding.severity}>
                      {t(`diagnostics.severity.${finding.severity}`)}
                    </Chip>
                    <p className="break-words text-[13px] text-text-2">
                      {finding.params === undefined
                        ? t("interview.chat.findingGeneric")
                        : renderDiagnostic(
                            {
                              code: finding.code,
                              params: finding.params,
                              ...(finding.target === undefined ? {} : { target: finding.target }),
                            },
                            locale,
                            element,
                            { resolveStep: step },
                          )}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </Panel>
  );
}

function findingRows<T>(findings: readonly T[]) {
  const counts = new Map<string, number>();
  return findings.map((finding) => {
    const signature = JSON.stringify(finding),
      occurrence = counts.get(signature) ?? 0;
    counts.set(signature, occurrence + 1);
    return { finding, key: `${signature}-${occurrence}` };
  });
}

/** A step's name in the draft's own process (BPMN task names included). */
function draftStepName(
  preview: InterviewDraftPreview,
  process: string,
  id: string,
): string | undefined {
  const element = preview.elements.find((item) => item.key === process);
  return element?.kind === "process"
    ? element.steps.find((item) => item.id === id)?.name
    : undefined;
}

function ownText(
  record: Readonly<Record<string, string>> | undefined,
  key: string,
): string | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}
