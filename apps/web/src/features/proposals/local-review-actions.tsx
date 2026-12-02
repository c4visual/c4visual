/**
 * The actions of the tab Lokale Elemente (LocalElements design) for `/r/$ref/review/local`: "In den
 * Katalog übernehmen" (web-review-queue-promote) and "Vorhandenem Element zuordnen"
 * (web-review-queue-map), enabled where an Expert commits (`main`, scenarios and proposal refs),
 * plus the open dialog. A dialog keeps what it was opened on: after the commit the element leaves
 * the list, and the dialog still shows what happened.
 */
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { editSubmitModes } from "../edit/submit";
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
  const commits = editSubmitModes(session?.role, currentRef)?.primary === "commit";
  const actions: LocalElementActions = (item, context) => (
    <ActionButtons
      enabled={commits}
      onPromote={() => setOpen({ action: "promote", target: { item, ...context } })}
      onMap={() => setOpen({ action: "map", target: { item, ...context } })}
    />
  );
  const close = () => setOpen(undefined);
  let dialog: ReactNode = null;
  if (open?.action === "promote") {
    dialog = (
      <PromoteDialog
        key={open.target.item.element.key}
        currentRef={currentRef}
        target={open.target}
        onClose={close}
      />
    );
  } else if (open?.action === "map") {
    dialog = (
      <MapDialog
        key={open.target.item.element.key}
        currentRef={currentRef}
        target={open.target}
        onClose={close}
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
  readonly onPromote: () => void;
  readonly onMap: () => void;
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
