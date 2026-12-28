import { type CompanyModel, type ModelElement, portfolioValue } from "@c4visual/model";
import { portfolioWord } from "../portfolio/portfolio";
import { usePlainT } from "../views/text";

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
