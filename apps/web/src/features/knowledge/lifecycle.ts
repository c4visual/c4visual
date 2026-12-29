import { type CompanyModel, type ModelElement, portfolioValue, systemOf } from "@c4visual/model";
import { useTranslation } from "react-i18next";
import { portfolioWord } from "../portfolio/portfolio";
import { findElement, usePlainT } from "../views/text";

/** The word for the lifecycle of a system or module; `undefined` when it says none. */
export function useLifecycleWord(
  model: CompanyModel | undefined,
): (element: ModelElement | undefined) => string | undefined {
  const pt = usePlainT();
  return (element) => {
    const value = model && element && portfolioValue(model, element, "lifecycle");
    return value === undefined
      ? undefined
      : portfolioWord(pt, model as CompanyModel, "lifecycle", value);
  };
}

/** „ERP · Lebenszyklus: Aktiv“ behind `name`. A module without a word of its own has that of its system; `undefined` where neither says one. */
export function useLifecycleText(model: CompanyModel | undefined) {
  const { t } = useTranslation();
  const word = useLifecycleWord(model);
  return (element: ModelElement, name: string): string | undefined => {
    const system =
      model !== undefined && element.kind === "module"
        ? findElement(model, systemOf(model, element.key))
        : undefined;
    const lifecycle = word(element) ?? word(system);
    return lifecycle === undefined
      ? undefined
      : t("knowledge.section.lifecycle", { name, lifecycle });
  };
}
