import { useBlocker } from "@tanstack/react-router";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useSignOutGuard } from "../../lib/drafts-context";
import type { InterviewAnswerState } from "./use-answer";

/** The existing router/sign-out patterns; notes are never copied into browser drafts/storage. */
export function useAnswerExit(input: {
  readonly answer: InterviewAnswerState;
  readonly active: boolean;
  readonly allowLeave: RefObject<boolean>;
  readonly fallback: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const dirty = input.answer.unverifiedText || input.answer.pending;
  const opener = useRef<HTMLElement | null>(null);
  const [signOut, setSignOut] = useState<(allow: boolean) => void>();
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => {
      if (!input.active || !dirty || input.allowLeave.current || current.pathname === next.pathname)
        return false;
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      return true;
    },
    enableBeforeUnload: () => input.active && dirty && !input.allowLeave.current,
    withResolver: true,
  });
  const guard = useMemo(
    () =>
      input.active && dirty
        ? {
            confirm: () =>
              new Promise<boolean>((resolve) => {
                opener.current =
                  document.activeElement instanceof HTMLElement ? document.activeElement : null;
                setSignOut(() => resolve);
              }),
            release: () => {
              input.allowLeave.current = true;
              input.answer.clear();
            },
          }
        : undefined,
    [input.active, dirty, input.allowLeave, input.answer.clear],
  );
  useSignOutGuard(guard);
  const keep = () => {
    signOut?.(false);
    setSignOut(undefined);
    blocker.reset?.();
  };
  useEffect(() => {
    if (!input.active && (signOut !== undefined || blocker.status === "blocked")) {
      signOut?.(false);
      setSignOut(undefined);
      blocker.reset?.();
    }
  }, [input.active, signOut, blocker.reset, blocker.status]);
  return (
    <Dialog
      open={signOut !== undefined || blocker.status === "blocked"}
      onOpenChange={(open) => !open && keep()}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus();
          else input.fallback.current?.focus();
        }}
      >
        <div className="space-y-2 border-border border-b px-[18px] py-4">
          <DialogTitle>{t("interview.answer.leaveTitle")}</DialogTitle>
          <DialogDescription>{t("interview.answer.leaveNote")}</DialogDescription>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={keep}>{t("interview.answer.leaveKeep")}</Button>
          <Button
            variant="primary"
            onClick={() => {
              if (signOut) {
                signOut(true);
                setSignOut(undefined);
              } else {
                input.allowLeave.current = true;
                input.answer.clear();
                blocker.proceed?.();
              }
            }}
          >
            {t("interview.answer.leaveDiscard")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
