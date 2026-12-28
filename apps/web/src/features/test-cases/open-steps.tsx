/** „Was noch offen ist“ (#578): the steps no test case describes, by the rule and without AI. */
import type { TestCaseDraftBasis } from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { useTranslation } from "react-i18next";
import { useContentLocale } from "../../i18n/use-locale";
import { nameOf } from "../views/text";
import { Panel } from "../views/ui/panel";
import { branchPath, branchText } from "./cases";

export function OpenSteps(props: {
  readonly coverage: TestCaseDraftBasis["coverage"];
  readonly model: CompanyModel;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { coverage, model } = props;
  const { untested, branches } = coverage;
  const unchecked = branches.filter(({ id }) => coverage.uncheckedBranches.includes(id));
  return (
    <Panel
      aria-label={t("testCases.state.title")}
      title={t("testCases.state.title")}
      hint={t("testCases.state.help")}
    >
      <div className="flex flex-col gap-2.5 px-[18px] py-4 text-sm">
        {untested.length === 0 ? (
          <p className="m-0">{t("testCases.state.covered")}</p>
        ) : (
          <div>
            <p className="m-0 font-semibold">
              {t("testCases.state.untested", { open: untested.length, steps: coverage.steps })}
            </p>
            <ul lang={content} className="m-0 mt-1 flex list-disc flex-col gap-0.5 pl-5">
              {untested.map(({ id, name, branch }) => {
                const path = branchPath(branch, branches, t);
                return (
                  <li key={id} data-untested-step={id}>
                    {path === undefined
                      ? name
                      : t("testCases.state.step", { step: name, branch: path })}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {coverage.wholeProcess.length > 0 && (
          <p className="m-0">
            {t("testCases.state.whole", {
              names: coverage.wholeProcess.map((key) => nameOf(model, key)).join(", "),
            })}
          </p>
        )}
        {unchecked.length > 0 && (
          <p className="m-0" data-unchecked-branches="">
            {t("testCases.state.unchecked", {
              branches: unchecked.map((branch) => branchText(branch, t)).join(" · "),
            })}
          </p>
        )}
        {!coverage.branchesKnown && <p className="m-0">{t("testCases.state.unknown")}</p>}
      </div>
    </Panel>
  );
}
