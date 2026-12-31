import type { AdminApiToken } from "@c4visual/api-contract";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { orUnknown } from "../../lib/api";
import { ownerName } from "./all-tokens";
import { isGone, useRevokeAnyApiToken } from "./queries";

/**
 * "Token „CI-Pipeline“ von Anna Weber widerrufen?" (520px): the own page's revoke confirmation,
 * naming the owner, plus "Der Widerruf steht im Protokoll." A 404 means the token is gone already:
 * the dialog closes as after a revoke and the page says so (`gone`). Other failures stay in the
 * open dialog as a note. "Widerrufen" is the normal primary button: red is for errors.
 */
export function RevokeAnyTokenDialog(props: {
  readonly token: AdminApiToken | undefined;
  readonly onClose: () => void;
  readonly onRevoked: (token: AdminApiToken, gone: boolean) => void;
  /** Where the focus goes when the row that opened the dialog is gone. */
  readonly onFocusLost: () => void;
}) {
  const opener = useRef<Element | null>(null);
  const { t } = useTranslation();
  const revoke = useRevokeAnyApiToken();
  const { token } = props;
  const close = () => {
    revoke.reset();
    props.onClose();
  };
  const confirm = (target: AdminApiToken) =>
    revoke.mutate(target.id, {
      onSuccess: () => {
        revoke.reset();
        props.onRevoked(target, false);
      },
      onError: (error) => {
        if (!isGone(error)) return;
        revoke.reset();
        props.onRevoked(target, true);
      },
    });
  const failed = revoke.isError && !isGone(revoke.error);

  return (
    <Dialog open={token !== undefined} onOpenChange={(open) => !open && close()}>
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
        {token !== undefined && (
          <>
            <div className="border-border border-b px-[18px] py-3.5">
              <DialogTitle>
                {t("admin.allTokens.revoke.title", {
                  name: token.name,
                  owner: ownerName(token.owner),
                })}
              </DialogTitle>
              <DialogDescription className="mt-1">
                {t("account.revoke.description")}
              </DialogDescription>
              <p className="mt-1 text-sm text-text-3">{t("admin.allTokens.revoke.audited")}</p>
            </div>
            {failed && (
              <div className="px-[18px] pt-4">
                <DialogNote role="alert">
                  {t(orUnknown(revoke.error, "admin.errors.failed"))}
                </DialogNote>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
              <Button onClick={close}>{t("account.revoke.cancel")}</Button>
              <Button variant="primary" disabled={revoke.isPending} onClick={() => confirm(token)}>
                {t("account.revoke.confirm")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
