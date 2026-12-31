import type { ApiTokenOwner } from "@c4visual/api-contract";
import { Link } from "@tanstack/react-router";
import { useRef } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { orUnknown } from "../../lib/api";
import { ownerName } from "./all-tokens";
import { isGone, useRevokeUserApiTokens } from "./queries";

/** Whose tokens "Alle Tokens widerrufen" revokes, and how many tokens they have in all. */
export interface RevokeAllTarget {
  readonly owner: ApiTokenOwner;
  readonly count: number;
}

/**
 * "Alle Tokens von Anna Weber widerrufen?" (520px: offboarding a leaver): how many
 * tokens go, expired ones too, "Jeder Widerruf steht im Protokoll." and where the person's direct
 * roles are removed ("Direkte Rollen"). The answer's count goes to the page (`revoked`; 0 or a 404: they
 * were gone already). Other failures stay in the open dialog as a note. "Alle widerrufen" is the
 * normal primary button: red is for errors.
 */
export function RevokeAllTokensDialog(props: {
  readonly target: RevokeAllTarget | undefined;
  readonly onClose: () => void;
  readonly onRevoked: (target: RevokeAllTarget, revoked: number) => void;
  /** Where the focus goes when the row that opened the dialog is gone. */
  readonly onFocusLost: () => void;
}) {
  const opener = useRef<Element | null>(null);
  const { t } = useTranslation();
  const revoke = useRevokeUserApiTokens();
  const { target } = props;
  const close = () => {
    revoke.reset();
    props.onClose();
  };
  const confirm = (chosen: RevokeAllTarget) =>
    revoke.mutate(chosen.owner.id, {
      onSuccess: (answer) => {
        revoke.reset();
        props.onRevoked(chosen, answer.revoked);
      },
      onError: (error) => {
        if (!isGone(error)) return;
        revoke.reset();
        props.onRevoked(chosen, 0);
      },
    });
  const failed = revoke.isError && !isGone(revoke.error);

  return (
    <Dialog open={target !== undefined} onOpenChange={(open) => !open && close()}>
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
        {target !== undefined && (
          <>
            <div className="border-border border-b px-[18px] py-3.5">
              <DialogTitle>
                {t("admin.allTokens.revokeAllDialog.title", { owner: ownerName(target.owner) })}
              </DialogTitle>
              <DialogDescription className="mt-1">
                {t("admin.allTokens.revokeAllDialog.description", { count: target.count })}
              </DialogDescription>
              <p className="mt-1 text-sm text-text-3">
                {t("admin.allTokens.revokeAllDialog.audited")}
              </p>
              <p className="mt-1 text-sm text-text-3">
                <Trans
                  i18nKey="admin.allTokens.revokeAllDialog.roles"
                  components={{ a: <Link to="/admin/role-assignments" /> }}
                />
              </p>
            </div>
            {failed && (
              <div className="px-[18px] pt-4">
                <DialogNote role="alert">
                  {t(orUnknown(revoke.error, "admin.errors.failed"))}
                </DialogNote>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
              <Button onClick={close}>{t("admin.allTokens.revokeAllDialog.cancel")}</Button>
              <Button variant="primary" disabled={revoke.isPending} onClick={() => confirm(target)}>
                {t("admin.allTokens.revokeAllDialog.confirm")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
