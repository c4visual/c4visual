/**
 * The process page's „Weitere Aktionen“ menu (#264) beside the diagram entry, with the actions on the
 * whole process: „Prozess archivieren“ (#272; „Prozess wiederherstellen“ on an archived one), which
 * opens `ArchiveProcessDialog`, and „Prozess löschen“, which opens `RemoveProcessDialog`. Shown to
 * who may change the process here, as „Vorher / Nachher“'s guided edits (`editPanelAccess` for its
 * department, never on an interview's proposal, never in Management mode); the server decides
 * (invariant 8). „Interview zu diesem Prozess“ (ADR-0017, 2026-12-12) opens the invite dialog
 * filled in through its deep link (`invite-link.ts`): for Experts and admins with the assistant
 * on, at main, for a process that is not archived, in every audience mode (invitation management
 * is no architecture edit).
 */
import { isArchivedProcess, type ProcessKey } from "@c4visual/model";
import { useNavigate } from "@tanstack/react-router";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  MessagesSquareIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { editPanelAccess } from "../edit/panel-access";
import type { EditSubmitModes } from "../edit/submit";
import { canManageInvitations } from "../interviews/invitations";
import { processInterviewSearch } from "../interviews/invite-link";
import { useProposalAuthor } from "../process-edit/proposal-author";
import type { Compiled } from "../views/compiled";
import { ArchiveProcessDialog } from "./archive-process-dialog";
import { RemoveProcessDialog } from "./remove-process-dialog";

export function ProcessEditMenu(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly process: ProcessKey;
}) {
  const { t } = useTranslation();
  const menuLabel = t("explore.removeProcess.menu");
  const { audience } = useAudience();
  const navigate = useNavigate();
  const session = useSession().data;
  const proposal = useProposalAuthor(session, props.currentRef);
  // The dialog's submit modes, fixed when it opens: once the delete is saved here the process is
  // gone from the model, and the dialog stays to say so.
  const [removing, setRemoving] = useState<EditSubmitModes | undefined>(undefined);
  // The archive dialog's modes and direction, fixed when it opens (`restore`: the process was
  // archived then).
  const [archiving, setArchiving] = useState<
    { readonly modes: EditSubmitModes; readonly restore: boolean } | undefined
  >(undefined);
  // The dialogs open from a menu item, which is gone when they close: the focus goes back to the
  // menu's button (none once the process is deleted here).
  const menu = useRef<HTMLButtonElement>(null);
  const focusMenu = (event: Event) => {
    if (menu.current === null) return;
    event.preventDefault();
    menu.current.focus();
  };
  const element = props.compiled.model.elements[props.process];
  const archived = element !== undefined && isArchivedProcess(props.compiled.model, element);
  const modes =
    element?.kind !== "process" || proposal.interview
      ? undefined
      : editPanelAccess({
          role: session?.role,
          scope: session?.departments ?? [],
          department: element.department,
          ref: props.currentRef,
          audience,
          ownProposal: proposal.author !== undefined && proposal.author === session?.user.id,
        });
  const interview =
    element?.kind === "process" &&
    !archived &&
    !proposal.interview &&
    props.currentRef === "main" &&
    session?.aiAvailable === true &&
    canManageInvitations(session)
      ? processInterviewSearch(element.key, element.department)
      : undefined;
  return (
    <>
      {(modes !== undefined || interview !== undefined) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={menu}
              size="icon"
              aria-label={menuLabel}
              title={menuLabel}
              data-process-edit-menu=""
            >
              <EllipsisIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {interview !== undefined && (
              <DropdownMenuItem
                data-process-action="interview"
                onSelect={() =>
                  void navigate({
                    to: "/r/$ref/review/interviews",
                    params: { ref: "main" },
                    search: interview,
                  })
                }
              >
                <MessagesSquareIcon
                  aria-hidden="true"
                  className="size-4 text-text-2"
                  strokeWidth={1.8}
                />
                {t("explore.processInterview.action")}
              </DropdownMenuItem>
            )}
            {modes !== undefined && (
              <>
                <DropdownMenuItem
                  data-process-action={archived ? "restore" : "archive"}
                  onSelect={() => setArchiving({ modes, restore: archived })}
                >
                  {archived ? (
                    <ArchiveRestoreIcon
                      aria-hidden="true"
                      className="size-4 text-text-2"
                      strokeWidth={1.8}
                    />
                  ) : (
                    <ArchiveIcon
                      aria-hidden="true"
                      className="size-4 text-text-2"
                      strokeWidth={1.8}
                    />
                  )}
                  {t(
                    archived
                      ? "explore.archiveProcess.restore.action"
                      : "explore.archiveProcess.archive.action",
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setRemoving(modes)}>
                  <Trash2Icon aria-hidden="true" className="size-4 text-text-2" strokeWidth={1.8} />
                  {t("explore.removeProcess.action")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {archiving !== undefined && (
        <ArchiveProcessDialog
          currentRef={props.currentRef}
          compiled={props.compiled}
          process={props.process}
          restore={archiving.restore}
          modes={archiving.modes}
          onClose={() => setArchiving(undefined)}
          onCloseAutoFocus={focusMenu}
        />
      )}
      {removing !== undefined && (
        <RemoveProcessDialog
          currentRef={props.currentRef}
          compiled={props.compiled}
          process={props.process}
          modes={removing}
          onClose={() => setRemoving(undefined)}
          onCloseAutoFocus={focusMenu}
        />
      )}
    </>
  );
}
