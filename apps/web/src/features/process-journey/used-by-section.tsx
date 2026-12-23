/**
 * „Genutzt von“ on a process page (ADR-0048, #489): the steps of other processes that this process
 * describes in full. Each entry opens the calling process at that step (`?step=`). Absent when
 * nothing calls the process. Management sees names only, as in „Vorher / Nachher“.
 */
import type { ProcessKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAudience } from "../../preferences/audience-provider";
import type { Compiled } from "../views/compiled";
import { dslPath } from "../views/text";
import { usedByView } from "./used-by";

export function UsedBySection(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly process: ProcessKey;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { model } = props.compiled;
  const entries = useMemo(() => usedByView(model, props.process), [model, props.process]);
  if (entries.length === 0) return null;
  return (
    <section
      aria-labelledby="used-by-title"
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
      data-used-by=""
    >
      <div>
        <h2 id="used-by-title" className="m-0 font-semibold text-base">
          {t("explore.usedBy.title")}
        </h2>
        <p className="m-0 text-[13px] text-text-3">{t("explore.usedBy.line")}</p>
      </div>
      <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-3">
        {entries.map((entry) => (
          <li
            key={`${entry.process}\n${entry.step}`}
            className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border-control bg-surface px-3 py-2.5"
          >
            <Link
              to="/r/$ref/process/$id"
              params={{ ref: props.currentRef, id: dslPath(entry.process) }}
              search={{ step: entry.step }}
              className="break-words font-semibold text-[14px] text-text leading-5 no-underline hover:underline"
            >
              {entry.name}
            </Link>
            <span className="break-words text-[13px] text-text-2 leading-[18px]">
              {t("explore.usedBy.step", { step: entry.stepName })}
            </span>
            {audience !== "management" && (
              <span className="text-[12.5px] text-text-3 leading-[17px]">
                {entry.departmentName}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
