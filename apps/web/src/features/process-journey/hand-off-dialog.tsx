/**
 * The guided edit behind „Als Nachfolger eintragen“, „Kein Nachfolger“ and the × of a declared
 * follow-up on „Vorher / Nachher“ (#233): one operation of ADR-0022's value-stream update
 * (`addFollowUp`, `declineHandOff`, `removeFollowUp`), previewed and sent by `OperationDialog`.
 */
import type { EditOperation } from "@c4visual/model";
import { useTranslation } from "react-i18next";
import type { EditSubmitModes } from "../edit/submit";
import { OperationDialog } from "../proposals/operation-dialog";
import type { Compiled } from "../views/compiled";

export function HandOffDialog(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly operation: EditOperation;
  readonly title: string;
  readonly description: string;
  readonly modes: EditSubmitModes;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <OperationDialog {...props} changesTitle={t("explore.handOffs.dialog.changes")} saysNothing />
  );
}
