/**
 * The process page's „Bearbeiten“ menu (#264) beside the diagram entry: „Prozess löschen“, which
 * opens `RemoveProcessDialog`. It is a menu so that the process's other actions on the whole
 * process („Prozess archivieren“, #272) sit beside it later. Shown to who may change the process
 * here, as „Vorher / Nachher“'s guided edits (`editPanelAccess` for its department, never on an
 * interview's proposal, never in Management mode); the server decides (invariant 8).
 */
import type { ProcessKey } from "@c4visual/model";
import { ChevronDownIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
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
import { useProposalAuthor } from "../process-edit/proposal-author";
import type { Compiled } from "../views/compiled";
import { RemoveProcessDialog } from "./remove-process-dialog";

export function ProcessEditMenu(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly process: ProcessKey;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const proposal = useProposalAuthor(session, props.currentRef);
  // The dialog's submit modes, fixed when it opens: once the delete is saved here the process is
  // gone from the model, and the dialog stays to say so.
  const [removing, setRemoving] = useState<EditSubmitModes | undefined>(undefined);
  const element = props.compiled.model.elements[props.process];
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
  return (
    <>
      {modes !== undefined && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button data-process-edit-menu="">
              {t("explore.removeProcess.menu")}
              <ChevronDownIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setRemoving(modes)}>
              <Trash2Icon aria-hidden="true" className="size-4 text-text-2" strokeWidth={1.8} />
              {t("explore.removeProcess.action")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {removing !== undefined && (
        <RemoveProcessDialog
          currentRef={props.currentRef}
          compiled={props.compiled}
          process={props.process}
          modes={removing}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </>
  );
}
