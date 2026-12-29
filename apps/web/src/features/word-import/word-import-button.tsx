/** Who may bring Word files in, and the way there. Apart from the page, which not everyone who sees the button loads. */
import { hasRole, type Session, WritableRef } from "@c4visual/api-contract";
import { Link } from "@tanstack/react-router";
import { FileUpIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import type { Compiled } from "../views/compiled";
import { departmentChoices } from "./rows";

/**
 * The departments the user may bring documents in for here, by role and scope; empty: the page is not for them. The
 * page follows the role, whatever mode shows it: changing the mode must not take a filled table away.
 */
export function useImportDepartments(
  currentRef: string,
  compiled: Compiled | undefined,
  session: Session | undefined,
) {
  const { locale } = useLocale();
  const writable = WritableRef.safeParse(currentRef).success;
  const role = session?.role ?? undefined;
  const expert = role !== undefined && hasRole(role, "expert");
  const scope = session?.departments;
  const departments = useMemo(() => {
    if (compiled === undefined || !writable || role === undefined || !hasRole(role, "keyuser")) {
      return [];
    }
    return departmentChoices(
      compiled.model,
      (department) => expert || scope?.includes(department) === true,
      locale,
    );
  }, [compiled, writable, role, expert, scope, locale]);
  return { departments, expert, writable };
}

/** The button on „Anleitungen“ that opens the page. */
export function WordImportButton(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const { departments } = useImportDepartments(props.currentRef, props.compiled, session);
  if (departments.length === 0 || !showsEditEntries(audience)) return null;
  return (
    <Button asChild>
      <Link to="/r/$ref/instructions/import" params={{ ref: props.currentRef }}>
        <FileUpIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        {t("wordImport.page.action")}
      </Link>
    </Button>
  );
}
