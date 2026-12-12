import { useTranslation } from "react-i18next";

/**
 * „Interview zum Prozess <Name>“ under a row's department; nothing for a department interview.
 * A process `main` no longer has reads as such, never as its key.
 */
export function ProcessLine(props: {
  readonly process: string | null | undefined;
  readonly name: string | null | undefined;
}) {
  const { t } = useTranslation();
  if (props.process == null) return null;
  return (
    <span className="text-text-2 text-xs" data-interview-process={props.process}>
      {props.name
        ? t("interview.invitations.processLine", { name: props.name })
        : t("interview.invitations.unknownProcess")}
    </span>
  );
}
