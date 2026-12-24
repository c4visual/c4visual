import type { ApiToken } from "@c4visual/api-contract";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useProblemText } from "./problem-text";
import { isGone, useRevokeApiToken } from "./queries";

/**
 * "Token „…“ widerrufen?" (520px): revokes after a confirmation. A 404 means the token is gone
 * already: the dialog closes as after a revoke and the page says so (`gone`). Other failures stay
 * in the open dialog as a note. "Widerrufen" is the normal primary button: red is for errors.
 */
export function RevokeTokenDialog(props: {
  readonly token: ApiToken | undefined;
  readonly onClose: () => void;
  readonly onRevoked: (token: ApiToken, gone: boolean) => void;
  /** Where the focus goes when the row that opened the dialog is gone. */
  readonly onFocusLost: () => void;
}) {
  const opener = useRef<Element | null>(null);
  const { t } = useTranslation();
  const revoke = useRevokeApiToken();
  const problemText = useProblemText();
  const { token } = props;
  const close = () => {
    revoke.reset();
    props.onClose();
  };
  const confirm = (target: ApiToken) =>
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
              <DialogTitle>{t("account.revoke.title", { name: token.name })}</DialogTitle>
              <DialogDescription className="mt-1">
                {t("account.revoke.description")}
              </DialogDescription>
            </div>
            {failed && (
              <div className="px-[18px] pt-4">
                <DialogNote role="alert">{problemText(revoke.error)}</DialogNote>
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
