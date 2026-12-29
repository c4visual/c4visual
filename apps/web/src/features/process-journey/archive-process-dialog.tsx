/**
 * „Prozess archivieren“ and „Prozess wiederherstellen“ (#272): the confirmation behind the process
 * page's Weitere Aktionen menu and the list's „Wiederherstellen“. It names the process and its
 * department, says what archiving (or restoring) does and which active processes still name it as
 * a follow-up (they get C4V-VS-009) or call it in a step (C4V-PR-011), then previews and sends
 * `archiveProcess` or `restoreProcess` (`OperationDialog`). The process stays at its address either
 * way.
 */

import type { ProcessKey } from "@c4visual/model";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogSection } from "../../components/dialog-parts";
import { useAreasOnArrival } from "../../lib/areas-on-arrival";
import type { EditSubmitModes } from "../edit/submit";
import { OperationDialog } from "../proposals/operation-dialog";
import type { Compiled } from "../views/compiled";
import { archiveOperation, archiveProcessView } from "./archive-process";

export function ArchiveProcessDialog(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process: ProcessKey;
  /** `true`: restore an archived process; else archive it. */
  readonly restore: boolean;
  readonly modes: EditSubmitModes;
  readonly onClose: () => void;
  /** Where the focus goes when the dialog closes (`DialogContent`). */
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const { restore } = props;
  const hasMap = useAreasOnArrival(props.currentRef).isOn("valueStreams");
  // What the process was when the dialog opened: once saved, it is archived or restored.
  const [view] = useState(() => archiveProcessView(props.compiled.model, props.process));
  const texts = restore ? "explore.archiveProcess.restore" : "explore.archiveProcess.archive";
  const effects = restore
    ? [
        t(
          hasMap
            ? "explore.archiveProcess.restore.returns"
            : "explore.archiveProcess.restore.returnsNoMap",
        ),
      ]
    : [
        t("explore.archiveProcess.archive.stays"),
        t(
          hasMap
            ? "explore.archiveProcess.archive.leaves"
            : "explore.archiveProcess.archive.leavesNoMap",
        ),
      ];

  return (
    <OperationDialog
      currentRef={props.currentRef}
      compiled={props.compiled}
      operation={archiveOperation(props.process, restore)}
      title={t(`${texts}.title`)}
      description={t(`${texts}.description`, {
        process: view?.process.name ?? props.process,
        department: view?.departmentName ?? "",
      })}
      changesTitle={t("explore.archiveProcess.changes")}
      modes={props.modes}
      sections={() => (
        <DialogSection title={t("explore.archiveProcess.effects")}>
          <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[13px] text-text-2">
            {effects.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {!restore && view !== undefined && view.followedBy.length > 0 && (
              <li data-followed-by="">
                {t("explore.archiveProcess.archive.followedBy", {
                  processes: view.followedBy.join(", "),
                })}
              </li>
            )}
            {!restore && view !== undefined && view.calledBy.length > 0 && (
              <li data-called-by="">
                {t("explore.archiveProcess.archive.calledBy", {
                  processes: view.calledBy.join(", "),
                })}
              </li>
            )}
          </ul>
        </DialogSection>
      )}
      onClose={props.onClose}
      onCloseAutoFocus={props.onCloseAutoFocus}
    />
  );
}
