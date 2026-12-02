/**
 * The actions of the tab Lokale Elemente (LocalElements design) for `/r/$ref/review/local`: "In den
 * Katalog übernehmen" (web-review-queue-promote) and "Vorhandenem Element zuordnen"
 * (web-review-queue-map), enabled where an Expert commits (`main`, scenarios and proposal refs),
 * plus the open dialog. A dialog keeps what it was opened on: after the commit the element leaves
 * the list, and the dialog still shows what happened. Its row and the button that opened it go
 * with it, so on close the focus moves to the heading "Lokale Elemente" (`LOCAL_HEADING`) instead
 * of falling to `<body>`; while the button is still there, the dialog returns the focus to it.
 */
import { type MouseEvent, type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { editSubmitModes } from "../edit/submit";
import { LOCAL_HEADING } from "./local-elements";
import type { LocalElementActions } from "./local-elements-page";
import { MapDialog } from "./map-local-dialog";
import { PromoteDialog, type PromoteTarget } from "./promote-local-dialog";

/** The open dialog: which action, on which element. */
type OpenAction = { readonly action: "promote" | "map"; readonly target: PromoteTarget };

export function useLocalReviewActions(currentRef: string): {
  readonly actions: LocalElementActions;
  readonly dialog: ReactNode;
} {
  const session = useSession().data;
  const [open, setOpen] = useState<OpenAction | undefined>(undefined);
  /** The button that opened the dialog. */
  const opener = useRef<HTMLElement | null>(null);
  const commits = editSubmitModes(session?.role, currentRef)?.primary === "commit";
  const show = (next: OpenAction) => (event: MouseEvent<HTMLElement>) => {
    opener.current = event.currentTarget;
    setOpen(next);
  };
  const actions: LocalElementActions = (item, context) => (
    <ActionButtons
      enabled={commits}
      onPromote={show({ action: "promote", target: { item, ...context } })}
      onMap={show({ action: "map", target: { item, ...context } })}
    />
  );
  const close = () => setOpen(undefined);
  const onCloseAutoFocus = (event: Event) => {
    const from = opener.current;
    opener.current = null;
    if (from === null || from.isConnected) return;
    event.preventDefault();
    document.querySelector<HTMLElement>(LOCAL_HEADING)?.focus();
  };
  let dialog: ReactNode = null;
  if (open?.action === "promote") {
    dialog = (
      <PromoteDialog
        key={open.target.item.element.key}
        currentRef={currentRef}
        target={open.target}
        onClose={close}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    );
  } else if (open?.action === "map") {
    dialog = (
      <MapDialog
        key={open.target.item.element.key}
        currentRef={currentRef}
        target={open.target}
        onClose={close}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    );
  }
  return { actions, dialog };
}

/**
 * "In den Katalog übernehmen" and "Vorhandenem Element zuordnen"; on a ref nobody commits to,
 * both disabled with their 12px reason.
 */
function ActionButtons(props: {
  readonly enabled: boolean;
  readonly onPromote: (event: MouseEvent<HTMLElement>) => void;
  readonly onMap: (event: MouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (props.enabled) {
    return (
      <>
        <Button onClick={props.onPromote}>{t("proposals.local.action.promote")}</Button>
        <Button onClick={props.onMap}>{t("proposals.local.action.map")}</Button>
      </>
    );
  }
  return (
    <>
      <Button disabled aria-describedby={id}>
        {t("proposals.local.action.promote")}
      </Button>
      <Button disabled aria-describedby={id}>
        {t("proposals.local.action.map")}
      </Button>
      <span id={id} className="text-text-muted text-xs">
        {t("proposals.local.action.readOnly")}
      </span>
    </>
  );
}
