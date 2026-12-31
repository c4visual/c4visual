import type { RoleAssignment } from "@c4visual/api-contract";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { orUnknown, useSession } from "../../lib/api";
import { ownerName } from "./all-tokens";
import { isGone, useDeleteRoleAssignment } from "./queries";
import { type UnassignNote, unassignNotes } from "./role-assignments";

const NOTE_KEYS = {
  self: "admin.unassign.self",
  localAdmin: "admin.unassign.localAdmin",
} as const satisfies Record<UnassignNote, string>;

/**
 * "Rolle entfernen?" (520px): who loses which role, and for an admin assignment whether it is the
 * admin's own and whether it is the local admin's, which comes back at its next sign-in
 * (`unassignNotes`). A 404 means it is gone already: the dialog closes as after a remove and the
 * page says so (`gone`). Other failures stay in the open dialog as a note. "Entfernen" is the
 * normal primary button: red is for errors.
 */
export function RemoveAssignmentDialog(props: {
  readonly assignment: RoleAssignment | undefined;
  readonly roleOf: (assignment: RoleAssignment) => string;
  readonly onClose: () => void;
  readonly onRemoved: (assignment: RoleAssignment, gone: boolean) => void;
  /** Where the focus goes when the row that opened the dialog is gone. */
  readonly onFocusLost: () => void;
}) {
  const opener = useRef<Element | null>(null);
  const { t } = useTranslation();
  const { data: session } = useSession();
  const remove = useDeleteRoleAssignment();
  const { assignment } = props;
  const close = () => {
    remove.reset();
    props.onClose();
  };
  const confirm = (target: RoleAssignment) =>
    remove.mutate(target.id, {
      onSuccess: () => {
        remove.reset();
        props.onRemoved(target, false);
      },
      onError: (error) => {
        if (!isGone(error)) return;
        remove.reset();
        props.onRemoved(target, true);
      },
    });
  const failed = remove.isError && !isGone(remove.error);

  return (
    <Dialog open={assignment !== undefined} onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="w-[520px]"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected === true) return;
          event.preventDefault();
          props.onFocusLost();
        }}
      >
        {assignment !== undefined && (
          <>
            <div className="border-border border-b px-[18px] py-3.5">
              <DialogTitle>{t("admin.unassign.title")}</DialogTitle>
              <DialogDescription className="mt-1">
                {t("admin.unassign.description", {
                  person: ownerName(assignment.user),
                  role: props.roleOf(assignment),
                })}
              </DialogDescription>
              {unassignNotes(assignment, session?.user.id).map((note) => (
                <p key={note} className="mt-1 text-sm text-text-3">
                  {t(NOTE_KEYS[note])}
                </p>
              ))}
            </div>
            {failed && (
              <div className="px-[18px] pt-4">
                <DialogNote role="alert">
                  {t(orUnknown(remove.error, "admin.errors.failed"))}
                </DialogNote>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
              <Button onClick={close}>{t("admin.unassign.cancel")}</Button>
              <Button
                variant="primary"
                disabled={remove.isPending}
                onClick={() => confirm(assignment)}
              >
                {t("admin.unassign.confirm")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
