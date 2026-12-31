import type { RoleMapping } from "@c4visual/api-contract";
import { useRef } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { orUnknown } from "../../lib/api";
import { isGone, useDeleteRoleMapping } from "./queries";
import { type RemovalNote, removalNotes } from "./role-mappings";

const NOTE_KEYS = {
  self: "admin.remove.self",
  localAdminStays: "admin.remove.localAdminStays",
  lastAdmin: "admin.remove.lastAdmin",
} as const satisfies Record<RemovalNote, string>;

/**
 * "Zuordnung entfernen?" (520px): who loses which role, and for an admin mapping whether the
 * administration stays reachable (`removalNotes`). A 404 means it is gone already: the dialog
 * closes as after a remove and the page says so (`gone`). Other failures stay in the open dialog
 * as a note. "Entfernen" is the normal primary button: red is for errors.
 */
export function RemoveMappingDialog(props: {
  readonly mapping: RoleMapping | undefined;
  /** The whole list, to tell whether this is the last admin mapping. */
  readonly mappings: readonly RoleMapping[];
  /** Whether the local admin is configured; `undefined` while unknown. */
  readonly localAdmin: boolean | undefined;
  readonly roleOf: (mapping: RoleMapping) => string;
  readonly onClose: () => void;
  readonly onRemoved: (mapping: RoleMapping, gone: boolean) => void;
  /** Where the focus goes when the row that opened the dialog is gone. */
  readonly onFocusLost: () => void;
}) {
  const opener = useRef<Element | null>(null);
  const { t } = useTranslation();
  const remove = useDeleteRoleMapping();
  const { mapping } = props;
  const close = () => {
    remove.reset();
    props.onClose();
  };
  const confirm = (target: RoleMapping) =>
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
    <Dialog open={mapping !== undefined} onOpenChange={(open) => !open && close()}>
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
        {mapping !== undefined && (
          <>
            <div className="border-border border-b px-[18px] py-3.5">
              <DialogTitle>{t("admin.remove.title")}</DialogTitle>
              <DialogDescription className="mt-1">
                {/* The group is company data: escaped into the sentence, unescaped for display. */}
                <Trans
                  i18nKey="admin.remove.description"
                  values={{ group: mapping.group, role: props.roleOf(mapping) }}
                  components={{ code: <code className="break-all font-mono text-xs" /> }}
                  tOptions={{ interpolation: { escapeValue: true } }}
                />
              </DialogDescription>
              {removalNotes(mapping, props.mappings, props.localAdmin).map((note) => (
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
              <Button onClick={close}>{t("admin.remove.cancel")}</Button>
              <Button
                variant="primary"
                disabled={remove.isPending}
                onClick={() => confirm(mapping)}
              >
                {t("admin.remove.confirm")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
