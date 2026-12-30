import type { DiagnosticCode } from "@c4visual/model";
import { useNavigate } from "@tanstack/react-router";
import { useCommandState } from "cmdk";
import { ListChecksIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CommandGroup, CommandItem, CommandItemHint } from "../../components/ui/command";
import { useLocale } from "../../i18n/use-locale";
import { useAudience } from "../../preferences/audience-provider";
import { chosenValue } from "../element/element-command";
import { useCompiled } from "../views/compiled";
import { findCodes, useDiagnosticHelp } from "./diagnostic-help";

/**
 * The diagnostic search aliases of the command palette: the diagnostics list filtered by
 * the code of the findings the landscape's KPI tiles count, Medienbrüche (C4V-PR-003) and shadow
 * IT to review (C4V-LOC-001). Titles, hints and the extra search words are
 * `shell.palette.diagnosticAliases.<id>.*`.
 */
export const DIAGNOSTIC_ALIASES = [
  { id: "medienbrueche", code: "C4V-PR-003" },
  { id: "shadowIt", code: "C4V-LOC-001" },
] as const satisfies readonly { readonly id: string; readonly code: DiagnosticCode }[];

/**
 * The aliases' entries in the palette's "Ansichten", after "Diagnosen" (as the Architektur tables
 * follow "Architektur"), in the same row style and with the diagnostics icon. Only while the
 * search has text: a search shortcut, so the palette opens with its pages as before. Each opens
 * `/r/$ref/diagnostics?code=` at the current ref; the list there keeps its own rules (in Key-User
 * mode the own department, the code chip to remove the filter). The extra words of each locale
 * name the term in both languages ("Medienbruch" finds the entry in English too). cmdk scores the
 * value (with the code: "PR-003" finds it), the title and those words, not the hint: the hints
 * start with "Diagnosen", and "diagnosen" should keep the highlight on "Diagnosen" itself.
 */
export function DiagnosticAliasItems(props: {
  readonly currentRef: string;
  readonly run: (action: () => void) => () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const search = useCommandState((state) => state.search);
  if (search.trim() === "") return null;
  return DIAGNOSTIC_ALIASES.map((alias) => {
    const prefix = `shell.palette.diagnosticAliases.${alias.id}` as const;
    const keywords = t(`${prefix}.keywords`)
      .split(",")
      .map((word) => word.trim())
      .filter((word) => word !== "");
    return (
      <CommandItem
        key={alias.id}
        value={`view:diagnostics:${alias.code}`}
        keywords={[t(`${prefix}.title`), ...keywords]}
        onSelect={props.run(() => {
          void navigate({
            to: "/r/$ref/diagnostics",
            params: { ref: props.currentRef },
            search: { code: alias.code },
          });
        })}
      >
        <ListChecksIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        <b>{t(`${prefix}.title`)}</b>
        <CommandItemHint>{t(`${prefix}.hint`)}</CommandItemHint>
      </CommandItem>
    );
  });
}

/**
 * The palette's group "Befunde" (#739): every code the search finds by its number or its name in either language
 * (`findCodes`), with how many findings of it this version has; a code without one is listed, too. Below
 * the elements, and only while the search has text. Each opens the diagnostics filtered by the code, with its explanation. The
 * number counts the whole version, so in Key-User mode the list opens with every department.
 */
export function DiagnosticCodeGroup(props: {
  readonly currentRef: string;
  readonly run: (action: () => void) => () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const navigate = useNavigate();
  const search = useCommandState((state) => state.search);
  const help = useDiagnosticHelp();
  const diagnostics = useCompiled(props.currentRef).data?.diagnostics;
  const counts = useMemo(() => {
    const byCode = new Map<string, number>();
    for (const { code } of diagnostics ?? []) byCode.set(code, (byCode.get(code) ?? 0) + 1);
    return byCode;
  }, [diagnostics]);
  const codes = useMemo(() => (help === undefined ? [] : findCodes(help, search)), [help, search]);
  if (codes.length === 0) return null;
  return (
    <CommandGroup heading={t("review.diagnostics.heading")}>
      {codes.map((code, index) => (
        <CommandItem
          key={code}
          value={chosenValue(index, `diagnostic:${code}`)}
          onSelect={props.run(() => {
            void navigate({
              to: "/r/$ref/diagnostics",
              params: { ref: props.currentRef },
              search: {
                code,
                explain: code,
                ...(audience === "keyuser" ? { department: "all" } : {}),
              },
              state: { focusExplanation: true },
            });
          })}
        >
          <ListChecksIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          <b>{help?.[locale][code]?.name}</b>
          <span className="font-mono text-text-muted text-xs">{code}</span>
          {diagnostics !== undefined && (
            <CommandItemHint className="ml-auto">
              {t("review.diagnostics.findings", { count: counts.get(code) ?? 0 })}
            </CommandItemHint>
          )}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
